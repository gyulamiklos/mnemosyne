"""What a member's desktop app sends: received, settled by its sender, and taken into their draft.

    received ──► being settled ──► in the draft

A row of `uploads` with a `tree_id` is being settled: it is a tree of its own, which only its sender
can open, and nothing of it is in the draft. Taking it over makes the draft anew beside the old one,
and one transaction switches to it, so whatever stops the hub leaves the draft of before or the one
of after. Then the row names the draft instead and keeps only what spares questions the next time.

What matches and what is asked is decided in `matching.py`, and made again for each request.
"""

import json
import sqlite3
from contextlib import closing
from dataclasses import dataclass
from datetime import date
from pathlib import Path
from typing import Any

from PIL import Image

from backend import tree_apply, tree_compare as compare
from backend.tree_compare import Tree

from . import access, accounts, drafts, live, matching, review
from .accounts import ADMIN, Account
from .database import transaction
from .matching import Plan, Question
from .package_format import APP_KEY
from .submissions import Refused

SETTLE_FIRST = "There is an upload to settle first"
IN_REVIEW = "Your draft is being reviewed. Upload again when it is decided"
OLD_DRAFT = "You have a draft from before you became an administrator. Submit it or throw it away on the hub first"
FACTS = ("birth_date", "birth_place", "christening_date", "death_date", "death_place", "burial_date", "occupation")


# --- the key ---------------------------------------------------------------------------

def make_key(conn: sqlite3.Connection, account_id: str) -> str:
    """Shown once. The one before stops working."""
    token = APP_KEY + access.new_token()[0]
    with transaction(conn):
        withdraw_key(conn, account_id)
        conn.execute("INSERT INTO app_keys (id, account_id, token_hash, created_at) VALUES (?, ?, ?, ?)",
                     (access.new_id(), account_id, access.hash_token(token), access.now()))
    return token


def withdraw_key(conn: sqlite3.Connection, account_id: str) -> None:
    conn.execute("UPDATE app_keys SET revoked_at = ? WHERE account_id = ? AND revoked_at IS NULL", (access.now(), account_id))


def key_of(conn: sqlite3.Connection, account_id: str) -> sqlite3.Row | None:
    return conn.execute("SELECT * FROM app_keys WHERE account_id = ? AND revoked_at IS NULL", (account_id,)).fetchone()


def account_for(conn: sqlite3.Connection, token: str) -> Account:
    """Whose key it is. The account is read again each time, so a removed one is out at once."""
    row = conn.execute("SELECT * FROM app_keys WHERE token_hash = ?", (access.hash_token(token),)).fetchone()
    if row is None:
        raise access.UnknownToken
    account = accounts.by_id(conn, row["account_id"])
    if row["revoked_at"] is not None or account is None:
        raise access.DeadToken
    conn.execute("UPDATE app_keys SET used_at = ? WHERE id = ?", (access.now(), row["id"]))
    return account


# --- receiving -------------------------------------------------------------------------

def waiting(conn: sqlite3.Connection, account_id: str | None) -> sqlite3.Row | None:
    return conn.execute("SELECT * FROM uploads WHERE account_id = ? AND tree_id IS NOT NULL", (account_id,)).fetchone()


def check_room(tree: drafts.Access) -> None:
    own = tree.own()
    if own and own["state"] not in drafts.EDITABLE:
        raise Refused(409, IN_REVIEW)
    if own and not tree.edits_draft:
        if drafts.versions(tree.data_dir, own, tree.live_id).own():
            raise Refused(409, OLD_DRAFT)
        # Everything in it was undone: there is nothing left to submit, and it would stand in the way for ever.
        drafts.discard(tree.conn, tree.data_dir, own)
        for tree_id in (own["tree_id"], own["base_id"]):
            tree.trees.forget(tree_id)


