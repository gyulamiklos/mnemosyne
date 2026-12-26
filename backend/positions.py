"""The occupations and schools of a person: the one place that knows how several of them are kept.

Each is a row of `person_positions`: what, where or for whom, from, to. `persons.occupation` and
`persons.education` stay, and say the first of each kind, so whatever only wants the main one reads
the column as before. Nothing writes that column but this module.

Between programs and in every comparison the entries of one kind are one *value* of the person:

    None                                            none
    "miller"                                        one, of which nothing else is known
    [{"what": "miller", "place": "Exampleville", "date_from": "1920", "date_to": "1935"}, …]

The short forms are what a person had before there was a list, so an archive, a package or a hub
of then compares equal. They belong to the person and have no id of their own: they go where the
person goes, and nowhere else.

Imports nothing of the app, so the hub and scripts can use it.
"""

import re
import sqlite3
from datetime import datetime
from typing import Any, Callable, Iterable

TABLE = "person_positions"
KINDS = ("occupation", "education")
LISTS = {"occupation": "occupations", "education": "educations"}      # what an answer calls the whole list
PARTS = ("what", "place", "date_from", "date_to")
COLUMNS = ("person_id", "kind", *PARTS, "sort_order")
MOST, LONGEST = 50, 2000

Value = None | str | list[dict[str, str]]

_DATE = re.compile(r"(\d{4})(?:-(\d{2})(?:-(\d{2}))?)?")


# ── one value ─────────────────────────────────────────────────────────────────

def entries(value: Value) -> list[dict[str, str]]:
    if not value:
        return []
    return [{"what": value}] if isinstance(value, str) else [dict(e) for e in value]


def value_of(rows: Iterable[Any]) -> Value:
    """The value that says these entries. Each is a dict with some of `PARTS`."""
    out = [said for row in rows if (said := {
        p: text for p in PARTS if (text := row[p].strip() if isinstance(row.get(p), str) else row.get(p)) not in (None, "")})]
    return out[0]["what"] if len(out) == 1 and out[0].keys() == {"what"} else out or None


def agreed(listed: Value, text: str | None) -> Value:
    """The value of a person whose rows say one thing and whose column maybe another. Only an older version
    of the app makes them differ, and it knows the column alone: emptied there, for a person who went out
    without details too, everything is gone."""
    text = (text or "").strip()
    return with_main(listed, text) if text else None


def is_list(value: Any) -> bool:
    """Of a value of any field: whether it is a list of entries."""
    return isinstance(value, list) and all(isinstance(e, dict) and e.keys() <= set(PARTS) for e in value)


def main(value: Value) -> str | None:
    """What the column of the person says: the first entry, or the school if only that is known."""
    first = next(iter(entries(value)), {})
    return first.get("what") or first.get("place")


def with_main(value: Value, text: str | None) -> Value:
    """After somebody who knows of one occupation only has changed it: its place and years stay.
    Emptied, the first one goes."""
    first, *others = entries(value) or [{}]
    if not text or not text.strip():
        return value_of(others)
    if main(value) == text:
        return value
    return value_of([{**first, "what": text}, *others])


def each_text(value: Any, change: Callable[[str], str]) -> Any:
    if isinstance(value, list):
        return [{part: change(said) for part, said in e.items()} for e in value]
    return change(value) if isinstance(value, str) else value


def _covers(one: dict, other: dict) -> bool:
    return all(str(one.get(part, "")).casefold() == str(said).casefold() for part, said in other.items())


def joined(mine: Value, theirs: Value) -> Value:
    """Both lists, mine first. An entry the other list knows more about gives way to that one."""
    out = entries(mine)
    for new in entries(theirs):
        if any(_covers(old, new) for old in out):
            continue
        at = next((i for i, old in enumerate(out) if _covers(new, old)), None)
        if at is None:
            out.append(new)
        else:
            out[at] = new
    return value_of(out)


def adds_only(mine: Value, theirs: Value) -> bool:
    """Whether theirs says all that mine says, and more. Taking it over loses nothing."""
    return theirs is not None and theirs != mine and all(
        any(_covers(new, old) for new in entries(theirs)) for old in entries(mine))


def told(value: Value) -> str | None:
    """In one line, for a preview and for whoever looks for a name in it."""
    def years(e: dict) -> str:
        start, end = e.get("date_from", ""), e.get("date_to", "")
        return start if start == end else f"{start}–{end}"
    return "; ".join(", ".join(filter(None, (e.get("what"), e.get("place"), years(e)))) for e in entries(value)) or None


