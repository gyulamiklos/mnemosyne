"""Taking changes home from the hub's live tree, and sending one's own back.

`hub_pull.py` downloads, compares and merges as with somebody else's branch. This module has what
the live tree needs on top of that:

    read_side    this project as the hub may know it, and what of it is private
    set_aside    whatever over there is something private here leaves the comparison, and is listed
    both_ways    what only this computer has or changed is listed too
    send         a package with exactly what was chosen, into the sender's upload on the hub
    keep_copy    the project's database as it was, before anything is changed
    finish       what the merge does not know: the date of a photo, the photos of an event, deletions

What may be compared is decided by the export filter (`build_export_db`), as for every package. So
a record it holds back is neither shown beside one of the hub nor in anything that is sent.
"""

import re
import shutil
import sqlite3
import tempfile
import unicodedata
import zipfile
from contextlib import closing
from dataclasses import dataclass, field
from datetime import datetime
from pathlib import Path
from typing import Any, Callable

from hub import package_format as fmt
from . import export_utils, hub_package, hub_pull, merge_import, open_project, photo_date, positions, privacy, pull_compare, share_contents
from .hub_client import Hub, HubError, Live
from .pull_compare import KINDS, SET_FIELD, Version
from .pull_compare import PHOTO_DATES
from .tree_compare import LINK, verdict

COPY_DIR = "hub-copies"
COPIES = 5
PHOTOS = "photos"                                   # of an event: what was added there
PEOPLE_HERE, PHOTOS_HERE = "people_here", "photos_here"     # what was added here
ADDED = (SET_FIELD, PHOTOS, PEOPLE_HERE, PHOTOS_HERE)
# What a row has besides the fields of a branch's.
SHOWN = ("here_id", "along", "photos_along", "blocked", "changed_here", "names_private", "kept_home", "name_only")
# What a profile holds back of somebody who goes as a name only, and of their relations.
ONLY_NAME = {"persons": export_utils._REDACTED_COLUMNS, "relations": export_utils._REDACTED_MARRIAGE}
# An empty text where a project takes no NULL.
_NEVER_NULL = {"documents": ("stored_name", "filename"), "person_notes": ("content",), "events": ("event_type",),
               "sources": ("title",)}


@dataclass
class Tools:
    """What the work needs of the app."""
    hub: Hub | None
    sessions: Callable
    delete: Callable        # (session, kind, number)


@dataclass
class KeptHome:
    """What the profile of the last publication keeps at home, and "never, in any profile": stable
    ids by kind. It is offered for sending all the same, but apart, and rides along with nothing."""
    ids: dict[str, set[str]]
    profile: str | None = None      # its name
    lost: bool = False              # the profile is gone or cannot be followed: no photo rides along
    # People the profile sends as a name only. Unlike the rest this is not offered at all.
    names: set[str] = field(default_factory=set)

    def has(self, kind: str, sid: str) -> bool:
        return sid in self.ids.get(kind, ()) or self.lost and kind == "images"

    def only_name(self, kind: str, sid: str, record: dict) -> bool:
        """Whether the details of this record are those of somebody who goes as a name only."""
        return kind in ONLY_NAME and bool({sid, record.get("person_a"), record.get("person_b")} & self.names)


@dataclass
class Side:
    rows: dict[str, list[dict]]             # after the filter
    local: Version
    raw: Version                            # with everything, for this computer's eyes only
    hidden: dict[str, set[int]]             # numbers of what is held back
    hidden_ids: dict[str, set[str]]
    blocked: dict[str, set[str]]            # something private hangs on them
    private_names: list[re.Pattern]
    raw_number: dict[str, dict[str, int]]   # of everything here: {kind: {stable id: number}}
    kept: KeptHome = field(default_factory=lambda: KeptHome({}))


def key_of(branch_id: str) -> str:
    return f"live:{branch_id}"


# ── this side ─────────────────────────────────────────────────────────────────

def read_side(project_dir: Path) -> Side:
    with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as tmp:
        frozen, filtered = Path(tmp) / "frozen.db", Path(tmp) / "filtered.db"
        export_utils._vacuum_copy(project_dir / "photo_organizer.db", frozen)
        export_utils.build_export_db(frozen, filtered, None, hash_missing=False)
        with closing(hub_pull._open(frozen)) as db:
            every = hub_pull.local_rows(db)
            private = {r["id"] for r in every["persons"] if r["is_private"]}
            names = [p for r in every["persons"] if r["id"] in private and (p := share_contents._name_pattern(r))]
            with closing(hub_pull._open(filtered)) as db_out:
                rows = hub_pull.local_rows(db_out)
            travelling = {k: {r["id"]: r["stable_id"] for r in rows[k]} for k in KINDS}
            hidden = {k: {r["id"] for r in every[k] if travelling[k].get(r["id"]) != r["stable_id"]} for k in KINDS}
            # What ties somebody private to the others is about them, though it may travel with a "?".
            hidden["relations"] |= {r["id"] for r in every["relations"]
                                    if {r["person_a_id"], r["person_b_id"]} & hidden["persons"]}
            blocked = {k: _with_private(db, k, hidden) for k in KINDS}
    for kind in KINDS:
        rows[kind] = [r for r in rows[kind] if r["id"] not in hidden[kind]]
    for row in rows["sources"]:
        row["url"] = hub_package.web_address(row["url"])
    number = {k: {r["id"]: r["stable_id"] for r in every[k]} for k in KINDS}
    read = hub_pull.body_reader(project_dir / "documents")
    people = {r["id"] for r in rows["persons"] if not r["is_placeholder"]}
    documents = {r["id"] for r in rows["documents"]}
    images = {r["id"] for r in rows["images"]}

    def body(document: dict) -> str | None:
        text = read(document)
        return text and privacy.neutralise_mentions(text, lambda i: i not in people, lambda i: i not in documents,
                                                    lambda i: i not in images)
    return Side(rows, pull_compare.describe(rows, body), pull_compare.describe(every, read), hidden,
                {k: {number[k][i] for i in hidden[k]} for k in KINDS},
                {k: {number[k][i] for i in blocked[k]} for k in KINDS}, names,
                {k: {sid: i for i, sid in number[k].items()} for k in KINDS})


