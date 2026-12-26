"""Everything that can differ between three versions of one tree, and a tree with a chosen part of it.

`base` is what somebody started from, `theirs` what they made of it, `live` what everybody sees
now. All three are copies of one database, so a row that was in `base` has the same number in
each of them. (A project and somebody else's package are not: that is `pull_compare.py`, which
decides by the same `verdict`.)

    describe    table rows → a `Tree`, in which records point at each other by their ids
    compare     three trees → `Item`s, one for each difference
    merge       live and the chosen items → the tree that comes out, and what was refused

Like `pull_compare.py` it knows nothing of files or databases; `tree_apply.py` reads and writes.

`TABLES` and `LEFT_OUT` name every column of the schema. One that is in neither fails
`tests/test_tree_compare.py`: what is not compared would be lost without a word.
"""

import hashlib
import json
import re
from dataclasses import dataclass, field, replace
from typing import Any, Callable, Iterable, Iterator

from . import positions      # imports nothing of the app

# How a reference holds its record when the other one goes:
REQUIRED = "required"    # it goes too
OPTIONAL = "optional"    # it stays and points at nothing
SOFT = "soft"            # the same, and a new record may arrive without it
NAMED = "named"          # nothing happens: a mention in a text, the key of a document type


@dataclass(frozen=True)
class Field:
    """`how` says what the value is made of:

    value    the column; an empty text is none. Mentions in it speak of ids, not numbers
    flag     true or false
    date     a date and its year, which are changed together
    name     the display name, None while it is only the name parts put together
    list     JSON
    ref      the id of a record of the kind `to`
    face     the person a face belongs to, by way of its cluster
    file     a document's file with its name and type
    body     the text of an in-app document, which is in its file
    marks    the [n] citations of the text `beside`, in the table `table`
    entries  the occupations or the schools of a person, one value as in `positions.py`
    """
    name: str
    how: str = "value"
    columns: tuple[str, ...] = ()
    to: str = ""
    hold: str = ""
    table: str = ""
    beside: str = ""


@dataclass(frozen=True)
class Table:
    fields: tuple[Field, ...]
    # What a record is known by: a column, or the fields it is made of.
    known_by: str | tuple[str, ...] = "stable_id"
    # Several may hang on the same owners, so a new one is known by its whole content.
    several: bool = False
    # Not compared, and copied with a new record: {column: why}.
    carried: dict[str, str] = field(default_factory=dict)
    # Neither: {column: why}.
    left_out: dict[str, str] = field(default_factory=dict)

    def __getitem__(self, name: str) -> Field:
        return next(f for f in self.fields if f.name == name)


def _values(names: str) -> tuple[Field, ...]:
    return tuple(Field(n, columns=(n,)) for n in names.split())


def _date(name: str, year: str) -> Field:
    return Field(name, "date", (name, year))


def _ref(name: str, column: str, to: str, hold: str) -> Field:
    return Field(name, "ref", (column,), to, hold)


def _marks(name: str, table: str, beside: str) -> Field:
    return Field(name, "marks", table=table, beside=beside)


_NUMBER = {"id": "the row's number in one database"}
_PRIVATE = {"is_private": "a tree with anything private in it is refused"}
_WHEN = {"created_at": "a record of when, which nobody edits"}
_CHANGED = {"updated_at": "follows the change it belongs to"}
_HERE = "where the file is on one computer"

