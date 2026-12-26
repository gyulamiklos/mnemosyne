"""What changed in somebody else's branch since it was last pulled, and what of it to offer.

Three versions are compared record by record: what was received last time (`base`), what is
here now (`local`) and what arrived (`incoming`). Only what the other side changed is
offered. A field that was changed on both sides is a conflict, and the user chooses.

Like `share_filter.py` this module knows nothing of FastAPI, SQLAlchemy or files: it takes
plain dicts, so it can be tried on a copy of a project from a script.

A *version* is `{kind: {stable_id: record}}`, made by `describe` out of table rows. A kind is
a table of `STABLE_ID_TABLES`. References between records are stable ids as well, also inside
texts, because the numbers of one database mean nothing in another.

Copies of one database are compared completely, deletions included, by `tree_compare.py`; what
counts as a change and as a conflict is decided there for both.
"""

from typing import Any, Callable, Iterable

from .privacy import placeholder_stable_id, remap_mentions
from .tree_compare import relink, verdict

FIELDS: dict[str, tuple[str, ...]] = {
    "persons": (
        "name", "title", "last_name", "first_name", "middle_name", "nickname", "sex",
        "birth_date", "birth_place", "christening_date", "christening_place",
        "death_date", "death_place", "burial_date", "burial_place",
        "occupation", "religion", "nationality", "cause_of_death", "education", "notes"),
    "relations": ("marriage_year", "marriage_place", "divorce_year", "divorce_place"),
    "images": ("people",),
    "documents": ("title", "doc_type", "date", "description", "body", "people"),
    "events": ("event_type", "title", "date", "place", "description", "people"),
    "person_notes": ("title", "content"),
    "sources": ("title", "source_type", "author", "year", "publisher", "location", "url", "description"),
}
KINDS = tuple(FIELDS)
# Of a photo, compared only with the hub's live tree, `hub_home.py`: what the file says and what was written by hand.
PHOTO_DATES = ("exif_date", "given_date")
# Compared as sets, and only what was added over there is offered: a name taken off a photo
# there is no reason to take it off here.
SET_FIELD = "people"
_TEXTS = {"notes", "description", "body", "content"}
# Not compared, but part of what a record is.
_REFERENCES = {"relations": ("person_a", "person_b"), "person_notes": ("person",)}

Version = dict[str, dict[str, dict[str, Any]]]


# ── a version ─────────────────────────────────────────────────────────────────

def _value(row: dict, field: str) -> Any:
    value = row.get(field)
    if value in (None, "") and (field == "date" or field.endswith("_date")):
        value = row.get("year" if field == "date" else field.replace("_date", "_year"))
        value = None if value is None else str(value)
    if field == "name" and (row.get("last_name") or row.get("first_name")):
        return None         # put together from the parts, in the order of that program
    return None if value == "" else value


