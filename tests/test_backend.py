"""The real backend on a free port, with the invented family as its only project."""

import io
import json
import os
import shutil
import socket
import sqlite3
import subprocess
import sys
import tempfile
import time
import unittest
import urllib.error
import urllib.request
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
sys.path.insert(0, str(Path(__file__).resolve().parent))

import sample_family as sample
from sample_family import MARKER


class Server:
    """`with Server(app_dir) as call:` where `call(path, body, method)` answers JSON."""

    def __init__(self, app_dir: Path):
        # Handed over open: a port that is only looked up can go to the server of another
        # test before this one has started, and the calls would then reach the wrong project.
        self.socket = socket.socket()
        self.socket.bind(("127.0.0.1", 0))
        self.port = self.socket.getsockname()[1]
        self.log = open(app_dir / "server.log", "ab")
        self.app_dir = app_dir

    def __enter__(self):
        self.process = subprocess.Popen(
            [sys.executable, "-m", "uvicorn", "backend.main:app", "--fd", str(self.socket.fileno())],
            cwd=ROOT, env={**os.environ, "MNEMOSYNE_APP_DIR": str(self.app_dir)},
            pass_fds=[self.socket.fileno()],
            stdout=self.log, stderr=self.log)
        self.socket.close()
        deadline = time.monotonic() + 60
        while True:
            try:
                self.call("/api/projects")
                return self.call
            except OSError:        # refused, or a first answer that is slow
                if self.process.poll() is not None or time.monotonic() > deadline:
                    self.__exit__()
                    raise RuntimeError((self.app_dir / "server.log").read_text()[-3000:])
                time.sleep(0.2)

    def __exit__(self, *_):
        self.process.terminate()
        self.process.wait(20)
        self.log.close()

    def call(self, path, body=None, method=None, raw=False):
        request = urllib.request.Request(
            f"http://127.0.0.1:{self.port}{path}",
            data=None if body is None else json.dumps(body).encode(),
            headers={"Content-Type": "application/json"}, method=method)
        with urllib.request.urlopen(request, timeout=60) as answer:
            data = answer.read()
        return data if raw else json.loads(data)


def dump(db: Path, skip=()) -> dict:
    conn = sqlite3.connect(db)
    try:
        out = {}
        for (table,) in conn.execute("SELECT name FROM sqlite_master WHERE type='table'").fetchall():
            cols = [r[1] for r in conn.execute(f"PRAGMA table_info({table})")
                    if (table, r[1]) not in skip]
            if table != "library_roots":
                out[table] = conn.execute(
                    f"SELECT {', '.join(cols)} FROM {table} ORDER BY 1").fetchall()
        return out
    finally:
        conn.close()


class Migration(unittest.TestCase):
    def test_v21_to_now_twice(self):
        app = Path(tempfile.mkdtemp())
        self.addCleanup(shutil.rmtree, app, True)
        db = sample.build(app) / "photo_organizer.db"
        conn = sqlite3.connect(db)
        conn.execute("ALTER TABLE persons DROP COLUMN is_private")
        conn.execute("ALTER TABLE persons DROP COLUMN is_placeholder")
        for table in ("hub_publications", "hub_submissions", "hub_pulls", "hub_links"):
            conn.execute(f"DROP TABLE {table}")
        conn.execute("UPDATE schema_version SET version = 21")
        conn.commit()
        conn.close()
        # Activation gives every photo its folder; that is older than this change.
        rooted = {("images", "root_id"), ("images", "rel_path")}
        before = dump(db, rooted)

        with Server(app) as call:
            people = call("/api/persons")
        self.assertEqual({p["is_private"] for p in people}, {False})
        first = dump(db)
        with Server(app):
            pass
        self.assertEqual(dump(db), first)

        self.assertEqual(first["schema_version"], [(28,)])
        self.assertEqual([first[t] for t in ("hub_publications", "hub_submissions", "hub_pulls", "hub_links")],
                         [[], [], [], []])
        new = rooted | {("persons", "is_private"), ("persons", "is_placeholder")}
        after = dump(db, new)
        for table in before:
            if table != "schema_version":
                self.assertEqual(after[table], before[table], table)


