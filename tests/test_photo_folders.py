"""A project from somebody else names photos and scans by folder and file. Only what the user has
given it counts: its own files, a photo known by its content, a folder chosen with Locate."""

import hashlib
import io
import json
import shutil
import sqlite3
import sys
import threading
import time
import unittest
import uuid
import zipfile
from contextlib import closing
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
sys.path.insert(0, str(Path(__file__).resolve().parent))

from PIL import Image as Pil

from test_other_sites import AppCase

ROOT_ID, FOLDER_SID = 700, "folder-of-an-archive"


class FolderCase(AppCase):
    """An archive is made from the family's own, with single rows changed."""

    def setUp(self):
        self.settled()
        self.home = self.call("/api/projects/active")["id"]
        self.addCleanup(self.go_home)
        self.content = self.call("/api/projects/export", raw=True)
        self.outside = self.app / f"outside-{self._testMethodName}"
        self.outside.mkdir()
        self.keys = self.outside / "keys.json"
        self.keys.write_text('{"key": "precious"}')
        self.photo = self.outside / "trip" / "photo.jpg"
        self.picture(self.photo, (10, 200, 30))

    def go_home(self):
        self.settled()
        self.call(f"/api/projects/{self.home}/activate", {})
        self.settled()

    def settled(self):

        while self.call("/api/maintenance/status")["running"]:
            time.sleep(0.05)

    @staticmethod
    def picture(path: Path, colour) -> None:
        path.parent.mkdir(parents=True, exist_ok=True)
        Pil.new("RGB", (64, 48), colour).save(path)

    def crafted(self, *statements, without=(), more=None) -> bytes:
        out, db = io.BytesIO(), self.app / "crafted.db"
        with zipfile.ZipFile(io.BytesIO(self.content)) as sent, zipfile.ZipFile(out, "w") as made:
            db.write_bytes(sent.read("project.db"))
            with closing(sqlite3.connect(db)) as conn, conn:
                for statement in statements:
                    conn.execute(*statement)
            for name in sent.namelist():
                if name not in without:
                    made.writestr(name, db.read_bytes() if name == "project.db" else sent.read(name))
            for name, data in (more or {}).items():
                made.writestr(name, data)
        return out.getvalue()

    def photo_ids(self) -> list[int]:
        with zipfile.ZipFile(io.BytesIO(self.content)) as sent:
            return sorted(int(n.split("/")[1].split("_")[0]) for n in sent.namelist() if n.startswith("images/"))

    def names(self, folder: Path, *rels, sid=FOLDER_SID, content_hash=None) -> tuple[list[int], bytes]:
        """An archive whose first photos are said to lie in `folder` and are not in it themselves."""
        ids = self.photo_ids()[:len(rels)]
        self.assertEqual(len(ids), len(rels))
        with zipfile.ZipFile(io.BytesIO(self.content)) as sent:
            gone = [n for n in sent.namelist() if n.startswith(tuple(f"images/{i}_" for i in ids))]
        return ids, self.crafted(
            ("INSERT INTO library_roots (id, stable_id, name, kind, last_known_path) VALUES (?, ?, 'Trip', 'external', ?)",
             (ROOT_ID, sid, str(folder))),
            *(("UPDATE images SET root_id = ?, rel_path = ?, path = ?, stable_id = ?, content_hash = ?, source_path = ? WHERE id = ?",
               (ROOT_ID, rel, f"images/{i}_a.jpg", str(uuid.uuid4()), content_hash, f"{folder}/{rel}", i)) for i, rel in zip(ids, rels)),
            without=gone)

    def bring_in(self, data: bytes) -> str:
        status, _, answer = self.upload("/api/projects/import", "file", "a.zip", "application/zip", data)
        self.assertEqual(status, 200, answer)
        self.settled()
        return json.loads(answer)["id"]

    def status(self, image_id: int) -> int:
        return self.ask("GET", f"/api/images/{image_id}/file")[0]

    def assert_never_leaves(self, *contents: bytes) -> None:
        for path in ("/api/projects/export?include_scans=true", "/api/images/export-zip", "/api/export/gedcom?photo_mode=all"):
            status, _, data = self.ask("GET", path)
            self.assertEqual(status, 200, path)
            with zipfile.ZipFile(io.BytesIO(data)) as sent:
                inside = [sent.read(n) for n in sent.namelist()]
            for content in contents:
                self.assertNotIn(content, inside, path)

    def folder(self) -> dict:
        [found] = [r for r in self.call("/api/library-roots") if r["stable_id"] == FOLDER_SID]
        return found

    def again(self) -> None:
        """What opening the project once more makes of it."""
        self.call(f"/api/projects/{self.call('/api/projects/active')['id']}/activate", {})
        self.settled()


