"""Read a tree out of a project database, and write a chosen part of the differences into one.

What differs and what comes out of a choice is decided in `tree_compare.py`. Here the result is
written in one transaction, read again and compared with what it should be before the commit.

The documents of the three trees are in one folder in which a file is named by its content, as
the hub keeps them (`hub/live.py`): two trees never mean different things by one name.
"""

import hashlib
import json
import os
import sqlite3
import uuid
from collections import Counter
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from . import positions, tree_compare as c
from .tree_compare import KINDS, MARK_COLUMNS, MARK_OWNER, NOBODY, READ, TABLES, Item, Merged, Record, Refused, Tree


# The kinds whose rows have a number that a page or a text names them by.
NUMBERED = [kind for kind in KINDS if kind != "document_persons"]


def flushed(path: Path) -> None:
    """The file is on the disk before anybody relies on it. Not every system can do this for a folder."""
    with open(path, "rb+") as file:
        os.fsync(file.fileno())


def flushed_folder(folder: Path) -> None:
    try:
        number = os.open(folder, os.O_RDONLY)
    except OSError:
        return
    try:
        os.fsync(number)
    except OSError:
        pass
    finally:
        os.close(number)


class Files:
    """The texts of in-app documents, in a folder where a file is named by its content."""

    def __init__(self, folder: Path):
        self.folder = folder

    def read(self, name: str) -> str:
        try:
            return (self.folder / name).read_bytes().decode("utf-8", "replace")
        except FileNotFoundError:
            return ""       # as the app shows it

    def write(self, text: str, suffix: str) -> str:
        """The name it has now. A file nobody uses is removed by whoever looks after the folder."""
        content = text.encode("utf-8")
        name = hashlib.sha256(content).hexdigest() + suffix
        if not (self.folder / name).exists():
            part = self.folder / f"{uuid.uuid4().hex}.part"
            part.write_bytes(content)
            flushed(part)
            os.replace(part, self.folder / name)
            flushed_folder(self.folder)
        return name


@dataclass
class Outcome:
    applied: list[Item]
    refused: list[Refused]
    without: list[tuple[str, str]]      # see `Merged`


def read(conn: sqlite3.Connection, files: Files, base: Tree | None = None) -> Tree:
    """`base` is needed for every tree but the base itself: some rows are known by their number in it."""
    rows = {}
    for table in READ:
        cur = conn.execute(f"SELECT * FROM {table}")
        names = [d[0] for d in cur.description]
        rows[table] = [dict(zip(names, row)) for row in cur.fetchall()]
    return c.describe(rows, files.read, base)


def apply(conn: sqlite3.Connection, base: Tree, theirs: Tree, choices: dict[str, Any], files: Files) -> Outcome:
    """Take the chosen items into the tree of `conn`, all in one transaction or nothing.

    The comparison is made again on what is there now, so an item that was shown before somebody
    else changed the same thing is refused as outdated. For `choices` see `tree_compare.merge`.
    """
    if conn.in_transaction:
        raise RuntimeError("something is not committed yet")
    conn.execute("PRAGMA foreign_keys = ON")
    conn.execute("BEGIN IMMEDIATE")
    try:
        conn.execute("PRAGMA defer_foreign_keys = ON")
        live = read(conn, files, base)
        merged = c.merge(base, theirs, live, choices)
        if merged.applied:
            _Writer(conn, base, theirs, live, merged, files).write()
            if _content(read(conn, files, base).records) != _content(merged.records):
                raise RuntimeError("the tree is not what it should be after the change")
        conn.commit()
    except BaseException:
        conn.rollback()
        raise
    return Outcome(merged.applied, merged.refused, merged.without)


def _content(records: dict[str, dict[str, Record]]) -> dict:
    """A tree without the ids that are made from numbers or from the order of the rows."""
    return {kind: some if isinstance(TABLES[kind].known_by, str) else
            Counter(json.dumps(r, sort_keys=True) for r in some.values()) for kind, some in records.items()}