def _pointing(db: sqlite3.Connection) -> list[tuple[str, str, str]]:
    """(table, column, the table it points at) of the whole schema."""
    return [(t, r["from"], r["table"]) for (t,) in db.execute("SELECT name FROM sqlite_master WHERE type = 'table'").fetchall()
            for r in db.execute(f'PRAGMA foreign_key_list("{t}")')]


def _with_private(db: sqlite3.Connection, kind: str, hidden: dict[str, set[int]]) -> set[int]:
    """Records of `kind` that cannot be deleted without taking something private along."""
    out: set[int] = set()
    pointing = _pointing(db)
    for table, column, to in pointing:
        if to != kind:
            continue
        others = [(c, t) for tab, c, t in pointing if tab == table and c != column and t in hidden]
        if table not in hidden and not others:
            continue
        for row in db.execute(f"SELECT * FROM {table} WHERE {column} IS NOT NULL"):
            if table in hidden and row["id"] in hidden[table] or any(row[c] in hidden[t] for c, t in others):
                out.add(row[column])
    if kind == "persons" and hidden["images"]:      # a name on a private photo
        out |= {r[0] for r in db.execute(
            "SELECT c.person_id, f.image_id FROM faces f JOIN clusters c ON c.id = f.cluster_id "
            "WHERE c.person_id IS NOT NULL") if r[1] in hidden["images"]}
    return out


# ── the comparison ────────────────────────────────────────────────────────────

def _drop_loose(data: dict) -> None:
    """`fmt.drop_loose_rows` for what `read_zip_db` gives, which has not every table."""
    while True:
        ids = {t: {r["id"] for r in rows} for t, rows in data.items()
               if t in fmt.TABLES and "id" in fmt.TABLES[t]}
        changed = False
        for table, references in fmt.REFERENCES.items():
            for column, target, may_be_empty in references:
                if table not in data or target not in ids:
                    continue
                kept = []
                for row in data[table]:
                    if row.get(column) is not None and row[column] not in ids[target]:
                        changed = True
                        if not may_be_empty:
                            continue
                        row[column] = None
                    kept.append(row)
                data[table] = kept
        if not changed:
            return


def set_aside(side: Side, data: dict, received: Version, base: Version | None, links: dict) -> tuple[int, dict]:
    """Take everything out of `data` and `base` that is, or hangs on, something private here. How
    many records of the hub that are, and which, see `_still_there`."""
    raw = side.raw
    seen = base["persons"] if base else {}
    persons = pull_compare.match_persons({**seen, **received["persons"]}, raw["persons"], links.get("persons", {}))
    documents = {**{s: s for s in received["documents"]}, **links.get("documents", {})}
    incoming = pull_compare.translate(received, persons, documents)
    before = pull_compare.translate(base, persons, documents) if base else None
    known, alike = pull_compare.match_records(before, incoming, raw, links, persons)
    gone = {k: {s for s, here in {**known[k], **alike.get(k, {})}.items() if here in side.hidden_ids[k]} for k in KINDS}
    for version in filter(None, (base, received)):
        gone["relations"] |= {s for s, r in version["relations"].items() if {r["person_a"], r["person_b"]} & gone["persons"]}
        gone["person_notes"] |= {s for s, r in version["person_notes"].items() if r["person"] in gone["persons"]}
    # A "?" that stands for somebody private is how it should be, and so are the relations it holds.
    expected = {privacy.placeholder_stable_id(s) for s in side.hidden_ids["relations"]}
    listed = {k: {s: {**known[k], **alike.get(k, {})}.get(s) for s in received[k] if s in gone[k]
                  and not received[k][s].get("is_placeholder") and s not in expected} for k in KINDS}
    still_there = _still_there(side, data, received, listed)
    for kind in KINDS:
        data[kind] = [r for r in data[kind] if r["stable_id"] not in gone[kind]]
        if base:
            base[kind] = {s: r for s, r in base[kind].items() if s not in gone[kind]}
    if base:
        for records in base.values():
            for record in records.values():
                if SET_FIELD in record:
                    record[SET_FIELD] = [p for p in record[SET_FIELD] if p not in gone["persons"]]
    _drop_loose(data)
    return sum(map(len, listed.values())), still_there


