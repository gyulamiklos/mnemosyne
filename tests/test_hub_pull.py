"""Two local apps and one hub: B pulls the branch A publishes, once and again."""

import io
import json
import shutil
import sqlite3
import sys
import unittest
import urllib.error
import zipfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
sys.path.insert(0, str(Path(__file__).resolve().parent))

from sqlalchemy import create_engine
from sqlalchemy.orm import Session

import sample_family as sample
from backend import database as d, merge_import, privacy
from sample_family import CLARA as CLARA_PHOTO, GROUP, MARKER
from test_backend import Server, dump
from test_hub_exchange import CLARA, JONAS, ExchangeCase
from test_hub_package import LARGE

KNOWN, OTTO_HERE, NORA = 101, 102, 103      # B's own people
OTTO, LEO, FRIDA = 1, 15, 9                 # A's
KINDS = ("persons", "relations", "images", "documents", "events", "person_notes", "sources")


def neighbour_project(app: Path, private_parent: str, original: Path) -> Path:
    """B's project. It knows the person A keeps private, has an Otto of its own, and holds the
    original of one of A's photos, scanned and with nobody named on it."""
    project = app / "projects" / "neighbour_1"
    (project / "images").mkdir(parents=True)
    (project / "documents").mkdir()
    (project / "project.json").write_text(json.dumps({"id": "neighbour_1", "name": "Neighbour", "created": "2020-01-01"}))
    shutil.copy(original, project / "images" / "ours.jpg")
    engine = create_engine(f"sqlite:///{project / 'photo_organizer.db'}")
    d.configure_engine(engine)
    d.init_db_schema(engine)
    with Session(engine) as s:
        s.add_all([
            d.Person(id=KNOWN, stable_id=private_parent, first_name="Karl", last_name="Sample", name="Sample Karl",
                     birth_year=1880, occupation="Baker"),
            d.Person(id=OTTO_HERE, first_name="Otto", last_name="Sample", name="Sample Otto", birth_year=1850),
            d.Person(id=NORA, first_name="Nora", last_name="Own", name="Own Nora", birth_year=1950)])
        s.flush()
        s.add_all([
            d.Relation(id=201, type="parent", person_a_id=OTTO_HERE, person_b_id=KNOWN),
            d.PersonNote(id=301, person_id=NORA, title="Mine", content=f"About @[Karl](#pid-{KNOWN})."),
            d.Image(id=401, path=str(project / "images" / "ours.jpg"), mtime=(project / "images" / "ours.jpg").stat().st_mtime,
                    scan_status="done"),
            d.Cluster(id=1, label=-1)])
        s.flush()
        s.add(d.Face(id=501, image_id=401, bbox_json="[310, 610, 900, 1190]", embedding=sample._embedding(1),
                     det_score=0.7, cluster_id=1))
        s.commit()
    d.init_db_schema(engine)
    engine.dispose()
    return project


