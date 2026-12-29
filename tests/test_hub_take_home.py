"""Taking changes home: a desktop app with things to hide, a hub where others go on working, and the
comparison in both directions. Point 6 of the spec's end-to-end check, over HTTP; the clicks are in
scripts/browser/hub_take_home.mjs. Every byte the app sends goes through `Between`, which keeps it to be searched."""

import contextlib
import http.server
import io
import json
import shutil
import socketserver
import sqlite3
import sys
import threading
import time
import unittest
import urllib.error
import urllib.request
import zipfile
from pathlib import Path

from sqlalchemy import create_engine
from sqlalchemy.pool import StaticPool

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
sys.path.insert(0, str(Path(__file__).resolve().parent))

import sample_family as sample
from sample_family import MARKER
from test_backend import Server, dump
from test_hub_contributions import picture
from test_hub_drafts import DraftCase
from test_hub_exchange import ExchangeCase
from test_hub_package import LARGE, UNREADABLE
from backend import hub_home
from backend.database import Base
from hub import package_format as fmt

OTTO, HILDA, PRIVATE, CLARA, EMIL, FRIDA, JONAS, LEO = 1, 2, 3, 4, 6, 9, 13, 15
KINDS = ("persons", "relations", "images", "documents", "events", "person_notes", "sources")


class Between(http.server.BaseHTTPRequestHandler):
    """Passes everything on to the hub, and keeps what the app said."""
    protocol_version = "HTTP/1.1"
    to = ""
    said: list[bytes] = []

    def _pass(self):
        body = self.rfile.read(int(self.headers.get("Content-Length") or 0))
        type(self).said.append(f"{self.command} {self.path}\n{self.headers}".encode() + body)
        headers = {k: v for k, v in self.headers.items() if k.lower() not in ("host", "connection")}
        request = urllib.request.Request(self.to + self.path, body or None, headers, method=self.command)
        try:
            answer = urllib.request.urlopen(request, timeout=60)
        except urllib.error.HTTPError as error:
            answer = error
        except OSError:
            self.close_connection = True
            return
        with answer:
            said = answer.read()
        self.send_response(answer.status)
        self.send_header("Content-Type", answer.headers["Content-Type"] or "")
        self.send_header("Content-Length", str(len(said)))
        self.end_headers()
        self.wfile.write(said)

    do_GET = do_PUT = do_POST = do_DELETE = _pass

    def log_message(self, *_):
        pass


def opened(said: bytes) -> bytes:
    """With the files of a package unpacked, or a name in it would not be found."""
    head, sep, body = said.partition(b"PK\x03\x04")
    if not sep:
        return said
    with zipfile.ZipFile(io.BytesIO(sep + body)) as zf:
        return head + b"".join(n.encode() + zf.read(n) for n in zf.namelist())


class HomeCase(DraftCase):
    """The hub has the tree of `cls.project`; the app has that project and the key of an administrator."""

    @classmethod
    def setUpClass(cls):
        super().setUpClass()
        Between.to, Between.said = f"http://127.0.0.1:{cls.hub.port}", []
        between = socketserver.ThreadingTCPServer(("127.0.0.1", 0), Between)
        between.daemon_threads = True
        threading.Thread(target=between.serve_forever, daemon=True).start()
        cls.addClassCleanup(between.server_close)
        cls.addClassCleanup(between.shutdown)
        cls.address = f"http://127.0.0.1:{between.server_address[1]}"
        cls.their_db = cls.project / "photo_organizer.db"
        server = Server(cls.app)
        cls.app_call = staticmethod(server.__enter__())
        cls.addClassCleanup(server.__exit__)

    def setUp(self):
        super().setUp()
        self.own_key = self.ok("/api/key", "POST", cookie=self.edda, project=None)["key"]
        self.app_call("/api/hub/settings", {"url": self.address, "key": self.own_key}, "PUT")

    def clean(self):
        self.call("/api/upload", "DELETE", cookie=self.edda)
        super().clean()

    def start_from_what_was_sent(self):
        """As if this app had filled the hub, which `hub_sync.publish` remembers."""
        hub_home.remember_first(self.their_db, self.built.path, self.built.manifest)

    def job(self, answer, fails=False):
        deadline = time.monotonic() + 60
        while (state := self.app_call("/api/hub/pull/status"))["running"]:
            self.assertLess(time.monotonic(), deadline)
            time.sleep(0.03)
        self.assertEqual(state["id"], answer["job"])
        if fails:
            return state["error"]["message"]
        self.assertIsNone(state["error"])
        return state["result"]

    def look(self) -> dict:
        return self.job(self.app_call("/api/hub/home/compare", method="POST"))

    def settle(self, seen, fails=False, **chosen):
        return self.job(self.app_call("/api/hub/pull/apply", {"token": seen["token"], **chosen}), fails)

    def undo(self):
        self.app_call("/api/import/gedcom/rollback", method="POST")

    def find(self, seen, kind, status, sid=None) -> list[dict]:
        return [r for r in seen["records"][kind] if r["status"] == status and sid in (None, r["id"])]

    def here(self, sql, *args):
        db = sqlite3.connect(self.their_db, timeout=20)
        try:
            with db:
                return db.execute(sql, args).fetchall()
        finally:
            db.close()

    def private_rows(self) -> dict:
        """Everything here in which the marker stands, or that is marked private."""
        out = {}
        for table, rows in dump(self.their_db).items():
            if table not in ("hub_pulls", "sqlite_sequence"):
                out[table] = [r for r in rows if MARKER in repr(r)]
        for table in ("persons", "relations", "images", "documents", "events", "person_notes", "clusters"):
            out[table, "marked"] = self.here(f"SELECT * FROM {table} WHERE is_private = 1")
        return out

    def state(self) -> tuple[dict, dict]:
        files = {str(p.relative_to(self.project)): p.read_bytes() for f in ("documents", "imported", "images")
                 for p in (self.project / f).rglob("*") if p.is_file()}
        return {t: r for t, r in dump(self.their_db, {("images", "content_hash")}).items() if t != "sqlite_sequence"}, files

    def nothing_private_was_said(self):
        self.assertTrue(Between.said)
        for said in Between.said:
            self.assertNotIn(MARKER.encode(), opened(said), said[:200])

    def live(self, path, method, body=None, **more):
        """An administrator changes live at once."""
        return self.ok(path, method, body, self.ada, **more)


class FillingTheHub(ExchangeCase):
    """The first publication through the app is what both sides start from."""

    def publish_first(self):
        seen = self.review()["hub"]
        self.assertTrue(seen["first"])
        job = self.local("/api/hub/publish", {"profile_id": self.profile["id"], "digest": seen["digest"], "first": True})["job"]
        self.assertIsNone(self.finished("/api/hub/publish/status", job)["error"])
        return [k for (k,) in self.rows("SELECT branch_id FROM hub_pulls")]

    def test_it_is_remembered(self):
        self.assertEqual([k.partition(":")[0] for k in self.publish_first()], ["live"])


