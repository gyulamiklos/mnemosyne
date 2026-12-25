"""What viewers and guests have sent (submissions.py), as the administrator decides about it.

What a contribution becomes is worked out by the desktop app's own inbox (`_Acceptance` in
`backend.main`): a photo, a name for a face, a note, a changed field, a relative. Only what has
to do with files is different here. Like a proposal, a decision is carried out on a copy of live;
all contributions decided together are one step, with one earlier state.
"""

import hashlib
import json
import sqlite3
from dataclasses import dataclass, field
from datetime import date, datetime
from pathlib import Path
from types import ModuleType, SimpleNamespace
from typing import Any

from fastapi import HTTPException
from sqlalchemy import select

from backend import open_project
from backend.database import Event, Image

from . import access, drafts, editing, history, home, live, submissions, writing
from .database import transaction
from .media import Media
from .review import Words, without_addresses
from .submissions import Refused

NEW, ACCEPTED, REJECTED = "new", "accepted", "rejected"


@dataclass
class Decision:
    id: str
    version: str
    how: str                            # accept, refuse, reopen
    body: Any = None                    # the desktop app's HubAccept
    date: datetime | None = None        # of a photo, instead of the one the camera wrote or the tree has
    event_id: int | None = None         # the event a photo belongs to
    media: Media | None = None          # a photo, already drawn anew


class NotPossible(Exception):
    """Which of the contributions stopped the others, and why."""

    def __init__(self, contribution_id: str, status: int, detail: Any):
        super().__init__(detail)
        self.contribution_id, self.status, self.detail = contribution_id, status, detail


def find(conn: sqlite3.Connection, contribution_id: str) -> sqlite3.Row:
    """Only what was sent to the branch the tree came from."""
    row = conn.execute("""SELECT s.*, e.name AS gathering, e.event AS gathering_event
                          FROM submissions s JOIN live_tree l ON l.branch_id = s.branch_id
                          LEFT JOIN event_links e ON e.id = s.event_link_id
                          WHERE s.id = ?""", (contribution_id,)).fetchone()
    if row is None:
        raise Refused(404, "Not found")
    return row


def _as_in_the_app(row: sqlite3.Row) -> SimpleNamespace:
    """The row as the desktop app's inbox has it."""
    files = json.loads(row["files"])
    return SimpleNamespace(
        id=row["id"], hub_id=row["id"], kind=row["kind"], author=row["author_name"], status=row["status"],
        payload_json=row["payload"], file_json=json.dumps(files[0]) if files else None,
        file_saved=row["waiting_bytes"] > 0, sent_at=row["created_at"], decided_at=row["decided_at"],
        result_json=row["result"])


def face_at(db, image, box):
    """The page shows the stored picture, so a box is the one of the face."""
    return next((f for f in image.faces if not f.dismissed and json.loads(f.bbox_json) == box), None) if image else None


def _known_photo(db, content_hash: str):
    return db.scalars(select(Image).where(Image.content_hash == content_hash)).first()


def told(main: ModuleType, db, rows: list[sqlite3.Row], words: Words) -> list[dict]:
    """Each with whom it is about. `version` changes with whatever the administrator goes by."""
    out = []
    for row in rows:
        with open_project.use(db.info["project"]):
            said = main._contribution_dict(_as_in_the_app(row), db, face_at, _known_photo)
        payload = said["payload"]
        said["taken"] = row["taken"] and row["taken"][:10]
        said["gathering"] = {"id": row["event_link_id"], "name": row["gathering"]} if row["event_link_id"] else None
        if _dates_photo(payload):
            _tell_date(db, said)
        said["version"] = hashlib.sha256(json.dumps(said, sort_keys=True).encode()).hexdigest()[:32]
        named = next((p for p, n in words.trees[0][1].numbers["persons"].items() if n == said["face_person_id"]), None)
        said["person"] = words.card(payload["person"]) if payload.get("person") else None
        said["photo"] = words.brief("images", payload["photo"]) if payload.get("photo") else None
        said["face_person"] = words.card(named) if named else None
        # Where the photo belongs, as whoever made the link has said. Accepting it names the event anyway.
        event = row["gathering_event"] and db.scalar(select(Event).where(Event.stable_id == row["gathering_event"]))
        said["event"] = home.told_event(event) if event else None
        out.append(said)
    return out


def _dates_photo(payload: dict) -> bool:
    return bool(payload.get("photo")) and payload.get("field") == "date"


def _day(image) -> str:
    return image.exif_date.date().isoformat() if image.exif_date else ""


def _tell_date(db, said: dict) -> None:
    """The app keeps what somebody says about the day of a photo as a text. The hub's photos have a
    day that can be changed; it takes a whole one, and a year alone still becomes a text."""
    if said["image_id"] is None:
        return
    present, value = _day(db.get(Image, said["image_id"])), said["payload"].get("value") or ""
    try:
        whole = date.fromisoformat(value).isoformat() == value
    except ValueError:
        whole = False
    said |= {"present_value": present, "suggested_value": value if whole else None,
             "conflict": present not in ((said["payload"].get("seen") or "").strip(), value)}


# --- deciding --------------------------------------------------------------------------