TABLES: dict[str, Table] = {
    "persons": Table(
        (Field("name", "name", ("name",)),
         *_values("title last_name first_name middle_name nickname sex"),
         _date("birth_date", "birth_year"), *_values("birth_place"),
         _date("christening_date", "christening_year"), *_values("christening_place"),
         _date("death_date", "death_year"), *_values("death_place"),
         _date("burial_date", "burial_year"), *_values("burial_place"),
         Field("occupation", "entries", ("occupation",)), *_values("religion nationality cause_of_death"),
         Field("education", "entries", ("education",)), *_values("notes"),
         Field("hidden_auto_events", "list", ("hidden_auto_events",)),
         _ref("portrait", "thumbnail_face_id", "faces", SOFT),
         Field("is_placeholder", "flag", ("is_placeholder",))),
        left_out=_NUMBER | _PRIVATE),
    "relations": Table(
        (*_values("type"), _ref("person_a", "person_a_id", "persons", REQUIRED),
         _ref("person_b", "person_b_id", "persons", REQUIRED),
         *_values("marriage_year marriage_place divorce_year divorce_place")),
        left_out=_NUMBER | _PRIVATE),
    "images": Table(
        (*_values("exif_date given_date"), _ref("duplicate_of", "duplicate_of", "images", SOFT)),
        carried={"path": "names the file, and a picture itself is never edited",
                 "mtime": "of the file", "content_hash": "of the file", "phash": "of the file",
                 "meta_json": "size and camera, read from the file",
                 "scan_status": "how far the face scan is, set by the program"},
        left_out=_NUMBER | _PRIVATE | {
            "error_msg": "of the last scan on one computer",
            "scanned_at": "of the last scan on one computer", "source_path": _HERE, "root_id": _HERE,
            "rel_path": _HERE, "missing_since": _HERE}),
    "faces": Table(
        (_ref("image", "image_id", "images", REQUIRED), *_values("bbox_json"),
         Field("person", "face", ("cluster_id",), "persons", OPTIONAL), Field("dismissed", "flag", ("dismissed",))),
        known_by=("image", "bbox_json"),
        carried={"embedding": "computed from the picture", "det_score": "computed from the picture",
                 "manually_assigned": "set by the program when a face gets a name or loses it"},
        left_out=_NUMBER),
    "events": Table(
        (*_values("event_type title"), _date("date", "year"), *_values("place description"),
         _marks("description_sources", "event_description_citations", "description")),
        carried=_WHEN | _CHANGED, left_out=_NUMBER | _PRIVATE),
    "event_persons": Table(
        (_ref("event", "event_id", "events", REQUIRED), _ref("person", "person_id", "persons", REQUIRED),
         *_values("role"), Field("featured", "flag", ("featured",))),
        known_by=("event", "person"), left_out=_NUMBER),
    "event_images": Table(
        (_ref("event", "event_id", "events", REQUIRED), _ref("image", "image_id", "images", REQUIRED)),
        known_by=("event", "image"), left_out=_NUMBER),
    "document_types": Table(_values("label sort_order"), known_by="key", left_out=_NUMBER),
    "documents": Table(
        (*_values("title"), Field("doc_type", "ref", ("doc_type",), "document_types", NAMED),
         _date("date", "year"), *_values("description"),
         _marks("description_sources", "document_description_citations", "description"),
         Field("file", "file", ("stored_name", "filename", "mime_type")),
         Field("is_text", "flag", ("is_text",)), Field("body", "body", ("stored_name",)),
         _marks("body_sources", "document_citations", "body")),
        carried=_WHEN,
        left_out=_NUMBER | _PRIVATE | {"person_id": "one of document_persons, kept in step with them"}),
    "document_files": Table(
        (_ref("document", "document_id", "documents", REQUIRED),
         *_values("stored_name filename mime_type sort_order")),
        known_by=("document", "stored_name"), left_out=_NUMBER),
    "document_persons": Table(
        (_ref("document", "document_id", "documents", REQUIRED), _ref("person", "person_id", "persons", REQUIRED),
         *_values("role")),
        known_by=("document", "person")),
    "document_images": Table(
        (_ref("document", "document_id", "documents", REQUIRED), _ref("image", "image_id", "images", REQUIRED),
         *_values("sort_order caption")),
        known_by=("document", "image"), left_out=_NUMBER),
    "document_notes": Table(
        (_ref("document", "document_id", "documents", REQUIRED), *_values("title content sort_order"),
         _marks("content_sources", "document_note_citations", "content")),
        known_by=("document",), several=True, carried=_WHEN | _CHANGED, left_out=_NUMBER),
    "person_notes": Table(
        (_ref("person", "person_id", "persons", REQUIRED), *_values("title content sort_order"),
         _marks("content_sources", "note_citations", "content")),
        carried=_WHEN | _CHANGED, left_out=_NUMBER | _PRIVATE),
    "sources": Table(
        (*_values("title source_type author year publisher location url description"),
         _ref("document", "document_id", "documents", OPTIONAL), _ref("event", "event_id", "events", OPTIONAL)),
        carried=_WHEN, left_out=_NUMBER),
    "citations": Table(
        (_ref("source", "source_id", "sources", REQUIRED), _ref("person", "person_id", "persons", REQUIRED),
         _ref("relation", "relation_id", "relations", REQUIRED), *_values("fact detail notes")),
        known_by=("source", "person"), several=True, left_out=_NUMBER),
}
KINDS = tuple(TABLES)

# The tables of the `marks` fields, all alike but for the column that names the owner.
MARKS = {f.table: (kind, f.name) for kind, table in TABLES.items() for f in table.fields if f.how == "marks"}
MARK_OWNER = {"note_citations": "note_id", "document_note_citations": "note_id",
              "document_citations": "document_id", "document_description_citations": "document_id",
              "event_description_citations": "event_id"}
MARK_COLUMNS = {"marker": "marker", "source_id": "source", "detail": "detail", "custom_label": "label"}

