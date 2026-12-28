"""What a share profile keeps at home is in no archive: neither a file nor a row nor a word of it.
The archives are opened and searched. Each test is listed under "What could leak" in docs/specs/2026-12-26-share-profiles.md."""

import io
import json
import shutil
import sqlite3
import subprocess
import sys
import tempfile
import time
import unittest
import urllib.error
import zipfile
from contextlib import closing
from pathlib import Path
from unittest import mock
from urllib.parse import urlencode

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
sys.path.insert(0, str(Path(__file__).resolve().parent))

import sample_family as sample
from sample_family import CLARA, GROUP, LANDSCAPE, MARKER, OTTO
from test_backend import ROOT, Server, dump
from backend import export_utils, hub_package, share_decide

EVERYONE = {"include": [{"rule": "everyone"}]}
OPEN = {"living_policy": "include"}
# Most tests are about the rules, so their profiles ask nothing. A profile made without this asks.
ASKS_NOTHING = {"ask": None}
KEPT = "KEPTHOME"               # in every text and file name of what the tests keep at home

# Records of the tests' own: an event with a photo, a copy of it, a document and two sources.
EVENT, PHOTO, COPY, PAPER, PAPER_PHOTO, SCENE = 50, 50, 51, 50, 52, 53


def extend(project: Path) -> None:
    """An outing with Otto on it, next to what the sample family has."""
    photos, docs = project / "images", project / "documents"
    sha = {}
    for number, name in ((PHOTO, f"{KEPT}-boat.jpg"), (PAPER_PHOTO, f"{KEPT}-page.jpg"), (SCENE, "scene.jpg")):
        sha[number] = sample._jpeg(photos / name, number)
    shutil.copy(photos / f"{KEPT}-boat.jpg", photos / f"{KEPT}-again.jpg")
    sha[COPY] = sha[PHOTO]
    (docs / f"{KEPT}.txt").write_text(f"{KEPT} body", encoding="utf-8")
    with closing(sqlite3.connect(project / "photo_organizer.db")) as db, db:
        db.executemany("INSERT INTO library_roots (id, stable_id, name, kind, last_known_path) VALUES (?, ?, ?, 'external', ?)",
                       [(1, "root-lake", f"{KEPT} lake", f"/old/{KEPT}"), (2, "root-album", "Album", "/old/album")])
        for number, name, root in ((PHOTO, f"{KEPT}-boat.jpg", 1), (COPY, f"{KEPT}-again.jpg", 1),
                                   (PAPER_PHOTO, f"{KEPT}-page.jpg", 1), (SCENE, "scene.jpg", 2)):
            db.execute("INSERT INTO images (id, stable_id, path, mtime, scan_status, content_hash, source_path, root_id, rel_path, exif_date) "
                       "VALUES (?, ?, ?, 1.0, 'done', ?, ?, ?, ?, '1995-06-01 10:00:00.000000')",
                       (number, f"image-{number}", str(photos / name), sha[number], str(photos / name), root, f"2019/Lake/{name}"))
            db.execute("INSERT INTO faces (id, image_id, cluster_id, bbox_json, embedding, det_score) VALUES (?, ?, 2, '[1,1,20,20]', ?, 0.9)",
                       (number, number, sample._embedding(number)))
        db.execute("INSERT INTO events (id, stable_id, event_type, title, year, place) VALUES (?, 'event-50', 'custom', ?, 1995, 'Lakeside, Sampleshire')",
                   (EVENT, f"{KEPT} outing"))
        db.execute("INSERT INTO event_persons (event_id, person_id, role, featured) VALUES (?, 1, 'participant', 0)", (EVENT,))
        db.execute("INSERT INTO event_images (event_id, image_id) VALUES (?, ?)", (EVENT, PHOTO))
        db.execute("INSERT INTO documents (id, stable_id, person_id, stored_name, filename, title, is_text) VALUES (?, 'document-50', 1, ?, ?, ?, 0)",
                   (PAPER, f"{KEPT}.txt", f"{KEPT}.txt", f"{KEPT} programme"))
        db.execute("INSERT INTO document_persons (document_id, person_id) VALUES (?, 1)", (PAPER,))
        db.execute("INSERT INTO document_images (document_id, image_id, sort_order) VALUES (?, ?, 0)", (PAPER, PAPER_PHOTO))
        db.executemany("INSERT INTO sources (id, stable_id, title, document_id, event_id) VALUES (?, ?, ?, ?, ?)",
                       [(50, "source-50", f"{KEPT} programme", PAPER, None), (51, "source-51", f"{KEPT} outing", None, EVENT)])
        db.execute("INSERT INTO event_description_citations (event_id, source_id, marker) VALUES (?, 50, 1)", (EVENT,))
        db.execute("INSERT INTO note_citations (note_id, source_id, marker) VALUES (1, 51, 2)")
        db.execute("UPDATE person_notes SET content = content || ? WHERE id = 1", (f" [{KEPT} boat](#img-{PHOTO}) [Clara](#img-{CLARA})",))