class FillingTheHubAnyway(FillingTheHub):
    def test_it_is_remembered(self):
        """The hub has the tree by then, so a failure here must not look like one of the publication."""
        db = sqlite3.connect(self.project / "photo_organizer.db", timeout=20)
        self.addCleanup(db.close)
        db.execute("CREATE TRIGGER refuse BEFORE INSERT ON hub_pulls BEGIN SELECT RAISE(ABORT, 'no'); END")
        db.commit()
        self.assertEqual(self.publish_first(), [])


class SettlingFirst(ExchangeCase):
    def test_what_waits_here_is_settled_before_the_hub_gets_its_tree(self):
        """The hub reviews by itself from then on, and never hears what is decided here."""
        self.publish_all()
        self.say("correction", person=self.stable("persons", JONAS), field="occupation", value="Carpenter")
        item = self.only(field="occupation")

        def publish_first():
            digest = self.review()["hub"]["digest"]
            job = self.local("/api/hub/publish", {"profile_id": self.profile["id"], "digest": digest, "first": True})["job"]
            return self.finished("/api/hub/publish/status", job)["error"]
        self.assertIn("inbox", publish_first()["message"])
        self.assertTrue(self.review()["hub"]["first"], "the hub has no tree yet")
        self.accept(item)
        self.finished("/api/hub/inbox/status")
        self.assertIsNone(publish_first())
        self.assertEqual(self.on_hub(item)[0], "accepted")
        # Said here afterwards, the hub does not know it, and it is not noted as if it did.
        self.change("UPDATE hub_submissions SET hub_status = 'new' WHERE id = ?", item["id"])
        self.collect()
        self.assertEqual(self.rows("SELECT hub_status FROM hub_submissions WHERE id = ?", item["id"]), [("new",)])


class Same(HomeCase):
    def test_a_tree_that_is_the_same_offers_nothing(self):
        before = self.state()
        seen = self.look()
        self.assertEqual((seen["home"], seen["first"], seen["private"]), (True, True, 0))
        self.assertNotIn(MARKER, json.dumps(seen))
        # The one photo that no package can hold, because its file is broken.
        self.assertEqual([(k, r["status"], r["id"]) for k in KINDS for r in seen["records"][k]],
                         [("images", "only_here", self.stable("images", UNREADABLE))])
        self.assertEqual(self.state(), before, "looking changes nothing")
        self.nothing_private_was_said()