# Tables that are not compared, and columns of `clusters`, which is compared through `faces`.
_WORKING = "working state of one computer, in no export and not on the hub"
LEFT_OUT: dict[str, str | dict[str, str]] = {
    "clusters": {"id": "the row's number in one database", "label": "a number the face scan gives a group",
                 "is_private": "a tree with anything private in it is refused"},
    "person_subclusters": "computed from the faces of a person",
    "library_roots": _HERE,
    "chat_threads": _WORKING, "chat_messages": _WORKING, "chat_tool_calls": _WORKING,
    "transcript_batches": _WORKING, "transcript_pages": _WORKING, "transcript_questions": _WORKING,
    "share_profiles": _WORKING, "share_decisions": _WORKING,
    "hub_publications": _WORKING, "hub_submissions": _WORKING,
    "hub_pulls": _WORKING, "hub_links": _WORKING,
    "schema_version": "both databases are brought to this version before",
}
READ = (*KINDS, "clusters", *MARKS, positions.TABLE)

Record = dict[str, Any]
Key = tuple[str, str]       # kind and id


@dataclass
class Tree:
    records: dict[str, dict[str, Record]]
    numbers: dict[str, dict[str, int | None]]     # document_persons has none
    rows: dict[str, dict[str, dict]]


class PrivateRecord(ValueError):
    """A tree to be compared has something private in it."""


class NotOneTree(ValueError):
    """These are not copies of one database, or a row points at nothing."""


def verdict(before: Any, mine: Any, theirs: Any) -> bool | None:
    """None when there is nothing to offer, otherwise whether it was changed on both sides.

    Without a common past `before` is None: a gap here is an offer, two values are a conflict.
    """
    if mine == theirs or theirs == before:
        return None
    return mine != before


# ── a tree ────────────────────────────────────────────────────────────────────

LINK = re.compile(r"\]\(#(pid|people|doc)-([\w,-]+)\)")
NOBODY = "0"        # what a mention points at when its target is gone; no row has this number


def relink(text: str, person: Callable[[str], str], document: Callable[[str], str]) -> str:
    def target(m: re.Match) -> str:
        find = document if m[1] == "doc" else person
        return f"](#{m[1]}-{','.join(find(i) for i in m[2].split(',') if i)})"
    return LINK.sub(target, text)


def display_names(record: Record) -> list[str]:
    """How the app puts the name parts together: when they are changed, and when somebody is new."""
    parts = [(record.get(k) or "").strip() for k in ("title", "last_name", "first_name", "middle_name")]
    return [name for some in (parts, parts[:3]) if (name := " ".join(p for p in some if p))]


def _year_of(date: str | None) -> int | None:
    return int(date[:4]) if date and date[:4].isdecimal() and len(date) >= 4 else None


def date_columns(value: Any) -> tuple[str | None, int | None]:
    return (value["date"], value["year"]) if isinstance(value, dict) else (value, _year_of(value))


def _date_value(date: str | None, year: int | None) -> Any:
    if not date:
        return None if year is None else str(year)
    return date if year is None or year == _year_of(date) else {"date": date, "year": year}