class ArchiveCase(unittest.TestCase):
    """One app for a class; each test makes its own profiles."""

    @classmethod
    def setUpClass(cls):
        cls.app = Path(tempfile.mkdtemp())
        cls.addClassCleanup(shutil.rmtree, cls.app, True)
        cls.project = sample.build(cls.app)
        extend(cls.project)
        cls.db = cls.project / "photo_organizer.db"
        server = Server(cls.app)
        cls.call = staticmethod(server.__enter__())
        cls.addClassCleanup(server.__exit__)

    def sql(self, *statements):
        with closing(sqlite3.connect(self.db, timeout=20)) as db, db:
            return [db.execute(s, v).fetchall() for s, v in statements]

    def profile(self, rules=None, name="Cousins", **options):
        made = self.call("/api/share-profiles", {"name": name, "rules": {**EVERYONE, **ASKS_NOTHING, **(rules or {})}, "options": {**OPEN, **options}})
        self.addCleanup(self.call, f"/api/share-profiles/{made['id']}", None, "DELETE", raw=True)
        return made["id"]

    def decide(self, profile, kind, ids, answer="never", **more):
        return self.call(f"/api/share-profiles/{profile}/decide", {"kind": kind, "ids": ids, "answer": answer, **more})

    def saved(self, profile):
        return next(p for p in self.call("/api/share-profiles") if p["id"] == profile)

    def archive(self, profile):
        """(ids by table, {name: bytes}) of the ZIP."""
        data = self.call(f"/api/share-profiles/{profile}/export", raw=True)
        with zipfile.ZipFile(io.BytesIO(data)) as zf:
            self.assertIsNone(zf.testzip())
            files = {n: zf.read(n) for n in zf.namelist()}
        return self.tables(files["project.db"]), files

    def tables(self, blob: bytes):
        with tempfile.TemporaryDirectory() as tmp:
            (Path(tmp) / "x.db").write_bytes(blob)
            with closing(sqlite3.connect(Path(tmp) / "x.db")) as db:
                there = {r[0] for r in db.execute("SELECT name FROM sqlite_master")}    # an old one has fewer
                return {t: {r[0] for r in db.execute(f"SELECT id FROM {t}")} if t in there else set() for t in
                        ("persons", "images", "documents", "events", "sources", "person_notes", "library_roots",
                         "share_profiles", "share_decisions")}

    def assert_no_word(self, files, word=KEPT):
        for name, blob in files.items():
            self.assertNotIn(word, name)
            self.assertNotIn(word.encode(), blob, name)

    def refused(self, *args, **more):
        with self.assertRaises(urllib.error.HTTPError) as error:
            self.call(*args, **more)
        with error.exception as answer:
            return answer.code, json.loads(answer.read())["detail"]