def clean(said: Any, limits: bool = True) -> Value:
    """What somebody sent, as it is kept. ValueError if no list of entries can be made of it."""
    if said is None or isinstance(said, str):
        return (said or "").strip() or None
    if not isinstance(said, list) or limits and len(said) > MOST:
        raise ValueError("Not a list of occupations or schools")
    out = []
    for e in said:
        if not isinstance(e, dict) or not e.keys() <= set(PARTS) or any(
                v is not None and not isinstance(v, str) for v in e.values()):
            raise ValueError("An occupation or a school has a what, a place, a date_from and a date_to")
        entry = {part: text for part in PARTS if (text := (e.get(part) or "").strip())}
        if limits and any(len(text) > LONGEST for text in entry.values()):
            raise ValueError(f"At most {LONGEST} characters")
        for part in ("date_from", "date_to"):
            if part in entry and not is_date(entry[part]):
                raise ValueError("Write the date as 1950, 1950-03 or 1950-03-04")
        if entry and not (entry.get("what") or entry.get("place")):
            raise ValueError("Say what it was, or where")
        out.append(entry)
    return value_of(out)


def is_date(text: str) -> bool:
    m = _DATE.fullmatch(text)
    if not m:
        return False
    try:
        datetime(int(m[1]), int(m[2] or 1), int(m[3] or 1))
    except ValueError:
        return False
    return True


# ── in a database ─────────────────────────────────────────────────────────────

def _columns(conn: sqlite3.Connection, table: str) -> set[str]:
    return {r[1] for r in conn.execute(f"PRAGMA table_info({table})")}


def read(conn: sqlite3.Connection) -> dict[int, dict[str, Value]]:
    """{person id: {kind: value}} of everybody. A database from before the list has only the columns."""
    rows: dict[int, dict[str, list[dict]]] = {}
    if _columns(conn, TABLE):
        for person, kind, *parts in conn.execute(
                f"SELECT person_id, kind, {', '.join(PARTS)} FROM {TABLE} ORDER BY sort_order, id").fetchall():
            rows.setdefault(person, {}).setdefault(kind, []).append(dict(zip(PARTS, parts)))
    there = _columns(conn, "persons")
    columns = ", ".join(k if k in there else f"NULL AS {k}" for k in KINDS)
    return {person: {kind: agreed(value_of(rows.get(person, {}).get(kind, ())), text)
                     for kind, text in zip(KINDS, texts)}
            for person, *texts in conn.execute(f"SELECT id, {columns} FROM persons").fetchall()}


def told_by(conn: sqlite3.Connection, persons: list[dict]) -> None:
    """Put the values into rows of `persons`, in place of what the columns say."""
    values = read(conn)
    for p in persons:
        p.update(values[p["id"]])


def write(conn: sqlite3.Connection, person_id: int, kind: str, value: Value) -> None:
    value = value_of(entries(value))
    conn.execute(f"DELETE FROM {TABLE} WHERE person_id = ? AND kind = ?", (person_id, kind))
    conn.executemany(f"INSERT INTO {TABLE} ({', '.join(COLUMNS)}) VALUES (?, ?, ?, ?, ?, ?, ?)", [
        (person_id, kind, *(e.get(p) for p in PARTS), number) for number, e in enumerate(entries(value))])
    conn.execute(f"UPDATE persons SET {kind} = ? WHERE id = ?", (main(value), person_id))


def settle(conn: sqlite3.Connection) -> None:
    """Make list and column say the same. Idempotent, and run at every start: it is the migration
    of what was one text, and takes over what an older version of the app has written since. That
    version also deletes people without their entries, which would leave with the next export."""
    if not _columns(conn, TABLE):
        return
    conn.execute(f"DELETE FROM {TABLE} WHERE person_id NOT IN (SELECT id FROM persons)")
    texts = {r[0]: dict(zip(KINDS, r[1:])) for r in conn.execute(f"SELECT id, {', '.join(KINDS)} FROM persons").fetchall()}
    listed = {(r[0], r[1]) for r in conn.execute(f"SELECT DISTINCT person_id, kind FROM {TABLE}")}
    for person, values in read(conn).items():
        for kind, value in values.items():
            if (value is not None) != ((person, kind) in listed) or value is not None and texts[person][kind] != main(value):
                write(conn, person, kind, value)


# ── of a `Person` of the ORM ──────────────────────────────────────────────────

def of(person: Any, kind: str) -> Value:
    return agreed(_rows(person, kind), getattr(person, kind))


def _rows(person: Any, kind: str) -> Value:
    return value_of({p: getattr(row, p) for p in PARTS} for row in person.positions if row.kind == kind)


def give(person: Any, kind: str, value: Value) -> None:
    from .database import PersonPosition
    if value != _rows(person, kind) or main(value) != getattr(person, kind):
        person.positions = [row for row in person.positions if row.kind != kind] + [
            PersonPosition(kind=kind, sort_order=number, **e) for number, e in enumerate(entries(value))]
        setattr(person, kind, main(value))