class Taking(HomeCase):
    def test_point_6(self):
        """Others changed things on the hub, A changed things here, and takes home all but one."""
        self.start_from_what_was_sent()
        self.live(f"/api/persons/{CLARA}", "PATCH", {"occupation": "beekeeper", "birth_place": "Mill Lane"})
        self.live(f"/api/persons/{EMIL}", "PATCH", {"nickname": "Emi of the hub"})
        self.app_call(f"/api/persons/{EMIL}", {"nickname": "Emi of the computer"}, "PATCH")
        self.app_call(f"/api/persons/{JONAS}", {"religion": "only here"}, "PATCH")
        photo = self.live("/api/uploads/photo", "POST", raw=picture(9), about={"filename": "x.jpg"})["id"]
        event = self.live("/api/events", "POST", {"title": "Harvest", "date": "1900-08", "person_id": CLARA})["id"]
        self.live(f"/api/events/{event}/images", "POST", {"image_id": photo})
        fair = self.here("SELECT id FROM events WHERE title = 'Village fair'")[0][0]
        self.live(f"/api/events/{fair}/images", "POST", {"image_id": LARGE})
        rent = self.live("/api/uploads/document", "POST", raw=b"The rent of the mill", about={"filename": "rent.txt"})["id"]
        self.live(f"/api/documents/{rent}/persons/{CLARA}", "POST")
        private, before = self.private_rows(), self.state()

        seen = self.look()
        self.assertFalse(seen["first"])
        [clara] = self.find(seen, "persons", "changed", self.stable("persons", CLARA))
        self.assertEqual({c["field"]: (c["mine"], c["theirs"], c["side"], c["can_send"]) for c in clara["changes"]}, {
            "occupation": (None, "beekeeper", "theirs", False), "birth_place": (None, "Mill Lane", "theirs", False)})
        [emil] = self.find(seen, "persons", "changed", self.stable("persons", EMIL))
        self.assertEqual([(c["field"], c["side"], c["conflict"]) for c in emil["changes"]], [("nickname", "both", True)])
        [jonas] = self.find(seen, "persons", "mine")
        self.assertEqual([(c["field"], c["mine"], c["side"]) for c in jonas["changes"]], [("religion", "only here", "mine")])
        self.assertEqual([r["label"] for r in self.find(seen, "events", "new")], ["Harvest"])
        [changed] = self.find(seen, "events", "changed")
        self.assertEqual([(c["field"], c["theirs"]) for c in changed["changes"]], [("photos", [self.stable("images", LARGE)])])
        self.assertEqual(len(self.find(seen, "images", "new")), 1)
        [paper] = self.find(seen, "documents", "new")
        self.assertNotIn(MARKER, json.dumps(seen))

        done = self.settle(
            seen, take={k: [r["id"] for r in self.find(seen, k, "new")] for k in ("events", "images", "documents")},
            fields={"persons": {clara["id"]: ["occupation"], emil["id"]: []}, "events": {changed["id"]: ["photos"]}})
        self.assertNotIn("sent", done)
        self.assertEqual(self.here("SELECT occupation, birth_place FROM persons WHERE id = ?", CLARA), [("beekeeper", None)])
        self.assertEqual(self.here("SELECT nickname FROM persons WHERE id = ?", EMIL), [("Emi of the computer",)])
        [(path,)] = self.here("SELECT i.path FROM images i JOIN event_images ei ON ei.image_id = i.id "
                              "JOIN events e ON e.id = ei.event_id WHERE e.title = 'Harvest'")
        self.assertTrue(Path(path).is_file())
        self.assertIn((LARGE,), self.here("SELECT image_id FROM event_images WHERE event_id = ?", fair))
        [(stored,)] = self.here("SELECT stored_name FROM documents WHERE stable_id = ?", paper["id"])
        self.assertEqual((self.project / "documents" / stored).read_bytes(), b"The rent of the mill")
        self.assertEqual(self.private_rows(), private, "what is private is as it was")
        self.nothing_private_was_said()

        with self.subTest("a copy of the database as it was is kept"):
            db = sqlite3.connect(Path(done["copy"]) / "photo_organizer.db")
            self.addCleanup(db.close)
            self.assertEqual(db.execute("SELECT occupation FROM persons WHERE id = ?", (CLARA,)).fetchone(), (None,))
            self.assertEqual(db.execute("PRAGMA integrity_check").fetchone(), ("ok",))
        with self.subTest("what was refused is still shown as different, and not as something new over there"):
            again = self.look()
            [clara] = self.find(again, "persons", "mine", clara["id"])
            self.assertEqual([(c["field"], c["side"]) for c in clara["changes"]], [("birth_place", "mine")])
            self.assertEqual([k for k in KINDS if self.find(again, k, "new") or self.find(again, k, "changed")], [])
        self.assertTrue(self.app_call("/api/hub/home")["undoable"])
        self.undo()
        after = self.state()
        self.maxDiff = 3000
        for table in before[0]:
            self.assertEqual(after[0][table], before[0][table], table)
        self.assertEqual(after[1], before[1])


    def test_the_date_of_a_photo(self):
        self.start_from_what_was_sent()
        self.live(f"/api/images/{LARGE}", "PATCH", {"date": "1931-02-03"})
        before = self.here("SELECT exif_date, given_date FROM images WHERE id = ?", LARGE)
        seen = self.look()
        [photo] = self.find(seen, "images", "changed")
        self.settle(seen, fields={"images": {photo["id"]: ["given_date"]}})
        self.assertEqual(self.here("SELECT exif_date, given_date FROM images WHERE id = ?", LARGE), [(before[0][0], "1931-02-03")])
        self.undo()
        self.assertEqual(self.here("SELECT exif_date, given_date FROM images WHERE id = ?", LARGE), before)

    def test_a_name_put_right_on_a_face(self):
        """The face has a name here, but the one it had when both sides were the same."""
        self.start_from_what_was_sent()
        def on(face):
            return self.here("SELECT c.person_id FROM faces f JOIN clusters c ON c.id = f.cluster_id WHERE f.id = ?", face)[0][0]
        named = self.here("SELECT f.id, c.person_id FROM faces f JOIN clusters c ON c.id = f.cluster_id "
                          "WHERE f.image_id = ? AND c.person_id IS NOT NULL ORDER BY f.id", LARGE)
        face, (right, other) = named[0][0], [p for p in (EMIL, JONAS, FRIDA, CLARA) if p not in {n[1] for n in named}][:2]
        count = self.here("SELECT COUNT(*) FROM faces WHERE image_id = ?", LARGE)
        self.live(f"/api/faces/{face}/person", "PUT", {"person_id": right})
        before = self.state()
        seen = self.look()
        [photo] = self.find(seen, "images", "changed")
        self.settle(seen, fields={"images": {photo["id"]: ["people"]}})
        self.assertEqual(on(face), right)
        self.assertEqual(self.here("SELECT COUNT(*) FROM faces WHERE image_id = ?", LARGE), count, "no second face in its place")
        self.undo()
        self.assertEqual(self.state()[0]["faces"], before[0]["faces"])

        with self.subTest("a name given here meanwhile stays"):
            self.app_call(f"/api/faces/{face}/person", {"person_id": other}, "PUT")
            seen = self.look()
            [photo] = self.find(seen, "images", "changed")
            self.settle(seen, fields={"images": {photo["id"]: ["people"]}})
            self.assertEqual(on(face), other)

    def test_a_decade_comes_home_and_a_month_is_offered_there(self):
        self.start_from_what_was_sent()
        self.live("/api/images/given-date", "POST", {"image_ids": [LARGE], "date": "1930s"})
        self.assertEqual(self.live(f"/api/photos/{LARGE}", "GET")["photo"]["date"], "1930s")
        seen = self.look()
        [photo] = self.find(seen, "images", "changed")
        self.assertEqual([(c["field"], c["mine"], c["theirs"], c["side"]) for c in photo["changes"]], [("given_date", None, "1930s", "theirs")])
        self.settle(seen, fields={"images": {photo["id"]: ["given_date"]}})
        self.assertEqual(self.here("SELECT given_date FROM images WHERE id = ?", LARGE), [("1930s",)])
        self.assertEqual(self.find(self.look(), "images", "changed"), [])

        self.app_call("/api/images/given-date", {"image_ids": [LARGE], "date": "1932-05"})
        seen = self.look()
        [photo] = self.find(seen, "images", "mine")
        self.settle(seen, send_fields={"images": {photo["id"]: ["given_date"]}})
        [question] = self.ok("/api/upload", project=None)["questions"]
        self.assertEqual((question["field"], question["values"]), ("given_date", {"here": "1930s", "upload": "1932-05"}))
        self.ok("/api/upload/answer", "POST", {"question": question["id"], "answer": "upload"}, project=None)
        self.assertEqual(self.call("/api/upload/take", "POST", {"submit": True}, project=None)[1]["submitted"], True)
        [proposal] = [i for i in self.ok("/api/review", cookie=self.ada)["items"] if i["what"] == "proposal"]
        [item] = self.ok(f"/api/review/{proposal['id']}", cookie=self.ada)["items"]
        self.assertEqual((item["kind"], item["field"]), ("images", "given_date"))
        self.assertIn("1932-05", json.dumps(item))

    def test_somebody_who_may_be_the_same(self):
        """The hub's Peter and the Peter made here are only alike: one person if the user says so."""
        self.start_from_what_was_sent()
        body = {"first_name": "Peter", "last_name": "Miller", "birth_year": 1903, "name": "Miller Peter"}
        self.live("/api/persons", "POST", {**body, "occupation": "of the hub"})
        here = self.app_call("/api/persons", body)["id"]
        for wish, count in (("merge", 1), ("create", 2), ("skip", 1)):
            with self.subTest(wish):
                seen = self.look()
                [row] = self.find(seen, "persons", "new")
                sid = row["id"]
                self.assertEqual(row["person"]["suggested_match"]["id"], here)
                self.settle(seen, persons={sid: wish}, fields={"persons": {sid: ["occupation"]}})
                rows = self.here("SELECT occupation FROM persons WHERE first_name = 'Peter' ORDER BY id")
                self.assertEqual(len(rows), count)
                self.assertEqual(rows[0][0], "of the hub" if wish == "merge" else None)
                self.undo()


