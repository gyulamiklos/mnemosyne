"""From the invented family to a relative's screen: build, publish to a real hub, read."""

import io
import json
import sqlite3
import sys
import unittest
import urllib.request
import zipfile
from pathlib import Path
from unittest import mock

from PIL import Image as Pil

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
sys.path.insert(0, str(Path(__file__).resolve().parent))

import sample_family as sample
from sample_family import MARKER
from test_hub import HubCase
from backend import hub_package, merge_import
from backend.privacy import PrivacyError, placeholder_stable_id
from hub import package_format as fmt

LARGE, UNREADABLE = 20, 21


def make_project(root: Path) -> Path:
    """The sample family, with what a package has to deal with besides."""
    project = sample.build(root)
    photos, docs = project / "images", project / "documents"

    # Taken with the phone upright: 3000 x 1500 on disk, 1500 x 3000 for the scanner.
    exif = Pil.Exif()
    exif[0x0112] = 6
    exif[0x010F] = "ExampleCam"
    exif.get_ifd(0x8825)[1] = "N"
    Pil.new("RGB", (3000, 1500), (90, 120, 150)).save(photos / "large.jpg", exif=exif)
    (photos / "broken.jpg").write_bytes(b"not a picture")
    scan = io.BytesIO()
    Pil.new("RGB", (300, 200), (200, 190, 170)).save(scan, "JPEG", exif=exif)
    (docs / "doc4.jpg").write_bytes(scan.getvalue())
    (docs / "doc1.txt").write_text(f"Dear @[{MARKER} Person](#pid-3), greetings.", encoding="utf-8")
    (docs / "page.html").write_text("<script>alert(1)</script>", encoding="utf-8")

    db = sqlite3.connect(project / "photo_organizer.db")
    for i, name in ((LARGE, "large.jpg"), (UNREADABLE, "broken.jpg")):
        db.execute("INSERT INTO images (id, stable_id, path, mtime, scan_status, source_path, meta_json, exif_date) "
                   "VALUES (?, ?, ?, 1.0, 'done', ?, '{\"make\": \"ExampleCam\"}', '2001-02-03 04:05:06')",
                   (i, f"00000000-0000-4000-8000-0000000000{i}", str(photos / name), str(photos / name)))
    faces = [(30, 2, "[300, 600, 900.4, 1200]", 0), (31, 1, "[0, 0, 150, 300]", 0),
             (32, 1, "[10, 10, 20, 20]", 1), (33, 4, "[30, 30, 40, 40]", 0)]    # 33: a private person
    for face, cluster, box, dismissed in faces:
        db.execute("INSERT INTO faces (id, image_id, cluster_id, bbox_json, embedding, det_score, dismissed) "
                   "VALUES (?, ?, ?, ?, ?, 0.8, ?)", (face, LARGE, cluster, box, sample._embedding(face), dismissed))
    db.execute("UPDATE documents SET stored_name = 'doc4.jpg', filename = 'C:\\scans\\contract.jpg', "
               "mime_type = 'image/jpeg', is_text = 0 WHERE id = 4")
    db.execute("UPDATE documents SET stored_name = 'page.html', filename = 'page.html', "
               "mime_type = 'text/html', is_text = 0, person_id = 4 WHERE id = 5")
    db.execute("UPDATE sources SET url = ? WHERE id = 1", (f"file://{project}/register.txt",))
    db.commit()
    db.close()
    return project