class Photos(FolderCase):
    def test_a_folder_counts_after_locate_only(self):
        self.picture(self.photo.with_name("two.jpg"), (1, 2, 3))
        (one, two), data = self.names(self.outside, "trip/photo.jpg", "trip/two.jpg")
        self.bring_in(data)
        for _ in range(2):
            self.assertEqual([self.status(one), self.status(two)], [404, 404])
            self.assertEqual((self.folder()["reachable"], self.folder()["location"]), (False, None))
            self.assertEqual(self.folder()["last_known_path"], str(self.outside), "it still says where it was")
            seen = self.call(f"/api/images/{one}")
            self.assertEqual((seen["filename"], seen["unavailable"], seen["missing"]), ("photo.jpg", True, False))
            self.assert_never_leaves(self.photo.read_bytes())
            self.again()

        answer = self.call(f"/api/library-roots/{self.folder()['id']}/locate", {"path": str(self.outside)})
        self.assertTrue(answer["ok"])
        for _ in range(2):
            self.settled()
            self.assertEqual([self.status(one), self.status(two)], [200, 200], "one step for the whole folder")
            self.assertTrue(self.folder()["reachable"])
            self.again()

    def test_only_a_picture_inside_the_folder(self):
        secret = self.app / "secret.jpg"
        self.picture(secret, (200, 1, 1))
        (self.outside / "way.jpg").symlink_to(secret)
        (self.outside / "named.jpg").symlink_to(self.keys)
        rels = ("trip/photo.jpg", "keys.json", "../secret.jpg", "trip/../../secret.jpg", "way.jpg", "named.jpg", str(secret), "trip")
        ids, data = [], None
        for rel in rels[1:]:        # the family has fewer photos than there are ways
            with self.subTest(rel):
                ids, data = self.names(self.outside, rels[0], rel)
                self.bring_in(data)
                self.assertEqual([self.status(i) for i in ids], [404, 404])
                self.assertTrue(self.call(f"/api/library-roots/{self.folder()['id']}/locate", {"path": str(self.outside)})["ok"])
                self.settled()
                self.assertEqual([self.status(i) for i in ids], [200, 404])
                self.assert_never_leaves(self.keys.read_bytes(), secret.read_bytes())
                self.again()
                self.assertEqual([self.status(i) for i in ids], [200, 404])
                self.go_home()

    def test_locate_is_not_convinced_by_other_files(self):
        _, data = self.names(self.outside, "keys.json")
        self.bring_in(data)
        self.assertFalse(self.call(f"/api/library-roots/{self.folder()['id']}/locate", {"path": str(self.outside)})["ok"])

    def test_one_photo_known_by_its_content_does_not_open_the_folder(self):
        self.picture(self.photo.with_name("two.jpg"), (1, 2, 3))
        sha = hashlib.sha256(self.photo.read_bytes()).hexdigest()
        (one, two), data = self.names(self.outside, "trip/photo.jpg", "trip/two.jpg", content_hash=sha)
        self.bring_in(data)
        self.assertEqual([self.status(one), self.status(two)], [200, 404])
        self.assertFalse(self.call(f"/api/images/{one}")["unavailable"])
        self.again()
        self.assertEqual([self.status(one), self.status(two)], [200, 404])

    def test_a_file_known_by_its_content_has_to_be_a_picture(self):
        [one], data = self.names(self.outside, "keys.json", content_hash=hashlib.sha256(self.keys.read_bytes()).hexdigest())
        self.bring_in(data)
        self.assertEqual(self.status(one), 404)

    def test_the_project_itself_is_no_photo(self):
        one = self.photo_ids()[0]
        self.bring_in(self.crafted(("UPDATE images SET path = 'photo_organizer.db', stable_id = 'x', content_hash = NULL WHERE id = ?", (one,))))
        self.assertEqual(self.status(one), 404)

    def test_however_the_database_is_written(self):
        """Names of columns in other letters, and rows that quietly refuse a change."""
        _, data = self.names(self.outside, "trip/photo.jpg")
        plain, self.content = self.content, data
        try:
            odd = self.crafted(("ALTER TABLE images RENAME COLUMN root_id TO Root_ID",), ("ALTER TABLE images RENAME COLUMN rel_path TO REL_path",),
                               ("ALTER TABLE library_roots RENAME COLUMN last_known_path TO Last_Known_Path",))
            refusing = self.crafted(
                ("CREATE TABLE r (id INTEGER PRIMARY KEY, stable_id TEXT, name TEXT, kind TEXT, last_known_path TEXT, "
                 "from_archive INTEGER UNIQUE ON CONFLICT IGNORE)",),
                ("INSERT INTO r SELECT id, stable_id, name, kind, last_known_path, -id FROM library_roots",),
                ("INSERT INTO r VALUES (701, 'first', 'First', 'external', '/', 1)",),
                ("DROP TABLE library_roots",), ("ALTER TABLE r RENAME TO library_roots",))
        finally:
            self.content = plain
        before = {p.name for p in (self.app / "projects").iterdir()}
        for what in (odd, refusing):
            status, _, answer = self.upload("/api/projects/import", "file", "a.zip", "application/zip", what)
            self.assertEqual(status, 400, answer)
            self.assertIn(b"not one of ours", answer)
            self.assertEqual({p.name for p in (self.app / "projects").iterdir()}, before, "nothing of it is left to open")

    def test_nothing_stays_of_one_that_fails_later(self):
        before = {p.name for p in (self.app / "projects").iterdir()}
        broken = self.crafted(("DROP TABLE images",), ("CREATE TABLE images (id INTEGER, path TEXT, root_id INTEGER)",),
                              ("INSERT INTO images VALUES (1, 'images/1_a.jpg', 1)",))
        self.assertEqual(self.upload("/api/projects/import", "file", "a.zip", "application/zip", broken)[0], 400)
        self.assertEqual({p.name for p in (self.app / "projects").iterdir()}, before)