def _still_there(side: Side, data: dict, received: Version, listed: dict[str, dict[str, str | None]]) -> dict:
    """What the user made private and the hub still has, `listed` as {kind: {id there: id here}}. It
    is told in the hub's words, since it has to be found over there, and only to this computer.
    What is deleted along with somebody who is listed is not told apart."""
    number = {k: {r["stable_id"]: r["id"] for r in data[k]} for k in KINDS}
    owner = {r["stable_id"]: r for r in data["sources"]}
    documents, events, people = ({r["id"]: r["stable_id"] for r in data[k]} for k in ("documents", "events", "persons"))
    citing = {c["source_id"]: c["person_id"] for c in data.get("citations", ())}
    records, mentioned = [], set()
    for kind in KINDS:
        for sid, here in listed[kind].items():
            record = received[kind][sid]
            who = [sid] if kind == "persons" else record.get("people") or [
                p for p in (record.get("person"), record.get("person_a"), record.get("person_b")) if p]
            if kind in ("relations", "person_notes") and set(who) & listed["persons"].keys():
                continue
            page = {"persons": "person", "images": "photos/photo-", "documents": "documents", "events": "event"}.get(kind)
            at = number[kind][sid]
            if kind in ("relations", "person_notes"):
                page, at = "person", number["persons"].get(who[0]) if who else None
            elif kind == "sources":
                made_from = owner[sid]
                if documents.get(made_from["document_id"]) in listed["documents"] or events.get(made_from["event_id"]) in listed["events"]:
                    continue
                page, at = next(((p, n) for p, n in (("documents", made_from["document_id"]), ("event", made_from["event_id"]),
                                                     ("person", citing.get(made_from["id"]))) if n), (None, None))
            mentioned.update(who)
            records.append({
                "kind": kind, "id": sid, "people": who, "type": record.get("type"),
                "label": hub_pull._plain(record.get("title") or (record.get("content") or "")[:80]) or record.get("filename") or "",
                "date": record.get("date") or record.get("marriage_year") or photo_date.text({f: record.get(f) for f in PHOTO_DATES}),
                "here_id": side.raw_number[kind].get(here),
                "there": at and f"#/{page}{'' if page.endswith('-') else '/'}{at}"})
    names, family = hub_pull.introduced(mentioned, [received], received["persons"].get)
    return {"records": records, "names": names, "family": family}