class WhatStaysAtHome(ArchiveCase):
    def test_event_left_out_takes_its_photos(self):
        profile = self.profile()
        before, files = self.archive(profile)
        self.assertLessEqual({PHOTO, COPY}, before["images"])
        self.decide(profile, "events", [EVENT])
        after, files = self.archive(profile)
        # The document that hangs on it takes its own photo, and the copy lies in no event.
        self.assertEqual(before["images"] - after["images"], {PHOTO, COPY, PAPER_PHOTO})
        self.assertEqual(before["events"] - after["events"], {EVENT})
        self.assertEqual(before["documents"] - after["documents"], {PAPER})
        self.assertEqual(before["sources"] - after["sources"], {50, 51})
        self.assertEqual(before["persons"], after["persons"])
        self.assert_no_word(files)

    def test_event_left_out_takes_its_documents(self):
        profile = self.profile()
        self.decide(profile, "events", [EVENT])
        self.assertNotIn(PAPER, self.archive(profile)[0]["documents"])
        # One that a fact of somebody who goes cites is theirs too.
        self.sql(("INSERT INTO citations (id, source_id, person_id, fact) VALUES (90, 50, 1, 'birth')", ()))
        self.addCleanup(self.sql, ("DELETE FROM citations WHERE id = 90", ()))
        found, _ = self.archive(profile)
        self.assertIn(PAPER, found["documents"])
        self.assertNotIn(PHOTO, found["images"])

    def test_source_of_a_left_out_event(self):
        """51 is made from the event and cited from a note that goes; 50 from the document."""
        profile = self.profile()
        self.assertLessEqual({50, 51}, self.archive(profile)[0]["sources"])
        self.decide(profile, "events", [EVENT])
        found, _ = self.archive(profile)
        self.assertIn(1, found["person_notes"])
        self.assertFalse({50, 51} & found["sources"])

    def test_copy_of_a_photo_kept_home(self):
        profile = self.profile()
        self.decide(profile, "images", [PHOTO])
        found, files = self.archive(profile)
        self.assertFalse({PHOTO, COPY} & found["images"])
        self.assertFalse([n for n in files if "again" in n or "boat" in n])

    def test_copy_in_another_folder(self):
        self.sql(("UPDATE images SET rel_path = 'Elsewhere/again.jpg' WHERE id = ?", (COPY,)))
        self.addCleanup(self.sql, ("UPDATE images SET rel_path = '2019/Lake/again.jpg' WHERE id = ?", (COPY,)))
        profile = self.profile({"stay": [{"by": "folder", "root": "root-lake", "path": "2019/Lake"}]})
        found, _ = self.archive(profile)
        self.assertFalse({PHOTO, COPY, PAPER_PHOTO} & found["images"])
        self.assertIn(SCENE, found["images"], "the same path in another photo folder")

    def test_photos_of_a_left_out_document(self):
        profile = self.profile()
        self.decide(profile, "documents", [PAPER])
        found, files = self.archive(profile)
        self.assertNotIn(PAPER_PHOTO, found["images"])
        self.assertIn(PHOTO, found["images"])
        self.assertNotIn(f"{KEPT} body".encode(), b"".join(files.values()))

    def test_left_out_event_made_private(self):
        profile = self.profile()
        self.decide(profile, "events", [EVENT])
        self.sql(("UPDATE events SET is_private = 1 WHERE id = ?", (EVENT,)))
        self.addCleanup(self.sql, ("UPDATE events SET is_private = 0 WHERE id = ?", (EVENT,)))
        self.assertNotIn(PHOTO, self.archive(profile)[0]["images"])
        self.call(f"/api/share-profiles/{profile}", {"options": {**OPEN, "include_events": False}}, "PATCH")
        self.assertNotIn(PHOTO, self.archive(profile)[0]["images"])

    def test_no_trace_of_a_folder_that_stays(self):
        for rules, options in (({"stay": [{"by": "folder", "root": "root-lake", "path": ""}]}, {}), ({}, {"include_images": False})):
            with self.subTest(rules=rules):
                profile = self.profile(rules, **options)
                found, files = self.archive(profile)
                self.assertNotIn(1, found["library_roots"])
                self.assertNotIn(f"{KEPT} lake".encode(), files["project.db"])
        self.assertIn(2, self.archive(self.profile())[0]["library_roots"])

    def test_photo_links(self):
        profile = self.profile()
        self.assertIn(f"[{KEPT} boat](#img-{PHOTO})".encode(), self.archive(profile)[1]["project.db"])
        self.decide(profile, "images", [PHOTO])
        blob = self.archive(profile)[1]["project.db"]
        self.assertNotIn(f"{KEPT} boat".encode(), blob)
        self.assertIn(f"[Clara](#img-{CLARA})".encode(), blob)

    def test_waiting_stays_home(self):
        """Clara's photo shows Karla, whose cluster is private; the group shows somebody private."""
        profile = self.profile({"ask": {}, "stay": [{"by": "period", "from": 2010}]})
        shown = self.call("/api/share-profiles/preview", {"rules": self.saved(profile)["rules"], "options": OPEN, "profile_id": profile})
        self.assertGreater(shown["waiting"]["images"], 0)
        found, _ = self.archive(profile)
        self.assertEqual(shown["counts"]["images"], len(found["images"]))
        self.assertNotIn(GROUP, found["images"])
        self.assertIn(PHOTO, found["images"], "it has a date, and nobody unknown is on it")