def describe(rows: dict[str, list[dict]], body: Callable[[dict], str | None]) -> Version:
    """A version out of table rows. `body` reads the text of an in-app text document."""
    person = {r["id"]: r["stable_id"] for r in rows["persons"] if r.get("stable_id")}
    document = {r["id"]: r["stable_id"] for r in rows["documents"] if r.get("stable_id")}
    owner = {c["id"]: c["person_id"] for c in rows["clusters"]}
    people: dict[str, dict[int, set[str]]] = {"images": {}, "documents": {}, "events": {}}

    def add(kind: str, record: int, person_id: int | None) -> None:
        if person_id in person:
            people[kind].setdefault(record, set()).add(person[person_id])

    for face in rows["faces"]:
        add("images", face["image_id"], owner.get(face["cluster_id"]))
    for row in rows["event_persons"]:
        add("events", row["event_id"], row["person_id"])
    for row in rows["document_persons"]:
        add("documents", row["document_id"], row["person_id"])
    for row in rows["documents"]:
        add("documents", row["id"], row["person_id"])

    photo = {r["id"]: r["stable_id"] for r in rows["images"] if r.get("stable_id")}
    photos: dict[int, set[str]] = {}
    for row in rows.get("event_images", ()):
        if row["image_id"] in photo:
            photos.setdefault(row["event_id"], set()).add(photo[row["image_id"]])

    out: Version = {}
    for kind in KINDS:
        out[kind] = {}
        for row in rows[kind]:
            if not row.get("stable_id"):
                continue
            record = {f: _value(row, f) for f in FIELDS[kind] if f not in (SET_FIELD, "body")}
            if SET_FIELD in FIELDS[kind]:
                record[SET_FIELD] = sorted(people[kind].get(row["id"], ()))
            if kind == "documents":
                record["body"] = body(row) if row.get("is_text") else None
            if kind == "documents":     # to call it something when it has no title
                record["filename"] = row.get("filename")
            if kind == "persons":
                record["is_placeholder"] = bool(row.get("is_placeholder"))
            if kind == "relations":
                record |= {"type": row["type"], "person_a": person.get(row["person_a_id"]),
                           "person_b": person.get(row["person_b_id"])}
            if kind == "person_notes":
                record["person"] = person.get(row["person_id"])
            if kind == "events":        # only compared with the hub's live tree, `hub_home.py`
                record["photos"] = sorted(photos.get(row["id"], ()))
            if kind == "images":
                record["hashes"] = [h for h in (row.get("original_hash"), row.get("content_hash")) if h]
                record |= {f: row.get(f) for f in PHOTO_DATES}
            for f in _TEXTS & record.keys():
                if record[f]:
                    record[f] = remap_mentions(record[f], person.get, document.get)
            out[kind][row["stable_id"]] = record
    return out


# ── who is who ────────────────────────────────────────────────────────────────

def match_persons(remote: Iterable[str], local: dict[str, dict], links: dict[str, str]) -> dict[str, str]:
    """{id over there: id here} for the people that are known for certain.

    `links` are the pairs of earlier pulls. A "?" stands for the person with the id it was
    made from, whether that id is ours or the one a link knows them by, and the other way
    round: the real person can arrive after their "?".
    """
    links = {there: here for there, here in links.items() if here in local}
    behind = {placeholder_stable_id(s): s for s in local}
    behind |= {placeholder_stable_id(there): here for there, here in links.items()}
    out = {}
    for sid in remote:
        found = links.get(sid) or (sid if sid in local and not local[sid]["is_placeholder"] else None) \
            or behind.get(sid) or (sid if sid in local else None)
        if found is None:
            there = placeholder_stable_id(sid)
            found = links.get(there) or (there if there in local else None)
        if found is not None:
            out[sid] = found
    return out


def match_records(base: Version | None, incoming: Version, local: Version, links: dict[str, dict[str, str]],
                  persons: dict[str, str]) -> tuple[dict[str, dict[str, str]], dict[str, dict[str, str]]]:
    """The same for the other kinds: known by id, and alike in content.

    `base` and `incoming` are translated already. Documents are never alike: two scans of one paper
    are two documents.
    """
    known: dict[str, dict[str, str]] = {"persons": persons}
    alike: dict[str, dict[str, str]] = {}
    for kind in KINDS:
        if kind == "persons":
            continue
        here = local[kind]
        known[kind] = {s: found for s in {**(base or {}).get(kind, {}), **incoming[kind]}
                       if (found := links.get(kind, {}).get(s) or s) in here}
        taken = set(known[kind].values())
        alike[kind] = {}
        index: dict[Any, list[str]] = {}
        for s, record in here.items():
            for key in _keys(kind, record):
                index.setdefault(key, []).append(s)
        for s, record in incoming[kind].items():
            if s in known[kind]:
                continue
            for key in _keys(kind, record):
                found = next((h for h in index.get(key, ()) if h not in taken), None)
                if found is not None:
                    alike[kind][s] = found
                    taken.add(found)
                    break
    return known, alike