def both_ways(side: Side, found: dict[str, list[dict]], base: Version | None, incoming: Version,
              same: dict[str, dict[str, str]]) -> None:
    """Add to what `pull_compare.compare` found: which way each change goes, what was changed or
    made only here, and what cannot be sent or deleted.

    only_here   not over there, and never was
    mine        on both sides, and only this one changed it
    """
    local = side.local
    number = {k: {r["stable_id"]: r["id"] for r in side.rows[k]} for k in KINDS}
    copies = {r["stable_id"] for r in side.rows["images"] if r["duplicate_of"] is not None}
    photo = same["images"]
    here_of = {k: set(same[k].values()) for k in KINDS}
    rows = {k: {r["id"]: r for r in found[k]} for k in KINDS}

    def real(person: str) -> bool:
        return person in local["persons"] and not local["persons"][person]["is_placeholder"]

    def on_both(person: str) -> bool:
        return person in here_of["persons"] and real(person)

    for kind in KINDS:
        for sid, theirs in incoming[kind].items():
            here, row = same[kind].get(sid), rows[kind].get(sid)
            if here is None or here not in local[kind] or theirs.get("is_placeholder") or local[kind][here].get("is_placeholder"):
                continue
            mine, before = local[kind][here], (base or {}).get(kind, {}).get(sid)
            changes = [c | {"side": "both" if c["conflict"] else "theirs"} for c in row["changes"]] if row else []
            listed = {c["field"] for c in changes}

            def add(name: str, was, ours, other, conflict: bool | None) -> None:
                changes.append({"field": name, "base": was, "mine": ours, "theirs": other, "conflict": bool(conflict),
                                "side": "mine" if conflict is None else "both" if conflict else "theirs"})
            plain = [f for f in pull_compare.FIELDS[kind] if f != SET_FIELD] + (list(PHOTO_DATES) if kind == "images" else [])
            for f in plain:
                was, ours, other = (before or {}).get(f), mine.get(f), theirs.get(f)
                if f not in listed and ours != other:
                    add(f, was, ours, other, verdict(was, ours, other))
            if kind == "events":
                was, ours = (before or {}).get(PHOTOS, ()), set(mine[PHOTOS])
                there = {photo.get(p, p) for p in theirs[PHOTOS]}
                coming = [p for p in theirs[PHOTOS] if p not in was and photo.get(p, p) not in ours]
                if coming:
                    add(PHOTOS, None, None, coming, False)
                if own := sorted(ours - there - copies):
                    # One that is kept at home goes only when it is ticked itself.
                    if riding := [p for p in own if not side.kept.has("images", p)]:
                        add(PHOTOS_HERE, None, riding, None, None)
                        changes[-1]["here_ids"] = [number["images"][p] for p in riding]
            if SET_FIELD in mine:
                if own := sorted(p for p in set(mine[SET_FIELD]) - set(theirs[SET_FIELD]) - side.kept.names if real(p)):
                    add(PEOPLE_HERE, None, own, None, None)
            held = ONLY_NAME[kind] if side.kept.only_name(kind, here, mine) else ()
            changes = [c for c in changes if c["field"] not in held or c["side"] != "mine"]
            for c in changes:
                c["can_send"] = c["field"] in (PEOPLE_HERE, PHOTOS_HERE) or (
                    c["field"] not in ADDED and c["mine"] is not None and c["field"] not in held)
                full = side.raw[kind][here].get(c["field"])
                if c["field"] in pull_compare._TEXTS and full != c["mine"]:
                    # Theirs would take the name of somebody private out of the text, so it is asked.
                    c |= {"mine": full, "hides": True, "conflict": True, "side": "both" if c["side"] == "theirs" else c["side"]}
                c["names_private"] = c["can_send"] and _names(side, c["mine"])
            if changes:
                if row is None:
                    row = {"id": sid, "local_id": here,
                           "status": "mine" if all(c["side"] == "mine" for c in changes) else "changed"}
                    found[kind].append(row)
                row["changes"] = changes
            if row:
                row["here_id"] = number[kind][here]

    gone_people = {r["local_id"] for r in found["persons"] if r["status"] == "gone"}

    def hangs_on(kind: str, record: dict, people: set[str]) -> bool:
        return bool({record.get("person_a"), record.get("person_b"), record.get("person")} & people)

    def along(person: str) -> list[dict]:
        out = []
        for r in local["relations"].values():
            if person in (r["person_a"], r["person_b"]) and all(real(p) for p in (r["person_a"], r["person_b"])):
                out.append({"kind": "relations", "label": "", "type": r["type"], "people": [r["person_a"], r["person_b"]]})
        return out + [{"kind": "person_notes", "label": r["title"] or (r["content"] or "")[:80], "type": None, "people": []}
                      for sid, r in local["person_notes"].items() if r["person"] == person and not side.kept.has("person_notes", sid) and person not in side.kept.names]

    def whole(kind: str, sid: str) -> list[Any]:
        said = [v for f, v in local[kind][sid].items() if f in pull_compare.FIELDS[kind]]
        return said + [v for r in local["person_notes"].values() if kind == "persons" and r["person"] == sid for v in r.values()]

    # Photos the hub does not have go with the event or document they belong to, or it would arrive without them.
    names = {k: {n: s for s, n in number[k].items()} for k in KINDS}
    photos_of: dict[tuple[str, str], list[str]] = {}
    for table, column, kind in (("event_images", "event_id", "events"), ("document_images", "document_id", "documents")):
        for r in side.rows[table]:
            owner, image = names[kind].get(r[column]), names["images"].get(r["image_id"])
            if owner and image and image not in here_of["images"] and image not in copies \
                    and not side.kept.has("images", image):
                photos_of.setdefault((kind, owner), []).append(image)

    for kind in KINDS:
        if kind in ("relations", "person_notes"):       # they are listed with the person
            found[kind] = [r for r in found[kind] if r["status"] != "gone"
                           or not hangs_on(kind, local[kind][r["local_id"]], gone_people)]
        for row in found[kind]:
            if row["status"] == "gone":
                was, now = (base or {}).get(kind, {}).get(row["id"]) or {}, local[kind][row["local_id"]]
                row |= {"changed_here": any(was.get(f) != now.get(f) for f in pull_compare.FIELDS[kind])}
        for sid, record in local[kind].items():
            if sid in here_of[kind] or sid in copies or record.get("is_placeholder") or kind == "relations" and not (
                    on_both(record["person_a"]) and on_both(record["person_b"])) or kind == "person_notes" and (
                    not on_both(record["person"]) or record["person"] in side.kept.names):
                continue
            found[kind].append({"id": sid, "local_id": sid, "status": "only_here", "changes": []})
        for row in found[kind]:
            if row["status"] in ("gone", "only_here"):
                here = row["local_id"]
                row |= {"here_id": number[kind][here], "blocked": row["status"] == "gone" and here in side.blocked[kind],
                        "names_private": any(_names(side, v) for v in whole(kind, here))}
                if row["status"] == "only_here" and here in side.kept.ids.get(kind, ()):
                    row["kept_home"] = True
                if row["status"] == "only_here" and kind == "persons" and here in side.kept.names:
                    row["name_only"] = True
                if kind == "persons":
                    row["along"] = along(here)
                if own := photos_of.get((kind, here)):
                    row |= {"photo_ids": own, "photos_along": [number["images"][p] for p in own]}