class WhatTheEditorShows(ArchiveCase):
    """`items`, `at_home` and the choices say the same as the archive."""

    def items(self, profile, **query):
        return self.call(f"/api/share-profiles/{profile}/items?{urlencode({'limit': 500, **query})}")

    def ids(self, profile, **query):
        return {i["id"] for i in self.items(profile, **query)["items"]}

    def preview(self, profile):
        saved = self.saved(profile)
        return self.call("/api/share-profiles/preview", {"rules": saved["rules"], "options": saved["options"], "profile_id": profile})

    def test_items_are_what_the_archive_holds(self):
        profile = self.profile()
        self.decide(profile, "events", [EVENT])
        self.decide(profile, "images", [PHOTO], "always")
        found, _ = self.archive(profile)
        self.assertIn(PHOTO, found["images"])
        for kind in ("images", "documents", "events"):
            page = self.items(profile, kind=kind)
            self.assertEqual({i["id"] for i in page["items"]}, found[kind], kind)
            self.assertEqual(page["answers"]["go"], len(found[kind]), kind)
            self.assertFalse(found[kind] & self.ids(profile, kind=kind, answer="stay"), kind)

    def test_what_stays_with_an_event(self):
        profile = self.profile()
        self.decide(profile, "events", [EVENT])
        [event] = self.preview(profile)["at_home"]["events"]
        self.assertEqual((event["id"], event["images"], event["documents"], event["still_go"]), (EVENT, 2, 1, []))
        because = self.items(profile, answer="stay", because=f"event:{EVENT}")
        self.assertEqual({i["id"] for i in because["items"]}, {PHOTO, COPY})
        self.assertEqual({(i["reason"], i["ref_label"], i["set"]) for i in because["items"]}, {("event", f"{KEPT} outing", "rules")})
        self.decide(profile, "images", [PHOTO], "always")
        [event] = self.preview(profile)["at_home"]["events"]
        self.assertEqual((event["images"], event["still_go"]), (1, [PHOTO]))
        self.assertEqual([i["set"] for i in self.items(profile, because="reason:always")["items"]], ["always"])
        [copy] = self.items(profile, one=COPY)["items"]
        self.assertEqual((copy["id"], copy["answer"]), (COPY, "stay"))

    def test_what_stays_with_a_standing_answer(self):
        stay = [{"by": "place", "value": "Sampleshire"}, {"by": "folder", "root": "root-album", "path": "2019"}]
        profile = self.profile({"stay": stay})
        place, folder = self.preview(profile)["at_home"]["stay"]
        self.assertEqual((place["events"], place["images"], place["documents"]), (1, 2, 1))
        self.assertEqual((folder["events"], folder["images"], folder["documents"]), (0, 1, 0))
        self.assertEqual(self.ids(profile, answer="stay", because="stay:0"), {PHOTO, COPY})
        self.assertEqual(self.ids(profile, answer="stay", because="stay:1"), {SCENE})
        self.assertEqual(self.ids(profile, answer="stay", because="stay:7"), set())

    def test_search(self):
        profile = self.profile()
        self.assertEqual(self.ids(profile, q="öttó sample LAKESIDE"), {PHOTO}, "a person, and the place of its event")
        self.assertEqual(self.ids(profile, q="outing 1995"), {PHOTO})
        self.assertEqual(self.ids(profile, q="album scene"), {SCENE}, "the folder and the file")
        self.assertEqual(self.ids(profile, q="outing clara"), set())
        self.assertEqual(self.ids(profile, kind="documents", q="programme otto"), {PAPER})
        first, second = (self.items(profile, limit=1, offset=n)["items"][0]["id"] for n in (0, 1))
        self.assertNotEqual(first, second)
        for kind in ("persons", "notes", "events"):
            self.assertTrue(self.items(profile, kind=kind)["items"], kind)

    def test_everything_that_matches_at_once(self):
        """More than one page holds, with a search and a reason, and the decision on all of them."""
        many = range(1000, 1620)
        made = [("INSERT INTO images (id, stable_id, path, mtime, scan_status, root_id, rel_path) VALUES (?, ?, ?, 1.0, 'done', 2, ?)",
                 (n, f"many-{n}", f"/none/{n}.jpg", f"{'Harbour' if n < 1610 else 'Hill'}/{n}.jpg")) for n in many]
        self.addCleanup(self.sql, ("DELETE FROM share_decisions WHERE stable_id LIKE 'many-%'", ()), ("DELETE FROM images WHERE id >= 1000", ()))
        self.sql(*made)
        profile = self.profile(include_faceless=False)
        [one] = self.items(profile, one=1000)["items"]
        self.assertEqual((one["answer"], one["reason"]), ("stay", "nobody"))
        ask = {"answer": "stay", "because": "reason:nobody", "q": "album harbour"}
        self.assertEqual(len(self.items(profile, **ask)["items"]), 500, "a page has an end")

        found = self.items(profile, all=True, **ask)
        self.assertEqual((found["items"], found["said"]), ([], []))
        self.assertEqual(sorted(found["ids"]), list(range(1000, 1610)))
        self.assertEqual(len(found["ids"]), found["answers"]["stay"])

        done = self.decide(profile, "images", found["ids"], "always")
        self.assertEqual(done["still_home"], {})
        self.assertEqual(self.items(profile, all=True, **ask)["ids"], [])
        gone = self.items(profile, all=True, q="album harbour")
        self.assertEqual((sorted(gone["ids"]), sorted(gone["said"])), (sorted(found["ids"]),) * 2)

        self.decide(profile, "images", found["ids"][:3], "never")
        again = self.decide(profile, "images", found["ids"], "rules")
        self.call(f"/api/share-profiles/{profile}/restore", {"before": again["before"]})
        self.assertEqual(sorted(self.items(profile, all=True, because="reason:never", answer="stay")["ids"]), sorted(found["ids"][:3]))
        self.assertEqual(len(self.items(profile, all=True, because="reason:always")["ids"]), 607)
        self.call(f"/api/share-profiles/{profile}/restore", {"before": done["before"]})
        self.assertEqual(sorted(self.items(profile, all=True, **ask)["ids"]), sorted(found["ids"]))

    def test_choices_can_be_followed(self):
        """Whatever is offered means something to the rules."""
        choices = self.call("/api/share-profiles/stay-choices")
        lake = {f["path"]: f["images"] for f in choices["folders"] if f["root"] == "root-lake"}
        self.assertEqual(lake, {"": 3, "2019": 3, "2019/Lake": 3})
        self.assertLessEqual({"Lakeside, Sampleshire", "Sampleshire"}, {p["value"] for p in choices["places"]})
        stay = [*({"by": "folder", "root": f["root"], "path": f["path"]} for f in choices["folders"]),
                *({"by": "place", "value": p["value"]} for p in choices["places"]),
                *({"by": "photos_with", "person": sid} for sid in choices["people"].values())]
        for number, entry in enumerate(self.preview(self.profile({"stay": stay}))["at_home"]["stay"]):
            self.assertIsInstance(entry["images"], int, stay[number])

    def test_how_many_may_be_living(self):
        profile = self.profile()
        self.assertGreater(self.preview(profile)["living"], 0)
        named = self.profile(living_policy="exclude")
        self.assertEqual(self.preview(named)["living"], self.preview(profile)["living"])