class PullCase(ExchangeCase):
    @classmethod
    def setUpClass(cls):
        super().setUpClass()
        cls.app_b = cls.root / "neighbour"
        cls.app_b.mkdir()
        cls.project_b = neighbour_project(cls.app_b, cls.stable("persons", 3), cls.project / "images" / "large.jpg")
        cls.db_b = cls.project_b / "photo_organizer.db"
        server = Server(cls.app_b)
        cls.b = staticmethod(server.__enter__())
        cls.addClassCleanup(server.__exit__)

    def setUp(self):
        super().setUp()
        self.publish_all()
        self.link = self.member("The neighbour", can_download=True)
        self.b("/api/hub/branches", {"code": self.address + self.link["path"]})

    # --- what B does ---------------------------------------------------------------------

    def job_b(self, answer):
        state = self.finished_b(answer["job"])
        self.assertIsNone(state["error"])
        return state["result"]

    def finished_b(self, job):
        local, self.local = self.local, self.b
        try:
            return self.finished("/api/hub/pull/status", job)
        finally:
            self.local = local

    def pull(self):
        return self.job_b(self.b(f"/api/hub/branches/{self.branch}/pull", method="POST"))

    def apply(self, seen, **changes):
        """Take everything that is offered, like the screen does before anybody clicks."""
        records = seen["records"]
        chosen = {
            "token": seen["token"],
            "persons": {r["id"]: r["person"]["action"] for r in records["persons"] if r["status"] in ("new", "left_out")},
            "take": {k: [r["id"] for r in records[k] if r["status"] == "new"] for k in KINDS if k != "persons"},
            "fields": {k: {r["id"]: [c["field"] for c in r["changes"] if not c["conflict"]] for r in records[k]}
                       for k in KINDS}}
        for kind, what in changes.items():
            chosen[kind].update(what)
        return self.job_b(self.b("/api/hub/pull/apply", chosen))

    def undo(self):
        self.b("/api/import/gedcom/rollback", method="POST")

    def offers(self, seen):
        return {(k, r["id"], r["status"]) for k in KINDS for r in seen["records"][k]
                if r["status"] in ("new", "changed")}

    def rows_b(self, sql, *args):
        db = sqlite3.connect(self.db_b)
        try:
            return db.execute(sql, args).fetchall()
        finally:
            db.close()

    def one_b(self, sql, *args):
        rows = self.rows_b(sql, *args)
        self.assertEqual(len(rows), 1, (sql, args, rows))
        return rows[0]

    def change_b(self, sql, *args):
        db = sqlite3.connect(self.db_b, timeout=10)
        try:
            db.execute(sql, args)
            db.commit()
        finally:
            db.close()

    def state_b(self):
        """Everything in B's database and folders. Filling in a missing hash is no change."""
        files = {str(p.relative_to(self.project_b)): p.read_bytes() for folder in ("documents", "imported", "images")
                 for p in (self.project_b / folder).rglob("*") if p.is_file()}
        rows = dump(self.db_b, {("images", "content_hash")})
        db = sqlite3.connect(self.db_b)
        rows["library_roots"] = db.execute("SELECT * FROM library_roots").fetchall()
        db.close()
        return {t: r for t, r in rows.items() if t != "sqlite_sequence"}, files


class Pulling(PullCase):
    def test_from_the_first_pull_to_the_undo(self):
        self.publish_all()
        before = self.state_b()
        first = self.pull()
        self.assertTrue(first["first"])
        self.assertEqual(self.state_b(), before, "looking changes nothing")

        # Otto is only alike, so he is suggested and shown, not taken for granted.
        otto = next(r for r in first["records"]["persons"] if r["id"] == self.stable("persons", OTTO))
        self.assertEqual((otto["person"]["action"], otto["person"]["merge_with_id"]), ("merge", OTTO_HERE))
        self.assertEqual({c["field"] for c in otto["changes"]}, {"birth_place", "sex", "death_date"})
        self.apply(first)

        with self.subTest("the people arrive, with ids that are B's own"):
            clara = self.one_b("SELECT id, first_name, birth_year, notes FROM persons WHERE stable_id = ?",
                               self.stable("persons", CLARA))
            self.assertEqual(clara[1:], ("Clara", 1910, "Clara kept bees."))
            self.assertEqual(self.one_b("SELECT id, birth_place FROM persons WHERE first_name = 'Otto'"),
                             (OTTO_HERE, "Exampleville"))
        with self.subTest("the placeholder neither changes nor doubles the person B knows"):
            self.assertEqual(self.one_b("SELECT first_name, birth_year, occupation, is_placeholder FROM persons WHERE id = ?",
                                        KNOWN), ("Karl", 1880, "Baker", 0))
            sid = privacy.placeholder_stable_id(self.stable("persons", 3))
            self.assertEqual(self.rows_b("SELECT id FROM persons WHERE stable_id = ?", sid), [])
            self.one_b("SELECT id FROM relations WHERE person_a_id = ? AND person_b_id = ?", KNOWN, clara[0])
            self.one_b("SELECT id FROM relations WHERE person_a_id = ? AND person_b_id = ?", OTTO_HERE, KNOWN)
            self.assertEqual(self.rows_b("SELECT COUNT(*) FROM persons WHERE is_placeholder = 1"),
                             [(len(sample.PLACEHOLDERS) - 1,)])
        with self.subTest("a photo that is here is used as it is, and its names land on the right faces"):
            self.assertEqual(self.rows_b("SELECT id FROM images WHERE stable_id = ?", self.stable("images", LARGE)), [])
            self.assertEqual(self.one_b(
                "SELECT f.id, c.person_id FROM faces f JOIN clusters c ON c.id = f.cluster_id WHERE f.image_id = 401"),
                (501, OTTO_HERE))
        with self.subTest("another is saved as the web image, with its names"):
            image, path = self.one_b("SELECT id, path FROM images WHERE stable_id = ?", self.stable("images", CLARA_PHOTO))
            self.assertTrue(Path(path).is_file())
            box, person = self.one_b("SELECT f.bbox_json, c.person_id FROM faces f JOIN clusters c ON c.id = f.cluster_id "
                                     "WHERE f.image_id = ?", image)
            self.assertEqual((json.loads(box), person), ([1, 1, 20, 20], clara[0]))
            on_photo = self.b(f"/api/images/{image}/persons")
            self.assertIn(clara[0], [p["person_id"] for p in on_photo])
        with self.subTest("links inside texts point at B's own numbers"):
            text = self.one_b("SELECT description FROM documents WHERE title = ?", "Clara's letter")[0]
            self.assertIn(f"](#pid-{OTTO_HERE})", text)
        with self.subTest("grouping faces copes with faces that have no embedding"):
            self.assertGreater(self.rows_b("SELECT COUNT(*) FROM faces WHERE embedding = x''")[0][0], 0)
            self.b("/api/cluster/run", {"min_samples": 2}, "POST")

        self.undo()
        with self.subTest("the undo restores the state before, files included"):
            self.maxDiff = 2000
            rows, files = self.state_b()
            for table in rows:
                self.assertEqual(rows[table], before[0][table], table)
            self.assertEqual(files, before[1])