def _names(side: Side, text: Any) -> bool:
    """Whether the full name of somebody private stands in it. A link to them is taken out, a name is not."""
    if positions.is_list(text):
        text = positions.told(text)
    if not isinstance(text, str) or not side.private_names:
        return False
    folded = share_contents._fold(re.sub(r"\]\(#[^)]*\)", "", unicodedata.normalize("NFC", text)))
    return any(p.search(folded) for p in side.private_names)


# ── sending ───────────────────────────────────────────────────────────────────

class Parcel:
    """Leaves in the tables of a package only what was chosen. A record of the hub that has to be
    there, because something new points at it, is an id and nothing else: the hub takes an empty
    field for "nothing said"."""

    def __init__(self, documents: Path, same: dict[str, dict[str, str]], new: dict[str, set[str]],
                 fields: dict[str, dict[str, set[str]]], added: dict[tuple[str, str], set[str]],
                 kept: KeptHome | None = None):
        self.kept = kept or KeptHome({})
        self.documents, self.same = documents, same     # same: {kind: {id here: id there}}
        self.new, self.fields, self.added = new, fields, added
        self.sent = 0
        self.whole_documents: set[int] = set()      # the others go without their file on purpose

    def _leave_names(self, tables: dict[str, list[dict]]) -> None:
        """Of somebody who goes as a name only nothing else is in the tables, whatever was chosen, as
        `_redact_persons` leaves them in a publication."""
        only = {p["id"] for p in tables["persons"] if p["stable_id"] in self.kept.names}
        if not only:
            return

        def empty(row: dict, columns: tuple[str, ...]) -> None:
            row |= dict.fromkeys(set(columns) & row.keys())
        for p in tables["persons"]:
            if p["id"] in only:
                empty(p, ONLY_NAME["persons"])
        touched = [r for r in tables["relations"] if {r["person_a_id"], r["person_b_id"]} & only]
        for r in touched:
            empty(r, ONLY_NAME["relations"])
        relations = {r["id"] for r in touched}
        tables["citations"] = [c for c in tables["citations"] if c["relation_id"] not in relations]
        # Whatever belongs to them, or says that they were there: their notes, places in events, faces.
        for table, references in fmt.REFERENCES.items():
            if table in ("persons", "relations"):
                continue
            for column in (c for c, target, _ in references if target == "persons"):
                if table == "documents":
                    for r in tables[table]:
                        r[column] = None if r[column] in only else r[column]
                else:
                    tables[table] = [r for r in tables[table] if r[column] not in only]

    def __call__(self, tables: dict[str, list[dict]]) -> None:
        self._leave_names(tables)
        rows = {k: {r["id"]: r for r in tables[k]} for k in KINDS}
        real = {n for n, r in rows["persons"].items() if not r["is_placeholder"]}

        def sid(kind: str, number: int) -> str:
            return rows[kind][number]["stable_id"]

        def may(kind: str, number: int | None) -> bool:
            """It goes, or the hub has it."""
            return number in rows[kind] and (kind != "persons" or number in real) and (
                sid(kind, number) in self.new[kind] or sid(kind, number) in self.same[kind])

        def is_new(kind: str, number: int | None) -> bool:
            return number in rows[kind] and sid(kind, number) in self.new[kind] and may(kind, number)

        def added(kind: str, number: int, what: str, other: int | None) -> bool:
            return number in rows[kind] and other in rows[what] and sid(what, other) in self.added.get((kind, sid(kind, number)), ())

        def text_goes(kind: str, number: int, name: str) -> bool:
            return is_new(kind, number) or number in rows[kind] and name in self.fields[kind].get(sid(kind, number), ())

        keep: dict[str, dict[int, set[str] | None]] = {k: {} for k in KINDS}     # None: all of it
        for kind in KINDS:
            for number in rows[kind]:
                if is_new(kind, number):
                    keep[kind][number] = None
                elif sid(kind, number) in self.fields[kind] and may(kind, number):
                    keep[kind][number] = self.fields[kind][sid(kind, number)]
        for r in tables["relations"]:
            ends = (r["person_a_id"], r["person_b_id"])
            if any(is_new("persons", p) for p in ends) and all(may("persons", p) for p in ends):
                keep["relations"][r["id"]] = None
        keep["relations"] = {n: f for n, f in keep["relations"].items()
                             if all(may("persons", rows["relations"][n][c]) for c in ("person_a_id", "person_b_id"))}
        for r in tables["person_notes"]:
            if is_new("persons", r["person_id"]) and not self.kept.has("person_notes", r["stable_id"]):
                keep["person_notes"][r["id"]] = None
        keep["person_notes"] = {n: f for n, f in keep["person_notes"].items() if may("persons", rows["person_notes"][n]["person_id"])}
        self.sent = sum(map(len, keep.values()))
        self.whole_documents = {n for n, f in keep["documents"].items() if f is None or "body" in f}
        said = {(k, n) for k in KINDS for n in keep[k]}

        def tied(table: str, one: str, one_kind: str, other: str, other_kind: str) -> None:
            tables[table] = [r for r in tables[table] if may(other_kind, r[other]) and (
                is_new(one_kind, r[one]) or added(one_kind, r[one], other_kind, r[other]))]
            said.update((one_kind, r[one]) for r in tables[table])
        tied("event_persons", "event_id", "events", "person_id", "persons")
        tied("event_images", "event_id", "events", "image_id", "images")
        tied("document_persons", "document_id", "documents", "person_id", "persons")
        tied("document_images", "document_id", "documents", "image_id", "images")
        person_of = {c["id"]: c["person_id"] for c in tables["clusters"]}
        tables["faces"] = [f for f in tables["faces"] if is_new("images", f["image_id"])
                           or added("images", f["image_id"], "persons", person_of.get(f["cluster_id"]))]
        said.update(("images", f["image_id"]) for f in tables["faces"])
        used = {f["cluster_id"] for f in tables["faces"]}
        tables["clusters"] = [c for c in tables["clusters"] if c["id"] in used and may("persons", c["person_id"])]
        # Those of somebody known only where they were chosen: without them nothing is said about it.
        tables[positions.TABLE] = [r for r in tables[positions.TABLE] if r["person_id"] in keep["persons"]
                                   and ((chosen := keep["persons"][r["person_id"]]) is None or r["kind"] in chosen)]
        for table in ("document_files", "document_notes"):
            tables[table] = [r for r in tables[table] if is_new("documents", r["document_id"])]
        tables["citations"] = [c for c in tables["citations"] if may("sources", c["source_id"]) and may("persons", c["person_id"]) and (
            c["relation_id"] is None or c["relation_id"] in keep["relations"] or may("relations", c["relation_id"])) and (
            is_new("sources", c["source_id"]) or is_new("persons", c["person_id"])
            or c["relation_id"] in keep["relations"] and keep["relations"][c["relation_id"]] is None)]
        notes = {n["id"]: n["document_id"] for n in tables["document_notes"]}
        for table, owner, kind, name in (
                ("note_citations", "note_id", "person_notes", "content"), ("document_citations", "document_id", "documents", "body"),
                ("document_description_citations", "document_id", "documents", "description"),
                ("event_description_citations", "event_id", "events", "description")):
            tables[table] = [r for r in tables[table] if (r["source_id"] is None or may("sources", r["source_id"]))
                             and (keep[kind].get(r[owner], ()) is None or text_goes(kind, r[owner], name))]
        tables["document_note_citations"] = [r for r in tables["document_note_citations"] if r["note_id"] in notes
                                             and (r["source_id"] is None or may("sources", r["source_id"]))]

        # Everything the rest points at or mentions, as an id alone.
        for kind, number in said:
            keep[kind].setdefault(number, set())
        done: set[tuple[str, int]] = set()
        extra = [t for t in fmt.TABLES if t not in KINDS and t != "document_types"]
        for table in extra:
            for row in tables[table]:
                self._needs(table, row, may, keep)
        while todo := [(k, n) for k in KINDS for n in keep[k] if (k, n) not in done]:
            for kind, number in todo:
                done.add((kind, number))
                rows[kind][number] = self._bare(kind, rows[kind][number], keep[kind][number])
                self._needs(kind, rows[kind][number], may, keep)
        for kind in KINDS:
            tables[kind] = [r for n, r in rows[kind].items() if n in keep[kind]]
            for r in tables[kind]:
                r["stable_id"] = self.same[kind].get(r["stable_id"], r["stable_id"])
        fmt.drop_loose_rows(tables)

    @staticmethod
    def _bare(kind: str, row: dict, fields: set[str] | None) -> dict:
        if fields is None:
            return row
        # `sort_order` tells nothing, and a project takes no note without one.
        kept = {"id", "stable_id", "type", "is_text", "is_placeholder", "sort_order", *merge_import.columns_of(fields - {"body"})}
        if "body" in fields:
            kept |= {"stored_name", "filename", "mime_type"}
        kept |= {c for c, target, optional in fmt.REFERENCES[kind] if not optional}
        return {c: v if c in kept else "" if c in _NEVER_NULL.get(kind, ()) else None for c, v in row.items()}

    def _needs(self, table: str, row: dict, may: Callable, keep: dict) -> None:
        for column, target, optional in fmt.REFERENCES[table]:
            if target in keep and row[column] is not None:
                if may(target, row[column]):
                    keep[target].setdefault(row[column], set())
                elif optional:
                    row[column] = None
        texts = [v for v in row.values() if isinstance(v, str)]
        if table == "documents" and row["is_text"] and row["stored_name"]:
            file = self.documents / hub_package._file_name(row["stored_name"])
            texts += [file.read_text(encoding="utf-8", errors="replace")] if file.is_file() else []
        for text in texts:
            for m in LINK.finditer(text) if "](#" in text else ():
                target = "documents" if m[1] == "doc" else "persons"
                for number in (int(i) for i in m[2].split(",") if i.isdecimal()):
                    if may(target, number):
                        keep[target].setdefault(number, set())