class Decisions(ArchiveCase):
    def test_decisions_never_travel(self):
        profile = self.profile(name=f"{MARKER} aunts")
        other = self.profile(name="Cousins")
        self.decide(profile, "images", [OTTO], batch_label=f"{MARKER} group")
        for path in (f"/api/share-profiles/{other}/export", "/api/projects/export", "/api/export/gedcom?photo_mode=all"):
            with self.subTest(path), zipfile.ZipFile(io.BytesIO(self.call(path, raw=True))) as zf:
                files = {n: zf.read(n) for n in zf.namelist()}
                self.assert_no_word(files, MARKER)
                if "project.db" in files:
                    found = self.tables(files["project.db"])
                    self.assertEqual((found["share_profiles"], found["share_decisions"]), (set(), set()))
        # A full copy, which keeps the marks of what was pulled.
        with tempfile.TemporaryDirectory() as tmp:
            export_utils.build_export_db(self.db, Path(tmp) / "full.db", None, keep_origins=True)
            found = self.tables((Path(tmp) / "full.db").read_bytes())
        self.assertEqual((found["share_profiles"], found["share_decisions"]), (set(), set()))

    def test_share_json_says_nothing_about_what_stayed(self):
        profile = self.profile({"exclude": [{"rule": "surname", "value": f"{KEPT}name"}]},
                               photo_kinship={"person_id": 1, "max_degree": 4})
        self.decide(profile, "events", [EVENT])
        manifest = json.loads(self.archive(profile)[1]["share.json"])
        self.assertNotIn("rules", manifest)
        self.assertNotIn(KEPT, json.dumps(manifest))
        self.assertEqual(manifest["photo_kinship"], {"max_degree": 4})

    def test_always_never_beats_private(self):
        profile = self.profile()
        self.decide(profile, "images", [sample.PRIVATE_PHOTO, sample.ONLY_PRIVATE], "always")
        self.decide(profile, "documents", [2, 3], "always")
        self.decide(profile, "events", [2, 3], "always")
        self.decide(profile, "persons", [10], "always")
        found, files = self.archive(profile)
        self.assertFalse({sample.PRIVATE_PHOTO, sample.ONLY_PRIVATE} & found["images"])
        self.assertFalse({2, 3} & found["documents"] or {2, 3} & found["events"] or {10} & found["persons"])
        self.assert_no_word(files, MARKER)

    def test_always_does_not_lift_name_only(self):
        """Leo lives. They may be chosen by hand, and still go as a name."""
        profile = self.profile(living_policy="redact")
        self.decide(profile, "persons", [15], "always")
        with tempfile.TemporaryDirectory() as tmp:
            (Path(tmp) / "x.db").write_bytes(self.archive(profile)[1]["project.db"])
            with closing(sqlite3.connect(Path(tmp) / "x.db")) as db:
                self.assertEqual(db.execute("SELECT first_name, birth_year FROM persons WHERE id = 15").fetchone(), ("Leo", None))

    def test_always_brings_along_and_rules_take_it_back(self):
        profile = self.profile()
        self.assertNotIn(LANDSCAPE, self.archive(profile)[0]["images"])
        got = self.decide(profile, "images", [LANDSCAPE, sample.PRIVATE_PHOTO], "always", source="group")
        self.assertEqual(got["still_home"], {"private": 1})
        self.assertIn(LANDSCAPE, self.archive(profile)[0]["images"])
        self.decide(profile, "images", [LANDSCAPE], "rules")
        self.assertNotIn(LANDSCAPE, self.archive(profile)[0]["images"])

    def test_restore_brings_back_a_former_never(self):
        send = {signal: "send" for signal in share_decide.SIGNALS}
        profile = self.profile({"ask": send})
        self.decide(profile, "images", [OTTO])
        got = self.decide(profile, "images", [OTTO, CLARA], "always", source="group", ask={"outsider": "stay"},
                          stay=[{"by": "period", "from": 2010}])
        self.assertIn(OTTO, self.archive(profile)[0]["images"])
        rules = self.call(f"/api/share-profiles/{profile}/restore", {"before": got["before"]})["rules"]
        self.assertEqual((rules["ask"], rules.get("stay")), (send, None))
        self.assertEqual(rules["exclude"], [{"rule": "images", "ids": [OTTO]}])
        found, _ = self.archive(profile)
        self.assertNotIn(OTTO, found["images"])
        self.assertIn(CLARA, found["images"])

    def test_unknown_stay_refuses(self):
        entry = {"by": "colour", "value": "red"}
        profile = self.profile({"stay": [entry]})
        body = {"rules": self.saved(profile)["rules"], "options": OPEN, "profile_id": profile}
        for call in ((f"/api/share-profiles/{profile}/export",), ("/api/share-profiles/contents", body),
                     ("/api/share-profiles/preview", body)):
            code, detail = self.refused(*call)
            self.assertEqual((code, detail["stay"], detail["entry"]), (422, 0, entry))
        # And one that means nothing is not stored by an answer.
        good = self.profile()
        self.refused(f"/api/share-profiles/{good}/decide", {"kind": "images", "ids": [OTTO], "answer": "never", "stay": [entry]})
        self.assertNotIn("stay", self.saved(good)["rules"])
        self.assertIn(OTTO, self.archive(good)[0]["images"])

    def test_reused_row_number(self):
        self.sql(("INSERT INTO events (id, stable_id, event_type, title) VALUES (99, 'first', 'custom', 'First')", ()),
                 ("INSERT INTO event_persons (event_id, person_id, role, featured) VALUES (99, 1, 'participant', 0)", ()))
        profile = self.profile()
        self.decide(profile, "events", [99])
        self.sql(("DELETE FROM event_persons WHERE event_id = 99", ()), ("DELETE FROM events WHERE id = 99", ()),
                 ("INSERT INTO events (id, stable_id, event_type, title) VALUES (99, 'second', 'custom', 'Second')", ()),
                 ("INSERT INTO event_persons (event_id, person_id, role, featured) VALUES (99, 1, 'participant', 0)", ()))
        self.addCleanup(self.sql, ("DELETE FROM event_persons WHERE event_id = 99", ()), ("DELETE FROM events WHERE id = 99", ()))
        self.assertIn(99, self.archive(profile)[0]["events"])
        # The editor saves what it shows. The decision about the first one is not lost by that.
        self.call(f"/api/share-profiles/{profile}", {"rules": self.saved(profile)["rules"]}, "PATCH")
        self.assertEqual(self.sql(("SELECT stable_id FROM share_decisions WHERE profile_id = ?", (profile,)))[0], [("first",)])

    def test_never_survives_a_merge(self):
        ids = [self.call("/api/persons", {"first_name": n, "last_name": "Example"})["id"] for n in ("Una", "Vera", "Wim")]
        una, vera, wim = ids
        self.addCleanup(self.call, f"/api/persons/{wim}", None, "DELETE")
        profile = self.profile()
        self.decide(profile, "persons", [una])
        self.decide(profile, "persons", [vera, wim], "always")
        for source, target in ((una, vera), (vera, wim)):
            self.call(f"/api/persons/{source}/merge-into/{target}", method="POST")
            self.assertNotIn(target, self.archive(profile)[0]["persons"])

    def test_merge_into_person_without_stable_id(self):
        una = self.call("/api/persons", {"first_name": "Una", "last_name": "Example"})["id"]
        vera = self.call("/api/persons", {"first_name": "Vera", "last_name": "Example"})["id"]
        self.addCleanup(self.call, f"/api/persons/{vera}", None, "DELETE")
        [(una_sid,)] = self.sql(("SELECT stable_id FROM persons WHERE id = ?", (una,)))[0]
        # Freshly GEDCOM-imported people have stable_id = NULL until restart/export.
        self.sql(("UPDATE persons SET stable_id = NULL WHERE id = ?", (vera,)))
        profile = self.profile({"stay": [{"by": "photos_with", "person": una_sid}]})
        self.decide(profile, "persons", [una])
        self.call(f"/api/persons/{una}/merge-into/{vera}", method="POST")
        [(vera_sid,)] = self.sql(("SELECT stable_id FROM persons WHERE id = ?", (vera,)))[0]
        self.assertTrue(vera_sid)
        self.assertEqual(self.saved(profile)["rules"]["stay"], [{"by": "photos_with", "person": vera_sid}])
        self.assertNotIn(vera, self.archive(profile)[0]["persons"])

    def test_never_anywhere(self):
        self.sql(("INSERT INTO share_decisions (kind, stable_id, answer, source) VALUES ('images', 'image-50', 'never', 'hand')", ()))
        self.addCleanup(self.sql, ("DELETE FROM share_decisions WHERE profile_id IS NULL", ()))
        with self.assertRaises(sqlite3.IntegrityError):
            self.sql(("INSERT INTO share_decisions (kind, stable_id, answer, source) VALUES ('images', 'image-50', 'never', 'hand')", ()))
        profile = self.profile(name="Made later")
        self.decide(profile, "images", [PHOTO], "always")
        self.assertFalse({PHOTO, COPY} & self.archive(profile)[0]["images"])

    def test_a_deleted_profile_takes_its_decisions_along(self):
        made = self.call("/api/share-profiles", {"name": "Short", "rules": EVERYONE, "options": OPEN})["id"]
        self.decide(made, "images", [OTTO])
        self.call(f"/api/share-profiles/{made}", None, "DELETE", raw=True)
        self.assertEqual(self.sql(("SELECT id FROM share_decisions WHERE profile_id = ?", (made,)))[0], [])

    def test_the_editor_saves_and_takes_back(self):
        """It writes decisions as rules with numbers, and what it shows is all there is."""
        profile = self.profile({"exclude": [{"rule": "images", "ids": [OTTO]}, {"rule": "events", "ids": [EVENT]}]})
        self.decide(profile, "images", [CLARA], source="group")
        saved = self.saved(profile)
        stored = json.loads(self.sql(("SELECT rules_json FROM share_profiles WHERE id = ?", (profile,)))[0][0][0])
        self.assertEqual(stored, {**EVERYONE, **ASKS_NOTHING, "exclude": []})
        self.assertEqual(saved["rules"]["exclude"], [{"rule": "events", "ids": [EVENT]}, {"rule": "images", "ids": [OTTO]}])
        less = {**saved["rules"], "exclude": [{"rule": "events", "ids": [EVENT]}]}
        shown = self.call("/api/share-profiles/preview", {"rules": less, "options": OPEN, "profile_id": profile})["counts"]
        self.call(f"/api/share-profiles/{profile}", {"rules": less}, "PATCH")
        found, _ = self.archive(profile)
        self.assertIn(OTTO, found["images"])
        self.assertFalse({CLARA, PHOTO} & found["images"], "the answer to a group is not the editor's to take back")
        self.assertEqual(shown["images"], len(found["images"]))

    def test_what_was_there_at_the_last_sending(self):
        profile = self.profile()
        self.archive(profile)
        sent = self.saved(profile)["options"]["last_sent"]
        self.assertEqual(sent, {"images": SCENE, "documents": PAPER, "events": EVENT})
        self.call(f"/api/share-profiles/{profile}", {"options": OPEN}, "PATCH")
        self.assertEqual(self.saved(profile)["options"], {**OPEN, "last_sent": sent})

    def test_new_since_the_last_sending(self):
        def preview(options):
            saved = self.saved(profile)
            return self.call("/api/share-profiles/preview", {"rules": saved["rules"], "options": options, "profile_id": profile})["new"]

        def new(**query):
            return self.call(f"/api/share-profiles/{profile}/items?{urlencode({'because': 'new', **query})}")
        profile = self.profile()
        self.assertIsNone(preview(OPEN), "nothing was sent yet")
        self.archive(profile)
        nothing = {"go": 0, "wait": 0, "stay": 0}
        self.assertEqual(preview(OPEN), {"images": nothing, "documents": nothing, "events": nothing})
        # As if the two newest photos had come later. The client may still hold the options from before.
        numbers = sorted(r[0] for r in self.sql(("SELECT id FROM images", ()))[0])
        self.sql(("UPDATE share_profiles SET options_json = json_set(options_json, '$.last_sent.images', ?) WHERE id = ?", (numbers[-3], profile)))
        self.decide(profile, "images", [numbers[-1]])
        self.decide(profile, "images", [numbers[-2]], "always")
        self.assertEqual(preview(OPEN)["images"], {"go": 1, "wait": 0, "stay": 1})
        found = {a: new(kind="images", answer=a) for a in ("go", "stay")}
        self.assertEqual({a: [i["id"] for i in f["items"]] for a, f in found.items()}, {"go": [numbers[-2]], "stay": [numbers[-1]]})
        self.assertEqual(found["go"]["answers"], preview(OPEN)["images"])
        self.assertEqual(new(kind="documents", answer="go")["items"], [])


