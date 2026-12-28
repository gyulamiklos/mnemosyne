"""What an editor changes, in a copy of their own until the administrator has accepted it.

A row of `drafts` names two trees (live.py): `base_id` is live as it was when the draft was made
or last brought up to date, and is never written; `tree_id` is what became of it. Both exist
completely before the row does, and a row changes to other trees in one statement, so whatever
stops the hub leaves the draft of before or the one of after. `live.start` removes the rest.

    draft ──► submitted ──► accepted, partly accepted, rejected
      ▲           │
      └ returned ◄┘          a returned draft is worked on like a new one

What becomes of a submitted one is in `review.py`. What differs is decided in
`backend/tree_compare.py`. Undoing a change and taking over what live has become both make the
tree anew: a copy, and on it the changes that are to stay.
"""

import sqlite3
from contextlib import closing, contextmanager
from dataclasses import dataclass
from datetime import datetime
from pathlib import Path
from typing import Any, Callable, Iterable, Iterator

from sqlalchemy.exc import OperationalError
from sqlalchemy.orm import Session

from backend import photo_date, positions, tree_apply, tree_compare as compare
from backend.tree_compare import TABLES, Item, Record, Tree

from . import access, history, live, package_format as fmt, sight, writing
from .submissions import Refused

DRAFT, SUBMITTED, RETURNED = "draft", "submitted", "returned"
EDITABLE = (DRAFT, RETURNED)

NOT_FOUND = "Not found"
FROZEN = "The draft is submitted and cannot be changed"
OTHER_TREE = "The tree is another one now, load it again"


def open_draft(conn: sqlite3.Connection, account_id: str) -> sqlite3.Row | None:
    return conn.execute("SELECT * FROM drafts WHERE account_id = ? AND state IN ('draft', 'submitted', 'returned')",
                        (account_id,)).fetchone()


# --- which tree a request is about -----------------------------------------------------

