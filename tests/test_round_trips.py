"""Every export and import path together, with everything added in this run:
a photo dated by hand, several occupations and schools, and an event left out of a share profile.
Also real archives produced by commit `e083da7` from a git worktree."""

import io
import json
import os
import shutil
import socketserver
import sqlite3
import subprocess
import sys
import tempfile
import threading
import time
import unittest
import urllib.request
import uuid
import zipfile
from contextlib import closing
from pathlib import Path
from unittest import mock

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
sys.path.insert(0, str(Path(__file__).resolve().parent))

import sample_family as sample
from sample_family import CLARA, GROUP, LANDSCAPE, MARKER, OTTO
from test_backend import ROOT as BACKEND_ROOT, Server, dump
from test_hub import HubCase
from test_hub_accounts import WithAccounts
from test_hub_take_home import Between, opened
from test_share_archive import COPY, EVENT, KEPT, PAPER, PAPER_PHOTO, PHOTO, SCENE, extend
from backend import positions
from hub.package_format import connection_code

BEFORE = "e083da7"
FILE_DATE = "2019-07-08 10:20:30.000000"
GIVEN_DATES = {OTTO: "1931", GROUP: "1950s", CLARA: "1950-03"}
JOBS = [
    {"what": "miller", "place": "Exampleville", "date_from": "1870", "date_to": "1885-03"},
    {"what": "innkeeper", "place": "The Golden Example", "date_from": "1885-04-01"},
    {"what": "beekeeper"},
]
SCHOOLS = [
    {"what": "milling", "place": "Example Trade School", "date_from": "1864", "date_to": "1868"},
    {"place": "Village school"},
]
WHOLE_POSITIONS = {"occupation": JOBS, "education": SCHOOLS}
EVERYONE = {"include": [{"rule": "everyone"}], "ask": None}
OPEN = {"living_policy": "include"}


def upload(port: int, path: str, data: bytes, filename: str = "archive.zip") -> dict:
    edge = uuid.uuid4().hex
    body = (
        f'--{edge}\r\nContent-Disposition: form-data; name="file"; filename="{filename}"\r\n'
        "Content-Type: application/zip\r\n\r\n"
    ).encode() + data + f"\r\n--{edge}--\r\n".encode()
    request = urllib.request.Request(
        f"http://127.0.0.1:{port}{path}",
        body,
        {"Content-Type": f"multipart/form-data; boundary={edge}"},
    )
    with urllib.request.urlopen(request, timeout=60) as answer:
        return json.loads(answer.read())


def wait_maintenance(call) -> None:
    deadline = time.monotonic() + 30
    while call("/api/maintenance/status")["running"]:
        if time.monotonic() > deadline:
            raise TimeoutError("maintenance still running")
        time.sleep(0.05)


def populate_new_features(project: Path) -> Path:
    """Extend the invented family with dated photos, multiple positions and an outing event."""
    extend(project)
    db = project / "photo_organizer.db"
    with closing(sqlite3.connect(db, timeout=20)) as conn, conn:
        conn.execute("UPDATE images SET exif_date = ?, mtime = CAST(id AS REAL)", (FILE_DATE,))
        for image_id, given in GIVEN_DATES.items():
            conn.execute("UPDATE images SET given_date = ? WHERE id = ?", (given, image_id))
        for kind, value in WHOLE_POSITIONS.items():
            positions.write(conn, 1, kind, value)
        positions.write(conn, 15, "occupation", [{"what": "clerk", "date_from": "1995"}, {"what": "driver"}])
    return db


def inspect_zip(data: bytes) -> tuple[dict[str, bytes], dict[str, set[int]]]:
    with zipfile.ZipFile(io.BytesIO(data)) as zf:
        if zf.testzip() is not None:
            raise AssertionError("corrupt ZIP")
        files = {name: zf.read(name) for name in zf.namelist()}
    tables = {}
    if "project.db" in files:
        with tempfile.TemporaryDirectory() as tmp:
            db = Path(tmp) / "project.db"
            db.write_bytes(files["project.db"])
            with closing(sqlite3.connect(db)) as conn:
                present = {r[0] for r in conn.execute("SELECT name FROM sqlite_master WHERE type='table'")}
                for table in (
                    "persons", "images", "documents", "events", "sources", "person_notes",
                    "person_positions", "library_roots", "share_profiles", "share_decisions",
                ):
                    tables[table] = (
                        {r[0] for r in conn.execute(f"SELECT id FROM {table}")}
                        if table in present else set()
                    )
    return files, tables


