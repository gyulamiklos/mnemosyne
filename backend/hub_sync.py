"""The work behind the "Family hub" screen that takes time: publishing and collecting.

Both run in a daemon thread and are polled, like a scan. What accepting a contribution
does to the project is in `main.py`, next to the manual actions it shares its code with.
"""

import hashlib
import http.client
import json
import os
import re
import shutil
import sqlite3
import tempfile
import threading
import uuid
from contextlib import closing
from pathlib import Path
from typing import Any, Callable

from . import hub_package, photo_date, positions, share_contents
from .database import HubPublication, HubSubmission, ShareProfile
from .hub_client import Hub, HubError, is_personal
from .privacy import placeholder_stable_id

CACHE_DIR = "hub-cache"
INBOX_DIR = "hub-inbox"

KINDS = {"photo", "identify", "story", "correction", "relative"}
# What a file may be. The name on disk is made of the id and one of these, never of
# anything else the hub says.
FILE_TYPES = {"jpg": "image/jpeg", "png": "image/png", "webp": "image/webp", "heic": "image/heic",
              "webm": "audio/webm", "m4a": "audio/mp4", "ogg": "audio/ogg"}
MAX_FILE_BYTES = 40 * 2**20     # above both limits of the hub
_ID = re.compile(r"[A-Za-z0-9-]{1,64}")
_SHA256 = re.compile(r"[0-9a-f]{64}")


# ── jobs ──────────────────────────────────────────────────────────────────────

class Superseded(Exception):
    """A newer job took over."""


class Job:
    """One piece of work at a time, with a state to poll. Two that must not run together share a `turn`."""

    def __init__(self, name: str, turn: "threading.Lock | None" = None):
        self._name = name
        self._lock = threading.Lock()
        self._turn = turn or threading.Lock()
        self._state: dict[str, Any] = {"id": None, "kind": None, "running": False}

    def state(self) -> dict:
        with self._lock:
            return dict(self._state)

    def start(self, kind: str, work: Callable[[Callable[[str, int, int], None]], Any],
              replaces: tuple[str, ...] = ()) -> str | None:
        """The id of the new job, or None while one runs that may not be replaced."""
        job_id = uuid.uuid4().hex
        with self._lock:
            if self._state["running"] and self._state["kind"] not in replaces:
                return None
            self._state = {"id": job_id, "kind": kind, "running": True, "stage": "", "done": 0, "total": 0,
                           "error": None, "result": None}

        def update(**what) -> None:
            with self._lock:
                if self._state["id"] != job_id:
                    raise Superseded
                self._state.update(what)

        def run() -> None:
            try:
                with self._turn:
                    update()
                    result = work(lambda stage, done, total: update(stage=stage, done=done, total=total))
                update(running=False, result=result)
            except Superseded:
                pass
            except Exception as error:
                code = "changed" if isinstance(error, hub_package.NotAsReviewed) else getattr(error, "code", None) or "failed"
                try:
                    update(running=False, error={"code": code, "message": str(error) or type(error).__name__})
                except Superseded:
                    pass

        threading.Thread(target=run, daemon=True, name=self._name).start()
        return job_id


# Publishing and taking home both build packages in `hub-cache`, of the same pictures.
building = threading.Lock()
publishing = Job("hub-publish", building)
collecting = Job("hub-inbox")


# ── publishing ────────────────────────────────────────────────────────────────

_ITEMS = {"people": ("persons", "name"), "photos": ("images", photo_date.SQL), "documents": ("documents", "title"),
          "events": ("events", "title"), "notes": ("person_notes", "title")}


def _with_label(conn: sqlite3.Connection, table: str, label: str) -> list[sqlite3.Row]:
    if label == photo_date.SQL:
        label = photo_date.sql(conn)
    return conn.execute(f"SELECT {label} AS _label, * FROM {table}").fetchall()


def _row_hash(row: sqlite3.Row) -> str:
    """Of a photo without a date given by hand it is the same whether or not the package has that column."""
    said = [row[c] for c in row.keys() if c != "_label" and (c != "given_date" or row[c] is not None)]
    return hashlib.sha256(json.dumps(said, default=str).encode()).hexdigest()[:16]