class _Writer:
    def __init__(self, conn: sqlite3.Connection, base: Tree, theirs: Tree, live: Tree, merged: Merged, files: Files):
        self.conn, self.files = conn, files
        self.base, self.theirs, self.live, self.records = base, theirs, live, merged.records
        self.numbers = {kind: dict(numbers) for kind, numbers in live.numbers.items()}
        self.gone = conn.execute("PRAGMA user_version").fetchone()[0]      # see hub/writing.py
        self.must = {kind: {r[1] for r in conn.execute(f"PRAGMA table_info({kind})") if r[3]} for kind in KINDS}

    def write(self) -> None:
        old, new = self.live.records, self.records
        gone = {k: [i for i in old[k] if i not in new[k]] for k in KINDS}
        came = {k: [i for i in new[k] if i not in old[k]] for k in KINDS}
        for kind in KINDS:
            self._number(kind, came[kind])
        for kind in reversed(KINDS):
            for name in gone[kind]:
                self._delete(kind, name)
        gone_numbers = [self.numbers[k][i] for k in NUMBERED for i in gone[k]]
        if gone_numbers and max(gone_numbers) > self.gone:
            self.conn.execute(f"PRAGMA user_version = {max(gone_numbers)}")
        for kind in KINDS:
            for name in came[kind]:
                self._insert(kind, name)
            for name, record in new[kind].items():
                if name in old[kind] and record != old[kind][name]:
                    self._update(kind, name, {f for f in record if record[f] != old[kind][name][f]})
        self._group_faces()
        self._owners({r["document"] for k in (gone, came) for i in k["document_persons"]
                      for r in [(old if k is gone else new)["document_persons"][i]]} | set(came["documents"]))

    def _number(self, kind: str, names: list[str]) -> None:
        """Numbers for new rows, higher than any there has been here, so that what a deleted row
        left behind does not mean them. What comes back gets its own number if it is free."""
        if kind == "document_persons" or not names:
            return
        used = {n for (n,) in self.conn.execute(f"SELECT id FROM {kind}")}
        highest = max(used | {n for n in self.base.numbers[kind].values() if n} | {self.gone})
        for name in names:
            number = self.base.numbers[kind].get(name)
            if number is None or number in used:
                highest += 1
                number = highest
            used.add(number)
            self.numbers[kind][name] = number

    # ── rows ──────────────────────────────────────────────────────────────────

    def _delete(self, kind: str, name: str) -> None:
        number = self.numbers[kind][name]
        for f in TABLES[kind].fields:
            if f.how == "marks":
                self.conn.execute(f"DELETE FROM {f.table} WHERE {MARK_OWNER[f.table]} = ?", (number,))
        if kind == "persons":
            self.conn.execute("UPDATE clusters SET person_id = NULL WHERE person_id = ?", (number,))
            self.conn.execute("DELETE FROM person_subclusters WHERE person_id = ?", (number,))
            self.conn.execute(f"DELETE FROM {positions.TABLE} WHERE person_id = ?", (number,))
        if kind == "documents":     # the transcript outlives its document
            self.conn.execute("UPDATE transcript_pages SET document_id = NULL WHERE document_id = ?", (number,))
        where, values = self._where(kind, name)
        self.conn.execute(f"DELETE FROM {kind} WHERE {where}", values)

    def _where(self, kind: str, name: str) -> tuple[str, tuple]:
        if kind == "document_persons":
            row = self.live.rows[kind][name]
            return "document_id = ? AND person_id = ?", (row["document_id"], row["person_id"])
        return "id = ?", (self.numbers[kind][name],)

    def _insert(self, kind: str, name: str) -> None:
        table, record, sent = TABLES[kind], self.records[kind][name], self.theirs.rows[kind][name]
        row = {c: v for c, v in sent.items() if c not in table.left_out}
        for f in table.fields:
            # Their row says it already, except where it speaks of numbers or lacks something.
            if f.how in ("ref", "body", "entries") or f.how == "value" and "](#" in str(record[f.name]):
                row |= self._columns(kind, name, f)
        if "id" in sent:
            row["id"] = self.numbers[kind][name]
        if kind == "faces":
            row["cluster_id"] = None        # see _group_faces
        if kind == "images" and record["duplicate_of"] is None and sent["duplicate_of"] is not None:
            row["scan_status"] = "pending"
        self.conn.execute(f"INSERT INTO {kind} ({', '.join(row)}) VALUES ({', '.join('?' * len(row))})",
                          list(row.values()))
        self._marks(kind, name, {f.name for f in table.fields})

    def _update(self, kind: str, name: str, changed: set[str]) -> None:
        table, row = TABLES[kind], {}
        for f in table.fields:
            if f.name in changed and f.how not in ("marks", "face"):
                row |= self._columns(kind, name, f)
        sent = self.theirs.rows[kind].get(name)
        if kind == "persons" and changed & {"name", "title", "last_name", "first_name", "middle_name"}:
            record = self.records[kind][name]
            row["name"] = self._numbered(record["name"] or next(iter(c.display_names(record)), "")) or None
        if kind == "images" and "duplicate_of" in changed and row["duplicate_of"] is None:
            row["scan_status"] = "pending"      # as the app does; it would be a duplicate of nothing
        if kind == "documents" and sent and self.records[kind][name]["is_text"] and changed & {"title", "body"}:
            row["filename"] = sent["filename"]      # made from the title
        if sent and sent.get("updated_at"):
            row["updated_at"] = sent["updated_at"]
        if row:
            where, values = self._where(kind, name)
            self.conn.execute(f"UPDATE {kind} SET {', '.join(f'{k} = ?' for k in row)} WHERE {where}",
                              [*row.values(), *values])
        self._marks(kind, name, changed)

    def _columns(self, kind: str, name: str, f: c.Field) -> dict[str, Any]:
        value = self.records[kind][name][f.name]
        if f.how == "entries":
            value = positions.main(value)
        if f.how == "date":
            return dict(zip(f.columns, c.date_columns(value)))
        if f.how == "file":
            return dict(zip(f.columns, (value["file"], value["name"], value["type"])))
        if f.how == "body":
            return {} if value is None else {f.columns[0]: self._body(name, value)}
        if f.how == "ref" and f.to != "document_types":
            value = None if value is None else self.numbers[f.to][value]
        elif f.how == "flag":
            value = int(value)
        elif f.how == "list":
            value = json.dumps(value) if value else None
        elif isinstance(value, str):
            value = self._numbered(value)
        if value is None and f.columns[0] in self.must[kind]:
            value = ""
        return {f.columns[0]: value}

    def _numbered(self, text: str) -> str:
        def number(kind: str):
            return lambda i: str(self.numbers[kind].get(i) or NOBODY)
        return c.relink(text, number("persons"), number("documents"))

    def _body(self, name: str, text: str) -> str:
        text = self._numbered(text)
        sent = self.theirs.rows["documents"][name]["stored_name"]
        return sent if self.files.read(sent) == text else self.files.write(text, Path(sent).suffix or ".md")

    def _marks(self, kind: str, name: str, changed: set[str]) -> None:
        """What a record has in tables of its own: the [n] of its texts, the entries of a person."""
        for f in TABLES[kind].fields:
            if f.how == "entries" and f.name in changed:
                positions.write(self.conn, self.numbers[kind][name], f.name,
                                positions.each_text(self.records[kind][name][f.name], self._numbered))
            if f.how != "marks" or f.name not in changed:
                continue
            owner, number = MARK_OWNER[f.table], self.numbers[kind][name]
            self.conn.execute(f"DELETE FROM {f.table} WHERE {owner} = ?", (number,))
            for mark in self.records[kind][name][f.name]:
                row = {column: mark[says] for column, says in MARK_COLUMNS.items()}
                row["source_id"] = self.numbers["sources"][mark["source"]] if mark["source"] else None
                row = {k: self._numbered(v) if isinstance(v, str) else v for k, v in row.items()}
                self.conn.execute(f"INSERT INTO {f.table} ({owner}, {', '.join(row)}) VALUES (?, ?, ?, ?, ?)",
                                  [number, *row.values()])

    # ── what follows from the rows ────────────────────────────────────────────

    def _group_faces(self) -> None:
        """Put each face whose person changed into a cluster of that person.

        A cluster that goes to one person as a whole keeps its faces together and gets the name,
        as when it is named in the app. Otherwise the faces move one by one.
        """
        old, new = self.live.records["faces"], self.records["faces"]
        name_of = {self.numbers["faces"][i]: i for i in new}
        groups: dict[int | None, list[str]] = {}
        for number, cluster in self.conn.execute("SELECT id, cluster_id FROM faces ORDER BY id"):
            groups.setdefault(cluster, []).append(name_of[number])
        clusters = {n: (label, person) for n, label, person in
                    self.conn.execute("SELECT id, label, person_id FROM clusters")}

        def number_of(face: str) -> int | None:
            person = new[face]["person"]
            return None if person is None else self.numbers["persons"][person]

        def by_hand(face: str) -> int:
            sent = self.theirs.rows["faces"].get(face)
            return sent["manually_assigned"] if sent else int(new[face]["person"] is not None)

        def cluster_for(person: int | None) -> int:
            """The person's cluster, or the one of faces nobody has sorted, made if there is none."""
            found = next((n for n, (label, whose) in clusters.items()
                          if (whose == person if person is not None else label == -1)), None)
            if found is None:
                label = -1 if person is None else max([label for label, _ in clusters.values()] + [-1]) + 1
                found = self.conn.execute("INSERT INTO clusters (label, person_id) VALUES (?, ?)",
                                          (label, person)).lastrowid
                clusters[found] = (label, person)
            return found

        moves: list[tuple[str, int | None]] = []
        for cluster, faces in groups.items():
            label, whose = clusters.get(cluster, (None, None))
            wanted = {number_of(f) for f in faces}
            if wanted == {whose} and cluster is not None:
                continue
            person = next(iter(wanted))
            if (len(wanted) == 1 and cluster is not None and label != -1
                    and (person is None or all(p != person for _, p in clusters.values()))):
                self.conn.execute("UPDATE clusters SET person_id = ? WHERE id = ?", (person, cluster))
                for face in faces:
                    self.conn.execute("UPDATE faces SET manually_assigned = ? WHERE id = ?",
                                      (by_hand(face), self.numbers["faces"][face]))
                clusters[cluster] = (label, person)
                continue
            moves += [(f, cluster) for f in faces if cluster is None or number_of(f) != whose]
        for face, _ in moves:
            person = number_of(face)
            if face in old and old[face]["person"] == new[face]["person"]:
                continue        # in no cluster, and it stays so
            self.conn.execute("UPDATE faces SET cluster_id = ?, manually_assigned = ? WHERE id = ?",
                              (cluster_for(person), by_hand(face), self.numbers["faces"][face]))
        for cluster in {*(cluster for _, cluster in moves), *self._clusters_of_deleted()} - {None}:
            self.conn.execute("DELETE FROM clusters WHERE id = ? AND label >= 0 AND NOT EXISTS "
                              "(SELECT 1 FROM faces WHERE cluster_id = clusters.id)", (cluster,))

    def _clusters_of_deleted(self) -> set[int | None]:
        return {self.live.rows["faces"][i]["cluster_id"] for i in self.live.records["faces"]
                if i not in self.records["faces"]}

    def _owners(self, documents: set[str]) -> None:
        """`documents.person_id` is one of the linked people, or nobody."""
        linked: dict[str, list[str]] = {}
        for r in self.records["document_persons"].values():
            linked.setdefault(r["document"], []).append(r["person"])
        person = {n: i for i, n in self.numbers["persons"].items()}
        for name in documents & set(self.records["documents"]):
            of = sorted(linked.get(name, ()), key=self.numbers["persons"].__getitem__)
            sent = self.theirs.rows["documents"].get(name)
            theirs = {n: i for i, n in self.theirs.numbers["persons"].items()}.get(sent["person_id"]) if sent else None
            (now,) = self.conn.execute("SELECT person_id FROM documents WHERE id = ?",
                                       (self.numbers["documents"][name],)).fetchone()
            owner = next((p for p in (theirs, person.get(now)) if p in of), of[0] if of else None)
            self.conn.execute("UPDATE documents SET person_id = ? WHERE id = ?",
                              (self.numbers["persons"][owner] if owner else None, self.numbers["documents"][name]))
