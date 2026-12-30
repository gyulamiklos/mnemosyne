#!/usr/bin/env python3
"""A hub and the desktop backend that filled it, for scripts/browser/hub_take_home.mjs.

    MNEMOSYNE_APP_DIR=<scratch> scripts/hub_take_home.py <empty folder>

The app has the invented family of tests/sample_family.py, with its private records. It sends the tree to
the hub; then an administrator goes on working there, and the owner of the app here. Between the app and
the hub stands `Between` of tests/test_hub_take_home.py: every request is kept as a file in `said`, with the
packages in it unpacked. Prints one line of JSON when it is ready and runs until it is stopped.
"""

import json
import os
import re
import signal
import socketserver
import sqlite3
import sys
import threading
from contextlib import closing
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path[:0] = [str(ROOT), str(ROOT / "scripts"), str(ROOT / "tests")]

from hub_sample import ADMIN, EDITOR, PASSWORD, Browser, picture, run, start  # noqa: E402
from hub_two_apps import app_answers, desktop, publish  # noqa: E402


def main() -> None:
    if "MNEMOSYNE_APP_DIR" not in os.environ or len(sys.argv) != 2:
        raise SystemExit(__doc__)
    folder = Path(sys.argv[1]).resolve()
    data, app_dir, said = (folder / name for name in ("data", "app", "said"))
    for made in (data, app_dir, said):
        made.mkdir(parents=True)
    signal.signal(signal.SIGTERM, lambda *_: sys.exit(0))
    import sample_family
    from test_hub_take_home import Between, opened

    class Kept(Between):
        """Puts what was said on the disk, where the script in the browser can search it."""
        said = type("Files", (list,), {"append": lambda self, body: (
            list.append(self, None), (said / f"{len(self):04}").write_bytes(opened(body)))})()

    project = sample_family.build(app_dir)
    running = []
    try:
        hub, address = start(data)
        running.append(hub)
        app, app_address = desktop(app_dir)
        running.append(app)
        app_answers(app_address, app)
        Kept.to = address
        between = socketserver.ThreadingTCPServer(("127.0.0.1", 0), Kept)
        between.daemon_threads = True
        threading.Thread(target=between.serve_forever, daemon=True).start()
        way = f"http://127.0.0.1:{between.server_address[1]}"

        key = re.search(r"^Publisher key: +(\S+)$", run(data, "create", "Oak family"), re.M)[1]
        run(data, "administrator", ADMIN, said=PASSWORD + "\n")
        here = Browser(app_address)
        here("/api/hub/settings", {"url": way, "key": key}, "PUT")
        publish(here)

        there = Browser(address)
        there("/api/session", {"name": ADMIN, "password": PASSWORD})
        invited = there("/api/admin/invitations", {"name": EDITOR, "role": "editor", "person_id": None})
        editor = Browser(address)
        editor("/api/invitations/accept", {"token": invited["path"].partition("#")[2], "name": EDITOR, "password": PASSWORD})
        # Reviewed: whoever is new publishes their own changes.
        account = next(m["id"] for m in there("/api/admin/members")["accounts"] if m["name"] == EDITOR)
        there(f"/api/admin/members/{account}/publishes", {"publishes": False}, "PUT")

        with closing(sqlite3.connect(project / "photo_organizer.db")) as db:
            ids = {first: number for number, first in db.execute("SELECT id, first_name FROM persons")}
        # The hub gives numbers of its own.
        theirs = {p["first_name"]: p["id"] for p in there("/api/persons") if p["first_name"]}
        papers = {d["title"]: d["id"] for d in there("/api/documents")}
        letter, contract = papers["Clara's letter"], papers["Shared contract"]
        fair = next(e["id"] for e in there("/api/events") if e["title"] == "Village fair")

        # Others go on working on the hub.
        def live(path, body=None, method=None, **more):
            return there(path, body, method, tree=True, **more)
        live(f"/api/persons/{theirs['Clara']}", {"occupation": "méhész", "birth_place": "Malom utca"}, "PATCH")
        live(f"/api/persons/{theirs['Emil']}", {"nickname": "Milu"}, "PATCH")
        live(f"/api/documents/{letter}", {"description": "Másik leírás"}, "PATCH")
        photo = live("/api/uploads/photo", picture("Harvest"), about={"filename": "harvest.jpg"})["id"]
        event = live("/api/events", {"title": "Aratás", "date": "1900-08", "person_id": theirs["Clara"]})["id"]
        live(f"/api/events/{event}/images", {"image_id": photo})
        rent = live("/api/uploads/document", "A malom bérlete".encode(), about={"filename": "berlet.txt"})["id"]
        live(f"/api/documents/{rent}/persons/{theirs['Clara']}", method="POST")
        for gone in (f"/api/persons/{theirs['Leo']}", f"/api/events/{fair}", f"/api/documents/{contract}"):
            live(gone, method="DELETE")

        # And the owner of the app here.
        here(f"/api/persons/{ids['Emil']}", {"nickname": "Emi"}, "PATCH")
        here(f"/api/persons/{ids['Jonas']}", {"religion": "evangélikus", "education": "KEPTHOME"}, "PATCH")
        nina = here("/api/persons", {"first_name": "Nina", "last_name": "Sample", "birth_year": 1999, "name": "Sample Nina"})["id"]
        here("/api/relations", {"type": "parent", "person_a_id": ids["Jonas"], "person_b_id": nina})
        rolf = here("/api/persons", {"first_name": "KEPTHOME", "last_name": "Sample", "name": "Sample KEPTHOME"})["id"]
        here("/api/relations", {"type": "parent", "person_a_id": ids["Jonas"], "person_b_id": rolf})
        sled = project / "imported" / "sled.jpg"
        sled.parent.mkdir(exist_ok=True)
        sled.write_bytes(picture("Sled"))
        with closing(sqlite3.connect(project / "photo_organizer.db", timeout=20)) as db, db:
            photo = db.execute("INSERT INTO images (stable_id, path, mtime, scan_status) VALUES (?, ?, 1, 'done')",
                               ("22222222-0000-4000-8000-000000000001", str(sled))).lastrowid
            # With Jonas on it: a photo of nobody stays at home, and its event with it.
            db.execute("INSERT INTO faces (image_id, bbox_json, embedding, det_score, cluster_id) VALUES "
                       "(?, '[1,1,20,20]', ?, 0.9, (SELECT id FROM clusters WHERE person_id = ?))",
                       (photo, sample_family._embedding(photo), ids["Jonas"]))
        ride = here("/api/events", {"title": "Szánkózás", "date": "1931-01", "person_id": ids["Jonas"]})["id"]
        here(f"/api/events/{ride}/images", {"image_id": photo})

        print(json.dumps({"address": address, "way": way, "app": app_address, "password": PASSWORD, "admin": ADMIN, "editor": EDITOR,
                          "publisher": key, "secret": sample_family.MARKER, "kept": "KEPTHOME", "said": str(said),
                          "db": str(project / "photo_organizer.db"), "ids": ids}, ensure_ascii=False), flush=True)
        hub.wait()
    finally:
        for process in running:
            process.terminate()
        for process in running:
            process.wait(20)


if __name__ == "__main__":
    main()