def package_items(package_db: Path) -> dict[str, dict[str, list]]:
    """{kind: {stable id: [label, a hash of the row]}}, kept to compare the next one with."""
    conn = sqlite3.connect(package_db)
    conn.row_factory = sqlite3.Row
    try:
        items = {kind: {r["stable_id"]: [
            str(r["_label"] or ""), _row_hash(r)]
            for r in _with_label(conn, table, label)} for kind, (table, label) in _ITEMS.items()}
        # The row of a person says the first occupation and school only. Without more it is all there is.
        numbers = dict(conn.execute("SELECT id, stable_id FROM persons").fetchall())
        for person, values in positions.read(conn).items():
            if any(positions.is_list(v) for v in values.values()):
                item = items["people"][numbers[person]]
                item[1] = hashlib.sha256(json.dumps([item[1], values]).encode()).hexdigest()[:16]
        return items
    finally:
        conn.close()


def _changes(source_db: Path, items: dict, digest: str, last: HubPublication | None) -> dict | None:
    """What is new, gone and different since the last publication; None if there was none.
    An item has the project's own `id`, or None when the project no longer has it."""
    if last is None:
        return None
    before = json.loads(last.items_json)
    conn = sqlite3.connect(source_db)
    try:
        local = {kind: dict(conn.execute(f"SELECT stable_id, id FROM {table} WHERE stable_id IS NOT NULL"))
                 for kind, (table, _) in _ITEMS.items()}
    finally:
        conn.close()
    local["people"] |= {placeholder_stable_id(s): i for s, i in local["people"].items()}

    def listed(kind: str, ids, source: dict) -> list[dict]:
        return [{"id": local[kind].get(s), "label": source[kind][s][0]} for s in ids]

    out = {"published_at": last.published_at, "same": last.digest == digest,
           "added": {}, "removed": {}, "changed": {}}
    for kind in _ITEMS:
        now, then = items[kind], before.get(kind) or {}
        out["added"][kind] = listed(kind, [s for s in now if s not in then], items)
        out["removed"][kind] = listed(kind, [s for s in then if s not in now], before)
        out["changed"][kind] = listed(kind, [s for s in now if s in then and now[s][1] != then[s][1]], items)
    return out


def _labelled(source_db: Path, left_out: list[dict]) -> list[dict]:
    """With a name the user knows the item by."""
    conn = sqlite3.connect(source_db)
    try:
        def label(item: dict) -> str:
            column, table = ("path", "images") if item["kind"] == "images" else ("filename", "documents")
            row = conn.execute(f"SELECT {column} FROM {table} WHERE id = ?", (item["id"],)).fetchone()
            return re.split(r"[\\/]", row[0])[-1] if row and row[0] else ""
        return [{**item, "label": label(item)} for item in left_out]
    finally:
        conn.close()


def last_publication(db, branch_id: str) -> HubPublication | None:
    return (db.query(HubPublication).filter(HubPublication.branch_id == branch_id)
            .order_by(HubPublication.id.desc()).first())


def review(session_factory, source_db: Path, hub: Hub, selection: dict,
           splits: Callable[[Path], list], progress) -> dict:
    """The contents of the package that would be sent, read out of that package."""
    progress("connecting", 0, 0)
    branch = hub.call("/branch")

    def look(package_db: Path) -> tuple[dict, dict]:
        contents = share_contents.describe(source_db, package_db)
        contents["splits_tree"] = splits(package_db)
        return contents, package_items(package_db)

    built = hub_package.build(source_db, None, branch["id"], branch["title"], source_db.parent / CACHE_DIR,
                              inspect=look, progress=progress, **selection)
    contents, items = built.inspected
    db = session_factory()
    try:
        changes = _changes(source_db, items, built.manifest["digest"], last_publication(db, branch["id"]))
    finally:
        db.close()
    contents["hub"] = {"digest": built.manifest["digest"], "title": branch["title"],
                       "left_out": _labelled(source_db, built.left_out), "changes": changes,
                       "first": branch.get("has_tree") is False, "personal": branch.get("personal") is True}
    return contents


def _sent_person(package_db: Path, person_id: int | None) -> str | None:
    """The stable id of somebody who is in the package, so that the hub never hears of anybody held back."""
    with closing(sqlite3.connect(package_db)) as db:
        row = db.execute("SELECT stable_id FROM persons WHERE id = ? AND NOT is_placeholder", (person_id,)).fetchone()
    return row and row[0]


def _nothing_waits(session_factory, hub: Hub, branch_id: str) -> None:
    """Once the hub has a tree of its own, it decides there what is sent to it and hears no decision
    from here. What was fetched before would then wait for ever, or be taken a second time."""
    db = session_factory()
    try:
        _settle(db, hub, branch_id)
        ours = db.query(HubSubmission).filter(HubSubmission.branch_id == branch_id)
        if waiting := ours.filter(HubSubmission.status == "new").count():
            raise HubError(f"{waiting} contributions still wait in the inbox of this app. Accept or reject them first: "
                           "after this the hub reviews what it is sent")
    finally:
        db.close()