def _keys(kind: str, record: dict) -> list:
    if kind == "relations":
        a, b = record["person_a"], record["person_b"]
        return [(record["type"], *(sorted((a or "", b or "")) if record["type"] == "spouse" else (a, b)))]
    if kind == "person_notes":
        return [(record["person"], record["content"])]
    if kind == "events":
        return [(person, record["title"], record["date"]) for person in record["people"]]
    if kind == "sources":
        return [(record["title"], record["author"], record["year"])]
    if kind == "images":
        return record["hashes"]
    return []


def translate(version: Version, persons: dict[str, str], documents: dict[str, str]) -> Version:
    """The same version, speaking of people and documents by the ids they have here. The
    records keep their own ids."""
    out: Version = {}
    for kind, records in version.items():
        out[kind] = {}
        for sid, record in records.items():
            new = dict(record)
            for f in _REFERENCES.get(kind, ()):
                new[f] = persons.get(record[f], record[f])
            if SET_FIELD in record:
                new[SET_FIELD] = sorted({persons.get(p, p) for p in record[SET_FIELD]})
            for f in _TEXTS & record.keys():
                if record[f] and "](#" in record[f]:
                    new[f] = relink(record[f], lambda i: persons.get(i, i), lambda i: documents.get(i, i))
            out[kind][sid] = new
    return out


# ── the comparison ────────────────────────────────────────────────────────────

def changes(kind: str, base: dict | None, local: dict, incoming: dict, present: set[str]) -> list[dict]:
    """`[{field, base, mine, theirs, conflict}]` of one record that is on both sides.

    Without a `base` nothing says who changed what: an empty field here is offered, and two
    different values are a conflict. `present` are the people who are here or being offered.
    """
    out = []
    for field in FIELDS[kind]:
        mine, theirs = local.get(field), incoming.get(field)
        before = base.get(field) if base else None
        if field == SET_FIELD:
            added = set(theirs or ()) - set(mine or ()) - set(before or ())
            if added & present:
                out.append({"field": field, "base": before, "mine": mine, "theirs": sorted(added & present),
                            "conflict": False})
            continue
        conflict = verdict(before, mine, theirs)
        if conflict is not None:
            out.append({"field": field, "base": before, "mine": mine, "theirs": theirs, "conflict": conflict})
    return out


def compare(base: Version | None, local: Version, incoming: Version,
            same: dict[str, dict[str, str]]) -> dict[str, list[dict]]:
    """`{kind: [{id, status, local_id, changes}]}`, `id` being the one over there.

    `same` maps ids over there to ids here. `base` and `incoming` are translated already.

    new       not here, and not seen before
    changed   here, and different over there since the last pull
    gone      here, and no longer over there. To be listed, never deleted
    left_out  seen before and not here: it was declined, or deleted here since
    """
    def is_real(record: dict) -> bool:
        return not record.get("is_placeholder")

    arriving = {same["persons"].get(s, s) for s in incoming["persons"]
                if s in same["persons"] or not (base and s in base["persons"])}
    present = {s for s, r in local["persons"].items() if is_real(r)} | arriving
    out: dict[str, list[dict]] = {}
    for kind in KINDS:
        before = base.get(kind, {}) if base else {}
        rows = out[kind] = []
        for sid, theirs in incoming[kind].items():
            here = same[kind].get(sid)
            row = {"id": sid, "local_id": here, "status": "new", "changes": []}
            if here is None:
                if sid in before:
                    row["status"] = "left_out"
            elif kind == "persons" and is_real(theirs) and not is_real(local[kind][here]):
                pass        # the person behind a "?" we have
            elif is_real(theirs):
                row["status"] = "changed"
                row["changes"] = changes(kind, before.get(sid), local[kind][here], theirs, present)
                if not row["changes"]:
                    continue
            else:
                continue    # a "?" for somebody we know says nothing new
            rows.append(row)
        for sid, record in before.items():
            here = same[kind].get(sid)
            # Somebody held back now is a "?" with an id made from theirs, and so are their relations.
            if (here is not None and is_real(record) and sid not in incoming[kind]
                    and placeholder_stable_id(sid) not in incoming[kind]):
                rows.append({"id": sid, "local_id": here, "status": "gone", "changes": []})
    return out