def receive(tree: drafts.Access, unpacked: Path, manifest: dict) -> dict:
    """A checked package becomes what its sender has to settle. One that was not settled yet makes
    room for it, and what was answered counts where the question is still the same."""
    with tree.alone():
        check_room(tree)
        before = waiting(tree.conn, tree.account_id)
        last = before or tree.conn.execute("SELECT * FROM uploads WHERE account_id = ? ORDER BY received_at DESC, rowid DESC",
                                           (tree.account_id,)).fetchone()
        tree_id = live.receive(tree.data_dir, unpacked)
        try:
            with transaction(tree.conn):
                tree.conn.execute("DELETE FROM uploads WHERE id = ?", (before and before["id"],))
                tree.conn.execute("INSERT INTO uploads (id, account_id, tree_id, title, received_at, answers) VALUES (?, ?, ?, ?, ?, ?)",
                                  (access.new_id(), tree.account_id, tree_id, manifest["title"], access.now(),
                                   last["answers"] if last else "{}"))
        except BaseException:
            live.remove_trees(tree.data_dir, tree_id)
            raise
        if before:
            _forget(tree, before["tree_id"])
        return {"open": len(look(tree).plan.open)}


def _forget(tree: drafts.Access, *tree_ids: str | None) -> None:
    for tree_id in filter(None, tree_ids):
        tree.trees.forget(tree_id)
    live.remove_trees(tree.data_dir, *tree_ids)
    live.tidy_files(tree.conn, tree.data_dir)


def clear(conn: sqlite3.Connection, data_dir: Path, trees: live.Trees, account_id: str) -> None:
    """Whoever was removed cannot open these any more, and nobody else ever could. What they have
    submitted stays for the review. `live.changing` must be held."""
    own, sent = drafts.open_draft(conn, account_id), waiting(conn, account_id)
    if sent:
        conn.execute("DELETE FROM uploads WHERE id = ?", (sent["id"],))
        trees.forget(sent["tree_id"])
        live.remove_trees(data_dir, sent["tree_id"])
    if own and own["state"] in drafts.EDITABLE:
        trees.forget(own["tree_id"])
        drafts.discard(conn, data_dir, own)
    live.tidy_files(conn, data_dir)


def throw_away(tree: drafts.Access) -> None:
    row = _there(tree)
    tree.conn.execute("DELETE FROM uploads WHERE id = ?", (row["id"],))
    _forget(tree, row["tree_id"])


# --- settling --------------------------------------------------------------------------
# `live.changing` must be held by the caller (`Access.alone`).

@dataclass
class Look:
    row: sqlite3.Row
    here_id: str
    here: Tree
    sent: Tree
    plan: Plan


def _there(tree: drafts.Access) -> sqlite3.Row:
    row = waiting(tree.conn, tree.account_id)
    if row is None:
        raise Refused(404, drafts.NOT_FOUND)
    return row


def look(tree: drafts.Access) -> Look:
    """The upload beside the sender's draft, or beside live while there is none."""
    row, own = _there(tree), tree.own() if tree.edits_draft else None
    here_id = own["tree_id"] if own else tree.live_id
    here, sent = drafts.read(tree.data_dir, here_id), drafts.read(tree.data_dir, row["tree_id"])
    links = dict(tree.conn.execute("SELECT theirs, ours FROM links WHERE account_id = ?", (tree.account_id,)).fetchall())
    seen: dict[str, dict[str, dict]] = {}
    # What was rejected is not here, so it has to be brought or asked about again.
    for (said,) in tree.conn.execute(
            """SELECT u.seen FROM uploads u LEFT JOIN drafts d ON d.id = u.draft_id
               WHERE u.account_id = ? AND COALESCE(d.state, '') <> 'rejected' ORDER BY u.received_at, u.rowid""", (tree.account_id,)):
        for kind, records in json.loads(said).items():
            for name, fields in records.items():        # an app may send one detail of somebody alone
                seen.setdefault(kind, {}).setdefault(name, {}).update(fields)

    def size(tree_id: str, of: Tree, photo: str) -> tuple[int, int]:
        with Image.open(live.HubProject(tree.data_dir, tree_id).image_file(of.rows["images"][photo]["path"])) as picture:
            return picture.size

    def larger(ours: str, theirs: str) -> tuple[float, float]:
        (width, height), (their_width, their_height) = size(here_id, here, ours), size(row["tree_id"], sent, theirs)
        return width / their_width, height / their_height
    return Look(row, here_id, here, sent, matching.settle(
        here, sent, links, seen, json.loads(row["answers"]), date.today(), larger))