class LocalRoundTrips(unittest.TestCase):
    """ZIP, merge-import, GEDCOM and shared archive on one family with all new features."""

    @classmethod
    def setUpClass(cls):
        cls.app = Path(tempfile.mkdtemp())
        cls.addClassCleanup(shutil.rmtree, cls.app, True)
        cls.project = sample.build(cls.app)
        cls.db = populate_new_features(cls.project)
        server = Server(cls.app)
        cls.call = staticmethod(server.__enter__())
        cls.addClassCleanup(server.__exit__)
        cls.port = server.port
        cls.home = sample.PROJECT_ID
        # One share profile that leaves out the outing event, plus a photo marked "never anywhere".
        cls.profile = cls.call(
            "/api/share-profiles",
            {"name": "Cousins", "rules": EVERYONE, "options": OPEN},
        )
        cls.call(
            f"/api/share-profiles/{cls.profile['id']}/decide",
            {"kind": "events", "ids": [EVENT], "answer": "never"},
        )
        cls.call(
            "/api/share-profiles/anywhere",
            {"kind": "images", "ids": [SCENE], "never": True},
            raw=True,
        )

    def go_home(self):
        wait_maintenance(self.call)
        self.call(f"/api/projects/{self.home}/activate", {}, "POST")

    def activate(self, project_id: str):
        wait_maintenance(self.call)
        self.call(f"/api/projects/{project_id}/activate", {}, "POST")

    def project_db(self, project_id: str) -> Path:
        return self.app / "projects" / project_id / "photo_organizer.db"

    def sql(self, db: Path, query: str, *args):
        with closing(sqlite3.connect(db, timeout=20)) as conn, conn:
            return conn.execute(query, args).fetchall()

    def assert_no_words(self, files: dict[str, bytes], *words: str):
        for name, blob in files.items():
            for word in words:
                self.assertNotIn(word, name)
                self.assertNotIn(word.encode(), blob, f"{word} in {name}")

    def assert_db_clean(self, project_id: str, *words: str):
        folder = self.app / "projects" / project_id
        for path in folder.rglob("*"):
            if path.is_file():
                blob = path.read_bytes()
                for word in words:
                    self.assertNotIn(word, str(path.relative_to(folder)))
                    self.assertNotIn(word.encode(), blob, f"{word} in {path.name}")

    def photo_dates(self, db: Path) -> dict[str, tuple[str | None, str | None]]:
        return {
            sid: (given, (exif or "")[:10] or None)
            for sid, given, exif in self.sql(db, "SELECT stable_id, given_date, exif_date FROM images")
        }

    def otto_positions(self, db: Path) -> dict:
        with closing(sqlite3.connect(db, timeout=20)) as conn:
            [(otto_id,)] = conn.execute("SELECT id FROM persons WHERE first_name = 'Otto'").fetchall()
            return positions.read(conn)[otto_id]

    def stable(self, table: str, row_id: int) -> str:
        [(sid,)] = self.sql(self.db, f"SELECT stable_id FROM {table} WHERE id = ?", row_id)
        return sid

    def test_project_zip_out_and_in(self):
        data = self.call("/api/projects/export", raw=True)
        files, tables = inspect_zip(data)
        self.assert_no_words(files, MARKER)
        self.assertEqual((tables["share_profiles"], tables["share_decisions"]), (set(), set()))
        self.assertIn(EVENT, tables["events"], "plain ZIP knows no share profile")
        self.assertIn(SCENE, tables["images"], "plain ZIP ignores never-anywhere")

        imported = upload(self.port, "/api/projects/import", data)["id"]
        self.addCleanup(self.go_home)
        self.assert_db_clean(imported, MARKER)
        db = self.project_db(imported)
        dates = self.photo_dates(db)
        for image_id, expected in GIVEN_DATES.items():
            self.assertEqual(dates[self.stable("images", image_id)], (expected, "2019-07-08"))
        self.assertEqual(self.otto_positions(db), WHOLE_POSITIONS)
        self.assertEqual(
            self.sql(db, "SELECT occupation, education FROM persons WHERE first_name = 'Otto'"),
            [("miller", "milling")],
        )
        self.assertEqual(
            {r[0] for r in self.sql(db, "SELECT id FROM persons WHERE is_placeholder = 1")},
            sample.PLACEHOLDERS,
        )

    def test_merge_import_and_rollback(self):
        data = self.call("/api/projects/export", raw=True)
        # Into an empty project: everything new arrives, and rollback removes it cleanly.
        empty = self.call("/api/projects", {"name": "Empty merge"})["id"]
        self.activate(empty)
        self.addCleanup(self.go_home)
        seen = upload(self.port, "/api/import/merge/preview", data)
        self.call(
            "/api/import/merge/confirm",
            {
                "token": seen["token"],
                "options": {},
                "decisions": [
                    {"incoming_id": p["incoming_id"], "action": "create", "merge_with_id": None}
                    for p in seen["persons"]
                ],
            },
        )
        self.assert_db_clean(empty, MARKER)
        empty_db = self.project_db(empty)
        by_name = {
            Path(p).name.split("_", 1)[-1]: given
            for p, given in self.sql(empty_db, "SELECT path, given_date FROM images")
        }
        self.assertEqual(
            {k: by_name[k] for k in ("otto.jpg", "group.jpg", "clara.jpg")},
            {"otto.jpg": "1931", "group.jpg": "1950s", "clara.jpg": "1950-03"},
        )
        self.assertEqual(self.otto_positions(empty_db), WHOLE_POSITIONS)
        self.assertEqual(
            self.sql(empty_db, "SELECT COUNT(*) FROM share_decisions"),
            [(0,)],
        )
        self.call("/api/import/gedcom/rollback", method="POST")
        self.assertEqual(
            (
                self.sql(empty_db, "SELECT COUNT(*) FROM persons"),
                self.sql(empty_db, "SELECT COUNT(*) FROM person_positions"),
                self.sql(empty_db, "SELECT COUNT(*) FROM images"),
            ),
            ([(0,)], [(0,)], [(0,)]),
        )

        # Into an existing project: fills missing given_date, preserves existing given_date, adds positions.
        self.go_home()
        self.call(f"/api/persons/1", {"occupations": "miller"}, "PATCH")
        self.sql(self.db, "UPDATE images SET given_date = NULL WHERE id = ?", GROUP)
        self.sql(self.db, "UPDATE images SET given_date = '1932' WHERE id = ?", OTTO)
        self.addCleanup(self.call, "/api/persons/1", {"occupations": JOBS, "educations": SCHOOLS}, "PATCH")
        self.addCleanup(self.sql, self.db, "UPDATE images SET given_date = ? WHERE id = ?", "1950s", GROUP)
        self.addCleanup(self.sql, self.db, "UPDATE images SET given_date = ? WHERE id = ?", "1931", OTTO)

        seen = upload(self.port, "/api/import/merge/preview", data)
        self.call(
            "/api/import/merge/confirm",
            {
                "token": seen["token"],
                "options": {},
                "decisions": [
                    {"incoming_id": p["incoming_id"], "action": "merge", "merge_with_id": p["incoming_id"]}
                    for p in seen["persons"]
                ],
            },
        )
        self.assertEqual(self.otto_positions(self.db), WHOLE_POSITIONS)
        self.assertEqual(
            self.sql(self.db, "SELECT id, given_date FROM images WHERE id IN (?, ?) ORDER BY id", GROUP, OTTO),
            [(GROUP, "1950s"), (OTTO, "1932")],
        )
        self.call("/api/import/gedcom/rollback", method="POST")
        self.assertEqual(self.otto_positions(self.db)["occupation"], "miller")
        self.assertEqual(
            self.sql(self.db, "SELECT id, given_date FROM images WHERE id IN (?, ?) ORDER BY id", GROUP, OTTO),
            [(GROUP, None), (OTTO, "1932")],
        )

    def test_gedcom_both_ways(self):
        data = self.call("/api/export/gedcom?photo_mode=all", raw=True)
        files, _ = inspect_zip(data)
        self.assert_no_words(files, MARKER)
        ged = files["family.ged"].decode("utf-8").replace("\r\n", "\n")
        self.assertIn("1 OCCU miller\n2 DATE FROM 1870 TO MAR 1885\n2 PLAC Exampleville\n", ged)
        self.assertIn("1 OCCU beekeeper\n", ged)
        self.assertIn("1 EDUC\n2 PLAC Village school\n", ged)

        empty = self.call("/api/projects", {"name": "Empty gedcom"})["id"]
        self.activate(empty)
        self.addCleanup(self.go_home)
        seen = upload(self.port, "/api/import/gedcom/preview", data, filename="family.zip")
        self.call(
            "/api/import/gedcom/confirm",
            {
                "token": seen["token"],
                "options": {},
                "decisions": [
                    {"xref": p["xref"], "action": "create", "merge_with_id": None}
                    for p in seen["persons"]
                ],
            },
        )
        self.assert_db_clean(empty, MARKER)
        empty_db = self.project_db(empty)
        self.assertEqual(self.otto_positions(empty_db), WHOLE_POSITIONS)
        events = {r[0] for r in self.sql(empty_db, "SELECT title FROM events")}
        self.assertIn("Village fair", events)
        self.assertIn(f"{KEPT} outing", events)

    def test_shared_archive_out_and_in(self):
        data = self.call(f"/api/share-profiles/{self.profile['id']}/export", raw=True)
        files, tables = inspect_zip(data)
        self.assert_no_words(files, MARKER, KEPT)
        self.assertEqual((tables["share_profiles"], tables["share_decisions"]), (set(), set()))
        self.assertNotIn(EVENT, tables["events"])
        self.assertFalse({PHOTO, COPY, PAPER_PHOTO, SCENE} & tables["images"])
        self.assertNotIn(PAPER, tables["documents"])
        self.assertFalse({50, 51} & tables["sources"])
        self.assertNotIn(1, tables["library_roots"], "empty folder root stays home")
        self.assertNotIn("rules", json.loads(files["share.json"]))

        imported = upload(self.port, "/api/projects/import", data)["id"]
        self.addCleanup(self.go_home)
        self.assert_db_clean(imported, MARKER, KEPT)
        db = self.project_db(imported)
        dates = self.photo_dates(db)
        for image_id, expected in GIVEN_DATES.items():
            self.assertEqual(dates[self.stable("images", image_id)], (expected, "2019-07-08"))
        self.assertEqual(self.otto_positions(db), WHOLE_POSITIONS)
        self.assertNotIn(self.stable("images", SCENE), dates)