class Scans(FolderCase):
    PAGE = 900

    def with_page(self, source: str, more=None, name="page.jpg") -> bytes:
        return self.crafted(
            ("INSERT INTO transcript_batches (id, name, folder, created_at, status) VALUES (900, 'Register', ?, '2020-01-01', 'done')",
             (str(self.outside),)),
            ("INSERT INTO transcript_pages (id, batch_id, source_path, filename, sort_order, status, text) "
             "VALUES (?, 900, ?, ?, 0, 'done', 'What it says')", (self.PAGE, source, name)), more=more)

    def test_a_page_is_a_file_of_the_archive(self):
        for source in (str(self.keys), str(self.photo), f"scans/../../../{self.outside.name}/trip/photo.jpg",
                       f"scans/../../../{self.outside.name}/keys.json", "scans/../photo_organizer.db", "photo_organizer.db", "scans/900_page.json"):
            with self.subTest(source):
                self.bring_in(self.with_page(source, {"scans/900_page.json": b"{}"}))
                self.assertEqual(self.ask("GET", f"/api/transcripts/pages/{self.PAGE}/file")[0], 404)
                self.assertEqual(self.ask("POST", f"/api/transcripts/pages/{self.PAGE}/import", b"{}", Content_Type="application/json")[0], 404)
                self.assertEqual(self.call(f"/api/transcripts/pages/{self.PAGE}")["text"], "What it says")
                self.assert_never_leaves(self.keys.read_bytes(), self.photo.read_bytes())
                self.go_home()

    def test_scans_travel(self):
        for ending in ("jpg", "pdf"):
            with self.subTest(ending):
                name = f"scans/900_page.{ending}"
                self.bring_in(self.with_page(name, {name: self.photo.read_bytes()}, f"page.{ending}"))
                self.assertEqual(self.ask("GET", f"/api/transcripts/pages/{self.PAGE}/file")[::2], (200, self.photo.read_bytes()))
                self.assertIn(name, zipfile.ZipFile(io.BytesIO(self.call("/api/projects/export?include_scans=true", raw=True))).namelist())
                self.go_home()