class Occupations(HomeCase):
    def test_several_occupations_both_ways(self):
        jobs = [{"what": "miller", "place": "Exampleville", "date_from": "1960", "date_to": "1970"}, {"what": "baker"}, {"what": "carter", "date_from": "1980"}]
        schools = [{"what": "milling", "place": "Example Trade School"}, {"place": "Village school", "date_to": "1954"}]
        self.start_from_what_was_sent()
        self.live(f"/api/persons/{JONAS}", "PATCH", {"occupations": jobs, "educations": schools})
        sid = self.stable("persons", JONAS)
        seen = self.look()
        [row] = self.find(seen, "persons", "changed")
        self.assertEqual({c["field"]: c["theirs"] for c in row["changes"]}, {"occupation": jobs, "education": schools})
        before = self.state()
        self.settle(seen, fields={"persons": {sid: ["occupation", "education"]}})
        jonas = next(p for p in self.app_call("/api/persons") if p["id"] == JONAS)
        self.assertEqual((jonas["occupations"], jonas["educations"]), (jobs, schools))
        self.assertEqual(self.find(self.look(), "persons", "changed") + self.find(self.look(), "persons", "mine"), [])
        self.undo()
        self.assertEqual(self.state()[0]["person_positions"], before[0]["person_positions"])
        self.settle(self.look(), fields={"persons": {sid: ["occupation", "education"]}})

        # The other way only what was ticked goes: the schools stay unsaid.
        self.app_call(f"/api/persons/{JONAS}", {"occupations": [*jobs, {"what": "smith", "place": "Oldtown"}],
                                                "educations": [*schools, {"what": "KEPTHOME"}]}, "PATCH")
        seen = self.look()
        [row] = self.find(seen, "persons", "mine")
        self.assertEqual({c["field"] for c in row["changes"]}, {"occupation", "education"})
        Between.said.clear()
        self.settle(seen, send_fields={"persons": {sid: ["occupation"]}})
        self.nothing_private_was_said()
        said = b"".join(map(opened, Between.said))
        self.assertIn(b"smith", said)
        self.assertNotIn(b"KEPTHOME", said)
        self.assertNotIn(b"Village school", said)
        [question] = self.ok("/api/upload", project=None)["questions"]
        self.assertEqual((question["field"], question["values"]["upload"][-1]), ("occupation", {"what": "smith", "place": "Oldtown"}))
        self.ok("/api/upload/answer", "POST", {"question": question["id"], "answer": "upload"}, project=None)
        self.call("/api/upload/take", "POST", {"submit": True}, project=None)
        [proposal] = [i for i in self.ok("/api/review", cookie=self.ada)["items"] if i["what"] == "proposal"]
        detail = self.ok(f"/api/review/{proposal['id']}", cookie=self.ada)
        [item] = detail["items"]
        self.assertEqual((item["kind"], item["field"], item["after"][-1]["what"]), ("persons", "occupation", "smith"))

    def test_the_name_of_somebody_private_in_an_occupation_is_told(self):
        self.start_from_what_was_sent()
        self.app_call(f"/api/persons/{CLARA}", {"occupations": [{"what": "carter", "place": f"for {MARKER}last{PRIVATE} {MARKER}first{PRIVATE}"}, {"what": "baker"}]}, "PATCH")
        [row] = self.find(self.look(), "persons", "mine", self.stable("persons", CLARA))
        self.assertEqual([(c["field"], c["names_private"]) for c in row["changes"]], [("occupation", True)])


class TakingSome(HomeCase):
    def test_what_is_ticked_is_taken_or_told(self):
        self.start_from_what_was_sent()
        self.live("/api/events", "POST", {"title": "Lonely feast", "date": "1901"})
        stranger = self.live("/api/persons", "POST", {"first_name": "Zeno", "last_name": "Stranger", "name": "Stranger Zeno"})["id"]
        paper = {}
        for name, people in (("both.txt", (stranger, CLARA)), ("one.txt", (stranger,))):
            paper[name] = self.live("/api/uploads/document", "POST", raw=name.encode(), about={"filename": name})["id"]
            for person in people:
                self.live(f"/api/documents/{paper[name]}/persons/{person}", "POST")
        seen = self.look()
        new = {r["label"]: r["id"] for k in ("events", "documents") for r in self.find(seen, k, "new")}
        [zeno] = self.find(seen, "persons", "new")
        done = self.settle(seen, persons={zeno["id"]: "skip"}, take={
            k: [r["id"] for r in self.find(seen, k, "new")] for k in ("events", "documents")})
        self.assertEqual(self.here("SELECT COUNT(*) FROM events WHERE title = 'Lonely feast'"), [(1,)])
        self.assertEqual(self.here("SELECT person_id FROM documents WHERE filename = 'both.txt'"), [(CLARA,)])
        self.assertEqual(self.here("SELECT person_id FROM documents WHERE filename = 'one.txt'"), [])
        self.assertEqual(done["not_taken"], 1, new)

    def test_a_photo_alone_does_not_join_the_event(self):
        self.start_from_what_was_sent()
        photo = self.live("/api/uploads/photo", "POST", raw=picture(12), about={"filename": "x.jpg"})["id"]
        fair = self.here("SELECT id FROM events WHERE title = 'Village fair'")[0][0]
        self.live(f"/api/events/{fair}/images", "POST", {"image_id": photo})
        before = self.here("SELECT image_id FROM event_images WHERE event_id = ?", fair)
        seen = self.look()
        [new] = self.find(seen, "images", "new")
        self.settle(seen, take={"images": [new["id"]]})
        self.assertEqual(self.here("SELECT COUNT(*) FROM images WHERE stable_id = ?", new["id"]), [(1,)])
        self.assertEqual(self.here("SELECT image_id FROM event_images WHERE event_id = ?", fair), before)

    def test_a_taking_that_fails_leaves_the_undo_of_the_one_before(self):
        self.start_from_what_was_sent()
        clara, jonas = (self.stable("persons", n) for n in (CLARA, JONAS))
        self.live(f"/api/persons/{CLARA}", "PATCH", {"occupation": "beekeeper"})
        self.settle(self.look(), fields={"persons": {clara: ["occupation"]}})
        self.live(f"/api/persons/{JONAS}", "PATCH", {"occupation": "miller"})
        seen = self.look()
        [(before,)] = self.here("SELECT digest FROM hub_pulls")
        self.here(f"CREATE TRIGGER refuse BEFORE INSERT ON hub_pulls WHEN NEW.digest != '{before}' BEGIN SELECT RAISE(ABORT, 'no'); END")
        try:
            self.settle(seen, fails=True, fields={"persons": {jonas: ["occupation"]}})
        finally:
            self.here("DROP TRIGGER refuse")
        self.assertEqual(self.here("SELECT occupation FROM persons WHERE id IN (?, ?) ORDER BY id = ?", CLARA, JONAS, JONAS),
                         [("beekeeper",), (None,)])
        self.undo()
        self.assertEqual(self.here("SELECT occupation FROM persons WHERE id = ?", CLARA), [(None,)])

    def test_a_text_whose_file_is_lost_here(self):
        self.start_from_what_was_sent()
        number, stored = self.here("SELECT id, stored_name FROM documents WHERE is_text = 1 AND is_private = 0 ORDER BY id")[0]
        self.live(f"/api/documents/{number}/text", "PUT", {"content": "Of the hub"})
        (self.project / "documents" / stored).unlink()
        seen = self.look()
        [row] = self.find(seen, "documents", "changed")
        self.settle(seen, fields={"documents": {row["id"]: ["body"]}})
        self.assertEqual((self.project / "documents" / stored).read_text(), "Of the hub")
        self.undo()
        self.assertFalse((self.project / "documents" / stored).exists())


