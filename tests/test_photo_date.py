"""A date given by hand to a photo wins over the one in its file, and stays through a scan, an export,
an import and a merge. The way to the hub and back is in test_hub_take_home.py."""

import io
import json
import os
import shutil
import sqlite3
import subprocess
import sys
import tempfile
import time
import unittest
import urllib.error
import urllib.request
import uuid
import zipfile
from contextlib import closing
from datetime import datetime
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
sys.path.insert(0, str(Path(__file__).resolve().parent))

import numpy as np
from PIL import Image as Pil
from sqlalchemy import create_engine
from sqlalchemy.orm import Session

import sample_family as sample
from sample_family import CLARA, GROUP, LANDSCAPE, OTTO
from test_backend import Server
from test_scan_pending import SCAN
from backend import clusterer, database as d, hub_package, photo_date, share_decide
from backend.ai.tools import REGISTRY, ToolContext
from hub import live, outgoing, package_format as fmt
from hub.tree import Tree

FILE_DATE = "2019-07-08 10:20:30.000000"     # the day an old print was scanned


class Reading(unittest.TestCase):
    def test_what_is_a_date(self):
        for typed, stored in (("1950", "1950"), (" 1950. 3. ", "1950-03"), ("1950. 3. 4.", "1950-03-04"), ("1950/3/4", "1950-03-04"),
                              ("1950s", "1950s"), ("1950-03-04T10:20:30", "1950-03-04"), ("", None), ("  ", None), (None, None)):
            self.assertEqual(photo_date.read(typed), stored, typed)
        for wrong in ("about 1950", "1950-13", "1950-02-30", "195", "1953s", "0950", "2950", "1950-03-04T", "<b>"):
            with self.assertRaises(ValueError, msg=wrong):
                photo_date.read(wrong)

    def test_what_counts(self):
        taken = datetime(2019, 7, 8, 10, 20)
        for given, day, years in ((None, "2019-07-08", [2019]), ("1950", "1950", [1950]), ("1950s", "1950s", list(range(1950, 1960)))):
            for photo in (d.Image(given_date=given, exif_date=taken), {"given_date": given, "exif_date": str(taken)}):
                self.assertEqual((photo_date.day(photo), list(photo_date.years(photo_date.text(photo)))), (day, years))
        self.assertEqual((photo_date.day(d.Image()), list(photo_date.years(None))), (None, []))


class Case(unittest.TestCase):
    """The sample family; the file of every photo of these tests says 2019."""

    @classmethod
    def setUpClass(cls):
        cls.app = Path(tempfile.mkdtemp())
        cls.addClassCleanup(shutil.rmtree, cls.app, True)
        cls.db = sample.build(cls.app) / "photo_organizer.db"
        cls.sql("UPDATE images SET exif_date = ?", FILE_DATE)

    @classmethod
    def sql(cls, statement, *values, db=None):
        with closing(sqlite3.connect(db or cls.db, timeout=20)) as conn, conn:
            return conn.execute(statement, values).fetchall()