class OwnProject(FolderCase):
    """The user's own photos on another drive, and the project taken to another computer."""

    def database(self) -> sqlite3.Connection:
        return closing(sqlite3.connect(self.app / "projects" / self.home / "photo_organizer.db"))

    def test_out_in_locate(self):
        here = self.outside / "gallery"
        photos = {}
        with self.database() as db, db:
            db.execute("INSERT INTO library_roots (id, stable_id, name, kind, last_known_path) VALUES (?, ?, 'Gallery', 'external', ?)",
                       (ROOT_ID, FOLDER_SID, str(here)))
            for number, name in ((701, "a.jpg"), (702, "sub/b.jpg")):
                self.picture(here / name, (number % 256, 90, 9))
                photos[number] = (here / name).read_bytes()
                db.execute("INSERT INTO images (id, stable_id, path, mtime, scan_status, content_hash, source_path, root_id, rel_path) "
                           "VALUES (?, ?, ?, 1.0, 'done', ?, ?, ?, ?)", (number, f"own-{number}", str(here / name),
                           hashlib.sha256(photos[number]).hexdigest(), str(here / name), ROOT_ID, name))
            db.execute("ALTER TABLE library_roots DROP COLUMN from_archive")      # as the version before left it
            db.execute("UPDATE schema_version SET version = 27")
        self.addCleanup(self.forget)

        self.again()
        self.assertTrue(self.folder()["reachable"], "a project that is here asks nothing")
        self.assertEqual([self.status(i) for i in photos], [200, 200])

        away = self.outside / "elsewhere"
        here.rename(away)
        sent = self.call("/api/projects/export", raw=True)
        self.assertFalse([n for n in zipfile.ZipFile(io.BytesIO(sent)).namelist() if "701_" in n], "the drive was not at hand")
        self.bring_in(sent)
        self.assertEqual([self.status(i) for i in photos], [404, 404])
        folder = self.folder()
        self.assertEqual((folder["image_count"], folder["missing_count"]), (2, 0))
        self.assertTrue(self.call(f"/api/library-roots/{folder['id']}/locate", {"path": str(away)})["ok"])
        self.settled()
        for number, content in photos.items():
            self.assertEqual(self.ask("GET", f"/api/images/{number}/file")[::2], (200, content))
            self.assertEqual((self.call(f"/api/images/{number}")["unavailable"], self.call(f"/api/images/{number}")["missing"]), (False, False))
        with zipfile.ZipFile(io.BytesIO(self.call("/api/projects/export", raw=True))) as again:
            self.assertEqual(again.read("images/702_b.jpg"), photos[702])

    def forget(self):
        self.go_home()
        with self.database() as db, db:
            db.execute("DELETE FROM images WHERE root_id = ?", (ROOT_ID,))
            db.execute("DELETE FROM library_roots WHERE id = ?", (ROOT_ID,))


