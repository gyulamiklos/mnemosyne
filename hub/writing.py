"""One change of a tree: a transaction around whatever a handler does, checked before it counts.

The desktop app's handlers commit by themselves, some of them twice. Here each commit only ends
a savepoint, so a request changes the tree completely or not at all.
"""

import sqlite3
from contextlib import contextmanager
from typing import Iterator

from sqlalchemy import event, inspect
from sqlalchemy.orm import Session

from backend.database import configure_engine
from backend.tree_apply import NUMBERED

from . import live
from .package_format import PackageError
from .submissions import Refused


@contextmanager
def transaction(project: live.HubProject) -> Iterator[Session]:
    """`live.changing` must be held. Afterwards `info["changed"]` says whether anything was written."""
    engine = live.make_engine(project.folder / live.DB_NAME, _configure)
    try:
        with engine.connect() as connection, connection.begin():
            raw = connection.connection.driver_connection
            before, numbers = _impossible_relations(raw), _Numbers(raw)
            with Session(connection, autoflush=False, join_transaction_mode="create_savepoint",
                         info={"project": project}) as db:
                event.listen(db, "before_flush", _check_values)
                event.listen(db, "before_flush", numbers.give)
                yield db
            db.info["changed"] = raw.total_changes > 0
            if db.info["changed"]:
                _check(raw, before)
                numbers.remember()
    finally:
        engine.dispose()
    if db.info["changed"]:
        live.forget_deleted(project.folder / live.DB_NAME)


def _configure(engine) -> None:
    configure_engine(engine)

    # Python's driver would begin a transaction by itself, and only at the first change.
    @event.listens_for(engine, "connect")
    def leave_it_to_us(connection, _):
        connection.isolation_level = None

    @event.listens_for(engine, "begin")
    def begin(connection):
        connection.exec_driver_sql("BEGIN IMMEDIATE")


class _Numbers:
    """No number is given out twice. SQLite gives a new row the number of the last one if that was
    deleted, and a page that still shows the deleted person would write to the new one. The highest
    number that is gone stands in the `user_version` of the tree, which `tree_apply` minds too."""

    def __init__(self, db: sqlite3.Connection):
        self.db = db
        self.gone = db.execute("PRAGMA user_version").fetchone()[0]
        self.highest = self._now()

    def _now(self) -> dict[str, int]:
        return {kind: self.db.execute(f"SELECT COALESCE(MAX(id), 0) FROM {kind}").fetchone()[0] for kind in NUMBERED}

    def give(self, db: Session, *_) -> None:
        for row in db.new:
            kind = inspect(row).mapper.local_table.name
            if kind in self.highest and row.id is None:
                row.id = self.highest[kind] = max(self.highest[kind], self.gone) + 1

    def remember(self) -> None:
        now = self._now()
        if gone := [n for kind, n in self.highest.items() if n > max(now[kind], self.gone)]:
            self.db.execute(f"PRAGMA user_version = {max(gone)}")


# --- what may be written ---------------------------------------------------------------

def _check_values(db: Session, *_) -> None:
    for row in (*db.new, *db.dirty):
        state = inspect(row)
        for column in state.mapper.column_attrs:
            for value in state.attrs[column.key].history.added or ():
                if wrong := live.unfit(column, value):
                    raise Refused(422, wrong)


def _check(db: sqlite3.Connection, before: set[tuple]) -> None:
    """What the review would refuse is refused at once, so a draft can always be taken as a whole."""
    try:
        live.refuse_private(db)
    except PackageError:
        raise Refused(422, "Nothing can be said about a person who is held back, and nothing here is private")
    if _impossible_relations(db) - before:
        raise Refused(409, "Such a relation is not possible: a loop, a third parent, or the same one twice")


def _impossible_relations(db: sqlite3.Connection) -> set[tuple]:
    """As `tree_compare._impossible` sees them. What was wrong before is nobody's fault now."""
    wrong: set[tuple] = set()
    parents: dict[int, list[int]] = {}
    seen: set[tuple] = set()
    for kind, a, b in db.execute("SELECT type, person_a_id, person_b_id FROM relations"):
        if a == b:
            wrong.add(("self", a))
        if kind == "parent":
            parents.setdefault(b, []).append(a)
        pair = (kind, a, b) if kind == "parent" else (kind, *sorted((a, b)))
        if pair in seen:
            wrong.add(("twice", *pair))
        seen.add(pair)
    wrong |= {("parents", child) for child, those in parents.items() if len(those) > 2}
    # Take away whoever has no parents left. Those who stay are in a loop or below one.
    left = {child: set(those) for child, those in parents.items()}
    children: dict[int, list[int]] = {}
    for child, those in parents.items():
        for parent in those:
            children.setdefault(parent, []).append(child)
    todo = [p for p in children if p not in left]
    while todo:
        parent = todo.pop()
        for child in children.get(parent, ()):
            if child in left:
                left[child].discard(parent)
                if not left[child]:
                    del left[child]
                    todo.append(child)
    return wrong | {("loop", child) for child in left}
