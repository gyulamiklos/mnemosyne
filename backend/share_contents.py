"""What an archive really contains, read out of the archive.

The share editor's quick counts are an estimate. This lists the items: it is
given the filtered database an export would ship, and the project it was made
from, and reports what is in the one and who was left out of the other. It
never repeats a filter rule, so it cannot disagree with the export.

Everything here is shown to the owner of the project only, names of held-back
people included.
"""

import re
import sqlite3
import unicodedata
from pathlib import Path
from typing import Any

from . import photo_date
from .privacy import neutralise_mentions, placeholder_ids

# Columns that are no prose, or that hold the name of somebody who does travel.
_NOT_FREE_TEXT = {
    "id", "stable_id", "mime_type", "doc_type", "event_type", "source_type", "scan_status",
    "bbox_json", "meta_json", "content_hash", "created_at", "updated_at", "date", "role", "fact",
    "stored_name", "status", "type", "kind", "language", "model", "provider", "method", "date_from", "date_to",
}
_NAME_COLUMNS = {"name", "first_name", "last_name", "middle_name", "nickname", "title", "sex"}
_SKIPPED_TABLES = {"document_types", "schema_version", "faces", "clusters", "persons_fts"}


def _fold(text: str) -> str:
    out = unicodedata.normalize("NFD", text)
    return "".join(c for c in out if unicodedata.category(c) != "Mn").casefold()


def _name_pattern(person: dict) -> re.Pattern | None:
    """Matches the person's full name in either order, inflected endings included."""
    last, first, middle = (
        _fold(person.get(k) or "").strip() for k in ("last_name", "first_name", "middle_name"))
    forms = {f"{last} {first}", f"{first} {last}", f"{first} {middle} {last}"} if last and first else set()
    if not forms:
        # Only one part is known, or only the composed name. A very short one
        # would match inside everything.
        only = last or first or _fold(person.get("name") or "").strip()
        forms = {only} if len(only) >= 3 else set()
    if not forms:
        return None
    alternatives = sorted({r"\s+".join(re.escape(w) for w in f.split()) for f in forms})
    return re.compile(r"(?<!\w)(?:" + "|".join(alternatives) + ")")


def describe(source_db: Path, export_db: Path) -> dict[str, Any]:
    """People, photos, documents, events and notes of `export_db`, and two warnings."""
    src = sqlite3.connect(str(source_db))
    out = sqlite3.connect(str(export_db))
    src.row_factory = out.row_factory = sqlite3.Row
    try:
        def rows(sql: str) -> list[dict]:
            return [dict(r) for r in out.execute(sql)]

        people = rows(
            "SELECT id, name, title, last_name, first_name, middle_name, nickname, sex, "
            "birth_year, death_year, is_placeholder FROM persons ORDER BY id")
        for p in people:
            p["is_placeholder"] = bool(p["is_placeholder"])
        # The file name comes from the project: in the copy it carries an id prefix.
        original = {r["id"]: r["path"] for r in src.execute("SELECT id, path FROM images")}
        photos = [
            {**r, "filename": re.split(r"[\\/]", original[r["id"]])[-1]}
            for r in rows(f"SELECT id, {photo_date.sql(out)} AS date FROM images ORDER BY id")
        ]
        documents = rows(
            "SELECT id, title, filename, doc_type, year, person_id FROM documents ORDER BY id")
        events = rows("SELECT id, title, event_type, date, year FROM events ORDER BY id")
        notes = rows("SELECT id, person_id, title FROM person_notes ORDER BY id")
        sources = rows("SELECT id, title, author, year FROM sources ORDER BY id")
        relations = out.execute("SELECT COUNT(*) FROM relations").fetchone()[0]

        named = {p["id"] for p in people if not p["is_placeholder"]}
        everyone = [dict(r) for r in src.execute(
            "SELECT id, name, title, last_name, first_name, middle_name FROM persons ORDER BY id")]
        held = [p for p in everyone if p["id"] not in named]
        held_ids = {p["id"] for p in held}

        # From the project's own faces: in the copy they are gone or unnamed.
        travelling = {p["id"] for p in photos}
        shown: dict[int, set[int]] = {}
        for image, person in src.execute(
                "SELECT f.image_id, c.person_id FROM faces f JOIN clusters c ON c.id = f.cluster_id "
                "WHERE c.label != -1 AND c.person_id IS NOT NULL"):
            if image in travelling and person in held_ids:
                shown.setdefault(image, set()).add(person)

        return {
            "counts": {
                "persons": len(people),
                "placeholders": len(people) - len(named),
                "relations": relations, "documents": len(documents), "events": len(events),
                "notes": len(notes), "images": len(photos),
            },
            "people": people, "photos": photos, "documents": documents,
            "events": events, "notes": notes, "sources": sources,
            "photos_with_held_back_people": [
                {"image_id": i, "person_ids": sorted(p)} for i, p in sorted(shown.items())],
            "texts_with_held_back_names": _names_in_texts(out, held, _bodies(src, source_db, documents, named, travelling)),
        }
    finally:
        src.close()
        out.close()