class Sending(HomeCase):
    def test_exactly_what_was_chosen_arrives(self):
        self.start_from_what_was_sent()
        self.app_call(f"/api/persons/{JONAS}", {"religion": "chosen", "education": "not chosen here"}, "PATCH")
        self.app_call(f"/api/persons/{EMIL}", {"occupation": "KEPTHOME"}, "PATCH")
        nina = self.app_call("/api/persons", {"first_name": "Nina", "last_name": "Sample", "birth_year": 1999, "name": "Sample Nina"})["id"]
        rolf = self.app_call("/api/persons", {"first_name": "KEPTHOME", "last_name": "Rolf", "name": "Rolf KEPTHOME"})["id"]
        self.app_call("/api/relations", {"type": "parent", "person_a_id": JONAS, "person_b_id": nina})
        self.app_call("/api/relations", {"type": "spouse", "person_a_id": nina, "person_b_id": rolf})
        self.app_call(f"/api/persons/{nina}/notes", {"title": "School", "content":
                      f"With @[Sample Otto](#pid-{OTTO}), @[Rolf KEPTHOME](#pid-{rolf}) and @[{MARKER}](#pid-{PRIVATE})."})
        event = self.app_call("/api/events", {"title": "Baptism", "date": "1999-05", "person_id": nina})["id"]
        self.app_call(f"/api/events/{event}/images", {"image_id": LARGE})
        fair = self.here("SELECT id FROM events WHERE title = 'Village fair'")[0][0]
        self.app_call(f"/api/events/{fair}/persons", {"person_id": CLARA})
        self.here("INSERT INTO events (stable_id, event_type, title) VALUES ('11111111-0000-4000-8000-000000000001', 'custom', 'KEPTHOME fair')")
        self.here("INSERT INTO event_persons (event_id, person_id, role, featured) SELECT id, ?, 'participant', 0 FROM events "
                  "WHERE title = 'KEPTHOME fair'", CLARA)
        before = self.state()

        seen = self.look()
        [new] = [r for r in self.find(seen, "persons", "only_here") if r["here_id"] == nina]
        self.assertEqual(sorted((a["kind"], a["label"]) for a in new["along"]),
                         [("person_notes", "School"), ("relations", ""), ("relations", "")])
        [baptism] = [r for r in self.find(seen, "events", "only_here") if r["label"] == "Baptism"]
        [known] = self.find(seen, "events", "mine")
        self.assertEqual([c["field"] for c in known["changes"]], ["people_here"])
        Between.said.clear()
        done = self.settle(seen, send={"persons": [new["id"]], "events": [baptism["id"]]},
                           send_fields={"persons": {self.stable("persons", JONAS): ["religion"]}, "events": {known["id"]: ["people_here"]}})
        self.assertGreater(done["sent"], 0)
        self.assertEqual((done["open"], done["left_out"], done["created"], done["changed"]), (0, 0, {}, {}))
        self.nothing_private_was_said()
        said = b"".join(map(opened, Between.said))
        for kept in (b"KEPTHOME", b"not chosen here", b"Sample Emil", b"Hilda"):
            self.assertNotIn(kept, said)
        after = self.state()
        self.assertEqual({t: r for t, r in after[0].items() if t != "hub_pulls"}, {t: r for t, r in before[0].items() if t != "hub_pulls"})

        self.assertEqual(self.call("/api/upload/take", "POST", {"submit": True}, project=None)[1]["submitted"], True)
        [proposal] = [i for i in self.ok("/api/review", cookie=self.ada)["items"] if i["what"] == "proposal"]
        items = self.ok(f"/api/review/{proposal['id']}", cookie=self.ada)["items"]
        self.assertEqual(sorted((i["kind"], i["action"], i["field"] or "") for i in items), sorted([
            ("persons", "new", ""), ("persons", "changed", "religion"), ("relations", "new", ""), ("person_notes", "new", ""),
            ("events", "new", ""), ("event_persons", "new", ""), ("event_persons", "new", ""), ("event_images", "new", "")]))
        self.db("UPDATE drafts SET state = 'draft'")
        [there] = [p for p in self.ok("/api/persons") if p["first_name"] == "Nina"]
        [note] = self.ok(f"/api/persons/{there['id']}/notes")
        self.assertEqual(note["content"], f"With @[Sample Otto](#pid-{OTTO}), ? and ?.")

        with self.subTest("a second one waits until the first is settled"):
            self.settle(self.look(), send_fields={"persons": {self.stable("persons", JONAS): ["education"]}})
            seen = self.look()
            here = self.state()
            self.assertIn("still waits", self.settle(
                seen, fails=True, send_fields={"persons": {self.stable("persons", JONAS): ["education"]}}))
            self.assertEqual(self.state(), here)

    def test_a_text_with_its_letter(self):
        """The body of a document is a file, and goes as one."""
        self.start_from_what_was_sent()
        self.app_call("/api/documents/1/text", {"content": f"Dear @[{MARKER} Person](#pid-3), written anew."}, "PUT")
        seen = self.look()
        [letter] = self.find(seen, "documents", "mine")
        [change] = letter["changes"]
        self.assertEqual((change["field"], change["side"], change["hides"]), ("body", "mine", True))
        self.assertIn(MARKER, change["mine"], "on this computer it is shown as it is")
        self.assertEqual(self.settle(seen, send_fields={"documents": {letter["id"]: ["body"]}})["open"], 1)
        self.nothing_private_was_said()
        [question] = self.ok("/api/upload")["questions"]
        self.assertEqual(question["values"]["upload"], "Dear ?, written anew.")


    def test_a_new_event_takes_its_new_photo_along(self):
        self.start_from_what_was_sent()
        path = self.project / "imported" / "sled.jpg"
        path.parent.mkdir(exist_ok=True)
        path.write_bytes(picture(77))
        self.addCleanup(path.unlink)
        self.here("INSERT INTO images (stable_id, path, mtime, scan_status) VALUES ('22222222-0000-4000-8000-000000000001', ?, 1, 'done')", str(path))
        [(photo,)] = self.here("SELECT id FROM images WHERE path = ?", str(path))
        event = self.app_call("/api/events", {"title": "Sledging", "date": "1931-01", "person_id": CLARA})["id"]
        self.app_call(f"/api/events/{event}/images", {"image_id": photo})
        self.here("INSERT INTO event_images (event_id, image_id) VALUES (?, ?)", event, sample.PRIVATE_PHOTO)
        [new] = [r for r in self.find(self.look(), "events", "only_here") if r["label"] == "Sledging"]
        self.assertEqual(new["photos_along"], [photo], "it is shown before it goes")
        self.assertEqual(self.settle(self.look(), send={"events": [new["id"]]})["open"], 0)
        self.nothing_private_was_said()
        self.call("/api/upload/take", "POST", {"submit": False}, project=None)
        [there] = [e for e in self.ok("/api/events") if e["title"] == "Sledging"]
        self.assertEqual(len(self.ok(f"/api/timeline/{there['id']}")["photos"]), 1)