def _acceptance(main: ModuleType):
    class Acceptance(main._Acceptance):
        def __init__(self, db, row, decision: Decision, original: Path | None, folder: Path, before: list[dict]):
            super().__init__(db, row, decision.body, folder)
            self.decision, self.original, self.files_folder, self.before = decision, original, folder, before

        def face(self):
            return face_at(self.db, self.photo_of(), self.payload.get("box"))

        def accepted_before(self) -> list[dict]:
            """Of those decided in the same step."""
            return self.before

        def saved_file(self):
            if self.original is None or not self.original.is_file():
                raise HTTPException(409, "The hub no longer has the file")
            return self.original, json.loads(self.row.file_json)

        def stored_recording(self):
            path, file = self.saved_file()
            return live.store(path, self.files_folder), f"{self.row.hub_id}.{file['extension']}", file["type"]

        def _photo(self) -> dict:
            _, file = self.saved_file()
            name = live.store(self.decision.media.path, self.files_folder)
            there = self.db.query(Image).filter(Image.content_hash == file["sha256"]).first()
            number = editing.add_photo(main, self.db, file["sha256"], self.decision.media, name)["id"]
            image = self.db.get(main.DBImage, number)
            # One that was there may have its day from somebody who knew it.
            if self.decision.date and (there is None or image.exif_date is None):
                image.exif_date = self.decision.date
            if self.decision.event_id is not None:
                main.add_event_image(self.decision.event_id, main.EventImageAdd(image_id=number), self.db)
            return self.with_note(image)

        def _correction(self) -> dict:
            if self.decision.date is None or not _dates_photo(self.payload):
                return super()._correction()
            image, day = self.photo_of(), self.decision.date.date().isoformat()
            before = _day(image)
            agreed = self.payload.get("seen") if self.body.replaces is None else self.body.replaces
            if before not in ((agreed or "").strip(), day):
                raise HTTPException(409, "This has changed since the sender saw it")
            image.exif_date = self.decision.date
            return {"image_id": image.id, "field": "date", "before": before}
    return Acceptance


@dataclass
class _Step:
    """What the decisions of one step come to."""
    results: dict[str, dict | None] = field(default_factory=dict)
    originals: list[Path] = field(default_factory=list)     # of the accepted, no longer needed


def decide(tree: drafts.Access, main: ModuleType, decisions: list[Decision]) -> None:
    """All of them or none. `Access.alone` must be held."""
    if not tree.asks_for_live():
        raise Refused(409, drafts.OTHER_TREE)
    rows = {d.id: find(tree.conn, d.id) for d in decisions}
    project = live.HubProject(tree.data_dir, tree.live_id)
    words = Words((tree.live_id, drafts.read(tree.data_dir, tree.live_id)))
    with tree.trees.session(project) as db:
        shown = {said["id"]: said for said in told(main, db, list(rows.values()), words)}
    for d in decisions:
        now = rows[d.id]["status"]
        if d.version != shown[d.id]["version"] or now != (REJECTED if d.how == "reopen" else NEW):
            raise NotPossible(d.id, 409, history.CHANGED_SINCE)

    accepted = [d for d in decisions if d.how == "accept"]
    step = _Step({d.id: None for d in decisions})

    def close() -> None:
        for d in decisions:
            then = {"accept": ACCEPTED, "refuse": REJECTED, "reopen": NEW}[d.how]
            result = step.results[d.id]
            tree.conn.execute(
                """UPDATE submissions SET status = ?, decided_at = ?, decided_by = ?, result = ?,
                          waiting_bytes = CASE WHEN ? = 'accepted' THEN 0 ELSE waiting_bytes END WHERE id = ?""",
                (then, None if d.how == "reopen" else access.now(), None if d.how == "reopen" else tree.account_id,
                 result and json.dumps(result, ensure_ascii=False), then, d.id))
    if not accepted:
        with transaction(tree.conn):
            close()
        return
    with history.copied(tree.data_dir, tree.live_id) as new_id:
        _write(tree, main, new_id, accepted, rows, step)
        history.go_live(tree.conn, tree.live_id, new_id, history.CONTRIBUTIONS, tree.account_id,
                        proposed_by=list(dict.fromkeys(rows[d.id]["author_name"] for d in accepted)),
                        items=[without_addresses(shown[d.id]) | {"version": None, "event": None, "status": ACCEPTED} for d in accepted],
                        also=close)
    for path in step.originals:
        path.unlink(missing_ok=True)
    history.tidy(tree.conn, tree.data_dir, tree.trees)


def _write(tree: drafts.Access, main: ModuleType, tree_id: str, accepted: list[Decision], rows: dict, step: _Step) -> None:
    project = live.HubProject(tree.data_dir, tree_id)
    acceptance = _acceptance(main)
    files, sent = live.files_folder(tree.data_dir), {}
    with writing.transaction(project) as db, open_project.use(project):
        for d in accepted:
            row = rows[d.id]
            kept = submissions.original(tree.data_dir, row)
            if kept:
                step.originals.append(kept[0])
            before = sent.setdefault(row["author_name"], [])
            try:
                result = acceptance(db, _as_in_the_app(row), d, kept and kept[0], files, before).run()
                db.commit()
            except HTTPException as error:
                raise NotPossible(d.id, error.status_code, error.detail)
            except Refused as error:
                raise NotPossible(d.id, error.status, error.detail)
            except OverflowError:       # a number larger than SQLite knows
                raise NotPossible(d.id, 404, "Not found")
            before.append(result)
            step.results[d.id] = result
        main._purge_empty_named_clusters(db)