@dataclass
class Access:
    """The trees one caller may use. `account_id` is None for somebody with a link.

    `asked` is the `project` of the address. A read without it gets an editor's draft if they have
    one, else live. A write must name the tree its numbers come from: the same number can be
    somebody else in another one.
    """
    data_dir: Path
    trees: live.Trees
    conn: sqlite3.Connection
    live_id: str
    account_id: str | None
    edits_draft: bool           # an editor; an administrator writes into live
    asked: str | None
    reviews: bool = False       # an administrator, who may look into what is submitted
    tree_id: str = ""           # the one it turned out to be
    sight: str = ""             # how much of it; an account sees everything, a link what it says
    publishes: bool = False     # an editor whose work goes live without a review

    def __post_init__(self) -> None:
        self.sight = sight.EVERYTHING if self.account_id else self.sight or sight.NOTHING

    def own(self) -> sqlite3.Row | None:
        return open_draft(self.conn, self.account_id) if self.account_id else None

    @contextmanager
    def alone(self) -> Iterator[None]:
        """Nobody else changes a tree meanwhile. Live can have been replaced since the request came."""
        with live.changing:
            self.live_id = live.current(self.conn)["tree_id"]
            yield

    def asks_for_live(self) -> bool:
        """Also by the id it had before something was accepted: the numbers are still the same."""
        return self.asked == self.live_id or self.asked in history.earlier_ids(self.conn)

    def shown(self) -> str:
        own = self.own()
        if self.asked is None:
            return own["tree_id"] if own and self.edits_draft else self.live_id
        if own and self.asked == own["tree_id"]:
            return self.asked
        if self.asks_for_live():
            return self.live_id
        if self.account_id and self.conn.execute("SELECT 1 FROM uploads WHERE account_id = ? AND tree_id = ?",
                                                 (self.account_id, self.asked)).fetchone():
            return self.asked       # what they are settling, see uploads.py
        if self.reviews and self.conn.execute("SELECT 1 FROM drafts WHERE state = 'submitted' AND ? IN (tree_id, base_id)",
                                              (self.asked,)).fetchone():
            return self.asked
        raise Refused(404, NOT_FOUND)

    def _project(self, tree_id: str) -> live.HubProject:
        self.tree_id = tree_id
        return live.HubProject(self.data_dir, tree_id)

    def live_session(self) -> Session:
        return self.trees.session(live.HubProject(self.data_dir, self.live_id), self.sight)

    @contextmanager
    def reading(self, portraits: bool = False) -> Iterator[Session]:
        """`portraits`: only to cut one out, which takes the photo it is on."""
        project = self._project(self.shown())
        seen = sight.PORTRAIT_FILES if portraits and self.sight == sight.TREE else self.sight
        try:
            with self.trees.session(project, seen) as db:
                yield db
        except OperationalError:
            if project.folder.is_dir():
                raise
            raise Refused(404, NOT_FOUND)       # replaced or thrown away in this moment

    @contextmanager
    def writing(self) -> Iterator[Session]:
        if self.asked is None:
            raise Refused(422, "A change has to say which tree it is for (project)")
        with self.alone():
            own = self.own() if self.edits_draft else None
            if not (self.asked == own["tree_id"] if own else self.asks_for_live()):
                raise Refused(409, OTHER_TREE)
            if own and own["state"] not in EDITABLE:
                raise Refused(409, FROZEN)
            made = None
            if self.edits_draft and own is None:
                own = made = make(self.conn, self.data_dir, self.live_id, self.account_id)
            project = self._project(own["tree_id"] if own else self.live_id)
            entry = None if own else history.begin_direct(self.conn, self.data_dir, self.live_id, self.account_id)
            try:
                with writing.transaction(project) as db:
                    yield db
            except BaseException:
                if made:
                    self._unmake(made)
                elif not own:
                    history.end_direct(self.conn, self.data_dir, entry, False)
                raise
            if made and not db.info["changed"]:
                self._unmake(made)
            if not own:
                history.end_direct(self.conn, self.data_dir, entry, db.info["changed"])
                if entry and db.info["changed"]:
                    from . import review        # which needs this module
                    review.tidy(self)

    def _unmake(self, draft: sqlite3.Row) -> None:
        """A first change that was refused, or changed nothing, leaves no draft."""
        discard(self.conn, self.data_dir, draft)
        self.tree_id = self.live_id

    def file_room(self, coming: int, quota: int) -> None:
        """Inside `writing`: what a draft has added is limited like what a link sends."""
        own = self.own() if self.edits_draft else None
        if own is None:
            return
        with closing(live.read_only(_database(self.data_dir, own["tree_id"]))) as tree, \
                closing(live.read_only(_database(self.data_dir, own["base_id"]))) as base:
            added = live.file_names(tree) - live.file_names(base)
        folder = live.files_folder(self.data_dir)
        if coming + sum((folder / n).stat().st_size for n in added if (folder / n).is_file()) > quota:
            raise Refused(507, "This draft has as many files as it may")


def _database(data_dir: Path, tree_id: str) -> Path:
    return live.tree_folder(data_dir, tree_id) / live.DB_NAME


# --- making and ending it --------------------------------------------------------------
# From here on `live.changing` must be held by the caller.

def make(conn: sqlite3.Connection, data_dir: Path, live_id: str, account_id: str) -> sqlite3.Row:
    base_id = tree_id = None
    try:
        base_id = live.copy_tree(data_dir, live_id)
        tree_id = live.copy_tree(data_dir, base_id)
        conn.execute("INSERT INTO drafts (id, account_id, tree_id, base_id, created_at) VALUES (?, ?, ?, ?, ?)",
                     (access.new_id(), account_id, tree_id, base_id, access.now()))
    except BaseException:
        live.remove_trees(data_dir, base_id, tree_id)
        raise
    return open_draft(conn, account_id)


def discard(conn: sqlite3.Connection, data_dir: Path, draft: sqlite3.Row) -> None:
    """The row first: a folder without one is removed at the next start, a row without one is an error."""
    if not conn.execute("DELETE FROM drafts WHERE id = ? AND state IN ('draft', 'returned')", (draft["id"],)).rowcount:
        raise Refused(409, FROZEN)
    live.remove_trees(data_dir, draft["tree_id"], draft["base_id"])
    live.tidy_files(conn, data_dir)