def answer(tree: drafts.Access, question_id: str, said: Any) -> None:
    """None takes an answer back."""
    now = look(tree)
    question = next((q for q in now.plan.questions if q.id == question_id), None)
    if question is None:
        raise Refused(409, "This question is another one now, load it again")
    if isinstance(said, dict) and "date" not in said:       # the page knows people by their numbers
        said = {how: next((i for i, n in now.here.numbers["persons"].items() if str(n) == person), person)
                for how, person in said.items()}
    if said is not None and not matching.fits(question, said, now.here):
        raise Refused(422, "This is not an answer to the question")
    answers = json.loads(now.row["answers"])
    named = {o["relation"] for o in question.options}       # also by the question of an earlier upload
    answers = {q: a for q, a in answers.items() if q != question_id and not (isinstance(a, str) and a in named)}
    if said is not None:
        answers[question_id] = said
    tree.conn.execute("UPDATE uploads SET answers = ? WHERE id = ?", (json.dumps(answers), now.row["id"]))


def take(tree: drafts.Access, submit: bool, message: str | None) -> dict:
    """Everything is settled: the upload goes into the draft, and on to the review if they say so. An
    administrator's goes live at once, like whatever else they change, with an entry in the history."""
    now = look(tree)
    if now.plan.open:
        raise drafts.NotSettled([compare.Refused(q.id, compare.UNDECIDED) for q in now.plan.open])
    check_room(tree)
    own = tree.own()
    changes = compare.compare(now.here, now.plan.tree, now.here)
    if not changes:
        _nothing_new(tree, now, own)
        return {"taken": 0, "submitted": False}
    files = tree_apply.Files(live.files_folder(tree.data_dir))
    made = None if own else drafts.make(tree.conn, tree.data_dir, tree.live_id, tree.account_id)
    draft, tree_id = own or made, None
    try:
        tree_id = live.copy_tree(tree.data_dir, draft["tree_id"])
        with closing(live.opened(live.tree_folder(tree.data_dir, tree_id) / live.DB_NAME)) as db:
            done = tree_apply.apply(db, now.here, now.plan.tree, {i.id: compare.THEIRS for i in changes}, files)
        if done.refused:
            raise drafts.NotSettled(done.refused)
        with transaction(tree.conn):
            tree.conn.execute("UPDATE drafts SET tree_id = ? WHERE id = ?", (tree_id, draft["id"]))
            _settled(tree, now, draft["id"])
            if submit and not tree.publishes or not tree.edits_draft:
                drafts.submit(tree.conn, tree.own(), message)
    except BaseException:
        live.remove_trees(tree.data_dir, tree_id)
        if made:
            drafts.discard(tree.conn, tree.data_dir, made)
        raise
    _forget(tree, draft["tree_id"], now.row["tree_id"])
    if not tree.edits_draft:
        proposal = tree.own()
        items = drafts.versions(tree.data_dir, proposal, tree.live_id).against_live()
        review.decide(tree, proposal["id"], review.version(proposal, items), {}, "accept", None)
    elif submit and tree.publishes:
        try:
            published = review.publish(tree, message, {})
        except drafts.NotSettled:       # they are asked on the page of the draft
            return {"taken": len(changes), "submitted": False, "published": False}
        return {"taken": len(changes), "submitted": not published, "published": published}
    return {"taken": len(changes), "submitted": submit and tree.edits_draft, "published": False}