def _same_people(here, chosen: dict) -> dict[str, str]:
    """{id here: id there}, the suggestions the user confirmed included."""
    said = chosen.get("persons") or {}
    pairs = {**here.known["persons"], **{s: h for s, h in here.alike["persons"].items() if said.get(s) == "merge"}}
    veiled = {s for s, r in here.received["persons"].items() if r["is_placeholder"]}
    return {h: s for s, h in pairs.items() if s not in veiled and s in here.received["persons"]}


def send(here, project_dir: Path, chosen: dict, tools: Tools, progress) -> dict:
    """What was chosen of this computer's goes to the hub, into the upload of whoever has the key;
    they settle and submit it there. Only what the comparison offered can be sent."""
    side = read_side(project_dir)
    if (side.local, side.raw) != (here.side.local, here.side.raw):
        raise HubError("The project changed meanwhile. Compare again")
    same = {k: {h: s for s, h in {**here.known[k], **here.alike.get(k, {})}.items() if s in here.received[k]} for k in KINDS}
    same["persons"] = _same_people(here, chosen)
    new: dict[str, set[str]] = {k: set() for k in KINDS}
    fields: dict[str, dict[str, set[str]]] = {k: {} for k in KINDS}
    added: dict[tuple[str, str], set[str]] = {}
    for kind in KINDS:
        rows = here.rows[kind]
        for sid in (chosen.get("send") or {}).get(kind, ()):
            if sid in rows and rows[sid]["status"] in ("only_here", "gone"):
                new[kind].add(rows[sid]["local_id"])
                new["images"].update(rows[sid].get("photo_ids", ()))
        for sid, names in ((chosen.get("send_fields") or {}).get(kind) or {}).items():
            row = rows.get(sid) or {"changes": ()}
            local_id = next((h for h, s in same[kind].items() if s == sid), None)
            for c in row["changes"]:
                if local_id is None or c["field"] not in names or not c.get("can_send"):
                    continue
                if c["field"] in (PEOPLE_HERE, PHOTOS_HERE):
                    added.setdefault((kind, local_id), set()).update(c["mine"])
                    if c["field"] == PHOTOS_HERE:
                        new["images"].update(set(c["mine"]) - same["images"].keys())
                else:
                    fields[kind].setdefault(local_id, set()).add(c["field"])
    if not (any(new.values()) or any(fields.values()) or added):
        return {}
    if tools.hub is None:
        raise HubError("No hub is set up for this project")
    progress("connecting", 0, 0)
    info = Live(tools.hub).info()
    if key_of(info["id"]) != here.key:
        raise HubError("Another hub is set up now. Compare again")
    if info.get("waiting"):
        raise HubError("An upload of yours still waits on the hub. Settle it there first, or throw it away")
    choose = Parcel(project_dir / "documents", same, new, fields, added, here.side.kept)
    cache = project_dir / "hub-cache"
    cache.mkdir(exist_ok=True)
    with tempfile.TemporaryDirectory(dir=cache, ignore_cleanup_errors=True) as tmp:
        built = hub_package.build(project_dir / "photo_organizer.db", Path(tmp) / "package.zip", info["id"], info["title"],
                                  cache, choose=choose, progress=progress)
        answer = hub_package.send(built.path, tools.hub.url, tools.hub.key, progress=progress)
    return {"sent": choose.sent or len(added), "open": answer.get("open"), "left_out": len(
        [x for x in built.left_out if x["kind"] == "images" or x["id"] in choose.whole_documents])}