class Endpoints(unittest.TestCase):
    EVERYONE = {"include": [{"rule": "everyone"}]}
    OPEN = {"living_policy": "include"}

    @classmethod
    def setUpClass(cls):
        cls.app = Path(tempfile.mkdtemp())
        cls.addClassCleanup(shutil.rmtree, cls.app, True)
        sample.build(cls.app)
        server = Server(cls.app)
        cls.call = staticmethod(server.__enter__())
        cls.addClassCleanup(server.__exit__)

    def contents(self, rules=None, **options):
        return self.call("/api/share-profiles/contents",
                         {"rules": rules or self.EVERYONE, "options": {**self.OPEN, **options}})

    def test_contents(self):
        got = self.contents()
        ids = {k: {r["id"] for r in got[k]} for k in ("people", "photos", "documents", "events", "notes")}
        # Nobody in particular owns the house plan or the landscape.
        self.assertEqual(ids["documents"], {1, 4})
        self.assertEqual(ids["photos"], {sample.GROUP, sample.CLARA, sample.OTTO})
        self.assertEqual((ids["events"], ids["notes"]), ({1}, {1}))
        self.assertEqual({p["id"] for p in got["people"] if p["is_placeholder"]}, sample.PLACEHOLDERS)
        self.assertNotIn(10, ids["people"])
        self.assertEqual(next(p["filename"] for p in got["photos"] if p["id"] == sample.GROUP), "group.jpg")
        self.assertEqual(got["photos_with_held_back_people"], [{"image_id": sample.GROUP, "person_ids": [3]}])
        self.assertEqual(got["texts_with_held_back_names"], [])

    def test_names_left_in_free_text(self):
        rules = {**self.EVERYONE, "exclude": [{"rule": "persons", "ids": [13]}]}
        self.call("/api/documents/1", {"description": "A visit to Sample Jonasnak."}, "PATCH")
        got = self.contents(rules)["texts_with_held_back_names"]
        self.assertEqual([(g["table"], g["id"], g["field"], g["person_id"]) for g in got],
                         [("documents", 1, "description", 13)])

    def test_names_left_in_a_text_document(self):
        """The text of one written in the app is a file, which no column holds."""
        path = self.app / "projects" / sample.PROJECT_ID / "documents" / "doc1.txt"
        self.addCleanup(path.write_bytes, path.read_bytes())
        path.write_text(f"Sample Jonas came by. [Sample Jonas](#pid-13), [{MARKER} Person](#pid-3)", encoding="utf-8")
        rules = {**self.EVERYONE, "exclude": [{"rule": "persons", "ids": [13]}]}
        self.assertEqual([(g["table"], g["id"], g["field"], g["person_id"]) for g in self.contents(rules)["texts_with_held_back_names"]],
                         [("documents", 1, "body", 13)])
        path.write_text("Only [Sample Jonas](#pid-13).", encoding="utf-8")
        self.assertEqual(self.contents(rules)["texts_with_held_back_names"], [], "a mention travels without its name")

    def test_the_sources_that_go_along_are_listed(self):
        self.assertEqual([(s["id"], s["title"]) for s in self.contents()["sources"]], [(1, "Parish register")])

    def test_every_face_of_a_photo_can_be_put_right(self):
        """Two faces with one person are two rows: one of them has the wrong name."""
        def faces():
            return {f["face_id"]: f["person_id"] for f in self.call(f"/api/images/{sample.GROUP}/faces")}
        def name(face, person):
            self.call(f"/api/faces/{face}/person", {"person_id": person}, "PUT")
        before = faces()
        first, second = list(before)[:2]
        self.addCleanup(name, second, before[second])
        name(second, before[first])
        self.assertEqual(faces(), before | {second: before[first]})
        self.assertEqual(len(self.call(f"/api/images/{sample.GROUP}/persons")), len(before) - 1)
        name(second, None)
        self.assertEqual(faces(), before | {second: None})
        self.assertEqual(list(faces())[-1], second, "those without a name come last")

    def test_whoever_was_left_out_stays_out_after_a_merge(self):
        una, vera = (self.call("/api/persons", {"first_name": n, "last_name": "Example"})["id"] for n in ("Una", "Vera"))
        self.addCleanup(self.call, f"/api/persons/{vera}", None, "DELETE")
        # A document that happens to have the number of the person.
        with sqlite3.connect(self.app / "projects" / sample.PROJECT_ID / "photo_organizer.db", timeout=20) as db:
            db.execute("INSERT INTO documents (id, stable_id, stored_name, filename) VALUES (?, 'same-number', 'x.txt', 'x.txt')", (una,))
        db.close()
        self.addCleanup(self.call, f"/api/documents/{una}", None, "DELETE", raw=True)
        rules = {**self.EVERYONE, "exclude": [{"rule": "persons", "ids": [una, 14]}, {"rule": "documents", "ids": [una]}]}
        profile = self.call("/api/share-profiles", {"name": "Merged", "rules": rules, "options": self.OPEN})
        self.addCleanup(self.call, f"/api/share-profiles/{profile['id']}", None, "DELETE", raw=True)
        self.call(f"/api/projects/{sample.PROJECT_ID}", {"default_proband_id": una}, "PATCH")
        self.addCleanup(self.call, f"/api/projects/{sample.PROJECT_ID}", {"default_proband_id": None}, "PATCH")
        self.call(f"/api/persons/{una}/merge-into/{vera}", method="POST")
        after = next(p for p in self.call("/api/share-profiles") if p["id"] == profile["id"])
        self.assertEqual(after["rules"]["exclude"], [{"rule": "persons", "ids": [vera, 14]}, {"rule": "documents", "ids": [una]}])
        project = next(p for p in self.call("/api/projects") if p["id"] == sample.PROJECT_ID)
        self.assertEqual(project["default_proband_id"], vera)

    def test_a_question_mark_is_not_written_on(self):
        with sqlite3.connect(self.app / "projects" / sample.PROJECT_ID / "photo_organizer.db", timeout=20) as db:
            db.execute("INSERT INTO persons (id, stable_id, is_private, is_placeholder) VALUES (70, 'somebody', 0, 1)")
        db.close()
        self.addCleanup(self.call, "/api/persons/70", None, "DELETE")
        for path, body, method in (("/api/persons/70", {"first_name": "Una"}, "PATCH"),
                                   ("/api/persons/70/merge-into/15", None, "POST"), ("/api/persons/15/merge-into/70", None, "POST")):
            with self.subTest(path), self.assertRaises(urllib.error.HTTPError) as refused:
                self.call(path, body, method)
            self.assertEqual(refused.exception.code, 422)
            refused.exception.close()

    def test_quick_counts_agree_with_the_contents(self):
        cases = [
            (self.EVERYONE, {}),
            (self.EVERYONE, {"include_notes": False, "include_images": False}),
            (self.EVERYONE, {"include_events": False, "include_documents": False}),
            (self.EVERYONE, {"living_policy": "redact"}),
            ({"include": [{"rule": "ancestors_of", "person_id": 4}]}, {}),
            ({"include": [{"rule": "only_person", "person_id": 4},
                          {"rule": "images", "ids": [sample.LANDSCAPE, sample.PRIVATE_PHOTO]},
                          {"rule": "documents", "ids": [2, 5]}, {"rule": "events", "ids": [1, 2]}],
              "exclude": [{"rule": "documents", "ids": [1]}, {"rule": "images", "ids": [sample.CLARA]}]}, {}),
            ({**self.EVERYONE, "exclude": [{"rule": "notes", "ids": [1]}]}, {}),
        ]
        for rules, options in cases:
            with self.subTest(rules=rules, options=options):
                quick = self.call("/api/share-profiles/preview",
                                  {"rules": rules, "options": {**self.OPEN, **options}})["counts"]
                self.assertEqual(quick, self.contents(rules, **options)["counts"])

    def test_share_and_plain_archives_are_clean(self):
        profile = self.call("/api/share-profiles", {"name": "Cousins", "rules": {**self.EVERYONE, "ask": None},
                                                    "options": self.OPEN})
        for path in (f"/api/share-profiles/{profile['id']}/export", "/api/projects/export",
                     "/api/export/gedcom?photo_mode=all"):
            with self.subTest(path), zipfile.ZipFile(io.BytesIO(self.call(path, raw=True))) as zf:
                for name in zf.namelist():
                    self.assertNotIn(MARKER, name)
                    self.assertNotIn(MARKER.encode(), zf.read(name), name)

    def test_kept_at_home_in_the_review(self):
        """The calls `ShareReview.tsx` makes: list, add an exclusion, list, export."""
        profile = self.call("/api/share-profiles", {"name": "Aunts", "rules": {**self.EVERYONE, "ask": None},
                                                    "options": self.OPEN})
        before = self.contents(profile["rules"])
        self.assertIn(6, {p["id"] for p in before["people"]})
        self.assertIn(sample.OTTO, {p["id"] for p in before["photos"]})
        self.assertIn(1, {n["id"] for n in before["notes"]})

        path = f"/api/share-profiles/{profile['id']}"
        for rule in ({"rule": "persons", "ids": [6], "content": ["persons"]},
                     {"rule": "images", "ids": [sample.OTTO]}, {"rule": "notes", "ids": [1]}):
            rules = {**profile["rules"], "exclude": [*profile["rules"].get("exclude", []), rule]}
            profile = self.call(path, {"rules": rules}, "PATCH")
        after = self.contents(profile["rules"])
        self.assertNotIn(6, {p["id"] for p in after["people"]})
        self.assertNotIn(sample.OTTO, {p["id"] for p in after["photos"]})
        self.assertEqual(after["notes"], [])
        # The two private people below Emil held on to the tree through him.
        self.assertEqual({p["id"] for p in before["people"]} - {p["id"] for p in after["people"]}, {6, 7, 8})
        self.assertEqual(after["splits_tree"], [[6]])

        with zipfile.ZipFile(io.BytesIO(self.call(f"{path}/export", raw=True))) as zf:
            self.assertFalse([n for n in zf.namelist() if n.endswith("otto.jpg")])
            self.assertTrue([n for n in zf.namelist() if n.endswith("clara.jpg")])
            copy = self.app / "kept-at-home.db"
            copy.write_bytes(zf.read(next(n for n in zf.namelist() if n.endswith(".db"))))
        conn = sqlite3.connect(copy)
        self.addCleanup(conn.close)
        for table, gone in (("persons", 6), ("images", sample.OTTO), ("person_notes", 1)):
            ids = {r[0] for r in conn.execute(f"SELECT id FROM {table}")}
            self.assertNotIn(gone, ids, table)
        self.assertEqual({p["id"] for p in after["people"]},
                         {r[0] for r in conn.execute("SELECT id FROM persons")})

    def test_the_review_says_when_the_tree_falls_apart(self):
        def splits(*left_out):
            return self.contents({**self.EVERYONE, "exclude": [
                {"rule": "persons", "ids": list(left_out), "content": ["persons"]}]})["splits_tree"]

        self.assertEqual(self.contents()["splits_tree"], [])
        self.assertEqual(splits(2), [])          # Otto still joins their children
        self.assertEqual(splits(1), [[1]])       # Emil is reached through Otto only
        self.assertEqual(splits(4), [[4]])       # Jonas is reached through Clara only
        self.assertEqual(splits(7, 8), [[7, 8]]) # placeholders, left out completely
        self.assertEqual(splits(15), [])

    def test_a_person_can_be_marked_private(self):
        self.assertTrue(self.call("/api/persons/12", {"is_private": True}, "PATCH")["is_private"])
        self.assertNotIn(12, {p["id"] for p in self.contents()["people"]})
        self.assertFalse(self.call("/api/persons/12", {"is_private": False}, "PATCH")["is_private"])


if __name__ == "__main__":
    unittest.main()