class HubRoundTrip(WithAccounts, HubCase):
    """Empty hub -> admin code -> publish with left-out event, dated photos and positions -> edit on hub -> take home."""

    @classmethod
    def setUpClass(cls):
        super().setUpClass()
        cls.app = cls.root / "app"
        cls.app.mkdir()
        cls.project = sample.build(cls.app)
        cls.db_path = populate_new_features(cls.project)

        Between.to, Between.said = f"http://127.0.0.1:{cls.hub.port}", []
        between = socketserver.ThreadingTCPServer(("127.0.0.1", 0), Between)
        between.daemon_threads = True
        threading.Thread(target=between.serve_forever, daemon=True).start()
        cls.addClassCleanup(between.server_close)
        cls.addClassCleanup(between.shutdown)
        cls.between = f"http://127.0.0.1:{between.server_address[1]}"

        server = Server(cls.app)
        cls.local = staticmethod(server.__enter__())
        cls.addClassCleanup(server.__exit__)

    def wait_job(self, status_path: str, job_id: str) -> dict:
        deadline = time.monotonic() + 60
        while (state := self.local(status_path))["running"]:
            self.assertLess(time.monotonic(), deadline)
            time.sleep(0.05)
        self.assertEqual((state["id"], state["error"]), (job_id, None))
        return state["result"]

    def here(self, query: str, *args):
        with closing(sqlite3.connect(self.db_path, timeout=20)) as conn, conn:
            return conn.execute(query, args).fetchall()

    def test_empty_hub_publish_edit_and_take_home(self):
        # Start with a genuinely empty hub (no branch in use).
        self.db("UPDATE branches SET revoked_at = 1")
        key = self.hub("/api/key", {"title": "Sample family"}, cookie=self.ada).json()["key"]
        connected = self.local("/api/hub/connect", {"code": connection_code(self.between, key)})
        self.assertTrue(connected["configured"])
        self.assertEqual(self.local("/api/hub/tree"), {"has_tree": False})

        profile = self.local("/api/share-profiles", {"name": "Family", "rules": EVERYONE, "options": OPEN})
        self.local(f"/api/share-profiles/{profile['id']}/decide", {"kind": "events", "ids": [EVENT], "answer": "never"})
        self.local(
            "/api/share-profiles/anywhere",
            {"kind": "images", "ids": [SCENE], "never": True},
            raw=True,
        )

        seen = self.wait_job(
            "/api/hub/publish/status",
            self.local("/api/hub/review", {"rules": EVERYONE, "options": OPEN, "profile_id": profile["id"]})["job"],
        )["hub"]
        self.assertTrue(seen["first"])
        self.wait_job(
            "/api/hub/publish/status",
            self.local("/api/hub/publish", {"profile_id": profile["id"], "digest": seen["digest"], "first": True})["job"],
        )
        self.assertEqual(self.local("/api/hub/tree"), {"has_tree": True})

        # Nothing private and nothing from the left-out event crossed the wire or landed on the hub.
        self.assertTrue(Between.said)
        for said in Between.said:
            blob = opened(said)
            self.assertNotIn(MARKER.encode(), blob)
            self.assertNotIn(KEPT.encode(), blob)
        for path in self.data.rglob("*"):
            if path.is_file():
                blob = str(path.relative_to(self.data)).encode() + path.read_bytes()
                self.assertNotIn(MARKER.encode(), blob, str(path))
                self.assertNotIn(KEPT.encode(), blob, str(path))
        log = self.hub.log_path.read_text(encoding="utf-8")
        self.assertNotIn(MARKER, log)
        self.assertNotIn(KEPT, log)

        # Verify new features arrived intact on the hub, and SCENE stayed home.
        persons = self.hub("/api/persons", cookie=self.ada).json()
        otto_hub = next(p for p in persons if p["first_name"] == "Otto")
        self.assertEqual(otto_hub["occupations"], JOBS)
        self.assertEqual(otto_hub["educations"], SCHOOLS)

        images_hub = self.hub("/api/images?limit=100", cookie=self.ada).json()["items"]
        hub_dates = {img["id"]: img["given_date"] for img in images_hub}
        self.assertEqual({img_id: hub_dates[img_id] for img_id in GIVEN_DATES}, GIVEN_DATES)
        self.assertFalse({PHOTO, COPY, PAPER_PHOTO, SCENE} & set(hub_dates))
        events_hub = self.hub("/api/events", cookie=self.ada).json()
        self.assertNotIn(EVENT, {e["id"] for e in events_hub})

        # Edit live on the hub: add a fourth occupation to Otto and update Clara's photo date.
        tree_id = self.hub("/api/member/tree", cookie=self.ada).json()["id"]
        fourth_job = {"what": "watchmaker", "place": "Clocktown", "date_from": "1890"}
        updated_jobs = [*JOBS, fourth_job]
        ans = self.hub(
            f"/api/persons/{otto_hub['id']}?project={tree_id}",
            {"occupations": updated_jobs},
            "PATCH",
            cookie=self.ada,
        )
        self.assertEqual(ans.status, 200, ans.text)
        ans = self.hub(
            f"/api/images/given-date?project={tree_id}",
            {"image_ids": [CLARA], "date": "1951-04"},
            "POST",
            cookie=self.ada,
        )
        self.assertEqual(ans.status, 200, ans.text)

        # Bring both changes home to the desktop app.
        compared = self.wait_job("/api/hub/pull/status", self.local("/api/hub/home/compare", method="POST")["job"])
        # Everything kept at home by the profile is set apart locally, and nothing from the hub holds MARKER or KEPT.
        for kind, rows in compared["records"].items():
            for row in rows:
                for change in row.get("changes", ()):
                    for side_key in ("base", "theirs"):
                        self.assertNotIn(MARKER, json.dumps(change.get(side_key)))
                        self.assertNotIn(KEPT, json.dumps(change.get(side_key)))
        kept_ids = {
            (kind, row["id"])
            for kind, rows in compared["records"].items()
            for row in rows
            if row.get("kept_home")
        }
        self.assertLessEqual(
            {("events", "event-50"), ("images", "image-50"), ("images", "image-51"),
             ("documents", "document-50"), ("images", "image-52"), ("images", "image-53")},
            kept_ids,
        )
        otto_sid = self.here("SELECT stable_id FROM persons WHERE id = 1")[0][0]
        clara_img_sid = self.here("SELECT stable_id FROM images WHERE id = ?", CLARA)[0][0]
        self.wait_job(
            "/api/hub/pull/status",
            self.local(
                "/api/hub/pull/apply",
                {
                    "token": compared["token"],
                    "fields": {
                        "persons": {otto_sid: ["occupation"]},
                        "images": {clara_img_sid: ["given_date"]},
                    },
                },
            )["job"],
        )

        # New hub edits landed locally, while private rows and the left-out event stayed untouched.
        with closing(sqlite3.connect(self.db_path, timeout=20)) as conn:
            self.assertEqual(positions.read(conn)[1], {"occupation": updated_jobs, "education": SCHOOLS})
        self.assertEqual(self.here("SELECT given_date FROM images WHERE id = ?", CLARA), [("1951-04",)])
        self.assertEqual(self.here("SELECT COUNT(*) FROM events WHERE id = ?", EVENT), [(1,)])
        self.assertEqual(self.here("SELECT COUNT(*) FROM images WHERE id IN (?, ?, ?, ?)", PHOTO, COPY, PAPER_PHOTO, SCENE), [(4,)])
        self.assertEqual(self.here("SELECT COUNT(*) FROM persons WHERE is_private = 1"), [(len(sample.PRIVATE_PERSONS),)])

        # Undo restores Otto's 3 occupations and Clara's earlier hand-given date without touching local data.
        self.local("/api/import/gedcom/rollback", method="POST")
        with closing(sqlite3.connect(self.db_path, timeout=20)) as conn:
            self.assertEqual(positions.read(conn)[1], WHOLE_POSITIONS)
        self.assertEqual(self.here("SELECT given_date FROM images WHERE id = ?", CLARA), [("1950-03",)])
        self.assertEqual(self.here("SELECT COUNT(*) FROM events WHERE id = ?", EVENT), [(1,)])

        # Nothing private or kept at home ever travelled during compare/apply either.
        for said in Between.said:
            blob = opened(said)
            self.assertNotIn(MARKER.encode(), blob)
            self.assertNotIn(KEPT.encode(), blob)