# ── taking ────────────────────────────────────────────────────────────────────

def keep_copy(project_dir: Path) -> Path:
    """The database as it is now, in a folder of its own. The last few are kept."""
    base = project_dir / COPY_DIR
    folder = base / datetime.now().strftime("%Y%m%d-%H%M%S-%f")
    folder.mkdir(parents=True)
    _copy(project_dir / "photo_organizer.db", folder / "photo_organizer.db")
    for old in sorted(p for p in base.iterdir() if p.is_dir())[:-COPIES]:
        shutil.rmtree(old, ignore_errors=True)
    return folder


def _copy(source: Path, dest: Path) -> None:
    with closing(sqlite3.connect(source, timeout=30)) as db, closing(sqlite3.connect(dest)) as out:
        db.backup(out)


class _Leaving(open_project.OpenProject):
    """This project, while something is deleted from it: a file that goes is kept beside the copy."""

    def __init__(self, project_id: str, folder: Path, copy: Path):
        self.id, self.folder, self.documents, self.copy = project_id, folder, folder / "documents", copy / "documents"
        self.moved: list[tuple[str, str]] = []

    def image_file(self, stored: str) -> Path:
        return Path(stored)

    def remove_file(self, stored: str) -> None:
        source = self.documents / stored
        if stored and source.is_file():
            self.copy.mkdir(exist_ok=True)
            shutil.move(source, self.copy / stored)
            self.moved.append((str(self.copy / stored), str(source)))