def submit(conn: sqlite3.Connection, draft: sqlite3.Row, message: str | None) -> None:
    if not conn.execute("UPDATE drafts SET state = 'submitted', message = ?, submitted_at = ? "
                        "WHERE id = ? AND state IN ('draft', 'returned')",
                        (message, access.now(), draft["id"])).rowcount:
        raise Refused(409, FROZEN)


# --- what has changed ------------------------------------------------------------------

@dataclass
class Versions:
    base: Tree
    draft: Tree
    live: Tree

    def own(self) -> list[Item]:
        """What the editor did, whatever has happened to live since."""
        return compare.compare(self.base, self.draft, self.base)

    def against_live(self) -> list[Item]:
        return compare.compare(self.base, self.draft, self.live)

    def live_moved(self) -> bool:
        return self.live.records != self.base.records


def versions(data_dir: Path, draft: sqlite3.Row, live_id: str) -> Versions:
    base = read(data_dir, draft["base_id"])
    return Versions(base, read(data_dir, draft["tree_id"], base), read(data_dir, live_id, base))


def read(data_dir: Path, tree_id: str, base: Tree | None = None) -> Tree:
    with closing(live.read_only(_database(data_dir, tree_id))) as conn:
        return tree_apply.read(conn, tree_apply.Files(live.files_folder(data_dir)), base)


def undone_with(items: list[Item], item_id: str) -> set[str]:
    """The change and all that cannot be without it."""
    out = {item_id}
    while more := {i.id for i in items if i.id not in out and out & set(i.needs)}:
        out |= more
    return out


def undo(conn: sqlite3.Connection, data_dir: Path, draft: sqlite3.Row, item_id: str) -> set[str]:
    base = read(data_dir, draft["base_id"])
    items = compare.compare(base, read(data_dir, draft["tree_id"], base), base)
    if item_id not in {i.id for i in items}:
        raise Refused(404, NOT_FOUND)
    away = undone_with(items, item_id)
    _rebuild(conn, data_dir, draft, None, {i.id: compare.TAKE for i in items if i.id not in away})
    return away


class NotSettled(Exception):
    """Live and the draft do not go together before somebody has decided."""

    def __init__(self, refused: list[compare.Refused]):
        super().__init__("not settled")
        self.refused = refused


def check_own_values(items: list[Item], choices: dict[str, Any]) -> dict[str, Any]:
    """A third value does not go through a handler, so what `writing.py` checks there is checked
    here: one date nobody can read would break a whole list. ValueError if it cannot be."""
    fields, out = {i.id: i.field for i in items}, dict(choices)
    for item_id, said in choices.items():
        value = said.get("value") if isinstance(said, dict) else None
        if not value or not isinstance(value, str):      # `merge` refuses another type
            continue
        if fields[item_id] == "exif_date":
            out[item_id] = {"value": datetime.fromisoformat(value).replace(tzinfo=None).isoformat(" ", "microseconds")}
        elif fields[item_id] == "given_date":
            out[item_id] = {"value": photo_date.read(value)}
        elif fields[item_id] in ("type", "bbox_json", "stored_name"):
            raise ValueError("only one of the two")
        elif fields[item_id] == "url" and not fmt.WEB_ADDRESS.match(value):
            raise Refused(422, "An address begins with http:// or https://")
    return out


def bring_up_to_date(conn: sqlite3.Connection, data_dir: Path, draft: sqlite3.Row, live_id: str,
                     decided: dict[str, Any]) -> None:
    """What live has become, with the draft's changes on it. `decided` says for a conflict, or for
    any other change, "draft", "live" or {"value": …}. Nothing is decided here."""
    items = versions(data_dir, draft, live_id).against_live()
    if unknown := set(decided) - {i.id for i in items}:
        raise NotSettled([compare.Refused(i, compare.OUTDATED) for i in sorted(unknown)])
    if open_ := [i.id for i in items if i.conflict and i.id not in decided]:
        raise NotSettled([compare.Refused(i, compare.UNDECIDED) for i in open_])
    decided = check_own_values(items, decided)
    says = {"draft": compare.THEIRS, "live": compare.MINE}
    choices = {i.id: compare.TAKE for i in items} | {
        i: says[how] if isinstance(how, str) else how for i, how in decided.items()}
    _rebuild(conn, data_dir, draft, live_id, choices)