class Again(PullCase):
    def test_later_pulls_offer_what_changed_over_there(self):
        self.publish_all()
        self.apply(self.pull())

        with self.subTest("nothing changed"):
            again = self.pull()
            self.assertEqual(self.offers(again), set())
            self.assertEqual({r["status"] for k in KINDS for r in again["records"][k]}, set())

        clara, jonas, leo = (self.stable("persons", i) for i in (CLARA, JONAS, LEO))
        here = {s: self.one_b("SELECT id FROM persons WHERE stable_id = ?", s)[0] for s in (clara, jonas, leo)}
        self.b(f"/api/persons/{here[clara]}", {"religion": "Changed by B", "nickname": "B's Clari"}, "PATCH")
        self.local(f"/api/persons/{CLARA}", {"occupation": "Changed by A", "nickname": "A's Clari"}, "PATCH")
        self.change("UPDATE person_notes SET content = 'Written anew by A' WHERE id = 1")
        self.local(f"/api/persons/{LEO}", method="DELETE", raw=True)
        self.publish_all()
        before = self.state_b()
        second = self.pull()

        with self.subTest("one offer and one conflict"):
            person, = [r for r in second["records"]["persons"] if r["status"] != "gone"]
            self.assertEqual((person["id"], person["status"]), (clara, "changed"))
            self.assertEqual({c["field"]: (c["mine"], c["theirs"], c["conflict"]) for c in person["changes"]}, {
                "occupation": (None, "Changed by A", False), "nickname": ("B's Clari", "A's Clari", True)})
        with self.subTest("whoever is gone over there is listed"):
            self.assertIn(leo, {r["id"] for r in second["records"]["persons"] if r["status"] == "gone"})
            self.assertEqual(self.offers(second), {("persons", clara, "changed"),
                                                   ("person_notes", self.stable("person_notes", 1), "changed")})
        self.apply(second)
        self.assertEqual(self.one_b("SELECT occupation, religion, nickname FROM persons WHERE id = ?", here[clara]),
                         ("Changed by A", "Changed by B", "B's Clari"))
        self.assertEqual(self.one_b("SELECT first_name FROM persons WHERE id = ?", here[leo]), ("Leo",))
        self.one_b("SELECT id FROM person_notes WHERE content = 'Written anew by A'")

        with self.subTest("undone, and offered again"):
            self.undo()
            self.assertEqual(self.state_b(), before)
            third = self.pull()
            self.assertEqual(self.offers(third), self.offers(second))
        with self.subTest("a conflict can be settled the other way, and is not asked twice"):
            self.apply(third, fields={"persons": {clara: ["occupation", "nickname"]}})
            self.assertEqual(self.one_b("SELECT nickname, religion FROM persons WHERE id = ?", here[clara]),
                             ("A's Clari", "Changed by B"))
            self.assertEqual(self.offers(self.pull()), set())

        with self.subTest("a name put on a photo later arrives, one that B gave stays"):
            self.change("INSERT INTO clusters (id, label, person_id) VALUES (60, 60, 9)")
            self.change("UPDATE faces SET cluster_id = 60 WHERE id = 31")
            self.publish_all()
            fourth = self.pull()
            self.assertEqual(self.offers(fourth), {("images", self.stable("images", LARGE), "changed")})
            self.apply(fourth)
            names = {r[0] for r in self.rows_b(
                "SELECT p.first_name FROM faces f JOIN clusters c ON c.id = f.cluster_id "
                "JOIN persons p ON p.id = c.person_id WHERE f.image_id = 401")}
            self.assertEqual(names, {"Otto", "Frida"})
            # A's box in the original is [0, 0, 150, 300]; it travelled in the web image's scale.
            box, = self.one_b("SELECT f.bbox_json FROM faces f JOIN clusters c ON c.id = f.cluster_id "
                              "JOIN persons p ON p.id = c.person_id WHERE f.image_id = 401 AND p.first_name = 'Frida'")
            for got, wanted in zip(json.loads(box), (0, 0, 150, 300)):
                self.assertAlmostEqual(got, wanted, delta=2)