def finish(here, project_dir: Path, chosen: dict, rollback: dict, copy: Path, tools: Tools, more: dict) -> None:
    db_path = project_dir / "photo_organizer.db"
    for item in rollback["updated_files"]:      # a text that was replaced
        if item["before"] is None:
            continue
        (copy / "documents").mkdir(exist_ok=True)
        (copy / "documents" / Path(item["path"]).name).write_bytes(item["before"])
    with closing(hub_pull._open(db_path)) as db:
        _photo_details(db, here, chosen, rollback)
        db.commit()
    gone = [(k, here.rows[k][s]) for k in (*(k for k in KINDS if k != "persons"), "persons")
            for s in (chosen.get("remove") or {}).get(k, ()) if s in here.rows[k] and here.rows[k][s]["status"] == "gone"]
    if any(row["blocked"] for _, row in gone):
        raise HubError("Something private hangs on what would be deleted here")
    if not gone:
        return
    before = copy / "before-deleting.db"
    _copy(db_path, before)
    leaving = _Leaving(here.project_id, project_dir, copy)
    try:
        with open_project.use(leaving), closing(tools.sessions()) as session:
            for kind, row in gone:
                with closing(hub_pull._open(db_path)) as db:
                    number = db.execute(f"SELECT id FROM {kind} WHERE stable_id = ?", (row["local_id"],)).fetchone()
                if number:      # it may have gone with something else
                    tools.delete(session, kind, number[0])
    finally:
        with closing(hub_pull._open(db_path)) as db:
            _note_deleted(db, before, rollback)
        rollback["moved_files"] = leaving.moved
        before.unlink()
    hidden = here.side.hidden
    with closing(hub_pull._open(db_path)) as db:
        pointing = _pointing(db)
    for table, _, row in rollback["deleted_rows"]:
        if table in hidden and row["id"] in hidden[table] or any(
                row.get(c) in hidden[to] for t, c, to in pointing if t == table and to in hidden):
            raise HubError("Something private would have been deleted with it")
    more["removed"] = hub_pull._count({(t, n) for t, n, _ in rollback["deleted_rows"] if t in KINDS})


def _photo_details(db: sqlite3.Connection, here, chosen: dict, rollback: dict) -> None:
    fields = chosen.get("fields") or {}
    numbers = here.ids("images")
    local = {s: rollback["remaps"]["images"].get(n) for s, n in numbers.items()}

    def offered(kind: str, name: str):
        for sid, names in (fields.get(kind) or {}).items():
            for c in here.rows[kind].get(sid, {}).get("changes", ()):
                if name in names and c["field"] == name:
                    yield sid, c
    for column in PHOTO_DATES:
        for sid, change in offered("images", column):
            if number := local.get(sid):
                (old,) = db.execute(f"SELECT {column} FROM images WHERE id = ?", (number,)).fetchone()
                rollback["updated_rows"].append({"table": "images", "id": number, "before": {column: old}})
                db.execute(f"UPDATE images SET {column} = ? WHERE id = ?", (change["theirs"], number))
    events = here.ids("events")
    for sid, change in offered("events", PHOTOS):
        event = rollback["remaps"]["events"].get(events[sid])
        there = {r[0] for r in db.execute("SELECT image_id FROM event_images WHERE event_id = ?", (event,))}
        for photo in change["theirs"]:
            if event and (number := local.get(photo)) and number not in there:
                row = db.execute("INSERT INTO event_images (event_id, image_id) VALUES (?, ?)", (event, number)).lastrowid
                rollback["added_rows"].append(("event_images", row, {"event_id": event, "image_id": number}))
                there.add(number)


def _note_deleted(db: sqlite3.Connection, before: Path, rollback: dict) -> None:
    """Which rows the deletions took or emptied, found by comparing, so that no table is forgotten."""
    db.execute("ATTACH ? AS was", (str(before),))
    gone, emptied = [], []
    for (table,) in db.execute("SELECT name FROM was.sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").fetchall():
        for row in db.execute(f"SELECT rowid AS _row, * FROM was.{table} WHERE rowid NOT IN (SELECT rowid FROM main.{table})"):
            old = dict(row)
            gone.append((table, old.pop("_row"), old))
        for row in db.execute(f"SELECT rowid AS _row, * FROM was.{table} WHERE rowid IN (SELECT rowid FROM main.{table}) "
                              f"EXCEPT SELECT rowid AS _row, * FROM main.{table}").fetchall():
            old = dict(row)
            number = old.pop("_row")
            now = dict(db.execute(f"SELECT * FROM main.{table} WHERE rowid = ?", (number,)).fetchone())
            emptied.append((table, number, {c: v for c, v in old.items() if now[c] != v}))
    rollback["deleted_rows"], rollback["emptied_rows"] = gone, emptied


# ── the first comparison ──────────────────────────────────────────────────────

def remember_first(db_path: Path, package: Path, manifest: dict) -> None:
    """The package that became the tree of an empty hub is what both sides started from. Without
    it the first comparison could not tell who changed what, or that something was deleted there."""
    with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as tmp:
        with zipfile.ZipFile(package) as zf:        # our own; the photos stay in it, they may be many
            zf.extractall(tmp, [n for n in zf.namelist() if not n.startswith(("images/", "thumbs/"))])
        received = pull_compare.describe(merge_import.read_zip_db(Path(tmp)), hub_pull.body_reader(Path(tmp) / "documents"))
    with closing(hub_pull._open(db_path)) as db, db:
        hub_pull.remember_received(db, key_of(manifest["branch_id"]), manifest, received)