class PackageCase(HubCase):
    @classmethod
    def setUpClass(cls):
        super().setUpClass()
        cls.app = cls.root / "app"
        cls.app.mkdir()
        cls.project = make_project(cls.app)
        cls.source = cls.project / "photo_organizer.db"
        cls.cache = cls.root / "cache"
        cls.built = cls.build("oak.zip", cls.branch)

    @classmethod
    def build(cls, name, branch, title="Oak family", **more):
        return hub_package.build(cls.source, cls.root / name, branch, title, cls.cache, **more)

    @classmethod
    def stable(cls, table, row_id):
        db = sqlite3.connect(cls.source)
        try:
            return db.execute(f"SELECT stable_id FROM {table} WHERE id = ?", (row_id,)).fetchone()[0]
        finally:
            db.close()

    def publish(self, path, key=None):
        return hub_package.send(path, f"http://127.0.0.1:{self.hub.port}", key or self.key)

    def get(self, path, branch=None):
        return self.hub(f"/api/member/branches/{branch or self.branch}{path}", cookie=self.cookie)

    def raw(self, path):
        request = urllib.request.Request(
            f"http://127.0.0.1:{self.hub.port}/api/member/branches/{self.branch}{path}",
            headers={"Cookie": self.cookie})
        with urllib.request.urlopen(request, timeout=10) as answer:
            return answer.headers, answer.read()


class Package(PackageCase):
    """What is in the ZIP, before any hub sees it."""

    def tables(self, path=None):
        with zipfile.ZipFile(path or self.built.path) as zf:
            (self.root / "look.db").write_bytes(zf.read(fmt.DATABASE))
        db = sqlite3.connect(self.root / "look.db")
        db.row_factory = sqlite3.Row
        self.addCleanup(db.close)
        return db

    def test_only_the_allowlist_travels(self):
        db = self.tables()
        found = {r[0]: {c[1] for c in db.execute(f"PRAGMA table_info({r[0]})")} for r in db.execute(
            "SELECT name FROM sqlite_master WHERE type = 'table'").fetchall()}
        self.assertEqual(found, {t: set(fmt.columns_in(1, t)) for t in fmt.tables_in(1)})
        columns = {c for t in found.values() for c in t}
        for never in ("embedding", "centroid", "path", "source_path", "rel_path", "last_known_path",
                      "meta_json", "mtime", "phash", "is_private", "created_at", "updated_at"):
            self.assertNotIn(never, columns)

    def test_pictures_are_scaled_turned_and_bare(self):
        name = self.stable("images", LARGE)
        with zipfile.ZipFile(self.built.path) as zf:
            jpegs = [n for n in zf.namelist() if n.endswith(".jpg")]
            sizes = {}
            for n in jpegs:
                with Pil.open(io.BytesIO(zf.read(n))) as img:
                    self.assertFalse(dict(img.getexif()), n)
                    sizes[n] = img.size
        self.assertEqual(sizes[f"images/{name}.jpg"], (1280, 2560))
        self.assertEqual(sizes[f"thumbs/{name}.jpg"], (240, 480))
        self.assertEqual(sizes[f"documents/{self.stable('documents', 4)}.jpg"], (200, 300))

    def test_boxes_are_scaled_and_held_back_faces_are_gone(self):
        db = self.tables()
        faces = {r["id"]: (json.loads(r["bbox_json"]), r["cluster_id"])
                 for r in db.execute("SELECT * FROM faces WHERE image_id = ?", (LARGE,))}
        # 30 is Otto and 31 is nobody known; 32 was dismissed and 33 is a private person.
        self.assertEqual(faces, {30: ([256, 512, 768, 1024], 2), 31: ([0, 0, 128, 256], None)})
        kept = {r[0] for r in db.execute("SELECT id FROM faces")}
        self.assertFalse(kept & {3, 4, 5, 7}, "private people, a private photo and a private cluster")

    def test_faces_of_people_who_were_not_chosen_are_not_unknown(self):
        db = self.tables(self.build("few.zip", self.branch, person_ids=[1]).path)
        self.assertEqual([r[0] for r in db.execute("SELECT id FROM persons")], [1])
        self.assertEqual({tuple(r) for r in db.execute("SELECT id, cluster_id FROM faces")},
                         {(1, 2), (8, 2), (30, 2), (31, None)})

    def test_what_could_not_be_packed_is_reported(self):
        self.assertEqual([(x["kind"], x["id"]) for x in self.built.left_out], [("images", UNREADABLE)])

    def test_the_same_project_gives_the_same_digest(self):
        again = self.build("again.zip", self.branch, published_at="2030-01-01T00:00:00+00:00")
        self.assertEqual(again.manifest["digest"], self.built.manifest["digest"])
        with mock.patch.object(hub_package, "load_image_bgr", return_value=None) as decode:
            cached = self.build("cached.zip", self.branch)
        self.assertEqual([c.args[0].name for c in decode.call_args_list], ["broken.jpg"], "the rest is cached")
        self.assertEqual(cached.manifest["digest"], self.built.manifest["digest"])
        other = self.build("other.zip", self.branch, include_notes=False)
        self.assertNotEqual(other.manifest["digest"], self.built.manifest["digest"])

    def test_a_failing_filter_leaves_no_file(self):
        with mock.patch.object(hub_package.export_utils, "_delete_documents", lambda *a, **k: None):
            with self.assertRaises((PrivacyError, sqlite3.IntegrityError)):
                self.build("never.zip", self.branch)
        self.assertFalse(list(self.root.glob("never.zip*")))

    def test_merge_import_reads_it(self):
        data = merge_import.read_zip_db(self.built.path.read_bytes())
        self.assertIn("Clara", [p["first_name"] for p in data["persons"]])
        self.assertEqual(sum(p["is_placeholder"] for p in data["persons"]), len(sample.PLACEHOLDERS))
        for table in ("relations", "documents", "document_persons", "document_files", "events",
                      "event_persons", "person_notes", "sources", "citations", "clusters", "faces", "images",
                      "note_citations", "event_images", "document_description_citations"):
            self.assertTrue(data[table], table)
        with zipfile.ZipFile(self.built.path) as zf:
            names = set(zf.namelist())
        self.assertLessEqual({i["path"] for i in data["images"]}, names)
        self.assertLessEqual({f"documents/{d['stored_name']}" for d in data["documents"]}, names)
        self.assertEqual(data["package"]["digest"], self.built.manifest["digest"])