def _settled(tree: drafts.Access, now: Look, draft_id: str) -> None:
    tree.conn.execute("UPDATE uploads SET tree_id = NULL, draft_id = ?, seen = ? WHERE id = ?",
                      (draft_id, json.dumps(now.plan.seen), now.row["id"]))
    _keep_links(tree, now)


def _keep_links(tree: drafts.Access, now: Look) -> None:
    tree.conn.executemany("INSERT INTO links VALUES (?, ?, ?) ON CONFLICT (account_id, theirs) DO UPDATE SET ours = excluded.ours",
                          [(tree.account_id, theirs, ours) for theirs, ours in now.plan.links.items()])


def _nothing_new(tree: drafts.Access, now: Look, own: sqlite3.Row | None) -> None:
    """The answers stay with the draft if there is one, else with the last upload that went into one."""
    last = tree.conn.execute("SELECT id FROM uploads WHERE account_id = ? AND tree_id IS NULL ORDER BY received_at DESC, rowid DESC",
                             (tree.account_id,)).fetchone()
    with transaction(tree.conn):
        if own:
            _settled(tree, now, own["id"])
        else:
            if last:
                tree.conn.execute("UPDATE uploads SET answers = ? WHERE id = ?", (now.row["answers"], last["id"]))
            tree.conn.execute("DELETE FROM uploads WHERE id = ?", (now.row["id"],))
            _keep_links(tree, now)
    _forget(tree, now.row["tree_id"])


# --- in an answer ----------------------------------------------------------------------

def told(tree: drafts.Access) -> dict:
    now = look(tree)
    plan, up = now.plan, now.sent
    theirs = review.Words((now.row["tree_id"], up), (now.here_id, now.here))
    ours = review.Words((now.here_id, now.here), (now.row["tree_id"], up))
    behind = {here: there for there, here in plan.people.items()}

    def card(words: review.Words, person: str | None) -> dict | None:
        shown = person and words.card(person)
        return shown and shown | {"facts": words.values("persons", person, FACTS)}

    def question(q: Question) -> dict:
        out = {"id": q.id, "kind": q.kind, "answer": _shown_answer(q.answer, ours), "says": list(q.says), "why": q.why,
               "field": q.field, "here": None, "theirs": None, "record": None, "values": None,
               "others": [theirs.brief("persons", p) for p in q.others],
               "options": [{"relation": o["relation"], "parent": card(ours, o["parent"]), "child": card(ours, o["child"])}
                           for o in q.options]}
        if q.kind == matching.DIFFERS:
            kind, name = q.record
            out["record"] = ours.brief(kind, name)
            out["values"] = {"here": ours.value(kind, q.field, q.ours), "upload": theirs.value(kind, q.field, q.theirs)}
            if kind == "persons":
                out |= {"here": card(ours, name), "theirs": card(theirs, behind.get(name))}
            return out
        if q.here:
            out["here"] = card(ours, q.here)
        if q.person:
            out["theirs"] = card(theirs if q.person in up.records["persons"] else ours, q.person)
            if q.field:
                out["theirs"]["facts"][q.field] = q.theirs
        return out

    people = sum(not r["is_placeholder"] for r in up.records["persons"].values())
    own = tree.own() if tree.edits_draft else None
    return {"title": now.row["title"], "received_at": now.row["received_at"], "project": now.here_id, "people": people,
            "photos": len(up.records["images"]), "certain": plan.certain, "kept": plan.kept, "open": len(plan.open),
            "taken": len(compare.compare(now.here, plan.tree, now.here)),
            "draft_changes": len(drafts.versions(tree.data_dir, own, tree.live_id).own()) if own else 0,
            "at_once": not tree.edits_draft, "questions": [question(q) for q in plan.questions]}


def _shown_answer(said: Any, words: review.Words) -> Any:
    if isinstance(said, dict) and "date" not in said:
        (how, person), = said.items()
        return {how: words.brief("persons", person)}
    return said
