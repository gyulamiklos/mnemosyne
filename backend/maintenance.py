"""
Quiet gallery maintenance.

Photos referenced by the DB can vanish from disk outside the app — moved,
deleted in the OS, or simply on a drive that is not plugged in, or a project
opened on another machine. This pass checks every image of the project against
the disk and **marks** the ones it cannot see (`images.missing_since`); it
clears the mark when a file is back. It never deletes: an absent file is far
more often an unmounted drive than a deleted photo, and deleting would take the
faces, their clusters and person links with it. The user removes missing
images from the "Missing photos" view, through the normal delete path.

Runs once per project activation, in a background thread, so opening a
project is never blocked by it. All public functions are thread-safe.
"""

from __future__ import annotations

import threading
from datetime import datetime
from pathlib import Path

from sqlalchemy import func

_state: dict = {
    "running": False,
    "missing_images": 0,   # missing after this pass, in total
    "newly_missing": 0,    # became missing during this pass
    "recovered": 0,        # were missing, file found again
    "unreachable_roots": 0,  # library roots whose folder is not on this machine
    "released_duplicates": 0,  # photos no scan would have taken up, waiting again
}
_lock = threading.Lock()
_again = None      # the session factory of a check asked for while one was running


def get_status() -> dict:
    with _lock:
        return dict(_state)


def mark_missing(db, images) -> tuple[int, int, int]:
    """Set or clear `missing_since` on each image by whether its file exists.
    Commits. Returns (missing in total, newly missing, recovered). Shared with
    `scanner.py` so a scan and the maintenance pass agree on what "missing" means."""
    now = datetime.now()
    missing = newly = recovered = 0
    for img in images:
        if Path(img.path).exists():
            if img.missing_since is not None:
                img.missing_since = None
                recovered += 1
        else:
            missing += 1
            if img.missing_since is None:
                img.missing_since = now
                newly += 1
    db.commit()
    return missing, newly, recovered


def _release_orphan_duplicates(db, images) -> int:
    """A photo marked as a skipped duplicate whose original no longer exists
    is an ordinary photo that nobody will ever scan: the duplicate banner counts
    it and the review list, which groups by original, cannot show it. Deleting
    an original used to leave these behind, and an archive can carry them in.
    Set them back to `pending`, as the review's *keep* action does."""
    ids = {img.id for img in images}
    released = 0
    for img in images:
        if img.scan_status in ("exact_duplicate", "near_duplicate") and img.duplicate_of not in ids:
            img.scan_status = "pending"
            img.duplicate_of = None
            released += 1
    if released:
        db.commit()
    return released


def _release_never_scanned(db) -> int:
    """A photo pulled from the hub used to arrive as `done` although nobody had looked for
    faces on it, so no scan ever took it up. A real scan leaves its time, and a face found
    by one has an embedding; a photo with neither goes back to `pending`."""
    from .database import Face as DBFace, Image as DBImage

    found = db.query(DBFace.id).filter(DBFace.image_id == DBImage.id, func.length(DBFace.embedding) > 0)
    released = db.query(DBImage).filter(
        DBImage.scan_status == "done", DBImage.scanned_at.is_(None), ~found.exists(),
    ).update({"scan_status": "pending"}, synchronize_session=False)
    if released:
        db.commit()
    return released


def _run(session_factory) -> None:
    """One pass, and another one if it was asked for meanwhile (`start(again=True)`)."""
    global _again
    while session_factory:
        following = None
        try:
            _check(session_factory)
        finally:
            with _lock:
                following, _again = _again, None
                _state["running"] = following is not None
        session_factory = following


def _check(session_factory) -> None:
    """Images of a library root whose folder is not reachable here are not
    checked at all — the whole folder being absent says nothing about any one
    photo in it — and a mark left on them from before is cleared, so the
    Missing filter only ever lists photos that are gone from a folder that is
    there. The UI asks where such a root is instead (library_roots.py)."""
    from .database import Image as DBImage
    from . import library_roots

    result = (0, 0, 0)
    unreachable = 0
    released = 0
    db = session_factory()
    try:
        _pid, pdir, rcfg = library_roots.active_context()
        roots = library_roots.roots_with_locations(db, pdir, rcfg)
        reachable = {r["id"] for r in roots if r["reachable"]}
        unreachable = len(roots) - len(reachable)
        images = db.query(DBImage).all()
        released = _release_orphan_duplicates(db, images) + _release_never_scanned(db)
        check, parked = [], []
        for img in images:
            (check if img.root_id is None or img.root_id in reachable else parked).append(img)
        for img in parked:
            img.missing_since = None
        result = mark_missing(db, check)
    finally:
        db.close()
        with _lock:
            _state["missing_images"], _state["newly_missing"], _state["recovered"] = result
            _state["unreachable_roots"] = unreachable
            _state["released_duplicates"] = released


def start(session_factory, again: bool = False) -> bool:
    """Kick off a check pass for the active project. No-op if one is already
    running or a scan is running. `again`: a check that is running began before
    something it looks at has changed, so another one follows it."""
    global _again
    from . import scanner as scanner_mod

    with _lock:
        if _state["running"]:
            if again:
                _again = session_factory
            return again
        _state["running"] = True

    if scanner_mod.get_status()["running"]:
        with _lock:
            _state["running"] = False
        return False

    threading.Thread(target=_run, args=(session_factory,), daemon=True, name="gallery-maintenance").start()
    return True