def _rebuild(conn: sqlite3.Connection, data_dir: Path, draft: sqlite3.Row, live_id: str | None,
             choices: dict[str, Any]) -> None:
    """Give the draft a new tree: its base, or live as the new base, and on it what was chosen."""
    if draft["state"] not in EDITABLE:
        raise Refused(409, FROZEN)
    base = read(data_dir, draft["base_id"])
    theirs = read(data_dir, draft["tree_id"], base)
    base_id, tree_id = draft["base_id"], None
    try:
        if live_id:
            base_id = live.copy_tree(data_dir, live_id)
        tree_id = live.copy_tree(data_dir, base_id)
        with closing(live.opened(_database(data_dir, tree_id))) as tree:
            outcome = tree_apply.apply(tree, base, theirs, choices, tree_apply.Files(live.files_folder(data_dir)))
        if outcome.refused:
            raise NotSettled(outcome.refused)
        if not conn.execute("UPDATE drafts SET tree_id = ?, base_id = ? WHERE id = ? AND state IN ('draft', 'returned')",
                            (tree_id, base_id, draft["id"])).rowcount:
            raise Refused(409, FROZEN)
    except BaseException:
        live.remove_trees(data_dir, tree_id, base_id if live_id else None)
        raise
    live.remove_trees(data_dir, draft["tree_id"], draft["base_id"] if live_id else None)
    live.tidy_files(conn, data_dir)


# --- in an answer ----------------------------------------------------------------------

def number_in(trees: Iterable[Tree], kind: str, name: str) -> int | None:
    return next((n for t in trees if (n := t.numbers[kind].get(name)) is not None), None)


def with_numbers(value: Any, trees: Iterable[Tree]) -> Any:
    """A text whose mentions speak of numbers, as the page expects them."""
    def text(said: str) -> str:
        return compare.relink(said, lambda i: str(number_in(trees, "persons", i) or compare.NOBODY),
                              lambda i: str(number_in(trees, "documents", i) or compare.NOBODY)) if "](#" in said else said
    return positions.each_text(value, text) if isinstance(value, str) or positions.is_list(value) else value


def described(items: list[Item], v: Versions, in_live: bool = False,
              refer: Callable[[str, str], Any] | None = None) -> list[dict]:
    """Each change with its values. Records are named by their number in the draft, and those that
    are not in it by the one they had, or by what `refer` says. Nothing says where a file is."""
    return [_described(item, items, v, in_live, refer) for item in items]


def _described(item: Item, items: list[Item], v: Versions, in_live: bool, refer) -> dict:
    trees = (v.draft, v.base, v.live)

    def number(kind: str, name: str) -> int | None:
        return number_in(trees, kind, name)

    def texts(value: Any) -> Any:
        return with_numbers(value, trees)

    def said(kind: str, field: str, value: Any) -> Any:
        f = TABLES[kind][field]
        if value is None:
            return None
        if f.how == "file":
            return {"name": value["name"], "type": value["type"]}
        if f.how == "marks":
            return [{**m, "source": m["source"] and (refer or number)("sources", m["source"]),
                     "detail": texts(m["detail"]), "label": texts(m["label"])} for m in value]
        if f.to and (refer or f.to != "document_types"):
            return (refer or number)(f.to, value)
        return texts(value)

    def record(kind: str, r: Record | None) -> dict | None:
        return r and {f: said(kind, f, value) for f, value in r.items() if f != "stored_name"}

    def shown(value: Any) -> Any:
        return record(item.kind, value) if item.field is None else said(item.kind, item.field, value)

    out = {"id": item.id, "kind": item.kind, "number": number(item.kind, item.record), "action": item.action,
           "field": item.field, "before": shown(item.base), "after": shown(item.new),
           "along": [refer(k, name) if refer else {"kind": k, "number": number(k, name)} for k, name in item.along]}
    if in_live:
        return out | {"live": shown(item.old)}
    return out | {"undone_with": sorted(undone_with(items, item.id) - {item.id})}
