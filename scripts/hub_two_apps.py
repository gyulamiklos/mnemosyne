#!/usr/bin/env python3
"""A hub and two real desktop backends, for scripts/browser/hub_upload.mjs and scripts/browser/hub_empty.mjs.

    MNEMOSYNE_APP_DIR=<scratch> scripts/hub_two_apps.py <empty folder> [--empty | --empty-branch]

A's app has the invented family of tests/sample_family.py and fills the hub with it. B's has that of
tests/other_family.py, which overlaps with it. Two editors are there for B, one for each size of screen.
With --empty nothing is sent and there is no branch, with --empty-branch one made in the terminal: only
A's app is there, and what the hub has written so far is in `log`.
Prints one line of JSON when it is ready and runs until it is stopped.
"""

import json
import os
import re
import signal
import socket
import sqlite3
import subprocess
import sys
import time
from contextlib import closing
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path[:0] = [str(ROOT), str(ROOT / "scripts"), str(ROOT / "tests")]

from hub_sample import ADMIN, PASSWORD, Browser, run, start, wait_for  # noqa: E402

EDITORS = {"390": "Mintavölgyi Péter", "1440": "Mesevári Lili"}


def desktop(app_dir: Path) -> tuple[subprocess.Popen, str]:
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        port = s.getsockname()[1]
    with open(app_dir / "server.log", "ab") as log:
        process = subprocess.Popen(
            [sys.executable, "-m", "uvicorn", "backend.main:app", "--host", "127.0.0.1", "--port", str(port)],
            cwd=ROOT, env={**os.environ, "MNEMOSYNE_APP_DIR": str(app_dir)}, stdout=log, stderr=log)
    return process, f"http://127.0.0.1:{port}"


def app_answers(address: str, process: subprocess.Popen) -> None:
    if not wait_for(address + "/api/projects", process):
        raise SystemExit("a desktop backend does not start")


def publish(app: Browser) -> None:
    """The calls of the app's own page: a profile, the review, and what was reviewed is sent."""
    def finished(job: str) -> dict:
        while (state := app("/api/hub/publish/status"))["running"]:
            time.sleep(0.05)
        if state["id"] != job or state["error"]:
            raise SystemExit(f"A cannot publish: {state}")
        return state["result"]
    selection = {"rules": {"include": [{"rule": "everyone"}], "ask": None}, "options": {"living_policy": "include"}}
    profile = app("/api/share-profiles", {"name": "Everybody", **selection})
    seen = finished(app("/api/hub/review", selection)["job"])["hub"]
    finished(app("/api/hub/publish", {"profile_id": profile["id"], "digest": seen["digest"], "first": seen["first"]})["job"])


def main() -> None:
    empty = sys.argv[2:]
    if "MNEMOSYNE_APP_DIR" not in os.environ or empty not in ([], ["--empty"], ["--empty-branch"]) or len(sys.argv) < 2:
        raise SystemExit(__doc__)
    folder = Path(sys.argv[1]).resolve()
    data, a_dir, b_dir = (folder / name for name in ("data", "a", "b"))
    for made in (data, a_dir, b_dir):
        made.mkdir(parents=True)
    signal.signal(signal.SIGTERM, lambda *_: sys.exit(0))
    import other_family
    import sample_family
    with closing(sqlite3.connect(sample_family.build(a_dir) / "photo_organizer.db")) as db:
        clara = db.execute("SELECT stable_id FROM persons WHERE first_name = 'Clara'").fetchone()[0]
    other_family.build(b_dir, clara)
    running = []
    try:
        hub, address = start(data)
        running.append(hub)
        a, a_address = desktop(a_dir)
        running.append(a)
        if empty:
            app_answers(a_address, a)
            if empty == ["--empty-branch"]:
                run(data, "create", "Oak family")
            run(data, "administrator", ADMIN, said=PASSWORD + "\n")
            print(json.dumps({"address": address, "app": a_address, "password": PASSWORD, "admin": ADMIN,
                              "secret": sample_family.MARKER, "log": str(data) + ".log"}, ensure_ascii=False), flush=True)
            hub.wait()
            return
        b, b_address = desktop(b_dir)
        running.append(b)
        app_answers(a_address, a)
        app_answers(b_address, b)
        key = re.search(r"^Publisher key: +(\S+)$", run(data, "create", "Oak family"), re.M)[1]
        run(data, "administrator", ADMIN, said=PASSWORD + "\n")
        app = Browser(a_address)
        app("/api/hub/settings", {"url": address, "key": key}, "PUT")
        publish(app)
        admin = Browser(address)
        admin("/api/session", {"name": ADMIN, "password": PASSWORD})
        for name in EDITORS.values():
            invited = admin("/api/admin/invitations", {"name": name, "role": "editor", "person_id": None})
            Browser(address)("/api/invitations/accept",
                             {"token": invited["path"].partition("#")[2], "name": name, "password": PASSWORD})
        for account in admin("/api/admin/members")["accounts"]:
            if account["name"] in EDITORS.values():         # their proposals are what the review is tried with
                admin(f"/api/admin/members/{account['id']}/publishes", {"publishes": False}, "PUT")
        print(json.dumps({"address": address, "app": b_address, "password": PASSWORD, "admin": ADMIN, "editors": EDITORS,
                          "secret": sample_family.MARKER}, ensure_ascii=False), flush=True)
        hub.wait()
    finally:
        for process in running:
            process.terminate()
        for process in running:
            process.wait(20)


if __name__ == "__main__":
    main()