def describe(rows: dict[str, list[dict]], read_text: Callable[[str], str], base: Tree | None = None) -> Tree:
    """A tree out of the rows of the tables `READ`. `read_text` gives the text of a stored file."""
    for name in READ:
        if any(row.get("is_private") for row in rows[name]):
            raise PrivateRecord(f"something in {name} is private")
    tree = Tree({k: {} for k in KINDS}, {k: {} for k in KINDS}, {k: {} for k in KINDS})
    known: dict[str, dict[int, str]] = {k: {} for k in KINDS}     # number → id

    def enter(kind: str, name: str, row: dict) -> None:
        tree.numbers[kind][name], tree.rows[kind][name] = row.get("id"), row
        known[kind][row.get("id")] = name

    for kind, table in TABLES.items():
        if isinstance(table.known_by, str):
            for row in rows[kind]:
                if not (name := row[table.known_by]) or name in tree.rows[kind]:
                    raise NotOneTree(f"{kind}: a record without an id of its own")
                enter(kind, name, row)
    if base:
        _check_same_origin(base, tree)

    # A mention outlives its target. The number it leaves behind still means who it was.
    before = {k: {n: i for i, n in base.numbers[k].items()} if base else {} for k in ("persons", "documents")}

    def mentioned(kind: str) -> Callable[[str], str]:
        def find(number: str) -> str:
            n = int(number) if number.isdecimal() else -1
            return known[kind].get(n) or before[kind].get(n) or NOBODY
        return find

    def said(value: Any) -> Any:
        if isinstance(value, str) and "](#" in value:
            return relink(value, mentioned("persons"), mentioned("documents"))
        return None if value == "" else positions.each_text(value, said) if positions.is_list(value) else value

    def pointed(kind: str, column: str, number: int | None, hold: str) -> str | None:
        name = known[kind].get(number) if number is not None else None
        if name is None and number is not None and hold == REQUIRED:
            raise NotOneTree(f"{column} points at nothing")
        return name

    owner = {c["id"]: c["person_id"] for c in rows["clusters"]}
    marks: dict[tuple[str, int], list[dict]] = {}
    for name, column in MARK_OWNER.items():
        for row in rows[name]:
            marks.setdefault((name, row[column]), []).append(
                {says: known["sources"].get(row[c]) if c == "source_id" else said(row[c])
                 for c, says in MARK_COLUMNS.items()})

    listed: dict[tuple[int, str], list[dict]] = {}
    for row in sorted(rows.get(positions.TABLE, ()), key=lambda r: (r["sort_order"], r["id"])):
        listed.setdefault((row["person_id"], row["kind"]), []).append(row)

    def value(f: Field, row: dict) -> Any:
        first = row.get(f.columns[0]) if f.columns else None
        if f.how == "entries":
            return said(positions.agreed(positions.value_of(listed.get((row["id"], f.name), ())), first))
        if f.how == "value":
            return said(first)
        if f.how == "flag":
            return bool(first)
        if f.how == "date":
            return _date_value(first, row[f.columns[1]])
        if f.how == "name":
            return None if first in display_names(row) else said(first)
        if f.how == "list":
            return json.loads(first) or None if first else None
        if f.how == "ref":
            return (first or None) if f.to == "document_types" else pointed(f.to, f.columns[0], first, f.hold)
        if f.how == "face":
            return pointed("persons", "clusters.person_id", owner.get(first), f.hold)
        if f.how == "file":
            return None if row["is_text"] else {"file": first, "name": row["filename"], "type": row["mime_type"]}
        if f.how == "body":
            return said(read_text(first)) if row["is_text"] else None
        return sorted(marks.get((f.table, row["id"]), []), key=_text)

    # Faces before persons, whose portrait is one; what has an id of its own is known already.
    for kind in sorted(KINDS, key=lambda k: isinstance(TABLES[k].known_by, str)):
        table = TABLES[kind]
        # A row of the base is known by its number, whatever was changed in it since.
        numbered = {n: i for i, n in base.numbers[kind].items() if n} if base else {}
        every = rows[kind]
        if kind == "document_persons":
            linked = {(r["document_id"], r["person_id"]) for r in every}
            every = every + [{"document_id": d["id"], "person_id": d["person_id"], "role": None}
                             for d in rows["documents"]
                             if d["person_id"] is not None and (d["id"], d["person_id"]) not in linked]
        for row in sorted(every, key=lambda r: (r.get("id") not in numbered, r.get("id") or 0)):
            record = {f.name: value(f, row) for f in table.fields}
            if isinstance(table.known_by, str):
                tree.records[kind][row[table.known_by]] = record
                continue
            own = [record[k] for k in table.known_by]
            name = numbered.get(row.get("id"))
            if name is None or [base.records[kind][name][k] for k in table.known_by] != own:
                first = name = "/".join(own + ([_digest(record)] if table.several else []))
                again = 1
                while name in tree.records[kind]:
                    again += 1
                    name = f"{first}#{again}"
            enter(kind, name, row)
            tree.records[kind][name] = record
    return tree


def _check_same_origin(base: Tree, tree: Tree) -> None:
    """Rows without an id of their own are told apart by their number. A record that was brought
    back can have a new one, so a few may differ."""
    both = [(base.numbers[k][i], n) for k in ("persons", "documents", "sources")
            for i, n in tree.numbers[k].items() if i in base.numbers[k]]
    if sum(a != b for a, b in both) * 2 > len(both):
        raise NotOneTree("these are not copies of one database")


def _text(value: Any) -> str:
    return json.dumps(value, sort_keys=True, ensure_ascii=True)


def _digest(*value: Any) -> str:
    return hashlib.sha256(_text(value).encode()).hexdigest()[:20]


def references(kind: str, record: Record, only: str | None = None) -> Iterator[tuple[str, str, Key]]:
    """(field, how it holds, the record pointed at) of everything `record` points at."""
    for f in TABLES[kind].fields:
        said = record[f.name]
        if said is None or only not in (None, f.name):
            continue
        if f.to:
            yield f.name, f.hold, (f.to, said)
        elif f.how == "marks":
            for mark in said:
                if mark["source"]:
                    yield f.name, OPTIONAL, ("sources", mark["source"])
        elif "](#" in (text := said if isinstance(said, str) else _text(said) if f.how == "entries" else ""):
            for m in LINK.finditer(text):
                for target in m[2].split(","):
                    if target != NOBODY:
                        yield f.name, NAMED, ("documents" if m[1] == "doc" else "persons", target)