class Missing(FolderCase):
    """What *Remove all missing* takes, and what *Locate* says to a folder."""

    def here(self, *rels) -> tuple[list[int], int]:
        """A project whose first photos lie in the folder; their ids, and that of the folder."""
        for number, rel in enumerate(rels):
            self.picture(self.outside / rel, (9, number, 90))
        ids, data = self.names(self.outside, *rels)
        self.bring_in(data)
        folder = self.folder()["id"]
        self.assertTrue(self.call(f"/api/library-roots/{folder}/locate", {"path": str(self.outside)})["ok"])
        self.settled()
        return ids, folder

    def recheck(self) -> None:
        self.assertTrue(self.call("/api/maintenance/run", {})["started"])
        self.settled()

    def missing(self, query="") -> list[int]:
        return [i["id"] for i in self.call(f"/api/images/missing{query}")]

    def test_the_missing_ones_of_a_search(self):
        (one, two), _ = self.here("trip/photo.jpg", "lake/photo.jpg")
        for rel in ("trip/photo.jpg", "lake/photo.jpg"):
            (self.outside / rel).unlink()
        self.recheck()
        self.assertEqual(self.missing(), sorted([one, two]))
        self.assertEqual(self.missing("?search=lake"), [two])
        self.assertEqual(self.missing("?search=nowhere"), [])
        people = {i: {p["person_id"] for p in self.call(f"/api/images/{i}/persons")} for i in (one, two)}
        for person in people[one] | people[two]:
            having = [i for i in sorted([one, two]) if person in people[i]]
            self.assertEqual(self.missing(f"?include_person_ids={person}"), having)
            self.assertEqual(self.missing(f"?exclude_person_ids={person}"), [i for i in sorted([one, two]) if i not in having])
        for query in ("", "?search=lake"):
            shown = self.call(f"/api/images?filter=missing{query.replace('?', '&')}")
            self.assertEqual(sorted(i["id"] for i in shown["items"]), self.missing(query), "what the page shows")

    def test_a_file_that_is_back_or_a_folder_that_is_away_is_not_missing(self):
        (one, two), _ = self.here("trip/photo.jpg", "lake/photo.jpg")
        for rel in ("trip/photo.jpg", "lake/photo.jpg"):
            (self.outside / rel).unlink()
        self.recheck()
        self.picture(self.outside / "trip/photo.jpg", (9, 0, 90))
        self.assertEqual(self.missing(), [two], "also before the next check")
        away = self.outside.with_name("away")
        self.outside.rename(away)
        self.addCleanup(away.rename, self.outside)
        self.assertEqual(self.missing(), [])

    def test_an_empty_folder_is_a_drive_that_is_not_there(self):
        _, folder = self.here("trip/photo.jpg", "lake/photo.jpg")
        for rel in ("trip", "lake"):
            shutil.move(self.outside / rel, self.app / f"unplugged-{rel}")
        self.keys.unlink()
        self.assertEqual(list(self.outside.iterdir()), [])
        self.recheck()
        self.assertEqual((self.missing(), self.folder()["reachable"], self.folder()["missing_count"]), ([], False, 0))

    def test_removing_touches_no_file_and_no_other_photo(self):
        (one, two), _ = self.here("trip/photo.jpg", "lake/photo.jpg")
        (self.outside / "trip/photo.jpg").unlink()
        self.recheck()
        folder = self.app / "projects" / self.call("/api/projects/active")["id"]
        files = lambda: sorted(p for f in (self.outside, folder / "images", folder / "documents") for p in f.rglob("*"))
        ids = lambda: {i["id"] for i in self.call("/api/images?page_size=200")["items"]}
        there, photos = files(), ids()
        self.call("/api/images/bulk-delete", {"image_ids": self.missing()})
        self.assertEqual((files(), ids()), (there, photos - {one}))
        self.call("/api/images/bulk-delete", {"image_ids": [two]})
        self.assertEqual((files(), ids()), (there, photos - {one, two}), "a file that is there stays too")

    def test_locate_says_when_there_is_no_such_folder(self):
        _, folder = self.here("trip/photo.jpg")
        for path in (self.outside / "nowhere", self.outside / "trip/photo.jpg"):
            answer = self.call(f"/api/library-roots/{folder}/locate", {"path": str(path)})
            self.assertEqual((answer["ok"], answer["is_folder"]), (False, False))
        empty = self.outside / "empty"
        empty.mkdir()
        answer = self.call(f"/api/library-roots/{folder}/locate", {"path": str(empty)})
        self.assertEqual((answer["ok"], answer["is_folder"], answer["sampled"]), (False, True, 1))
        self.assertEqual(self.folder()["location"], str(self.outside), "nothing was saved")

    def test_locate_when_the_oldest_photos_are_gone(self):
        """The folder is the right one, also when what was scanned first is no longer in it."""
        rows = [(900 + n, f"{'old' if n < 30 else 'new'}/{n}.jpg") for n in range(60)]
        for _, rel in rows[30:]:
            self.picture(self.outside / rel, (1, 1, 1))
        self.bring_in(self.crafted(
            ("INSERT INTO library_roots (id, stable_id, name, kind, last_known_path) VALUES (?, ?, 'Trip', 'external', ?)",
             (ROOT_ID, FOLDER_SID, str(self.outside))),
            *(("INSERT INTO images (id, stable_id, path, mtime, scan_status, root_id, rel_path) VALUES (?, ?, ?, 1.0, 'no_face', ?, ?)",
               (i, f"many-{i}", f"images/{i}_a.jpg", ROOT_ID, rel)) for i, rel in rows)))
        self.assertTrue(self.call(f"/api/library-roots/{self.folder()['id']}/locate", {"path": str(self.outside)})["ok"])


class Again(unittest.TestCase):
    def test_a_check_asked_for_during_another_follows_it(self):
        from backend import maintenance
        began, go_on, checked = threading.Event(), threading.Event(), []

        def check(factory):
            checked.append(factory)
            if len(checked) == 1:
                began.set()
                go_on.wait(10)
        with mock.patch.object(maintenance, "_check", check):
            self.assertTrue(maintenance.start("old"))
            self.assertTrue(began.wait(10))
            self.assertFalse(maintenance.start("ignored"))
            self.assertTrue(maintenance.start("new", again=True))
            go_on.set()
            for _ in range(200):
                if not maintenance.get_status()["running"]:
                    break
                time.sleep(0.05)
        self.assertEqual((checked, maintenance.get_status()["running"]), (["old", "new"], False))


class Endings(unittest.TestCase):
    def test_every_picture_the_app_scans(self):
        from backend import library_roots
        from backend.ai import doc_reader
        from backend.image_utils import IMAGE_EXTENSIONS
        self.assertLessEqual(IMAGE_EXTENSIONS, library_roots.PICTURES)
        self.assertLessEqual(doc_reader.supported_extensions(), library_roots.SCANS)


if __name__ == "__main__":
    unittest.main()