class Reader(Case):
    """What reads the database without a server."""

    @classmethod
    def setUpClass(cls):
        super().setUpClass()
        cls.sql("UPDATE images SET given_date = '1950s' WHERE id = ?", GROUP)
        cls.sql("UPDATE images SET given_date = '1931' WHERE id = ?", OTTO)
        cls.sql("UPDATE images SET exif_date = NULL WHERE id = ?", LANDSCAPE)

    def setUp(self):
        engine = create_engine(f"sqlite:///{self.db}")
        self.addCleanup(engine.dispose)
        self.session = Session(engine)
        self.addCleanup(self.session.close)

    def test_a_query_and_a_list_sort_alike(self):
        photos = self.session.query(d.Image).all()
        self.sql("UPDATE images SET given_date = '1950-03' WHERE id = ?", CLARA)
        self.addCleanup(self.sql, "UPDATE images SET given_date = NULL WHERE id = ?", CLARA)
        self.session.expire_all()
        by_query = [i.id for i in self.session.query(d.Image).order_by(d.Image.date.is_(None), d.Image.date, d.Image.id)]
        self.assertEqual([i.id for i in sorted(photos, key=photo_date.order)], by_query)
        self.assertEqual([i for i in by_query if i in (GROUP, OTTO, CLARA, LANDSCAPE)], [OTTO, CLARA, GROUP, LANDSCAPE])

    def test_the_assistant(self):
        ctx = ToolContext(db=self.session, allow_private=True, docs_dir=self.db.parent / "documents")
        ask = lambda name, **args: REGISTRY.execute(name, args, ctx)
        said = {p["image_id"]: (p["year"], p["date"]) for p in ask("list_photos_of", person_id=1)["photos"]}
        self.assertEqual(said, {OTTO: (1931, "1931"), GROUP: (None, "1950s")})
        in_1955 = ask("list_photos_of", person_id=1, year_from=1955, year_to=1955)["photos"]
        self.assertEqual([p["image_id"] for p in in_1955], [GROUP])
        self.assertEqual({k: ask("get_photo_stats")["by_decade"].get(k) for k in ("1930s", "1950s")}, {"1930s": 1, "1950s": 1})

    def test_the_years_of_a_face_group(self):
        face = np.ones(512, dtype=np.float32).tobytes()
        cluster = self.session.query(d.Cluster).filter_by(person_id=1).one()
        self.session.query(d.Face).filter_by(cluster_id=cluster.id).update({"embedding": face})
        for image in (GROUP, OTTO, OTTO):
            self.session.add(d.Face(image_id=image, cluster_id=cluster.id, bbox_json="[1,1,9,9]", embedding=face, det_score=1.0))
        self.session.commit()
        clusterer.recompute_person_subclusters(1, self.session)
        group = self.session.query(d.PersonSubcluster).filter_by(person_id=1).one()
        self.assertEqual((group.year_min, group.year_max), (1931, 1959))

    def test_a_share_profile_judges_by_it(self):
        row = {"exif_date": FILE_DATE, "given_date": "1950s"}
        self.assertEqual(share_decide._years(row), set(range(1950, 1960)))
        self.assertEqual(share_decide._years({**row, "given_date": None}), {2019})


class Scanning(Case):
    def test_a_scan_reads_the_file_and_leaves_what_was_written(self):
        path = Path(self.sql("SELECT path FROM images WHERE id = ?", OTTO)[0][0])
        exif = Pil.Exif()
        exif.get_ifd(0x8769)[0x9003] = "2020:01:02 03:04:05"
        with Pil.open(path) as picture:
            picture.copy().save(path, "JPEG", exif=exif)
        self.sql("UPDATE images SET scan_status = 'pending', given_date = '1931' WHERE id = ?", OTTO)
        done = subprocess.run([sys.executable, "-c", SCAN], cwd=ROOT, capture_output=True, text=True, timeout=120,
                              env={**os.environ, "MNEMOSYNE_APP_DIR": str(self.app)})
        self.assertEqual((done.returncode, done.stdout.split()), (0, ["1", "1", "0", "0"]), done.stderr[-2000:])
        self.assertEqual(self.sql("SELECT substr(exif_date, 1, 19), given_date, scan_status FROM images WHERE id = ?", OTTO),
                         [("2020-01-02 03:04:05", "1931", "no_face")])


class ToTheHub(Case):
    """The package, the tree the hub makes of it, and the package that comes back."""

    def package(self):
        folder = Path(tempfile.mkdtemp(dir=self.app))
        built = hub_package.build(self.db, folder / "there.zip", "branch", "Family", self.app / "cache")
        manifest = fmt.unpack(built.path, folder / "there", "branch", 2**30, lambda size: None)
        return folder, manifest

    def columns(self, database):
        return {r[1] for r in self.sql("PRAGMA table_info(images)", db=database)}

    def test_with_dates(self):
        self.sql("UPDATE images SET given_date = '1950s' WHERE id = ?", GROUP)
        self.sql("UPDATE images SET given_date = '1931' WHERE id = ?", OTTO)
        self.addCleanup(self.sql, "UPDATE images SET given_date = NULL")
        folder, manifest = self.package()
        self.assertEqual(manifest["format"], 2)
        dates = {GROUP: "1950s", OTTO: "1931"}
        shown = Tree(folder / "there", {})
        self.addCleanup(shown.close)
        self.assertEqual([p["date"] for p in shown.photos(None, 0, 9)["items"]][-2:], ["1950s", "1931"])
        project = live.HubProject(folder / "data", live.receive(folder / "data", folder / "there"))
        tree = project.folder / live.DB_NAME
        self.assertLessEqual(dates.items(), dict(self.sql("SELECT id, given_date FROM images", db=tree)).items())
        (folder / "work").mkdir()
        back = outgoing.write(project, "branch", "Family", folder / "work")
        self.assertEqual(fmt.unpack(back, folder / "back", "branch", 2**30, lambda size: None)["format"], 2)
        self.assertLessEqual(dates.items(), dict(self.sql("SELECT id, given_date FROM images", db=folder / "back" / fmt.DATABASE)).items())

    def test_without_one_it_is_the_package_every_hub_reads(self):
        folder, manifest = self.package()
        self.assertEqual(manifest["format"], 1)
        self.assertNotIn("given_date", self.columns(folder / "there" / fmt.DATABASE))
        shown = Tree(folder / "there", {})
        self.addCleanup(shown.close)
        self.assertEqual({p["date"][:4] for p in shown.photos(None, 0, 9)["items"]}, {"2019"})
        tree = live.receive(folder / "data", folder / "there")
        self.assertEqual({r[0] for r in self.sql("SELECT given_date FROM images", db=live.tree_folder(folder / "data", tree) / live.DB_NAME)}, {None})