def emptied(kind: str, record: Record, gone: Callable[[Key], bool]) -> Record:
    """The record after what it may lose is gone. The app drops a citation with its source."""
    out = record
    for f in TABLES[kind].fields:
        said = record[f.name]
        if f.hold in (OPTIONAL, SOFT) and said is not None and gone((f.to, said)):
            out = {**out, f.name: None}
        elif f.how == "marks" and any(m["source"] and gone(("sources", m["source"])) for m in said):
            out = {**out, f.name: [m for m in said if not (m["source"] and gone(("sources", m["source"])))]}
    return out


# ── the comparison ────────────────────────────────────────────────────────────

NEW, CHANGED, DELETED, RESTORED = "new", "changed", "deleted", "restored"


@dataclass(frozen=True)
class Item:
    """One difference.

    `restored` is a record that was deleted in live, and is changed or needed in theirs. It is
    always a conflict.
    """
    id: str                 # made of what it says, so that an outdated one is not recognised
    kind: str
    record: str
    action: str
    field: str | None       # only of `changed`
    base: Any
    old: Any                # in live: the value, or the record that goes
    new: Any                # in theirs: the value, or the record that comes
    conflict: bool
    # What goes with it. Of `restored`: what comes back with it, or points at it again.
    along: tuple[Key, ...] = ()
    needs: tuple[str, ...] = ()     # items without which this one cannot be taken

    @property
    def key(self) -> Key:
        return self.kind, self.record


def _hanging(tree: Tree) -> dict[Key, list[tuple[Key, str, str]]]:
    """{record: [(who points at it, with which field, how it holds)]}"""
    out: dict[Key, list[tuple[Key, str, str]]] = {}
    for kind, records in tree.records.items():
        for name, record in records.items():
            for f, hold, target in references(kind, record):
                out.setdefault(target, []).append(((kind, name), f, hold))
    return out


def compare(base: Tree, theirs: Tree, live: Tree) -> list[Item]:
    # Somebody who is in neither tree is nobody in both. One text may still hold the old number.
    def there(of: str) -> Callable[[str], str]:
        return lambda i: i if i in theirs.records[of] or i in live.records[of] else NOBODY

    B, T, L = ({kind: {name: _relinked(record, there) for name, record in some.items()}
                for kind, some in tree.records.items()} for tree in (base, theirs, live))

    def has(tree: dict, key: Key) -> bool:
        return key[1] in tree[key[0]]

    gone = {(k, i) for k in KINDS for i in B[k] if i not in T[k]}
    found: dict[tuple[str, str, str | None], Item] = {}

    def add(kind: str, name: str, action: str, f: str | None, was: Any, old: Any, new: Any,
            conflict: bool, along: Iterable[Key] = ()) -> Item:
        along = tuple(along)
        item = Item(_digest(kind, name, action, f, was, old, new, along), kind, name, action, f,
                    was, old, new, conflict, along)
        found[kind, name, f] = item
        return item

    # What they changed or added. What an emptied reference pointed at has an item of its own.
    for kind in KINDS:
        for name, record in T[kind].items():
            before, mine = B[kind].get(name), L[kind].get(name)
            if mine is None:
                if before is None:
                    add(kind, name, NEW, None, None, None, record, False)
                elif emptied(kind, before, gone.__contains__) != record:
                    add(kind, name, RESTORED, None, before, None, record, True)
                continue
            before_now = emptied(kind, before, gone.__contains__) if before else {}
            mine_now = emptied(kind, mine, gone.__contains__)
            for f, new in record.items():
                conflict = verdict(before_now.get(f), mine_now[f], new)
                if conflict is not None:
                    add(kind, name, CHANGED, f, before and before[f], mine[f], new, conflict)

    # Records they point at that are deleted here.
    wanted: dict[tuple[str, str, str | None], set[Key]] = {}
    todo = list(found.items())
    while todo:
        where, item = todo.pop()
        new = item.new if item.field is None else {**T[item.kind][item.record], item.field: item.new}
        mine = L[item.kind].get(item.record)
        # A mention that was there before may point at somebody who is gone.
        had = ({t for _, _, t in references(item.kind, mine, item.field)} if mine else
               {t for _, hold, t in references(item.kind, item.base, None) if hold == NAMED} if item.base else set())
        wanted[where] = {t for _, hold, t in references(item.kind, new, item.field)
                         if (hold != SOFT or item.action == CHANGED) and t not in had and has(T, t) and not has(L, t)}
        for kind, name in wanted[where]:
            if (kind, name, None) not in found:
                todo.append(((kind, name, None), add(kind, name, RESTORED, None, B[kind][name], None,
                                                     T[kind][name], True)))

    # What comes back with a restored record: what was deleted with it and they left as it was.
    in_theirs = _hanging(theirs)
    for where, item in list(found.items()):
        if item.action == RESTORED:
            back = [k for k in _closure(item.key, in_theirs, lambda k: has(B, k) and not has(L, k))
                    if (*k, None) not in found]
            again = {who for k in (item.key, *back) for who, _, _ in in_theirs.get(k, ())
                     if has(L, who) and _lost(who, base, theirs, live)}
            add(item.kind, item.record, RESTORED, None, item.base, None, item.new, True, sorted({*back, *again}))

    # What they deleted. A record that hangs on another deleted one goes with it.
    here, once = _hanging(live), _hanging(base)
    for kind, name in sorted(gone, key=lambda k: (KINDS.index(k[0]), k[1])):
        if name not in L[kind] or any(hold == REQUIRED and t in gone and has(L, t)
                                      for _, hold, t in references(kind, L[kind][name])):
            continue
        moved: set[tuple[str, str, str | None]] = set()

        def goes(key: Key, f: str) -> bool:
            if (*key, f) in found:      # they made it point somewhere else first
                moved.add((*key, f))
                return False
            return True

        along = _closure((kind, name), here, lambda k: has(L, k), goes)
        all_of_it = {(kind, name), *along}
        conflict = any(not has(B, k) or B[k[0]][k[1]] != L[k[0]][k[1]] for k in all_of_it) or any(
            who not in all_of_it and (who, f, hold) not in once.get(k, ())
            for k in all_of_it for who, f, hold in here.get(k, ()))
        add(kind, name, DELETED, None, B[kind][name], L[kind][name], None, conflict, along)
        wanted[kind, name, None] = moved

    return _with_needs(found, wanted)