class Choosing(PullCase):
    def test_what_is_declined_stays_out_and_can_be_taken_later(self):
        self.publish_all()
        frida = self.stable("persons", FRIDA)
        otto = self.stable("persons", OTTO)
        self.apply(self.pull(), persons={frida: "skip", otto: "create"})
        self.assertEqual(self.rows_b("SELECT id FROM persons WHERE stable_id = ?", frida), [])
        self.assertEqual(self.rows_b("SELECT COUNT(*) FROM persons WHERE first_name = 'Otto'"), [(2,)])
        again = self.pull()
        self.assertEqual(self.offers(again), set())
        row = next(r for r in again["records"]["persons"] if r["id"] == frida)
        self.assertEqual((row["status"], row["person"]["action"]), ("left_out", "skip"))
        self.apply(again, persons={frida: "create"})
        frida_here, = self.one_b("SELECT id FROM persons WHERE stable_id = ?", frida)
        self.assertTrue(self.rows_b("SELECT id FROM relations WHERE ? IN (person_a_id, person_b_id)", frida_here))

    def test_a_revoked_or_useless_code_opens_nothing(self):
        for code in ("nonsense", self.address + self.member("Only reads")["path"], self.address + "/i/" + "x" * 43):
            with self.subTest(code[:20]):
                self.refused(502, self.b, "/api/hub/branches", {"code": code})
        self.publish_all()
        self.hub(f"/api/publisher/members/{self.link['id']}", method="DELETE", key=self.key)
        state = self.finished_b(self.b(f"/api/hub/branches/{self.branch}/pull", method="POST")["job"])
        self.assertIn("revoked", state["error"]["message"])
        listed = self.b("/api/hub/branches")
        self.assertNotIn(self.link["path"].split("/")[-1], json.dumps(listed))
        self.b(f"/api/hub/branches/{self.branch}", method="DELETE", raw=True)
        self.assertEqual(self.b("/api/hub/branches"), [])