class ServerCase(Case):
    @classmethod
    def setUpClass(cls):
        super().setUpClass()
        server = Server(cls.app)
        cls.call = staticmethod(server.__enter__())
        cls.addClassCleanup(server.__exit__)
        cls.port = server.port

    def give(self, date, *ids):
        return self.call("/api/images/given-date", {"image_ids": list(ids), "date": date})

    def upload(self, path, data: bytes):
        edge = uuid.uuid4().hex
        body = (f'--{edge}\r\nContent-Disposition: form-data; name="file"; filename="a.zip"\r\n'
                "Content-Type: application/zip\r\n\r\n").encode() + data + f"\r\n--{edge}--\r\n".encode()
        request = urllib.request.Request(f"http://127.0.0.1:{self.port}{path}", body, {"Content-Type": f"multipart/form-data; boundary={edge}"})
        with urllib.request.urlopen(request, timeout=60) as answer:
            return json.loads(answer.read())


class Gallery(ServerCase):
    def dates(self, sort):
        return [(i["id"], i["date"]) for i in self.call(f"/api/images?sort={sort}")["items"] if i["id"] in (GROUP, OTTO, CLARA)]

    def test_one_and_many_and_back(self):
        self.assertEqual(self.give("1950. 3.", OTTO), {"ok": True, "count": 1, "given_date": "1950-03"})
        self.assertEqual(self.give("1950s", GROUP, CLARA)["count"], 2)
        self.assertEqual(self.dates("exif_date_asc"), [(OTTO, "1950-03"), (GROUP, "1950s"), (CLARA, "1950s")])
        self.assertEqual(self.dates("exif_date_desc"), [(CLARA, "1950s"), (GROUP, "1950s"), (OTTO, "1950-03")])
        one = self.call(f"/api/images/{OTTO}")
        self.assertEqual((one["date"], one["given_date"], one["exif_date"]), ("1950-03", "1950-03", "2019-07-08T10:20:30"))
        faces = self.call("/api/clusters/2/faces?sort=exif_date_asc")
        self.assertEqual([(f["image_id"], f["date"]) for f in faces], [(OTTO, "1950-03"), (GROUP, "1950s")])
        self.give(None, GROUP, OTTO, CLARA)
        self.assertEqual({day for _, day in self.dates("exif_date_asc")}, {"2019-07-08T10:20:30"})

    def test_what_is_no_date_changes_nothing(self):
        self.give("1931", OTTO)
        for wrong in ("about 1950", "1950-13"):
            with self.assertRaises(urllib.error.HTTPError) as refused:
                self.give(wrong, OTTO)
            self.assertEqual(refused.exception.code, 422)
            refused.exception.close()
        self.assertEqual(self.call(f"/api/images/{OTTO}")["date"], "1931")