class TheList(unittest.TestCase):
    """`only` of `build_export_db`, and the package for the hub."""

    def setUp(self):
        self.app = Path(tempfile.mkdtemp())
        self.addCleanup(shutil.rmtree, self.app, True)
        self.project = sample.build(self.app)
        extend(self.project)
        self.db = self.project / "photo_organizer.db"

    def ids(self, **selection):
        dest = self.app / "out.db"
        dest.unlink(missing_ok=True)
        export_utils.build_export_db(self.db, dest, None, hash_missing=False, **selection)
        with closing(sqlite3.connect(dest)) as db:
            return {t: {r[0] for r in db.execute(f"SELECT id FROM {t}")} for t in ("images", "documents", "events", "persons")}

    def test_empty_only_sends_nothing(self):
        everything = self.ids()
        self.assertTrue(everything["images"] and everything["documents"] and everything["events"])
        for only in ({}, {"images": [], "documents": [], "events": []}):
            found = self.ids(only=only)
            self.assertEqual((found["images"], found["documents"], found["events"]), (set(), set(), set()))
            self.assertEqual(found["persons"], everything["persons"])
        self.assertEqual(self.ids(only=None), everything)

    def test_the_list_only_takes_away(self):
        found = self.ids(only={"images": [OTTO, sample.PRIVATE_PHOTO], "documents": [1, 2], "events": [2]})
        self.assertEqual((found["images"], found["documents"], found["events"]), ({OTTO}, {1}, set()))

    def test_event_left_out_takes_its_photos_from_the_hub(self):
        with closing(sqlite3.connect(self.db)) as db:
            data = share_decide.load(lambda sql: db.execute(sql).fetchall())
        never = [{"kind": "events", "stable_id": "event-50", "answer": "never", "source": "hand"}]
        for decisions, there in (([], True), (never, False)):
            decided = share_decide.decide(data, EVERYONE, OPEN, decisions)
            package = self.app / "package.zip"
            hub_package.build(self.db, package, "branch", "Family", self.app / "cache",
                              person_ids=sorted(decided.people.selected),
                              only={k: sorted(decided.ids(k)) for k in ("images", "documents", "events")})
            with zipfile.ZipFile(package) as zf:
                files = {n: zf.read(n) for n in zf.namelist()}
            self.assertEqual(f"images/image-{PHOTO}.jpg" in files, there)
            self.assertEqual(any(KEPT.encode() in blob for blob in files.values()), there)