def _lost(key: Key, base: Tree, theirs: Tree, live: Tree) -> list[str]:
    """Fields that were emptied in live because their target was deleted, and by nothing else."""
    kind, name = key
    if name not in base.records[kind]:
        return []
    before, there, mine = (tree.records[kind][name] for tree in (base, theirs, live))
    left = emptied(kind, before, lambda k: k[1] not in live.records[k[0]])
    return [f for f in before if left[f] != before[f] and mine[f] == left[f] and there[f] == before[f]]


def _closure(start: Key, hanging: dict, counts: Callable[[Key], bool],
             goes: Callable[[Key, str], bool] = lambda key, f: True) -> list[Key]:
    """Everything that cannot be without `start`, directly or not."""
    out, todo = [], [start]
    while todo:
        for who, f, hold in hanging.get(todo.pop(), ()):
            if hold == REQUIRED and who != start and who not in out and counts(who) and goes(who, f):
                out.append(who)
                todo.append(who)
    return sorted(out)


def _with_needs(found: dict, wanted: dict) -> list[Item]:
    needs = {where: {found[w if len(w) == 3 else (*w, None)].id for w in wanted.get(where, ())} for where in found}

    def together(a: tuple, b: tuple) -> None:
        if a in found and b in found:
            needs[a].add(found[b].id)
            needs[b].add(found[a].id)

    for kind, name, f in found:
        if f and (text := TABLES[kind][f].beside):
            together((kind, name, f), (kind, name, text))       # the [n] are in the text
        if (kind, f) == ("documents", "file") and (new := found[kind, name, f].new):
            # A further page that became the first one. Taking half of it shows it twice, or loses it.
            together((kind, name, f), ("document_files", f"{name}/{new['file']}", None))
    return [replace(item, needs=tuple(sorted(needs[where] - {item.id}))) for where, item in found.items()]


# ── a chosen part of it ───────────────────────────────────────────────────────

TAKE, THEIRS, MINE = "take", "theirs", "mine"
# Why an item that was chosen is not taken.
OUTDATED = "outdated"           # the tree has changed since the item was shown
UNDECIDED = "undecided"         # a conflict taken without saying with which value
NEEDS = "needs"                 # another item it depends on is not taken
LOOP = "loop"                   # somebody would be their own ancestor
WITH_SELF = "with_self"         # a relation of somebody with themselves
TWICE = "twice"                 # the same relation is there already
THIRD_PARENT = "third_parent"
PLACEHOLDER = "placeholder"     # it would say something about a person who is held back


@dataclass(frozen=True)
class Refused:
    id: str
    reason: str
    because: tuple[str, ...] = ()       # items, for `needs`


@dataclass
class Merged:
    records: dict[str, dict[str, Record]]
    applied: list[Item]
    refused: list[Refused]
    # (item, field) of new records that came without a portrait or original that was not taken.
    without: list[tuple[str, str]]