class Published(PackageCase):
    @classmethod
    def setUpClass(cls):
        super().setUpClass()
        case = cls()
        cls.state = case.publish(cls.built.path)
        # A second project, so that its photos have ids of their own.
        second = sample.build(cls.root / "app2") / "photo_organizer.db"
        other = hub_package.build(second, cls.root / "pine.zip", cls.other_branch, "Pine family", cls.cache)
        case.publish(other.path, cls.other_key)
        cls.cookie = case.enter(case.member())

    def runTest(self):      # lets setUpClass use the helpers above
        pass

    def test_a_member_reads_a_person_their_family_and_a_photo(self):
        self.assertEqual(self.state["current"]["digest"], self.built.manifest["digest"])
        self.assertEqual(self.get("").json()["title"], "Oak family")

        listed = self.get("/people?q=CL%C3%81RA%20sam").json()
        self.assertEqual([p["first_name"] for p in listed], ["Clara"])
        clara = self.get(f"/people/{listed[0]['id']}").json()
        self.assertEqual(clara["life"]["birth_year"], 1910)
        family = {k: [p.get("first_name") for p in v] for k, v in clara["family"].items()}
        self.assertEqual(family["parents"], ["Rosa", None])
        self.assertIn("Jonas", family["children"])
        self.assertEqual([n["title"] for n in clara["notes"]], ["Childhood"])
        self.assertEqual(clara["notes"][0]["citations"][0]["source"]["title"], "Parish register")
        self.assertIn("Clara's letter", [d["title"] for d in clara["documents"]])

        photos = self.get(f"/photos?person={clara['id']}").json()
        self.assertEqual(photos["total"], clara["photo_count"])
        photo = photos["items"][0]
        self.assertIn(clara["id"], [f["person"]["id"] for f in photo["faces"] if f["person"]])
        for kind in ("image", "thumbnail"):
            headers, body = self.raw(f"/photos/{photo['id']}/{kind}")
            self.assertEqual(headers["Content-Type"], "image/jpeg")
            with Pil.open(io.BytesIO(body)) as img:
                self.assertEqual(img.size, (photo["width"], photo["height"]))

        otto = self.get("/people?q=otto").json()[0]
        self.assertEqual([e["title"] for e in self.get(f"/people/{otto['id']}").json()["events"]], ["Village fair"])

    def test_photos_come_in_pages(self):
        everything = self.get("/photos").json()
        self.assertEqual(everything["items"][0]["id"], self.stable("images", LARGE), "the only one with a date")
        paged = [self.get(f"/photos?limit=1&offset={n}").json()["items"][0]["id"] for n in range(everything["total"])]
        self.assertEqual(paged, [p["id"] for p in everything["items"]])

    def test_document_files(self):
        letter, page = self.stable("documents", 1), self.stable("documents", 5)
        headers, body = self.raw(f"/documents/{letter}/files/1")
        self.assertEqual(body.decode(), "Dear ?, greetings.")
        self.assertIn("text/plain", headers["Content-Type"])
        self.assertEqual(self.raw(f"/documents/{letter}/files/2")[1], b"page two")
        headers, _ = self.raw(f"/documents/{page}/files/1")
        self.assertEqual(headers["Content-Type"], "application/octet-stream")
        self.assertIn("attachment", headers["Content-Disposition"], "a page must not open on the hub's address")
        for number in (0, 3):
            self.assertEqual(self.get(f"/documents/{letter}/files/{number}").status, 404)

    def test_nothing_held_back_is_in_the_package_or_on_the_hub(self):
        with zipfile.ZipFile(self.built.path) as zf:
            blobs = {f"zip:{n}": zf.read(n) for n in zf.namelist()}
        stored = {str(f): f.read_bytes() for f in self.data.rglob("*") if f.is_file()}
        self.assertTrue(any("/documents/" in f for f in stored))
        self.assertEqual(len([f for f in stored if f.endswith(fmt.DATABASE)]), 2)
        self.assertFalse([f for f in stored if f.endswith(".zip")])
        embeddings = [sample._embedding(n)[:32] for n in [*range(1, 9), *range(30, 34), 99]]
        for name, blob in (blobs | stored).items():
            self.assertNotIn(MARKER.encode(), blob, name)
            self.assertNotIn(MARKER, name)
            for path in (str(self.app), sample.PROJECT_ID, "C:\\scans"):
                self.assertNotIn(path.encode(), blob, name)
            for secret in (b"Exif\0\0", b"ExampleCam", *embeddings):
                self.assertNotIn(secret, blob, name)

    def test_a_placeholder_has_only_relations(self):
        hidden = placeholder_stable_id(self.stable("persons", 3))
        answer = self.get(f"/people/{hidden}").json()
        self.assertEqual(set(answer), {"id", "is_placeholder", "family"})
        family = {k: sorted(p["first_name"] for p in v) for k, v in answer["family"].items()}
        self.assertEqual(family, {"parents": ["Hilda", "Otto"], "children": ["Clara"],
                                  "siblings": ["Emil"], "spouses": ["Rosa"]})
        for spouse in answer["family"]["spouses"]:
            self.assertNotIn("marriage_year", spouse)
        listed = [p for p in self.get("/people").json() if p["is_placeholder"]]
        self.assertEqual(len(listed), len(sample.PLACEHOLDERS))
        for p in listed:
            self.assertEqual(set(p), {"id", "is_placeholder", "family"})
        self.assertEqual(self.get(f"/people/{self.stable('persons', 3)}").status, 404)

    def test_a_held_back_face_is_missing_and_not_unnamed(self):
        faces = self.get(f"/photos/{self.stable('images', sample.GROUP)}").json()["faces"]
        self.assertEqual([f["person"]["first_name"] for f in faces], ["Otto", "Hilda"])
        unnamed = self.get("/unnamed-faces").json()
        self.assertEqual([(f["photo_id"], f["box"]) for f in unnamed["items"]],
                         [(self.stable("images", LARGE), [0, 0, 128, 256])])
        self.assertEqual(unnamed["total"], 1)

    def test_unknown_and_foreign_look_the_same(self):
        with zipfile.ZipFile(self.root / "pine.zip") as zf:
            foreign = next(n for n in zf.namelist() if n.startswith("images/")).split("/")[1][:-4]

        def seen(answer):
            return answer.status, answer.text, sorted((k, v) for k, v in answer.headers.items() if k != "date")
        for kind in ("", "/image", "/thumbnail"):
            unknown = seen(self.get(f"/photos/00000000-dead-4000-8000-000000000000{kind}"))
            self.assertEqual(unknown[0], 404)
            self.assertEqual(seen(self.get(f"/photos/{foreign}{kind}")), unknown)
            self.assertEqual(seen(self.get(f"/photos/{foreign}{kind}", self.other_branch)), unknown)
            self.assertEqual(seen(self.get(f"/photos/{foreign}{kind}", "nothing")), unknown)
            invited = self.enter(self.member(key=self.other_key))
            own = urllib.request.Request(
                f"http://127.0.0.1:{self.hub.port}/api/member/branches/{self.other_branch}/photos/{foreign}{kind}",
                headers={"Cookie": invited})
            with urllib.request.urlopen(own, timeout=10) as answer:
                self.assertEqual(answer.status, 200, "it exists for its own members")