class SendingChanges(HomeCase):
    def test_a_changed_note_among_other_changes(self):
        """One change of every kind, each of which leaves most of its record at home."""
        self.addCleanup(self.db, "DELETE FROM drafts")      # `clean` cannot reopen what is decided
        self.start_from_what_was_sent()
        second = self.root / "second"
        shutil.copytree(self.app, second)
        server = Server(second)
        second_call = server.__enter__()
        self.addCleanup(server.__exit__)
        second_call("/api/hub/settings", {"url": self.address, "key": self.own_key}, "PUT")
        [(note, order)] = self.here("SELECT stable_id, id FROM person_notes WHERE title = 'Childhood'")
        self.here("UPDATE person_notes SET content = 'Told anew.', sort_order = 7 WHERE id = ?", order)
        self.app_call(f"/api/persons/{JONAS}", {"religion": "chosen"}, "PATCH")
        for table, field in (("events", "place"), ("sources", "author"), ("documents", "description")):
            self.here(f"UPDATE {table} SET {field} = 'Sampleford' WHERE id = 1")
        self.here("UPDATE relations SET marriage_place = 'Sampleford' WHERE type = 'spouse' AND person_a_id = ?", OTTO)
        [(marriage,)] = self.here("SELECT stable_id FROM relations WHERE type = 'spouse' AND person_a_id = ? LIMIT 1", OTTO)
        fields = {"person_notes": {note: ["content"]}, "persons": {self.stable("persons", JONAS): ["religion"]},
                  "relations": {marriage: ["marriage_place"]}}
        for table, field in (("events", "place"), ("sources", "author"), ("documents", "description")):
            fields[table] = {self.here(f"SELECT stable_id FROM {table} WHERE id = 1")[0][0]: [field]}
        Between.said.clear()
        done = self.settle(self.look(), send_fields=fields)
        self.assertEqual(done["left_out"], 0)
        self.nothing_private_was_said()
        [package] = [s for s in Between.said if b"PK\x03\x04" in s]
        self.assertNotIn(b"Childhood", opened(package), "what was not chosen stays at home")
        for question in self.ok("/api/upload")["questions"]:
            self.ok("/api/upload/answer", "POST", {"question": question["id"], "answer": "upload"}, project=None)
        self.assertTrue(self.ok("/api/upload/take", "POST", {"submit": True}, project=None)["submitted"])
        [proposal] = [i for i in self.ok("/api/review", cookie=self.ada)["items"] if i["what"] == "proposal"]
        seen = self.ok(f"/api/review/{proposal['id']}", cookie=self.ada)
        self.ok(f"/api/review/{proposal['id']}/decide", "POST", {
            "version": seen["version"], "rest": "accept"}, self.ada)

        with self.subTest("the app of somebody else takes all of it home"):
            self.app_call, self.their_db = second_call, second / self.their_db.relative_to(self.app)
            seen = self.look()
            changed = {kind: {r["id"]: [c["field"] for c in r["changes"]] for r in self.find(seen, kind, "changed")} for kind in fields}
            self.assertEqual(changed, fields)
            self.settle(seen, fields=changed)
            self.assertEqual(self.here("SELECT title, content FROM person_notes WHERE stable_id = ?", note), [("Childhood", "Told anew.")])
            for table, field in (("events", "place"), ("sources", "author"), ("documents", "description"), ("relations", "marriage_place")):
                self.assertIn(("Sampleford",), self.here(f"SELECT {field} FROM {table}"), table)


class Bare(unittest.TestCase):
    def test_nothing_a_package_must_say_is_emptied(self):
        """Every column the hub does not take empty, in a record of which nothing was chosen."""
        with contextlib.closing(sqlite3.connect(":memory:")) as empty:
            engine = create_engine("sqlite://", creator=lambda: empty, poolclass=StaticPool)
            Base.metadata.create_all(engine)
            for kind in hub_home.KINDS:
                columns = {r[1]: r[3] or r[5] for r in empty.execute(f"PRAGMA table_info({kind})")}
                bare = hub_home.Parcel._bare(kind, dict.fromkeys(fmt.TABLES[kind], 1), set())
                self.assertEqual([c for c, v in bare.items() if columns.get(c) and v is None], [], kind)


class KeptHome(HomeCase):
    """`test_sync_marks_what_stays_home` of the share profiles spec."""

    def test_sync_marks_what_stays_home(self):
        self.start_from_what_was_sent()
        folder = self.project / "imported"
        folder.mkdir(exist_ok=True)
        for number, name in ((1, "kept.jpg"), (2, "goes.jpg")):
            (folder / name).write_bytes(picture(80 + number))
            self.addCleanup((folder / name).unlink)
            self.here("INSERT INTO images (stable_id, path, mtime, scan_status) VALUES (?, ?, 1, 'done')",
                      f"33333333-0000-4000-8000-00000000000{number}", str(folder / name))
        kept, goes = (self.here("SELECT id FROM images WHERE path = ?", str(folder / n))[0][0] for n in ("kept.jpg", "goes.jpg"))
        fair = self.here("SELECT id FROM events WHERE title = 'Village fair'")[0][0]
        skating = self.app_call("/api/events", {"title": "Skating", "date": "1932-01", "person_id": CLARA})["id"]
        secret = self.app_call("/api/events", {"title": "KEPTHOME", "date": "1932-02", "person_id": CLARA})["id"]
        for event in (skating, fair):
            for photo in (kept, goes):
                self.app_call(f"/api/events/{event}/images", {"image_id": photo})
        profile = self.app_call("/api/share-profiles", {"name": "Hub", "rules": {"include": [{"rule": "everyone"}], "ask": None},
                                                        "options": {"living_policy": "include"}})["id"]
        self.app_call(f"/api/share-profiles/{profile}/decide", {"kind": "images", "ids": [kept], "answer": "never"})
        self.app_call(f"/api/share-profiles/{profile}/decide", {"kind": "images", "ids": [goes], "answer": "always"})
        self.app_call(f"/api/share-profiles/{profile}/decide", {"kind": "events", "ids": [secret], "answer": "never"})
        branch = self.look()["branch_id"]
        self.here("INSERT INTO hub_publications (branch_id, profile_id, digest, published_at, counts_json, items_json) "
                  "VALUES (?, ?, 'x', '2026-01-01', '{}', '{}')", branch, profile)
        # A freshly merge-imported copy has neither stable_id nor content_hash when compare starts.
        (folder / "kept-copy.jpg").write_bytes(picture(81))
        self.addCleanup((folder / "kept-copy.jpg").unlink)
        self.here("INSERT INTO images (path, mtime, scan_status) VALUES (?, 3, 'done')", str(folder / "kept-copy.jpg"))
        [(copy,)] = self.here("SELECT id FROM images WHERE path = ?", str(folder / "kept-copy.jpg"))
        for event in (skating, fair):
            self.app_call(f"/api/events/{event}/images", {"image_id": copy})

        seen = self.look()
        self.assertEqual((seen["kept_by"], seen["kept_lost"]), ("Hub", False))
        marked = {(k, r["here_id"]) for k in KINDS for r in seen["records"][k] if r.get("kept_home")}
        self.assertLessEqual({("images", kept), ("images", copy), ("events", secret)}, marked)
        self.assertFalse({("images", goes), ("events", skating)} & marked)
        [new] = [r for r in self.find(seen, "events", "only_here") if r["here_id"] == skating]
        self.assertEqual(new["photos_along"], [goes])
        [known] = [r for r in self.find(seen, "events", "mine") if r["here_id"] == fair]
        self.assertEqual([c["here_ids"] for c in known["changes"]], [[goes]])
        Between.said.clear()
        self.assertEqual(self.settle(seen, send={"events": [new["id"]]}, send_fields={"events": {known["id"]: ["photos_here"]}})["open"], 0)
        said = b"".join(map(opened, Between.said))
        self.assertIn(b"33333333-0000-4000-8000-000000000002", said)
        self.assertNotIn(b"33333333-0000-4000-8000-000000000001", said)
        self.assertNotIn(b"KEPTHOME", said)

        with self.subTest("the profile is gone"):
            self.app_call(f"/api/share-profiles/{profile}", None, "DELETE", raw=True)
            self.call("/api/upload", "DELETE", cookie=self.edda)
            seen = self.look()
            self.assertTrue(seen["kept_lost"])
            [new] = [r for r in self.find(seen, "events", "only_here") if r["here_id"] == skating]
            self.assertNotIn("photos_along", new)