def merge(base: Tree, theirs: Tree, live: Tree, choices: dict[str, Any]) -> Merged:
    """`choices` is `{item id: choice}`; an item that is not in it is left alone.

    TAKE        their value, if nobody else changed it
    THEIRS      their value, also in a conflict
    MINE        live stays as it is
    {"value": x}  another value, for a field that is a plain value or a date
    """
    items = compare(base, theirs, live)
    known = {item.id for item in items}
    refused = {i: Refused(i, OUTDATED) for i in choices if i not in known}
    taken: dict[str, Item] = {}
    for item in items:
        choice = choices.get(item.id, MINE)
        if isinstance(choice, dict):
            taken[item.id] = replace(item, new=_own_value(item, choice["value"]))
        elif choice == THEIRS or choice == TAKE and not item.conflict:
            taken[item.id] = item
        elif choice == TAKE:
            refused[item.id] = Refused(item.id, UNDECIDED)
        elif choice != MINE:
            raise ValueError(f"not a choice: {choice!r}")

    while True:
        records, without = _build(base, theirs, live, taken)
        bad = {i: Refused(i, NEEDS, missing) for i, item in taken.items()
               if (missing := tuple(n for n in item.needs if n not in taken))}
        bad = bad or {i: Refused(i, reason) for i, reason in _impossible(records, taken).items()}
        if not bad:
            break
        refused |= bad
        for i in bad:
            del taken[i]
    for kind, some in records.items():
        for name, record in some.items():
            for f, hold, (to, target) in references(kind, record):
                if hold != NAMED and target not in records[to]:
                    raise RuntimeError(f"{kind}.{f} of {name} would point at nothing")
    return Merged(records, list(taken.values()), list(refused.values()), without)


def _own_value(item: Item, value: Any) -> Any:
    how = TABLES[item.kind][item.field].how if item.field else None
    like = {type(v) for v in (item.base, item.old, item.new) if v is not None and not isinstance(v, dict)}
    if how not in ("value", "date", "body", "entries") or list in like or value is not None and type(value) not in like:
        raise ValueError(f"{item.kind}.{item.field or item.action} cannot be {value!r}")
    if how == "entries":
        return positions.clean(value)
    return None if value == "" else value


def _build(base: Tree, theirs: Tree, live: Tree, taken: dict[str, Item]) -> tuple[dict, list]:
    out = {kind: dict(records) for kind, records in live.records.items()}
    came: dict[Key, str] = {}
    for item in taken.values():
        if item.action in (NEW, RESTORED):
            out[item.kind][item.record] = item.new
            came[item.key] = item.id
        elif item.action == CHANGED:
            out[item.kind][item.record] = {**out[item.kind][item.record], item.field: item.new}

    # What comes back with others, once everything it cannot be without is there.
    along = {k for item in taken.values() if item.action == RESTORED for k in item.along}
    back = {k for k in along if k[1] not in live.records[k[0]]}
    while ready := [k for k in sorted(back) if all(
            to[1] in out[to[0]] for _, hold, to in references(k[0], theirs.records[k[0]][k[1]]) if hold == REQUIRED)]:
        for kind, name in ready:
            out[kind][name] = theirs.records[kind][name]
            came[kind, name] = ""
        back -= set(ready)
    for kind, name in along:
        if name in live.records[kind]:
            there = emptied(kind, theirs.records[kind][name], lambda k: k[1] not in out[k[0]])
            out[kind][name] = {**out[kind][name], **{
                f: there[f] for f in _lost((kind, name), base, theirs, live)
                if out[kind][name][f] == live.records[kind][name][f]}}

    hanging = _hanging(Tree(out, {}, {}))
    away = {k for item in taken.values() if item.action == DELETED
            for k in (item.key, *_closure(item.key, hanging, lambda k: True))}
    for kind, name in away:
        out[kind].pop(name, None)

    without = []
    for kind, records in out.items():
        for name, record in records.items():
            now = record
            if (kind, name) in came:
                now = emptied(kind, record, lambda k: k[1] not in out[k[0]])
                if came[kind, name]:
                    without += [(came[kind, name], f) for f in now if now[f] != record[f]]
            elif away:
                now = emptied(kind, record, away.__contains__)
            records[name] = now
    for kind, name in {i.key for i in taken.values()} | set(came):
        if name in out[kind]:
            out[kind][name] = _settled(kind, out[kind][name], live, out, name)
    return out, without


def _relinked(record: Record, there: Callable[[str], Callable[[str], str]]) -> Record:
    def text(v: str) -> str:
        return relink(v, there("persons"), there("documents")) if "](#" in v else v
    return {f: positions.each_text(v, text) if isinstance(v, str) or positions.is_list(v) else v
            for f, v in record.items()}