class Replacing(PackageCase):
    def changed(self, name, change) -> Path:
        """A copy of the good package, with `change(entries)` applied to {name: bytes}."""
        with zipfile.ZipFile(self.built.path) as zf:
            entries = {n: zf.read(n) for n in zf.namelist()}
        change(entries)
        path = self.root / name
        with zipfile.ZipFile(path, "w") as zf:
            for n, content in entries.items():
                zf.writestr(n, content)
        return path

    def in_database(self, *statements):
        def change(entries):
            path = self.root / "change.db"
            path.write_bytes(entries[fmt.DATABASE])
            db = sqlite3.connect(path)
            for statement in statements:
                db.execute(statement)
            db.commit()
            db.close()
            entries[fmt.DATABASE] = path.read_bytes()
        return change

    def folders(self):
        base = self.data / "packages"
        return {f.name for f in (base / self.branch).iterdir()}, list((base / "incoming").iterdir())

    def test_a_damaged_package_changes_nothing(self):
        state = self.publish(self.built.path)
        self.cookie = self.enter(self.member())
        people = self.get("/people").json()
        folders = self.folders()

        def manifest(**values):
            return lambda e: e.update({fmt.MANIFEST: json.dumps(json.loads(e[fmt.MANIFEST]) | values).encode()})
        photo = next(n for n in zipfile.ZipFile(self.built.path).namelist() if n.startswith("images/"))
        with_exif = (self.project / "images" / "group.jpg").read_bytes()
        whole = self.built.path.read_bytes()
        cut, flipped = self.root / "cut.zip", self.root / "flipped.zip"
        cut.write_bytes(whole[:len(whole) // 2])
        with zipfile.ZipFile(self.built.path) as zf:
            at = zf.getinfo(photo).header_offset + 200
        flipped.write_bytes(whole[:at] + bytes([whole[at] ^ 255]) + whole[at + 1:])
        packages = {
            "cut": cut, "one byte": flipped, "not a zip": self.source,
            "no database": self.changed("a.zip", lambda e: e.pop(fmt.DATABASE)),
            "no photo": self.changed("b.zip", lambda e: e.pop(photo)),
            "extra file": self.changed("c.zip", lambda e: e.update({"images/extra.jpg": e[photo]})),
            "path": self.changed("d.zip", lambda e: e.update({"../../outside.txt": b"x"})),
            "other photo": self.changed("e.zip", lambda e: e.update({photo: with_exif})),
            "format": self.changed("f.zip", manifest(format=2)),
            "a format to come": self.changed("n.zip", manifest(format=4)),
            "branch": self.changed("g.zip", manifest(branch_id=self.other_branch)),
            "title": self.changed("h.zip", manifest(title="Changed")),
            "row": self.changed("i.zip", self.in_database("UPDATE persons SET first_name = 'X' WHERE id = 1")),
            "table": self.changed("j.zip", self.in_database("CREATE TABLE more (id)")),
            "column": self.changed("k.zip", self.in_database("ALTER TABLE images ADD COLUMN path")),
            "view": self.changed("l.zip", self.in_database("DROP TABLE clusters",
                                 "CREATE VIEW clusters AS SELECT 1 AS id, 1 AS label, 1 AS person_id")),
            "id": self.changed("m.zip", self.in_database("UPDATE images SET stable_id = '../x' WHERE id = 1")),
        }
        for what, path in packages.items():
            with self.subTest(what):
                with self.assertRaises(hub_package.HubError) as refused:
                    self.publish(path)
                self.assertEqual(refused.exception.status, 422, refused.exception)
                self.assertEqual(self.hub("/api/publisher/package", key=self.key).json(), state)
                self.assertEqual(self.get("/people").json(), people)
        self.assertEqual(self.folders(), folders)
        self.assertFalse(list(self.root.rglob("outside.txt")))

    def test_metadata_in_a_picture_is_refused_even_with_a_right_digest(self):
        """The hub's own check, for a package made by a program with a bug."""
        real = hub_package._write_jpeg

        def leaky(pixels, edge, quality, dest):
            size = real(pixels, edge, quality, dest)
            with Pil.open(dest) as img:
                exif = Pil.Exif()
                exif[0x010F] = "ExampleCam"
                img.save(dest, "JPEG", exif=exif)
            return size
        with mock.patch.object(hub_package, "_write_jpeg", leaky):
            built = hub_package.build(self.source, self.root / "leaky.zip", self.branch, "T", self.root / "cache2")
        with self.assertRaisesRegex(hub_package.HubError, "not in the expected form"):
            self.publish(built.path)

    def test_one_version_is_kept_and_can_be_restored(self):
        branch, key = self.other_branch, self.other_key
        cookie = self.enter(self.member(key=key))

        def title():
            return self.hub("/api/member/branches", cookie=cookie).json()[0]["title"]

        def status():
            return self.hub(f"/api/member/branches/{branch}/people", cookie=cookie).status

        def back():
            return self.hub("/api/publisher/package/rollback", method="POST", key=key)
        self.assertEqual((title(), status()), ("Pine branch", 404), "nothing published yet")
        self.assertEqual(back().status, 409)
        for n in (1, 2, 3):
            self.publish(self.build(f"v{n}.zip", branch, f"Version {n}").path, key)
            self.assertEqual((title(), status()), (f"Version {n}", 200))
        folder = self.data / "packages" / branch
        self.assertEqual(len(list(folder.iterdir())), 2)
        state = back().json()
        self.assertEqual((state["current"]["title"], state["previous"]), ("Version 2", None))
        self.assertEqual((title(), status()), ("Version 2", 200))
        self.assertEqual(len(list(folder.iterdir())), 1)
        self.assertEqual(back().status, 409)

    def test_the_key_goes_out_only_over_https(self):
        with self.assertRaisesRegex(hub_package.HubError, "https"):
            hub_package.send(self.built.path, "http://hub.example", "key")
        with self.assertRaises(hub_package.HubError) as refused:
            self.publish(self.built.path, "wrong key")
        self.assertIn(refused.exception.status, (401, None))


if __name__ == "__main__":
    unittest.main()