class Deleting(HomeCase):
    def test_only_with_a_tick_and_never_with_something_private(self):
        self.start_from_what_was_sent()
        note = self.app_call(f"/api/persons/{LEO}/notes", {"title": "Leo", "content": "Made here."})["id"]
        for number in (LEO, FRIDA):
            self.live(f"/api/persons/{number}", "DELETE")
        fair, letter = (self.here(f"SELECT id FROM {t} WHERE title = ?", w)[0][0] for t, w in (("events", "Village fair"), ("documents", "House plan")))
        self.live(f"/api/events/{fair}", "DELETE")
        self.live(f"/api/documents/{letter}", "DELETE")
        before, private = self.state(), self.private_rows()
        seen = self.look()
        gone = {(k, r["id"]): r for k in KINDS for r in self.find(seen, k, "gone")}
        leo, frida = (("persons", self.stable("persons", n)) for n in (LEO, FRIDA))
        self.assertEqual({k for k, _ in gone}, {"persons", "events", "documents"}, "relations and notes stand with their person")
        self.assertEqual((gone[leo]["blocked"], gone[frida]["blocked"]), (False, True), "Frida is the child of somebody private")
        self.assertTrue(gone["events", self.stable("events", fair)]["blocked"], "somebody private was there")
        self.assertIn("Leo", [a["label"] for a in gone[leo]["along"]])

        self.settle(seen)
        self.assertEqual(self.here("SELECT COUNT(*) FROM persons WHERE id IN (?, ?)", LEO, FRIDA), [(2,)], "nothing goes without a tick")
        self.undo()
        self.assertIn("private", self.settle(self.look(), fails=True, remove={"persons": [frida[1]]}))
        self.assertEqual(self.state(), before)

        done = self.settle(self.look(), remove={"persons": [leo[1]], "documents": [self.stable("documents", letter)]})
        self.assertEqual(done["removed"]["persons"], 1)
        self.assertEqual(self.here("SELECT id FROM persons WHERE id = ?", LEO), [])
        self.assertEqual(self.here("SELECT id FROM person_notes WHERE id = ?", note), [])
        self.assertEqual(self.private_rows()["persons"], private["persons"])
        self.undo()
        after = self.state()
        self.maxDiff = 3000
        for table in before[0]:
            self.assertEqual(after[0][table], before[0][table], table)
        self.assertEqual(after[1], before[1], "the files are back too")


class DeletingSomebody(HomeCase):
    def test_what_was_not_ticked_stays(self):
        event = self.app_call("/api/events", {"title": "Leo alone", "date": "1999", "person_id": LEO})["id"]
        paper = self.app_call("/api/documents/text", {"title": "Leo's paper", "content": "His", "person_ids": [LEO]})["id"]
        self.start_from_what_was_sent()
        self.live(f"/api/persons/{LEO}", "DELETE")
        before = self.state()
        seen = self.look()
        self.assertEqual({r["label"] for k in ("events", "documents") for r in self.find(seen, k, "only_here")}, {"Leo alone", "Leo's paper"})
        self.settle(seen, remove={"persons": [self.stable("persons", LEO)]})
        self.assertEqual(self.here("SELECT id FROM persons WHERE id = ?", LEO), [])
        self.assertEqual(self.here("SELECT title FROM events WHERE id = ?", event), [("Leo alone",)])
        [(stored, owner)] = self.here("SELECT stored_name, person_id FROM documents WHERE id = ?", paper)
        self.assertEqual((owner, (self.project / "documents" / stored).read_text()), (None, "His"))
        self.undo()
        after = self.state()
        for table in before[0]:
            self.assertEqual(after[0][table], before[0][table], table)
        self.assertEqual(after[1], before[1])


class NoWayBack(HomeCase):
    def test_an_undo_that_would_destroy_something_is_refused(self):
        self.start_from_what_was_sent()
        self.live(f"/api/persons/{LEO}", "DELETE")
        leo = self.stable("persons", LEO)
        self.settle(self.look(), remove={"persons": [leo]})
        self.here("INSERT INTO persons (id, stable_id, name) VALUES (?, '33333333-0000-4000-8000-000000000001', 'Newcomer')", LEO)
        before = self.state()
        with self.assertRaises(urllib.error.HTTPError) as refused:
            self.undo()
        self.assertEqual(refused.exception.code, 409)
        self.assertEqual(self.state(), before)


class SendingBack(HomeCase):
    def test_what_is_wanted_there_after_all_is_sent(self):
        self.start_from_what_was_sent()
        self.live(f"/api/persons/{LEO}", "DELETE")
        leo = self.stable("persons", LEO)
        self.assertEqual(self.settle(self.look(), send={"persons": [leo]})["open"], 0)
        self.call("/api/upload/take", "POST", {"submit": False}, project=None)
        self.assertIn("Leo", [p["first_name"] for p in self.ok("/api/persons")])