def tree_splits(
    source_db: Path, export_db: Path, selected: set[int], left_out: set[int],
) -> list[list[int]]:
    """Groups of left-out people whose absence cuts the tree in pieces.

    Leaving out a parent is harmless while the other parent still joins the
    children to the rest, so having relatives on both sides is not enough: the
    group has to touch two parts that nothing else in the archive connects.

    `selected` are the people chosen to travel. A private one among them may be
    absent only because a left-out person was what they hung on, so they belong
    to the gap as well; the answer names just the people who were left out.
    """
    src, out = sqlite3.connect(str(source_db)), sqlite3.connect(str(export_db))
    try:
        part = {r[0]: r[0] for r in out.execute("SELECT id FROM persons")}

        def root(i: int) -> int:
            while part[i] != i:
                part[i] = part[part[i]]
                i = part[i]
            return i

        for a, b in out.execute("SELECT person_a_id, person_b_id FROM relations"):
            part[root(a)] = root(b)
        # A private relation would not have travelled either way.
        pairs = src.execute(
            "SELECT person_a_id, person_b_id FROM relations WHERE is_private = 0").fetchall()
    finally:
        src.close()
        out.close()

    near: dict[int, set[int]] = {}
    for a, b in pairs:
        near.setdefault(a, set()).add(b)
        near.setdefault(b, set()).add(a)
    todo = placeholder_ids((selected | left_out) - set(part), set(part), pairs)
    splits = []
    while todo:
        group, frontier = set(), [min(todo)]
        while frontier:
            cur = frontier.pop()
            if cur not in group:
                group.add(cur)
                frontier.extend(near.get(cur, set()) & todo)
        todo -= group
        if len({root(o) for p in group for o in near[p] if o in part}) >= 2:
            splits.append(sorted(group & left_out))
    return splits


def _bodies(src: sqlite3.Connection, source_db: Path, documents: list[dict], named: set[int], photos: set[int]) -> dict[int, str]:
    """{id: text} of the travelling documents that were written in the app. The text is a file, so
    no column holds it. Mentions are taken as the export writes them, without the name."""
    travelling, bodies = {d["id"] for d in documents}, {}
    for number, stored in src.execute("SELECT id, stored_name FROM documents WHERE is_text = 1").fetchall():
        path = source_db.parent / "documents" / (stored or "")
        if number in travelling and path.is_file():
            bodies[number] = neutralise_mentions(path.read_text(encoding="utf-8", errors="replace"),
                                                 lambda i: i not in named, lambda i: i not in travelling,
                                                 lambda i: i not in photos)
    return bodies


def _names_in_texts(conn: sqlite3.Connection, held: list[dict], bodies: dict[int, str]) -> list[dict]:
    """Where a held-back person's name still stands in free text.

    A warning, not a filter: a name in running text can be somebody else's, and
    cutting it out would damage what the user wrote.
    """
    patterns = [(p, pat) for p in held if (pat := _name_pattern(p))]
    if not patterns:
        return []
    found = []
    for (table,) in conn.execute("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name").fetchall():
        if table in _SKIPPED_TABLES or table.startswith("sqlite_"):
            continue
        cols = [r[1] for r in conn.execute(f'PRAGMA table_info("{table}")')]
        skip = _NOT_FREE_TEXT | (_NAME_COLUMNS if table == "persons" else set())
        for col in cols:
            if col in skip:
                continue
            for rowid, text in conn.execute(
                    f'SELECT rowid, "{col}" FROM "{table}" WHERE typeof("{col}") = \'text\'').fetchall():
                folded = _fold(text)
                for person, pattern in patterns:
                    if pattern.search(folded):
                        found.append({"table": table, "id": rowid, "field": col,
                                      "person_id": person["id"], "name": person["name"]})
    # An occupation or a school is told as the person's own; the first one stands in both tables.
    try:
        owners = {r[0]: (r[1], r[2]) for r in conn.execute("SELECT id, person_id, kind FROM person_positions")}
    except sqlite3.OperationalError:    # a package for the hub has the table only when somebody has several
        owners = {}
    for hit in found:
        if hit["table"] == "person_positions":
            hit["table"], (hit["id"], hit["field"]) = "persons", owners[hit["id"]]
    found = [hit for i, hit in enumerate(found) if hit not in found[:i]]
    for number, text in bodies.items():
        folded = _fold(text)
        found += [{"table": "documents", "id": number, "field": "body", "person_id": person["id"], "name": person["name"]}
                  for person, pattern in patterns if pattern.search(folded)]
    return found
