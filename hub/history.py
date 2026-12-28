"""What has gone live, and the way back.

A decision changes nothing in live itself: it is carried out on a copy, and one transaction of
hub.db makes the copy live, writes the entry and marks what was decided. So a crash leaves all of
it or nothing. The tree that was live before stays as the earlier state of that entry.

What an administrator changes directly is written into live. What one of them does on one day is
one entry (`begin_direct`), as long as nothing else comes in between; its earlier state is a copy
made before the first change. Live and its id stay. What was in it is not written down with every
change: `review.tell_direct` compares the state before with the one after when somebody asks.
"""

import json
import sqlite3
from contextlib import closing, contextmanager
from datetime import datetime
from pathlib import Path
from typing import Any, Callable, Iterator

from . import access, live
from .database import transaction
from .submissions import Refused

KEPT = 20
PROPOSAL, CONTRIBUTIONS, BACK = "proposal", "contributions", "back"

CHANGED_SINCE = "Something was decided in the meantime, load the page again"


def earlier_ids(conn: sqlite3.Connection) -> set[str]:
    """The ids live has had since it was last taken back. Each tree was made from the one before,
    so a page that was opened then still has the right numbers. After going back a number can mean
    somebody else."""
    return {r[0] for r in conn.execute(
        "SELECT was FROM history WHERE number > COALESCE((SELECT MAX(number) FROM history WHERE what = 'back'), 0)")}


@contextmanager
def copied(data_dir: Path, tree_id: str) -> Iterator[str]:
    """A copy to work on, gone again if that fails."""
    copy_id = live.copy_tree(data_dir, tree_id)
    try:
        yield copy_id
    except BaseException:
        live.remove_trees(data_dir, copy_id)
        raise


def go_live(conn: sqlite3.Connection, live_id: str, tree_id: str, what: str, done_by: str, *,
            proposed_by: list[str] | None = None, items: list[dict] | None = None, back_to: str | None = None,
            also: Callable[[], Any] = lambda: None) -> None:
    """Make `tree_id` live. `also` marks in the same transaction what was decided."""
    with transaction(conn):
        if not conn.execute("UPDATE live_tree SET tree_id = ? WHERE tree_id = ?", (tree_id, live_id)).rowcount:
            raise Refused(409, CHANGED_SINCE)
        conn.execute("""INSERT INTO history (id, at, what, done_by, proposed_by, items, back_to, was)
                        VALUES (?, ?, ?, ?, ?, ?, ?, ?)""",
                     (access.new_id(), access.now(), what, done_by, json.dumps(proposed_by or [], ensure_ascii=False),
                      json.dumps(items or [], ensure_ascii=False), back_to, live_id))
        also()


def begin_direct(conn: sqlite3.Connection, data_dir: Path, live_id: str, account_id: str) -> str | None:
    """Before an administrator writes into live, while `live.changing` is held. The id of a new entry,
    or None if this belongs to the one they have open today."""
    last = conn.execute("SELECT * FROM history ORDER BY number DESC LIMIT 1").fetchone()
    if last and last["direct"] == 1 and last["kept"] and last["done_by"] == account_id and _day(last["at"]) == _day(access.now()):
        return None
    name = conn.execute("SELECT name FROM accounts WHERE id = ?", (account_id,)).fetchone()[0]
    with copied(data_dir, live_id) as was:
        entry_id = access.new_id()
        conn.execute("INSERT INTO history (id, at, what, done_by, proposed_by, was, direct) VALUES (?, ?, ?, ?, ?, ?, 1)",
                     (entry_id, access.now(), PROPOSAL, account_id, json.dumps([name], ensure_ascii=False), was))
    return entry_id


def _day(at: int):
    return datetime.fromtimestamp(at).date()


def end_direct(conn: sqlite3.Connection, data_dir: Path, entry_id: str | None, changed: bool) -> None:
    """After it: `entry_id` is what `begin_direct` said. The time of an entry is that of its last change."""
    if changed:
        conn.execute("UPDATE history SET at = ? WHERE number = (SELECT MAX(number) FROM history)", (access.now(),))
    elif entry_id:
        was = conn.execute("SELECT was FROM history WHERE id = ?", (entry_id,)).fetchone()[0]
        conn.execute("DELETE FROM history WHERE id = ?", (entry_id,))
        live.remove_trees(data_dir, was)


def tidy(conn: sqlite3.Connection, data_dir: Path, trees: live.Trees) -> None:
    """After a decision: let go of the earliest states, and of trees and files nothing names."""
    let_go = conn.execute("""UPDATE history SET kept = 0 WHERE kept AND number NOT IN
                             (SELECT number FROM history ORDER BY number DESC LIMIT ?)""", (KEPT,)).rowcount
    known = live.known_trees(conn)
    for folder in (data_dir / "trees").iterdir():
        if folder.name not in known:
            trees.forget(folder.name)
            live.remove_trees(data_dir, folder.name)
    live.tidy_files(conn, data_dir)
    if let_go:      # nobody can go back to it, so nothing of it stays in the unused pages of live either
        live.forget_deleted(live.tree_folder(data_dir, live.current(conn)["tree_id"]) / live.DB_NAME, anew=True)


def back(conn: sqlite3.Connection, data_dir: Path, live_id: str, entry_id: str, done_by: str) -> None:
    """Live becomes what it was before this entry."""
    entry = conn.execute("SELECT * FROM history WHERE id = ?", (entry_id,)).fetchone()
    if entry is None:
        raise Refused(404, "Not found")
    if not entry["kept"]:
        raise Refused(409, "This state is no longer kept")
    with copied(data_dir, entry["was"]) as tree_id:
        with closing(live.read_only(live.tree_folder(data_dir, tree_id) / live.DB_NAME)) as tree:
            there = {r[0] for r in tree.execute("SELECT content_hash FROM images")}
        go_live(conn, live_id, tree_id, BACK, done_by, back_to=entry_id, also=lambda: _may_come_again(conn, there))


def _may_come_again(conn: sqlite3.Connection, there: set[str]) -> None:
    """An accepted photo leaves its original behind when it goes live. If going back took it out of the
    tree, the same photo from the same sender is a new one, not a repetition of what is here."""
    taken = conn.execute("SELECT id, files FROM submissions WHERE kind = 'photo' AND status = 'accepted' "
                         "AND waiting_bytes = 0 AND repeat_key IS NOT NULL").fetchall()
    conn.executemany("UPDATE submissions SET repeat_key = NULL WHERE id = ?",
                     [(r["id"],) for r in taken if json.loads(r["files"])[0]["sha256"] not in there])


def entries(conn: sqlite3.Connection, offset: int, limit: int) -> list[sqlite3.Row]:
    """The latest first, without direct work that changed nothing in the end. `review.tell_direct` comes before."""
    return conn.execute(
        """SELECT h.id, h.at, h.what, h.direct, a.name AS done_by, h.proposed_by, json_array_length(h.items) AS count,
                  h.kept, h.back_to, b.at AS back_to_at
           FROM history h JOIN accounts a ON a.id = h.done_by LEFT JOIN history b ON b.id = h.back_to
           WHERE NOT (h.direct AND h.items = '[]')
           ORDER BY h.number DESC LIMIT ? OFFSET ?""", (limit, offset)).fetchall()