def publish(session_factory, source_db: Path, hub: Hub, selection: dict, profile_id: int,
            reviewed: str, first: bool, progress, proband: int | None = None,
            seen: dict[str, int] | None = None) -> dict:
    """Build the package again and send it, if it is the reviewed one to the last byte. `first`: the
    review said that it becomes the tree of an empty hub. The hub refuses if it has one by now.
    `seen` is the highest number of each kind now, kept with the profile to tell later what is new.
    `proband` is whom the project has pinned: the hub's tree opens there."""
    progress("connecting", 0, 0)
    branch = hub.call("/branch")
    if first:
        _nothing_waits(session_factory, hub, branch["id"])
    cache = source_db.parent / CACHE_DIR
    cache.mkdir(exist_ok=True)
    for left_behind in (p for p in cache.iterdir() if p.is_dir()):    # the app was closed while sending
        shutil.rmtree(left_behind, ignore_errors=True)
    # Beside the cache and not in the system's folder, which can be small and in memory.
    with tempfile.TemporaryDirectory(dir=cache, ignore_cleanup_errors=True) as tmp:
        built = hub_package.build(source_db, Path(tmp) / "package.zip", branch["id"], branch["title"], cache,
                                  reviewed=reviewed, progress=progress, **selection,
                                  inspect=lambda package_db: (package_items(package_db), _sent_person(package_db, proband)))
        items, start = built.inspected
        answer = hub_package.send(built.path, hub.url, hub.key, progress=progress,
                                  to=f"package?first=true{f'&start={start}' if start else ''}" if first else "package")
        if first:
            from . import hub_home      # which needs this module itself
            try:
                hub_home.remember_first(source_db, built.path, built.manifest)
            except Exception as error:      # the hub has the tree; the first comparison only asks more
                print(f"The first publication could not be remembered: {type(error).__name__}")
    db = session_factory()
    try:
        row = HubPublication(
            branch_id=branch["id"], profile_id=profile_id, digest=built.manifest["digest"],
            published_at=built.manifest["published_at"], counts_json=json.dumps(built.manifest["counts"]),
            items_json=json.dumps(items, ensure_ascii=False))
        db.add(row)
        db.flush()
        # Only the last one is ever compared with.
        db.query(HubPublication).filter(
            HubPublication.branch_id == branch["id"], HubPublication.id != row.id).delete()
        if seen and (profile := db.get(ShareProfile, profile_id)):
            profile.options_json = json.dumps({**json.loads(profile.options_json or "{}"), "last_sent": seen}, ensure_ascii=False)
        db.commit()
    finally:
        db.close()
    return {"published_at": built.manifest["published_at"], "counts": built.manifest["counts"], "open": answer.get("open")}


# ── collecting ────────────────────────────────────────────────────────────────

def inbox_file(project_dir: Path, row: HubSubmission) -> Path | None:
    file = json.loads(row.file_json) if row.file_json else None
    return project_dir / INBOX_DIR / f"{row.hub_id}.{file['extension']}" if file else None


def _is_payload(payload: Any) -> bool:
    """Texts, and the four numbers of a box: the inbox is one list, which a single odd row would stop."""
    return isinstance(payload, dict) and all(
        isinstance(v, list) and len(v) == 4 and all(type(n) in (int, float) for n in v) if k == "box"
        else v is None or isinstance(v, str) for k, v in payload.items())


def _checked(item: Any, branch_id: str) -> HubSubmission | None:
    """A new row, or None for what this version does not understand. The hub is a machine on
    the internet, so nothing it says becomes a path or a type unchecked."""
    if not (isinstance(item, dict) and _ID.fullmatch(str(item.get("id"))) and str(item.get("kind")) in KINDS
            and _is_payload(item.get("payload")) and isinstance(item.get("created_at"), str | None)):
        return None
    file = item.get("file")
    if file is not None and not (isinstance(file, dict) and str(file.get("extension")) in FILE_TYPES
                                 and _SHA256.fullmatch(str(file.get("sha256")))):
        return None
    if item["kind"] == "photo" and file is None:
        return None
    return HubSubmission(
        hub_id=str(item["id"]), branch_id=branch_id, kind=item["kind"], author=str(item.get("author") or ""),
        sent_at=item.get("created_at"), payload_json=json.dumps(item["payload"], ensure_ascii=False),
        file_json=json.dumps({"name": str(file.get("name") or ""), "type": FILE_TYPES[file["extension"]],
                              "extension": file["extension"], "sha256": file["sha256"]},
                             ensure_ascii=False) if file else None,
        hub_has_file=bool(file and file.get("on_hub")))