class Archives(ServerCase):
    """Out of one project and into another."""

    @classmethod
    def setUpClass(cls):
        super().setUpClass()
        cls.home = cls.call("/api/projects")[0]["id"]
        cls.sql("UPDATE images SET given_date = '1950s' WHERE id = ?", GROUP)
        cls.sql("UPDATE images SET given_date = '1931' WHERE id = ?", OTTO)

    def activate(self, project):
        """An import looks after its photos in the background, and until that is over nothing is opened."""
        deadline = time.monotonic() + 30
        while self.call("/api/maintenance/status")["running"]:
            self.assertLess(time.monotonic(), deadline)
            time.sleep(0.05)
        self.call(f"/api/projects/{project}/activate", {}, "POST")

    def go_home(self):
        self.activate(self.home)

    def of(self, project):
        db = self.app / "projects" / project / "photo_organizer.db"
        return dict(self.sql("SELECT stable_id, COALESCE(given_date, '-') || '|' || substr(exif_date, 1, 4) FROM images", db=db))

    def archive(self, path="/api/projects/export"):
        return self.call(path, raw=True)

    def database(self, data, change=None):
        """What the database of the archive says about the photos; `change` alters it, for the ZIP in the second answer."""
        with tempfile.TemporaryDirectory() as tmp, zipfile.ZipFile(io.BytesIO(data)) as zf:
            db = Path(tmp) / "project.db"
            db.write_bytes(zf.read("project.db"))
            if change:
                with closing(sqlite3.connect(db)) as conn, conn:
                    change(conn)
            else:
                return dict(self.sql("SELECT id, given_date FROM images", db=db))
            out = io.BytesIO()
            with zipfile.ZipFile(out, "w") as new:
                for name in zf.namelist():
                    new.writestr(name, db.read_bytes() if name == "project.db" else zf.read(name))
            return out.getvalue()

    @staticmethod
    def make_old(conn):
        conn.execute("ALTER TABLE images DROP COLUMN given_date")
        conn.execute("UPDATE schema_version SET version = 25")

    def import_new(self, data):
        made = self.upload("/api/projects/import", data)["id"]
        self.addCleanup(self.go_home)
        return self.of(made)

    def test_a_project_there_and_back(self):
        here = self.of(self.home)
        there = self.import_new(self.archive())
        self.assertEqual(there, {i: here[i] for i in there})
        self.assertLessEqual({"1950s|2019", "1931|2019"}, set(there.values()))

    def test_an_archive_from_before(self):
        old = self.database(self.archive(), self.make_old)
        self.assertEqual(set(self.import_new(old).values()), {"-|2019"})
        self.go_home()
        self.merge(old)
        self.assertEqual(self.sql("SELECT given_date FROM images WHERE id = ?", OTTO), [("1931",)])

    def test_a_shared_archive(self):
        made = self.call("/api/share-profiles", {"name": "Cousins", "rules": {"include": [{"rule": "everyone"}], "ask": None}, "options": {"living_policy": "include"}})
        dates = self.database(self.archive(f"/api/share-profiles/{made['id']}/export"))
        self.assertEqual((dates[GROUP], dates[OTTO]), ("1950s", "1931"))

    def merge(self, data):
        seen = self.upload("/api/import/merge/preview", data)
        return self.call("/api/import/merge/confirm", {"token": seen["token"], "options": {}, "decisions": [
            {"incoming_id": p["incoming_id"], "action": "merge", "merge_with_id": p["incoming_id"]} for p in seen["persons"]]})

    def test_a_merge(self):
        data = self.archive()
        photos = "SELECT id, given_date FROM images WHERE id IN (?, ?) ORDER BY id"
        self.sql("UPDATE images SET given_date = NULL WHERE id = ?", GROUP)
        self.sql("UPDATE images SET given_date = '1932' WHERE id = ?", OTTO)
        self.addCleanup(self.sql, "UPDATE images SET given_date = '1950s' WHERE id = ?", GROUP)
        self.addCleanup(self.sql, "UPDATE images SET given_date = '1931' WHERE id = ?", OTTO)
        self.merge(data)
        self.assertEqual(self.sql(photos, GROUP, OTTO), [(GROUP, "1950s"), (OTTO, "1932")], "written here it stays")
        self.call("/api/import/gedcom/rollback", method="POST")
        self.assertEqual(self.sql(photos, GROUP, OTTO), [(GROUP, None), (OTTO, "1932")])

    def test_a_merge_brings_a_new_photo_with_its_date(self):
        data = self.archive()
        stranger = self.call("/api/projects", {"name": "Empty"})["id"]
        self.activate(stranger)
        self.addCleanup(self.go_home)
        seen = self.upload("/api/import/merge/preview", data)
        self.call("/api/import/merge/confirm", {"token": seen["token"], "options": {}, "decisions": [
            {"incoming_id": p["incoming_id"], "action": "create", "merge_with_id": None} for p in seen["persons"]]})
        db = self.app / "projects" / stranger / "photo_organizer.db"
        dates = {r[0] for r in self.sql("SELECT given_date FROM images", db=db)}
        self.assertLessEqual({"1950s", "1931"}, dates)


if __name__ == "__main__":
    unittest.main()