class Private(HomeCase):
    def test_what_became_private_here_is_out_of_it(self):
        self.start_from_what_was_sent()
        self.live(f"/api/persons/{JONAS}", "PATCH", {"occupation": "of the hub"})
        self.live(f"/api/persons/{LEO}", "PATCH", {"occupation": "of the hub"})
        self.here("UPDATE persons SET is_private = 1 WHERE id = ?", JONAS)
        self.here("UPDATE persons SET notes = ? WHERE id = ?", "Knew Jonas Sample well", LEO)
        seen = self.look()
        text = json.dumps(seen["records"])
        self.assertNotIn(self.stable("persons", JONAS), text)
        self.assertGreater(seen["private"], 0)
        [leo] = self.find(seen, "persons", "changed")
        self.assertEqual({c["field"]: c["names_private"] for c in leo["changes"]}, {"occupation": False, "notes": True})
        before = self.here("SELECT * FROM persons WHERE id = ?", JONAS)
        # Asked for all the same, by a page that is out of date or by somebody else.
        self.settle(seen, persons={self.stable("persons", JONAS): "create"}, send={"persons": [self.stable("persons", JONAS)]},
                    remove={"persons": [self.stable("persons", JONAS)]},
                    fields={"persons": {self.stable("persons", JONAS): ["occupation"]}},
                    send_fields={"persons": {self.stable("persons", JONAS): ["religion"]}})
        self.assertEqual(self.here("SELECT * FROM persons WHERE id = ?", JONAS), before)
        self.assertEqual(self.here("SELECT COUNT(*) FROM persons WHERE first_name = 'Jonas'"), [(1,)])

    def test_a_private_name_in_a_text_is_not_lost_without_asking(self):
        self.start_from_what_was_sent()
        letter = self.here("SELECT id FROM documents WHERE title = 'Clara''s letter'")[0][0]
        self.live(f"/api/documents/{letter}", "PATCH", {"description": "Another text"})
        [row] = self.find(self.look(), "documents", "changed")
        [change] = [c for c in row["changes"] if c["field"] == "description"]
        self.assertEqual((change["conflict"], change["hides"]), (True, True))
        self.assertIn(MARKER, change["mine"])


class StillThere(HomeCase):
    def test_what_became_private_here_is_named_until_it_is_deleted_there(self):
        self.start_from_what_was_sent()
        house = self.here("SELECT id FROM documents WHERE title = 'House plan'")[0][0]
        note = self.here("SELECT id FROM person_notes WHERE title = 'Childhood'")[0][0]
        self.live(f"/api/persons/{LEO}/notes", "POST", {"title": "Hangs on Leo", "content": "words"})
        self.assertEqual(self.look()["still_there"]["records"], [])
        self.app_call(f"/api/persons/{LEO}", {"is_private": True}, "PATCH")
        self.app_call(f"/api/images/{LARGE}/privacy", {"is_private": True}, "PATCH")
        self.app_call(f"/api/documents/{house}", {"is_private": True}, "PATCH")
        self.app_call(f"/api/notes/{note}", {"is_private": True}, "PATCH")
        private = {"persons": self.stable("persons", LEO), "images": self.stable("images", LARGE),
                   "documents": self.stable("documents", house), "person_notes": self.stable("person_notes", note)}

        Between.said.clear()
        there = self.look()["still_there"]
        rows = {r["kind"]: r for r in there["records"]}
        # Leo's relations and note go with him, and are not told one by one.
        self.assertEqual([(r["kind"], r["id"]) for r in there["records"]], list(private.items()))
        self.assertEqual((rows["documents"]["label"], rows["person_notes"]["label"]), ("House plan", "Childhood"))
        self.assertEqual(rows["images"]["here_id"], LARGE)
        self.assertEqual(rows["person_notes"]["people"], [self.stable("persons", CLARA)])
        leo = there["names"][private["persons"]]
        self.assertEqual((leo["first_name"], leo["birth_date"][:4]), ("Leo", "1970"))
        self.assertIn(["parent", self.stable("persons", JONAS), private["persons"]], there["family"])
        self.assertIn("Jonas", [p["first_name"] for p in there["names"].values()])
        # The hub hears nothing of it: only its tree was asked for.
        self.assertEqual({said.split(b"\n")[0] for said in Between.said}, {b"GET /api/app/branch", b"GET /api/app/package"})
        for said in Between.said:
            for word in (*private.values(), "Leo", "House plan", "Childhood"):
                self.assertNotIn(word.encode(), said)

        # The links lead to the very records.
        number = {k: r["there"].rsplit("/", 1)[1].removeprefix("photo-") for k, r in rows.items()}
        self.assertEqual({k: r["there"].rsplit("/", 1)[0] for k, r in rows.items()}, {
            "persons": "#/person", "images": "#/photos", "documents": "#/documents", "person_notes": "#/person"})
        self.assertEqual(self.ok(f"/api/persons/{number['person_notes']}/notes", cookie=self.ada)[0]["title"], "Childhood")
        self.live(f"/api/persons/{number['persons']}", "DELETE")
        self.live(f"/api/images/{number['images']}", "DELETE")
        self.live(f"/api/documents/{number['documents']}", "DELETE")
        self.assertEqual([r["kind"] for r in self.look()["still_there"]["records"]], ["person_notes"])
        self.live(f"/api/notes/{self.ok(f'/api/persons/{CLARA}/notes', cookie=self.ada)[0]['id']}", "DELETE")
        seen = self.look()
        self.assertEqual((seen["still_there"]["records"], seen["private"]), ([], 0))


class Refused(HomeCase):
    def test_an_old_comparison_is_not_applied(self):
        seen = self.look()
        self.app_call(f"/api/persons/{JONAS}", {"religion": "since then"}, "PATCH")
        self.assertIn("changed meanwhile", self.settle(seen, fails=True))

    def test_the_key_of_the_branch_does_not_open_it(self):
        self.app_call("/api/hub/settings", {"url": self.address, "key": self.key}, "PUT")
        with self.assertRaises(urllib.error.HTTPError) as refused:
            self.app_call("/api/hub/home/compare", method="POST")
        self.assertEqual(refused.exception.code, 502)

    def test_when_the_hub_cannot_be_reached_nothing_has_changed(self):
        self.start_from_what_was_sent()
        self.live(f"/api/persons/{CLARA}", "PATCH", {"education": "of the hub"})
        self.app_call(f"/api/persons/{JONAS}", {"education": "mine"}, "PATCH")
        seen, before = self.look(), self.state()
        to, Between.to = Between.to, "http://127.0.0.1:9"
        try:
            self.settle(seen, fails=True, fields={"persons": {self.stable("persons", CLARA): ["education"]}},
                        send_fields={"persons": {self.stable("persons", JONAS): ["education"]}})
        finally:
            Between.to = to
        self.assertEqual(self.state(), before)


if __name__ == "__main__":
    unittest.main()