def _is_saved(path: Path, sha256: str) -> bool:
    if not path.is_file():
        return False
    with open(path, "rb") as f:
        return hashlib.file_digest(f, "sha256").hexdigest() == sha256


def _download(hub: Hub, row: HubSubmission, path: Path) -> None:
    """Complete and on the disk, or not there at all."""
    path.parent.mkdir(parents=True, exist_ok=True)
    part, sha, size = path.with_name(path.name + ".part"), hashlib.sha256(), 0
    try:
        try:
            with hub.file(row.hub_id) as answer, open(part, "wb") as out:
                while chunk := answer.read(2**16):
                    size += len(chunk)
                    if size > MAX_FILE_BYTES:
                        raise HubError("A file is larger than the hub may accept", 413)
                    sha.update(chunk)
                    out.write(chunk)
                out.flush()
                os.fsync(out.fileno())
        except (OSError, http.client.HTTPException) as error:
            raise HubError(f"The file could not be saved: {error}") from error
        if sha.hexdigest() != json.loads(row.file_json)["sha256"]:
            raise HubError("A file arrived damaged", 422)
        os.replace(part, path)
    finally:
        part.unlink(missing_ok=True)


def _settle(db, hub: Hub, branch_id: str) -> None:
    """Tell the hub what has happened here: files that are saved, and decisions."""
    ours = db.query(HubSubmission).filter(HubSubmission.branch_id == branch_id)
    saved = ours.filter(HubSubmission.hub_has_file, HubSubmission.file_saved | (HubSubmission.status == "rejected"))
    decided = ours.filter(HubSubmission.hub_status != HubSubmission.status)
    # A hub with a tree of its own takes no decision from here. Its "not found" would look as if all were told.
    if not saved.count() and not decided.count() or is_personal(hub.key) or \
            hub.call("/submissions?limit=1").get("reviewed_here") is True:
        return

    def told(call: Callable[[], Any]) -> None:
        try:
            call()
        except HubError as error:
            if error.status not in (404, 409):    # gone there: nothing left to tell
                raise

    for row in saved.all():
        sha256 = json.loads(row.file_json)["sha256"]
        told(lambda: hub.call(f"/submissions/{row.hub_id}/saved", {"sha256": sha256}))
        row.hub_has_file = False
        db.commit()
    while row := decided.first():
        status = row.status
        told(lambda: hub.call(f"/submissions/{row.hub_id}/status", {"status": status}, "PUT"))
        row.hub_status = status
        db.commit()
        db.expire_all()


def collect(session_factory, project_dir: Path, hub: Hub, progress) -> dict:
    """Fetch what is new. A file is saved and recorded here before the hub is told that it
    may delete its own; stopping anywhere in between only means that a step is repeated."""
    branch_id = hub.call("/branch")["id"]
    items: list[dict] = []
    reviewed_there = False      # the hub has a tree of its own, and decides there what is sent for it
    while True:
        page = hub.call(f"/submissions?status=new&limit=200&offset={len(items)}")
        items += page["items"]
        reviewed_there = page.get("reviewed_here") is True
        if not page["items"] or len(items) >= page["total"]:
            break
    db = session_factory()
    try:
        added, unknown, errors = 0, 0, []
        for number, item in enumerate(items):
            progress("fetching", number, len(items))
            row = db.query(HubSubmission).filter(HubSubmission.hub_id == str(item.get("id"))).first() \
                if isinstance(item, dict) else None
            if row is None:
                row = _checked(item, branch_id)
                if row is None:
                    unknown += 1
                    continue
                db.add(row)
                db.commit()
                added += 1
            # Without a file, confirmed before, or fetched by another machine and gone.
            if row.status != "new" or not row.hub_has_file:
                continue
            path, sha256 = inbox_file(project_dir, row), json.loads(row.file_json)["sha256"]
            try:
                if not _is_saved(path, sha256):
                    _download(hub, row, path)
            except HubError as error:
                if error.status is None:
                    raise
                errors.append(str(error))
                continue
            row.file_saved = True
            db.commit()
        _settle(db, hub, branch_id)
        return {"added": added, "unknown": unknown, "errors": errors[:5], "reviewed_there": reviewed_there}
    finally:
        db.close()


def settle(session_factory, hub: Hub) -> None:
    """After a decision, without holding it up."""
    branch_id = hub.call("/branch")["id"]
    db = session_factory()
    try:
        _settle(db, hub, branch_id)
    finally:
        db.close()
