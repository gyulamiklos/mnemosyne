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

_state: dict = {
    "running": False,
    "missing_images": 0,   # missing after this pass, in total
    "newly_missing": 0,    # became missing during this pass
    "recovered": 0,        # were missing, file found again
}
_lock = threading.Lock()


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


def _run(session_factory) -> None:
    from .database import Image as DBImage

    result = (0, 0, 0)
    db = session_factory()
    try:
        result = mark_missing(db, db.query(DBImage).all())
    finally:
        db.close()
        with _lock:
            _state["running"] = False
            _state["missing_images"], _state["newly_missing"], _state["recovered"] = result


def start(session_factory) -> bool:
    """Kick off a check pass for the active project. No-op if one is already
    running or a scan is running."""
    from . import scanner as scanner_mod

    with _lock:
        if _state["running"]:
            return False
        _state["running"] = True

    if scanner_mod.get_status()["running"]:
        with _lock:
            _state["running"] = False
        return False

    threading.Thread(target=_run, args=(session_factory,), daemon=True, name="gallery-maintenance").start()
    return True