class ArchiveFromE083da7Worktree(unittest.TestCase):
    """Build real archives using commit `e083da7` checked out in a git worktree, then open and import them on HEAD."""

    @classmethod
    def setUpClass(cls):
        cls.tmp = Path(tempfile.mkdtemp())
        cls.addClassCleanup(shutil.rmtree, cls.tmp, True)
        cls.worktree = cls.tmp / "old-code"

        has_commit = subprocess.run(["git", "cat-file", "-e", f"{BEFORE}^{{commit}}"], cwd=ROOT, capture_output=True)
        if has_commit.returncode != 0:
            raise unittest.SkipTest(f"commit {BEFORE} is not in this clone")

        added = subprocess.run(
            ["git", "worktree", "add", "--detach", str(cls.worktree), BEFORE],
            cwd=ROOT,
            capture_output=True,
            text=True,
        )
        if added.returncode == 0:
            cls.addClassCleanup(
                subprocess.run,
                ["git", "worktree", "remove", "--force", str(cls.worktree)],
                cwd=ROOT,
                capture_output=True,
            )
        else:
            # Read-only .git fallback (e.g. sandboxed test runs): unpack exact tree of e083da7.
            cls.worktree.mkdir(parents=True, exist_ok=True)
            archived = subprocess.run(["git", "archive", BEFORE], cwd=ROOT, capture_output=True, check=True)
            subprocess.run(["tar", "-x", "-C", str(cls.worktree)], input=archived.stdout, check=True)

        # Build the sample project using e083da7's own schema (v24) and code.
        cls.old_app = cls.tmp / "old-app"
        cls.old_app.mkdir()
        build_script = (
            "import sqlite3, sys; from pathlib import Path; "
            f"sys.path.insert(0, {str(cls.worktree)!r}); "
            f"sys.path.insert(0, {str(cls.worktree / 'tests')!r}); "
            "import sample_family as s; "
            f"p = s.build(Path({str(cls.old_app)!r})); "
            "c = sqlite3.connect(p / 'photo_organizer.db'); "
            "c.execute(\"UPDATE persons SET occupation='miller', education='milling' WHERE id=1\"); "
            "c.execute(\"UPDATE persons SET occupation='seamstress' WHERE id=2\"); "
            "c.commit(); c.close()"
        )
        built = subprocess.run(
            [sys.executable, "-c", build_script],
            cwd=cls.worktree,
            env={**os.environ, "MNEMOSYNE_APP_DIR": str(cls.old_app)},
            capture_output=True,
            text=True,
            timeout=60,
        )
        if built.returncode != 0:
            raise RuntimeError(built.stderr[-2000:])

        # Run e083da7's own backend server to produce authentic v24 ZIP, shared archive and GEDCOM.
        old_server = Server(cls.old_app)
        with mock.patch("test_backend.ROOT", cls.worktree):
            old_call = old_server.__enter__()
        try:
            old_profile = old_call(
                "/api/share-profiles",
                {
                    "name": "Old Cousins",
                    "rules": {"include": [{"rule": "everyone"}], "exclude": [{"rule": "events", "ids": [1]}]},
                    "options": {"living_policy": "include"},
                },
            )
            cls.old_zip = old_call("/api/projects/export", raw=True)
            cls.old_share_zip = old_call(f"/api/share-profiles/{old_profile['id']}/export", raw=True)
            cls.old_gedcom_zip = old_call("/api/export/gedcom?photo_mode=all", raw=True)
        finally:
            old_server.__exit__()

        # Start HEAD's backend on a fresh project with all new features.
        cls.new_app = cls.tmp / "new-app"
        cls.new_app.mkdir()
        cls.new_project = sample.build(cls.new_app)
        cls.new_db = populate_new_features(cls.new_project)
        new_server = Server(cls.new_app)
        cls.call = staticmethod(new_server.__enter__())
        cls.addClassCleanup(new_server.__exit__)
        cls.port = new_server.port

    def go_home(self):
        wait_maintenance(self.call)
        self.call(f"/api/projects/{sample.PROJECT_ID}/activate", {}, "POST")

    def activate(self, project_id: str):
        wait_maintenance(self.call)
        self.call(f"/api/projects/{project_id}/activate", {}, "POST")

    def test_old_archives_import_and_merge_without_losing_new_data(self):
        # 1. None of the e083da7 archives contain private markers.
        for label, blob in (("zip", self.old_zip), ("share", self.old_share_zip), ("gedcom", self.old_gedcom_zip)):
            files, _ = inspect_zip(blob)
            for name, content in files.items():
                self.assertNotIn(MARKER, name, label)
                self.assertNotIn(MARKER.encode(), content, f"{label}:{name}")

        # 2. Import e083da7 plain ZIP and shared ZIP as new projects on HEAD.
        for label, blob in (("plain", self.old_zip), ("shared", self.old_share_zip)):
            with self.subTest(import_old=label):
                imported = upload(self.port, "/api/projects/import", blob)["id"]
                self.addCleanup(self.go_home)
                persons = self.call("/api/persons")
                otto = next(p for p in persons if p["first_name"] == "Otto")
                self.assertEqual(otto["occupations"], [{"what": "miller"}])
                self.assertEqual(otto["educations"], [{"what": "milling"}])
                hilda = next(p for p in persons if p["first_name"] == "Hilda")
                self.assertEqual(hilda["occupations"], [{"what": "seamstress"}])
                db = self.new_app / "projects" / imported / "photo_organizer.db"
                with closing(sqlite3.connect(db)) as conn:
                    self.assertEqual(conn.execute("SELECT version FROM schema_version").fetchall(), [(27,)])
                    self.assertEqual({r[0] for r in conn.execute("SELECT given_date FROM images")}, {None})
                    if label == "shared":
                        self.assertEqual(conn.execute("SELECT COUNT(*) FROM events").fetchall(), [(0,)])
                self.go_home()

        # 3. Merge-import e083da7 ZIP into a project that already has given_dates and multiple positions.
        seen = upload(self.port, "/api/import/merge/preview", self.old_zip)
        self.call(
            "/api/import/merge/confirm",
            {
                "token": seen["token"],
                "options": {"merge_strategy": "incoming_priority"},
                "decisions": [
                    {"incoming_id": p["incoming_id"], "action": "merge", "merge_with_id": p["incoming_id"]}
                    for p in seen["persons"]
                ],
            },
        )
        with closing(sqlite3.connect(self.new_db)) as conn:
            self.assertEqual(
                positions.read(conn)[1],
                WHOLE_POSITIONS,
                "an old single-string archive must not shorten multiple positions",
            )
            self.assertEqual(positions.read(conn)[2]["occupation"], "seamstress")
            dates = dict(conn.execute("SELECT id, given_date FROM images WHERE id IN (?, ?, ?)", (OTTO, GROUP, CLARA)))
            self.assertEqual(dates, GIVEN_DATES, "an old archive without given_date must not wipe local dates")
        self.call("/api/import/gedcom/rollback", method="POST")
        with closing(sqlite3.connect(self.new_db)) as conn:
            self.assertIsNone(positions.read(conn)[2]["occupation"])

        # 4. Import e083da7 GEDCOM into an empty project on HEAD.
        empty = self.call("/api/projects", {"name": "Old gedcom target"})["id"]
        self.activate(empty)
        self.addCleanup(self.go_home)
        seen = upload(self.port, "/api/import/gedcom/preview", self.old_gedcom_zip, filename="old.zip")
        self.call(
            "/api/import/gedcom/confirm",
            {
                "token": seen["token"],
                "options": {},
                "decisions": [
                    {"xref": p["xref"], "action": "create", "merge_with_id": None}
                    for p in seen["persons"]
                ],
            },
        )
        persons = self.call("/api/persons")
        otto = next(p for p in persons if p["first_name"] == "Otto")
        self.assertEqual(otto["occupations"], [{"what": "miller"}])
        self.assertEqual(otto["educations"], [{"what": "milling"}])

    def test_old_project_migrates_idempotently_to_head(self):
        copy_app = self.tmp / "migrated-app"
        shutil.copytree(self.old_app, copy_app)
        db = copy_app / "projects" / sample.PROJECT_ID / "photo_organizer.db"
        with closing(sqlite3.connect(db)) as conn:
            self.assertEqual(conn.execute("SELECT version FROM schema_version").fetchall(), [(24,)])
        with Server(copy_app) as call:
            otto = next(p for p in call("/api/persons") if p["first_name"] == "Otto")
            self.assertEqual(otto["occupations"], [{"what": "miller"}])
            self.assertEqual(otto["educations"], [{"what": "milling"}])
        first = dump(db)
        self.assertEqual(first["schema_version"], [(27,)])
        self.assertTrue(first["share_decisions"], "old excluded event migrated to share_decisions")
        with Server(copy_app):
            pass
        self.assertEqual(dump(db), first, "second startup leaves the database unchanged")


if __name__ == "__main__":
    unittest.main()