# ── projects and profiles from before ─────────────────────────────────────────

BEFORE = "e083da7"      # the last code that knew no decisions
OLD_RULES = [
    {**EVERYONE, "exclude": [{"rule": "events", "ids": [EVENT, 999]}, {"rule": "persons", "ids": [6], "content": ["persons"]}]},
    {"include": [{"rule": "only_person", "person_id": 1}, {"rule": "images", "ids": [LANDSCAPE, CLARA]}, {"rule": "documents", "ids": [5]}],
     "exclude": [{"rule": "images", "ids": [CLARA, PHOTO]}, {"rule": "only_person", "person_id": 1, "content": ["notes"]}]},
    {**EVERYONE, "strip": [{"rule": "only_person", "person_id": 4, "content": ["documents"]}]},
    EVERYONE,
]


class FromBefore(ArchiveCase):
    @classmethod
    def setUpClass(cls):
        """A project the earlier code has opened, with profiles it made and what it exported of them."""
        cls.app = Path(tempfile.mkdtemp())
        cls.addClassCleanup(shutil.rmtree, cls.app, True)
        cls.code = cls.app / "code"
        cls.code.mkdir()
        made = subprocess.run(["git", "archive", BEFORE, "backend", "hub"], cwd=ROOT, capture_output=True)
        if made.returncode:
            raise unittest.SkipTest(f"The history does not reach back to {BEFORE}")
        subprocess.run(["tar", "-x", "-C", str(cls.code)], input=made.stdout, check=True)
        cls.project = sample.build(cls.app)
        extend(cls.project)
        cls.db = cls.project / "photo_organizer.db"
        with closing(sqlite3.connect(cls.db)) as db, db:
            db.execute("DROP TABLE share_decisions")
            db.execute("DROP TABLE person_positions")
            db.execute("UPDATE schema_version SET version = 24")
        server = Server(cls.app)
        with mock.patch("test_backend.ROOT", cls.code):
            call = server.__enter__()
        try:
            cls.ids, cls.was = [], []
            for number, rules in enumerate(OLD_RULES):
                profile = call("/api/share-profiles", {"name": f"Old {number}", "rules": rules, "options": OPEN})
                cls.ids.append(profile["id"])
                with zipfile.ZipFile(io.BytesIO(call(f"/api/share-profiles/{profile['id']}/export", raw=True))) as zf:
                    cls.was.append((zf.read("project.db"), set(zf.namelist())))
        finally:
            server.__exit__()
        with Server(cls.app):
            pass
        cls.first = dump(cls.db)
        server = Server(cls.app)
        cls.call = staticmethod(server.__enter__())
        cls.addClassCleanup(server.__exit__)

    def test_the_migration_runs_twice_without_harm(self):
        self.assertEqual(self.first["schema_version"], [(28,)])
        with closing(sqlite3.connect(self.db)) as db:
            again = db.execute("SELECT profile_id, kind, stable_id, answer, source FROM share_decisions ORDER BY id").fetchall()
        self.assertEqual([r[1:4] + (r[5], r[6]) for r in self.first["share_decisions"]], again)
        otto, clara = (next(r[0] for r in self.sql(("SELECT stable_id FROM images WHERE id = ?", (i,)))[0]) for i in (OTTO, CLARA))
        said = {(p - self.ids[0], kind, answer) for p, kind, _, answer, _ in again if p}
        self.assertEqual(said, {(0, "events", "never"), (0, "persons", "never"), (1, "images", "never"), (1, "images", "always"),
                                (1, "documents", "always")})
        self.assertIn((self.ids[1], "images", clara, "never", "hand"), again, "never wins where both lists name it")
        self.assertNotIn(otto, {r[2] for r in again})

    def test_old_profile_only_shrinks(self):
        for number, profile in enumerate(self.ids):
            with self.subTest(rules=OLD_RULES[number]):
                before, (now, files) = self.tables(self.was[number][0]), self.archive(profile)
                for table, ids in now.items():
                    self.assertLessEqual(ids, before[table], table)
                self.assertLessEqual(set(files), self.was[number][1])
                if number in (2, 3):        # nothing was left out by name, so nothing changes
                    self.assertEqual({t: now[t] for t in ("persons", "images", "documents", "events", "person_notes")},
                                     {t: before[t] for t in ("persons", "images", "documents", "events", "person_notes")})

    def test_the_review_says_what_stays_from_now_on(self):
        saved = self.saved(self.ids[0])
        self.assertEqual(saved["options"]["events_take_photos"], "new")
        body = {"rules": saved["rules"], "options": saved["options"], "profile_id": saved["id"]}
        before = self.tables(self.was[0][0])["images"]
        got = self.call("/api/share-profiles/contents", body)
        self.assertEqual(set(got["newly_home"]), before - {p["id"] for p in got["photos"]})
        self.assertIn(PHOTO, got["newly_home"])
        body["options"].pop("events_take_photos")
        self.assertEqual(self.call("/api/share-profiles/contents", body)["newly_home"], [])
        self.assertNotIn("events_take_photos", self.saved(self.ids[1])["options"])


if __name__ == "__main__":
    unittest.main()