def _settled(kind: str, record: Record, live: Tree, out: dict, name: str) -> Record:
    """Mentions of people who are neither here nor coming point at nobody, and a display name
    fits its parts."""
    def there(of: str) -> Callable[[str], str]:
        return lambda i: i if i in out[of] or i in live.records[of] else NOBODY

    record = _relinked(record, there)
    if kind == "persons":
        composed = display_names(record)
        if record["name"] in composed:
            record["name"] = None
        elif record["name"] is None and not composed and name in live.records[kind]:
            # The app keeps the old display name when all parts are emptied.
            record["name"] = next(iter(display_names(live.records[kind][name])), None)
    return record


def _impossible(records: dict, taken: dict[str, Item]) -> dict[str, str]:
    """{item: why the tree cannot be like this}. What was wrong in live before is not blamed on anybody."""
    blame: dict[Key, list[str]] = {}
    for item in taken.values():
        for key in (item.key, *(item.along if item.action == RESTORED else ())):
            blame.setdefault(key, []).append(item.id)
    bad: dict[str, str] = {}

    def refuse(keys: Iterable[Key], reason: str, fields: set[str] | None = None) -> None:
        for key in keys:
            for i in blame.get(key, ()):
                if fields is None or taken[i].field is None or taken[i].field in fields:
                    bad.setdefault(i, reason)

    ends = {"type", "person_a", "person_b"}
    children: dict[str, set[str]] = {}
    parents: dict[str, list[Key]] = {}
    pairs: dict[tuple, list[Key]] = {}
    for name, r in records["relations"].items():
        key, a, b = ("relations", name), r["person_a"], r["person_b"]
        if a == b:
            refuse([key], WITH_SELF, ends)
        if r["type"] == "parent":
            children.setdefault(a, set()).add(b)
            parents.setdefault(b, []).append(key)
        pairs.setdefault((r["type"], *((a, b) if r["type"] == "parent" else sorted((a, b)))), []).append(key)
    for same in pairs.values():
        if len(same) > 1:
            # Of several new ones the first may stay, unless one was there already.
            fresh = [k for k in same if k in blame]
            refuse(fresh if len(fresh) < len(same) else fresh[1:], TWICE, ends)
    for of_child in parents.values():
        if len(of_child) > 2:
            refuse(of_child, THIRD_PARENT, ends)
    for (kind, name) in list(blame):
        r = records[kind].get(name) if kind == "relations" else None
        if r and r["type"] == "parent" and _reaches(children, r["person_b"], r["person_a"]):
            refuse([(kind, name)], LOOP, ends)

    hidden = {name for name, r in records["persons"].items() if r["is_placeholder"]}
    if hidden:
        for name in hidden:
            if any(v not in (None, False) for f, v in records["persons"][name].items() if f != "is_placeholder"):
                refuse([("persons", name)], PLACEHOLDER)
        for kind, some in records.items():
            for name, record in some.items():
                about = [to for _, hold, to in references(kind, record)
                         if hold != NAMED and to[0] == "persons" and to[1] in hidden]
                if about and (kind != "relations" or any(
                        v is not None for f, v in record.items() if f not in ends)):
                    refuse([(kind, name), *about], PLACEHOLDER)
    return bad


def _reaches(children: dict[str, set[str]], start: str, end: str) -> bool:
    seen, todo = set(), [start]
    while todo:
        cur = todo.pop()
        if cur == end:
            return True
        if cur not in seen:
            seen.add(cur)
            todo.extend(children.get(cur, ()))
    return False


# ── for the check of the schema ───────────────────────────────────────────────

def accounted_for() -> dict[str, dict[str, str] | str]:
    """`{table: {column: what is done with it}}`, or the reason a whole table is left out."""
    out: dict[str, dict[str, str] | str] = {}
    for kind, table in TABLES.items():
        out[kind] = {c: f"compared as {f.name}" for f in table.fields for c in f.columns}
        if isinstance(table.known_by, str):
            out[kind][table.known_by] = "compared as the id"
        out[kind] |= table.carried | table.left_out
    for name, owner in MARK_OWNER.items():
        out[name] = {owner: "compared as the owner", "id": _NUMBER["id"]} | {
            c: f"compared as {says}" for c, says in MARK_COLUMNS.items()}
    out[positions.TABLE] = {"id": _NUMBER["id"]} | {c: "compared as persons.occupation or persons.education" for c in positions.COLUMNS}
    for name, reason in LEFT_OUT.items():
        out[name] = reason if isinstance(reason, str) else {"person_id": "compared as faces.person"} | reason
    return out