class PassingOn(PullCase):
    """What somebody else chose to show is not B's to publish, except for the photos."""

    def setUp(self):
        super().setUp()
        self.b("/api/hub/settings", {"url": self.address, "key": self.other_key}, "PUT")

    def archive(self, profile):
        data = self.b(f"/api/share-profiles/{profile['id']}/export", raw=True)
        with zipfile.ZipFile(io.BytesIO(data)) as zf:
            return merge_import.read_zip_db(data), zf.read("project.db"), zf.namelist()

    def test_pulled_records_are_published_only_when_ticked(self):
        self.publish_all()
        self.apply(self.pull())
        profile = self.b("/api/share-profiles", {
            "name": "Mine", "rules": {"include": [{"rule": "everyone"}, {"rule": "images", "ids": [
                r[0] for r in self.rows_b("SELECT id FROM images")]}], "ask": None}, "options": {"living_policy": "include"}})

        def review():
            local, self.local = self.local, self.b
            try:
                job = self.b("/api/hub/review", {"rules": profile["rules"], "options": profile["options"]})["job"]
                state = self.finished("/api/hub/publish/status", job)
                self.assertIsNone(state["error"])
                return state["result"]
            finally:
                self.local = local

        seen = review()
        self.assertEqual({p["id"] for p in seen["people"]}, {KNOWN, OTTO_HERE, NORA})
        photos = {r[0] for r in self.rows_b("SELECT id FROM images")}
        self.assertEqual({p["id"] for p in seen["photos"]}, photos, "a photo goes, whoever it came from")
        self.assertGreater(len(photos), 1)
        self.assertNotIn("images", seen["pulled"])
        self.assertEqual((seen["documents"], seen["events"], [n["id"] for n in seen["notes"]]), ([], [], [301]))
        self.assertEqual(seen["counts"]["relations"], 1)
        clara, = self.one_b("SELECT id FROM persons WHERE first_name = 'Clara'")
        self.assertIn((clara, False), {(p["id"], p["ticked"]) for p in seen["pulled"]["persons"]})

        # What is really sent, searched for every id that came from A.
        job = self.b("/api/hub/publish", {"profile_id": profile["id"], "digest": seen["hub"]["digest"]})["job"]
        local, self.local = self.local, self.b
        self.assertIsNone(self.finished("/api/hub/publish/status", job)["error"])
        self.local = local
        theirs = [r[0] for r in self.rows_b("SELECT local_id FROM hub_links WHERE is_pulled = 1 AND kind != 'images'")]
        their_photos = [r[0] for r in self.rows_b("SELECT local_id FROM hub_links WHERE is_pulled = 1 AND kind = 'images'")]
        self.assertGreater(len(theirs), 20)
        package, = (self.data / "packages" / self.other_branch).glob("*/project.db")
        for content in (package.read_bytes(), self.archive(profile)[1]):
            self.assertEqual([t for t in theirs if t.encode() in content], [])
            self.assertEqual([t for t in their_photos if t.encode() not in content], [], "under the id it came with")
            self.assertNotIn(b"Clara", content)
        preview = self.b("/api/share-profiles/preview", {"rules": profile["rules"], "options": profile["options"]})
        self.assertEqual((preview["counts"]["persons"], preview["counts"]["images"], preview["counts"]["relations"]), (3, len(photos), 1))

        profile = self.b(f"/api/share-profiles/{profile['id']}", {
            "options": {**profile["options"], "pulled": {"persons": [clara]}}}, "PATCH")
        seen = review()
        self.assertEqual({p["id"] for p in seen["people"]}, {KNOWN, OTTO_HERE, NORA, clara})
        self.assertEqual(seen["counts"]["relations"], 2, "with her place in the family")
        self.assertEqual({p["id"] for p in seen["photos"]}, photos)

        # A full copy of the project still knows what is not B's; a share does not say.
        full = self.root / "full.db"
        with zipfile.ZipFile(io.BytesIO(self.b("/api/projects/export", raw=True))) as zf:
            full.write_bytes(zf.read("project.db"))
        for path, kept in ((full, len(theirs) + len(their_photos)),):
            db = sqlite3.connect(path)
            self.assertEqual(db.execute("SELECT COUNT(*) FROM hub_links WHERE is_pulled = 1").fetchone(), (kept,))
            self.assertEqual(db.execute("SELECT COUNT(*) FROM hub_pulls").fetchone(), (0,))
            db.close()
        shared = self.root / "shared.db"
        shared.write_bytes(self.archive(profile)[1])
        db = sqlite3.connect(shared)
        self.assertEqual(db.execute("SELECT COUNT(*) FROM hub_links").fetchone(), (0,))
        db.close()


if __name__ == "__main__":
    unittest.main()
