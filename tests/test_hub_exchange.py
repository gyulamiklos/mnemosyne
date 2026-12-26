"""The whole exchange with a real local app and a real hub: publish, collect, accept, publish again."""

import io
import json
import sqlite3
import sys
import time
import unittest
import urllib.error
import urllib.request
import zipfile
from pathlib import Path
from urllib.parse import quote

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
sys.path.insert(0, str(Path(__file__).resolve().parent))

import sample_family as sample
from backend import hub_sync
from sample_family import MARKER
from test_backend import Server
from test_hub_contributions import picture, png_header, webm
from test_hub_package import LARGE, UNREADABLE, PackageCase

CLARA, JONAS = 4, 13


class ExchangeCase(PackageCase):
    """One local app and one hub. The tests of a class share them, so a test counts what it adds."""
    clients = 0

    @classmethod
    def setUpClass(cls):
        super().setUpClass()
        server = Server(cls.app)
        cls.local = staticmethod(server.__enter__())
        cls.addClassCleanup(server.__exit__)
        cls.address = f"http://127.0.0.1:{cls.hub.port}"
        cls.local("/api/hub/settings", {"url": cls.address, "key": cls.key}, "PUT")
        cls.profile = cls.local("/api/share-profiles", {
            "name": "Relatives", "rules": {"include": [{"rule": "everyone"}, {"rule": "images", "ids": [LARGE]}], "ask": None},
            "options": {"living_policy": "include"}})

    def setUp(self):
        self.cookie = self.enter(self.member("Test Member"))
        self.guest = self.enter(self.event())

    # --- the calls the screen makes ----------------------------------------------------

    def finished(self, path, job=None):
        deadline = time.monotonic() + 60
        while (state := self.local(path))["running"]:
            self.assertLess(time.monotonic(), deadline)
            time.sleep(0.05)
        if job:
            self.assertEqual(state["id"], job)
        return state

    def review(self):
        profile = next(p for p in self.local("/api/share-profiles") if p["id"] == self.profile["id"])
        job = self.local("/api/hub/review", {"rules": profile["rules"], "options": profile["options"]})["job"]
        state = self.finished("/api/hub/publish/status", job)
        self.assertIsNone(state["error"])
        return state["result"]

    def send_package(self, digest):
        job = self.local("/api/hub/publish", {"profile_id": self.profile["id"], "digest": digest})["job"]
        return self.finished("/api/hub/publish/status", job)

    def publish_all(self):
        state = self.send_package(self.review()["hub"]["digest"])
        self.assertIsNone(state["error"])

    def collect(self):
        self.finished("/api/hub/inbox/status")
        self.local("/api/hub/inbox/fetch", method="POST")
        state = self.finished("/api/hub/inbox/status")
        self.assertIsNone(state["error"])
        return state["result"]

    def inbox(self, status="new"):
        return self.local(f"/api/hub/inbox?status={status}")

    def only(self, **what):
        """The one waiting contribution with these fields."""
        self.collect()
        found = [c for c in self.inbox() if all(c.get(k, c["payload"].get(k)) == v for k, v in what.items())]
        self.assertEqual(len(found), 1, what)
        return found[0]

    def accept(self, item, **settled):
        return self.local(f"/api/hub/inbox/{item['id']}/accept", settled)

    def refused(self, status, call, *args, **kwargs):
        with self.assertRaises(urllib.error.HTTPError) as error:
            call(*args, **kwargs)
        with error.exception:
            self.assertEqual(error.exception.code, status)
            return error.exception.read().decode()

    # --- what relatives do -------------------------------------------------------------

    def say(self, kind, **what):
        ExchangeCase.clients += 1
        answer = self.hub(f"/api/member/branches/{self.branch}/contributions",
                          {"client_id": f"exchange-{ExchangeCase.clients:010}", "kind": kind, **what}, cookie=self.cookie)
        self.assertEqual(answer.status, 201, answer.text)

    def upload(self, path, data, cookie, **about):
        request = urllib.request.Request(self.address + path, data, method="POST", headers={
            "Origin": self.hub.origin, "Cookie": cookie, "Content-Type": "application/octet-stream",
            "X-Contribution": quote(json.dumps(about))})
        with urllib.request.urlopen(request, timeout=30) as answer:
            self.assertEqual(answer.status, 201)

    def guest_photo(self, data, **about):
        self.upload("/api/event/photos", data, self.guest, **{"author": "Test Guest", "filename": "IMG 1.jpg", **about})

    # --- the project and the hub from inside -------------------------------------------

    def rows(self, sql, *args):
        db = sqlite3.connect(self.source)
        try:
            return db.execute(sql, args).fetchall()
        finally:
            db.close()

    def counts(self):
        return {t: self.rows(f"SELECT COUNT(*) FROM {t}")[0][0] for t in (
            "persons", "relations", "person_notes", "documents", "document_images", "document_persons",
            "images", "clusters", "faces", "hub_submissions")}

    def files(self):
        return sorted(str(p.relative_to(self.project)) for folder in ("imported", "documents", "hub-inbox")
                      for p in (self.project / folder).glob("*"))

    def on_hub(self, item):
        hub_id = self.rows("SELECT hub_id FROM hub_submissions WHERE id = ?", item["id"])[0][0]
        db = sqlite3.connect(self.data / "hub.db")
        try:
            status, waiting = db.execute(
                "SELECT status, waiting_bytes FROM submissions WHERE id = ?", (hub_id,)).fetchone()
        finally:
            db.close()
        return status, waiting > 0

    def person_as_member(self, person_id):
        return self.get(f"/people/{self.stable('persons', person_id)}").json()

    def change(self, sql, *args):
        db = sqlite3.connect(self.source, timeout=10)
        try:
            db.execute(sql, args)
            db.commit()
        finally:
            db.close()


class ThereAndBack(ExchangeCase):
    def test_one_of_each_kind_and_back(self):
        contents = self.review()
        self.assertIsNone(contents["hub"]["changes"])
        self.assertEqual({p["id"] for p in contents["people"] if p["is_placeholder"]}, sample.PLACEHOLDERS)
        self.assertIn(LARGE, {p["id"] for p in contents["photos"]})
        self.assertIsNone(self.send_package(contents["hub"]["digest"])["error"])
        self.assertEqual(self.local("/api/hub/status")["last_publication"]["profile_id"], self.profile["id"])

        clara, large = self.stable("persons", CLARA), self.stable("images", LARGE)
        face = self.get("/unnamed-faces").json()["items"][0]
        here = f"/api/member/branches/{self.branch}/contributions"
        self.guest_photo(picture(11), note="At the lake")
        self.say("identify", photo=face["photo_id"], box=face["box"], person=clara)
        self.say("story", person=clara, text="She sold honey.")
        self.say("story", photo=large, text="A windy day.")
        self.upload(f"{here}/recording", webm(b"A_OPUS"), self.cookie,
                    client_id="exchange-recording-1", person=clara)
        self.say("correction", person=clara, field="birth_date", seen="1910", value="1911. 5. 3.", reason="The register")
        self.say("correction", photo=large, field="date", value="Summer of 1950")
        self.say("relative", person=clara, relation="sibling", last_name="Sample", first_name="Berta",
                 birth_date="1912", note="Moved away early.")

        self.assertEqual(self.collect()["added"], 8)
        waiting = self.inbox()
        self.assertEqual(self.local("/api/hub/status")["waiting"], 8)
        self.assertEqual({c["kind"] for c in waiting}, {"photo", "identify", "story", "correction", "relative"})
        named = next(c for c in waiting if c["kind"] == "identify")
        self.assertEqual((named["face_id"] is not None, named["conflict"]), (True, False))
        fact = next(c for c in waiting if c["payload"].get("field") == "birth_date")
        self.assertEqual((fact["present_value"], fact["suggested_value"], fact["conflict"]),
                         ("1910", "1911-05-03", False))

        done = {c["id"]: self.accept(c, **({"title": "A story"} if c["kind"] == "story" else {})) for c in waiting}
        self.assertEqual({c["status"] for c in done.values()}, {"accepted"})
        after, files = self.counts(), self.files()
        for item in waiting:
            self.assertEqual(self.accept(item)["result"], done[item["id"]]["result"])
        self.assertEqual((self.counts(), self.files()), (after, files))
        self.assertEqual(self.local("/api/hub/status")["waiting"], 0)

        self.assertEqual(self.rows("SELECT birth_date, birth_year FROM persons WHERE id = ?", CLARA),
                         [("1911-05-03", 1911)])
        self.assertEqual(self.rows(
            "SELECT c.person_id, f.manually_assigned FROM faces f JOIN clusters c ON c.id = f.cluster_id WHERE f.id = ?",
            named["face_id"]), [(CLARA, 1)])
        photo = next(done[c["id"]] for c in waiting if c["kind"] == "photo")["result"]["image_id"]
        self.assertEqual(self.rows("SELECT scan_status, is_private FROM images WHERE id = ?", photo), [("pending", 0)])

        self.collect()
        self.assertEqual({self.on_hub(c) for c in waiting}, {("accepted", False)})

        # The new photo shows nobody yet, so nothing brings it along by itself.
        rules = {"include": [{"rule": "everyone"}, {"rule": "images", "ids": [LARGE, photo]}]}
        self.local(f"/api/share-profiles/{self.profile['id']}", {"rules": rules}, "PATCH")
        contents = self.review()
        changes = contents["hub"]["changes"]
        berta = self.rows("SELECT id FROM persons WHERE first_name = 'Berta'")[0][0]
        self.assertFalse(changes["same"])
        self.assertIn(berta, [i["id"] for i in changes["added"]["people"]])
        self.assertIn(CLARA, [i["id"] for i in changes["changed"]["people"]])
        self.assertIn(photo, [i["id"] for i in changes["added"]["photos"]])
        self.assertEqual([i for kind in changes["removed"].values() for i in kind], [])
        self.assertIsNone(self.send_package(contents["hub"]["digest"])["error"])

        seen = self.person_as_member(CLARA)
        self.assertEqual(seen["life"]["birth_date"], "1911-05-03")
        self.assertIn("She sold honey.", [n["content"] for n in seen["notes"]])
        self.assertIn("Berta", [s["first_name"] for s in seen["family"]["siblings"]])
        self.assertIn(large, [p["id"] for p in self.get(f"/photos?person={clara}").json()["items"]])
        self.assertEqual(self.get(f"/photos/{self.stable('images', photo)}").status, 200)
        sound = next(d for d in seen["documents"] if d["files"][0]["mime_type"] == "audio/webm")
        headers, data = self.raw(f"/documents/{sound['id']}/files/1")
        self.assertEqual((headers["Content-Type"], data), ("audio/webm", webm(b"A_OPUS")))
        self.assertEqual([n["content"] for n in self.person_as_member(berta)["notes"]], ["Moved away early."])


class Publishing(ExchangeCase):
    def test_only_the_reviewed_package_is_sent(self):
        digest = self.review()["hub"]["digest"]
        before = self.hub("/api/publisher/package", key=self.key).json()
        self.local("/api/persons/2", {"occupation": "Baker"}, "PATCH")
        self.assertEqual(self.send_package(digest)["error"]["code"], "changed")
        self.assertEqual(self.hub("/api/publisher/package", key=self.key).json(), before)
        self.refused(400, self.local, "/api/hub/publish", {"profile_id": self.profile["id"], "digest": ""})
        self.assertIsNone(self.send_package(self.review()["hub"]["digest"])["error"])
        self.assertTrue(self.review()["hub"]["changes"]["same"])
        # Nothing of the size of a package stays behind.
        self.assertEqual([p for p in (self.project / "hub-cache").iterdir() if p.is_dir()], [])

    def test_the_review_does_not_show_what_stays_home(self):
        contents = self.review()
        self.assertFalse({3, 7, 8, 10} & {p["id"] for p in contents["people"] if not p["is_placeholder"]})
        self.assertNotIn(sample.PRIVATE_PHOTO, {p["id"] for p in contents["photos"]})

    def test_what_cannot_be_packed_is_said(self):
        job = self.local("/api/hub/review", {"rules": {"include": [
            {"rule": "everyone"}, {"rule": "images", "ids": [UNREADABLE]}], "ask": None}, "options": {"living_policy": "include"}})
        left_out = self.finished("/api/hub/publish/status", job["job"])["result"]["hub"]["left_out"]
        self.assertIn(("images", UNREADABLE, "broken.jpg"), [(x["kind"], x["id"], x["label"]) for x in left_out])

    def test_the_key_never_comes_back(self):
        answers = [self.local("/api/hub/settings", {}, "PUT"), self.local("/api/hub/status")]
        self.assertTrue(all(a["configured"] and a["key_masked"] for a in answers))
        self.assertNotIn(self.key, json.dumps(answers))
        self.assertEqual(self.local("/api/hub/test", method="POST")["title"], "Oak branch")
        self.refused(502, self.local, "/api/hub/settings", {"url": "http://hub.example"}, "PUT")
        try:
            moved = self.local("/api/hub/settings", {"url": "https://other.example"}, "PUT")
            self.assertEqual((moved["has_key"], moved["configured"]), (False, False))
            self.refused(502, self.local, "/api/hub/test", method="POST")
        finally:
            self.local("/api/hub/settings", {"url": self.address, "key": self.key}, "PUT")

    def test_invitations(self):
        made = self.local("/api/hub/members", {"name": "Test Aunt"})
        self.assertTrue(made["link"].startswith(f"{self.address}/i/"))
        cookie = self.enter(made)
        self.assertEqual(self.hub("/api/member/branches", cookie=cookie).status, 200)
        listed = next(m for m in self.local("/api/hub/members") if m["id"] == made["id"])
        self.assertNotIn("link", listed)
        self.local(f"/api/hub/members/{made['id']}", method="DELETE", raw=True)
        self.assertEqual(self.hub("/api/member/branches", cookie=cookie).status, 401)

        soon = time.strftime("%Y-%m-%dT%H:%M:%S+00:00", time.gmtime(time.time() + 86400))
        event = self.local("/api/hub/events", {"name": "Reunion", "expires_at": soon})
        self.assertIn("/e/", event["link"])
        self.assertIn(event["id"], [e["id"] for e in self.local("/api/hub/events")])
        svg = self.local("/api/hub/qr", {"text": event["link"]}, raw=True)
        self.assertTrue(svg.startswith(b"<svg"))
        self.assertNotIn(event["link"].encode(), svg)
        self.local(f"/api/hub/events/{event['id']}", method="DELETE", raw=True)


class Inbox(ExchangeCase):
    def test_a_correction_that_conflicts(self):
        self.publish_all()
        jonas = self.stable("persons", JONAS)
        self.say("correction", person=jonas, field="occupation", value="Carpenter")
        self.local(f"/api/persons/{JONAS}", {"occupation": "Joiner"}, "PATCH")
        item = self.only(field="occupation")
        self.assertEqual((item["present_value"], item["conflict"]), ("Joiner", True))
        self.refused(409, self.accept, item)
        self.assertEqual(self.rows("SELECT occupation FROM persons WHERE id = ?", JONAS), [("Joiner",)])
        self.assertEqual(self.only(field="occupation")["status"], "new")
        # Agreed to replace something else than what is there by now.
        self.refused(409, self.accept, item, replaces="Smith")
        self.accept(item, replaces="Joiner", value="Master carpenter")
        self.assertEqual(self.rows("SELECT occupation FROM persons WHERE id = ?", JONAS), [("Master carpenter",)])

    def test_a_date_has_to_be_a_date(self):
        self.publish_all()
        self.say("correction", person=self.stable("persons", JONAS), field="death_date", value="around 2001")
        item = self.only(field="death_date")
        self.refused(422, self.accept, item)
        self.accept(item, value="2001")
        self.assertEqual(self.rows("SELECT death_date, death_year FROM persons WHERE id = ?", JONAS), [("2001", 2001)])

    def test_interrupted_between_saving_and_confirming(self):
        self.guest_photo(picture(21), filename="cut.jpg")
        item = self.only(kind="photo", author="Test Guest")
        self.assertEqual(self.on_hub(item), ("new", False))
        # Back to the moment after the file was saved: this side has it and says so, the hub was not told.
        saved = next((self.project / "hub-inbox").glob("*.jpg"))
        hub_id = self.rows("SELECT hub_id FROM hub_submissions WHERE id = ?", item["id"])[0][0]
        hub_copy = self.data / "submissions" / self.branch / f"{hub_id}.jpg"
        hub_copy.parent.mkdir(parents=True, exist_ok=True)
        hub_copy.write_bytes(saved.read_bytes())
        self.db("UPDATE submissions SET waiting_bytes = 100 WHERE id = ?", hub_id)
        self.change("UPDATE hub_submissions SET hub_has_file = 1 WHERE id = ?", item["id"])
        kept = saved.stat().st_mtime_ns
        self.assertEqual(self.collect()["added"], 0)
        self.assertEqual(self.on_hub(item), ("new", False))
        self.assertFalse(hub_copy.exists())
        self.assertEqual(saved.stat().st_mtime_ns, kept)    # not fetched again

        # The same, but only half of the file had reached the disk.
        hub_copy.write_bytes(saved.read_bytes())
        whole = saved.read_bytes()
        saved.write_bytes(whole[:50])
        self.db("UPDATE submissions SET waiting_bytes = 100 WHERE id = ?", hub_id)
        self.change("UPDATE hub_submissions SET hub_has_file = 1, file_saved = 0 WHERE id = ?", item["id"])
        self.collect()
        self.assertEqual(saved.read_bytes(), whole)
        self.assertEqual(self.on_hub(item), ("new", False))
        before = self.counts()
        self.accept(item)
        self.accept(item)
        self.assertEqual(self.counts()["images"], before["images"] + 1)

    def test_a_failed_acceptance_leaves_nothing(self):
        self.publish_all()
        # Leo has two parents already, which is found out after the new person was made.
        self.say("relative", person=self.stable("persons", 15), relation="parent", first_name="Third")
        item, before, files = self.only(first_name="Third"), self.counts(), self.files()
        self.refused(400, self.accept, item)
        self.assertEqual((self.counts(), self.files()), (before, files))
        self.assertEqual(self.only(first_name="Third")["status"], "new")
        # The person is in the tree already.
        self.accept(item, existing_person_id=14)
        self.assertEqual(self.counts(), before)

    def test_photos_that_are_known_damaged_or_alike(self):
        known = (self.project / "images" / "clara.jpg").read_bytes()
        broken = png_header(64, 48)    # a good header with nonsense behind it
        self.guest_photo(known, filename="known.jpg", author="A")
        self.guest_photo(broken, filename="broken.jpg", author="B")
        for shade in (32, 33):
            self.guest_photo(picture(shade), filename="same.jpg", author="C", note="The feast")
        self.collect()
        of = {}
        for item in self.inbox():
            of.setdefault(item["author"], []).append(item)
        self.assertEqual(of["A"][0]["known_image_id"], sample.CLARA)
        before = self.counts()
        self.assertEqual(self.accept(of["A"][0])["result"], {"image_id": sample.CLARA})
        self.assertEqual(self.counts(), before)
        for path in ("file", "accept"):
            self.refused(422, self.local, f"/api/hub/inbox/{of['B'][0]['id']}/{path}", {} if path == "accept" else None)
        first, second = (self.accept(i)["result"] for i in of["C"])
        self.assertEqual(first["document_id"], second["document_id"])
        self.assertNotEqual(first["image_id"], second["image_id"])
        self.assertEqual(self.counts()["documents"], before["documents"] + 1)

        # Rejected: the hub forgets the file, this side can still change its mind.
        self.local(f"/api/hub/inbox/{of['B'][0]['id']}/reject", method="POST")
        self.collect()
        self.assertEqual(self.on_hub(of["B"][0]), ("rejected", False))
        self.refused(409, self.accept, of["B"][0])
        self.local(f"/api/hub/inbox/{of['B'][0]['id']}/reopen", method="POST")
        self.collect()
        self.assertEqual(self.on_hub(of["B"][0]), ("new", False))
        self.local(f"/api/hub/inbox/{of['B'][0]['id']}/reject", method="POST")

    def test_a_photo_whose_file_was_lost_comes_back(self):
        """Accepting drops both other copies, so the one that was sent may be the last."""
        data = picture(61)
        self.guest_photo(data, filename="first.jpg", author="First")
        image = self.accept(self.only(author="First"))["result"]["image_id"]
        path = Path(self.rows("SELECT path FROM images WHERE id = ?", image)[0][0])
        path.unlink()
        self.change("UPDATE images SET missing_since = '2020-01-01 00:00:00' WHERE id = ?", image)
        self.guest = self.enter(self.event())       # one gathering takes the same photo once
        self.guest_photo(data, filename="again.jpg", author="Again")
        item = self.only(author="Again")
        self.assertIsNone(item["known_image_id"], "a row without its file is not a photo that is here")
        before = self.counts()
        self.assertEqual(self.accept(item)["result"], {"image_id": image})
        self.assertEqual(self.counts(), before)
        [(now, missing)] = self.rows("SELECT path, missing_since FROM images WHERE id = ?", image)
        self.assertEqual((Path(now).read_bytes(), missing), (data, None))

    def test_an_odd_answer_of_the_hub_does_not_stop_the_inbox(self):
        good = {"id": "0" * 8 + "-0000-4000-8000-" + "0" * 12, "kind": "story", "author": {"name": "Test"},
                "created_at": "2020-01-01T00:00:00+00:00", "payload": {"text": "Said", "box": [1, 2.5, 3, 4]}, "file": None}
        row = hub_sync._checked(good, self.branch)
        self.assertEqual(json.loads(row.payload_json), good["payload"])
        for change in ({"payload": {"person": {"id": 1}}}, {"payload": {"text": ["a"]}}, {"payload": {"box": [1, 2, 3]}},
                       {"kind": ["story"]}, {"created_at": 5}, {"file": "x"},
                       {"file": {"extension": ["jpg"], "sha256": "0" * 64}}):
            with self.subTest(change):
                self.assertIsNone(hub_sync._checked(good | change, self.branch))
        self.assertIsNone(hub_sync._checked("text", self.branch))

    def test_a_key_that_cannot_be_one_is_answered_with_words(self):
        self.addCleanup(self.local, "/api/hub/settings", {"url": self.address, "key": self.key}, "PUT")
        try:
            self.local("/api/hub/settings", {"url": self.address, "key": self.key + "ő"}, "PUT")
            self.refused(502, self.local, "/api/hub/test", method="POST")
        except urllib.error.HTTPError as error:     # said already when it is entered
            with error:
                self.assertEqual(error.code, 502)

    def test_a_face_that_has_another_name(self):
        self.publish_all()
        face = self.get("/unnamed-faces").json()["items"][0]
        self.say("identify", photo=face["photo_id"], box=face["box"], name="Dora Example")
        item = self.only(name="Dora Example")
        self.refused(422, self.accept, item)    # a typed name is not a person yet
        self.change("UPDATE faces SET cluster_id = 2 WHERE id = ?", item["face_id"])
        item = self.only(name="Dora Example")
        self.assertEqual((item["face_person_id"], item["conflict"]), (1, True))
        dora = {"last_name": "Example", "first_name": "Dora"}
        before = self.counts()
        self.refused(409, self.accept, item, new_person=dora)
        self.assertEqual(self.counts(), before)
        made = self.accept(item, new_person=dora, replaces="1")["result"]["person_id"]
        self.assertEqual(self.rows("SELECT c.person_id FROM faces f JOIN clusters c ON c.id = f.cluster_id "
                                   "WHERE f.id = ?", item["face_id"]), [(made,)])

    def test_text_from_outside_is_only_text(self):
        self.publish_all()
        self.say("story", person=self.stable("persons", JONAS),
                 text="![x](https://elsewhere.example/a.png) <img src=y> @[Somebody](#pid-3) 2 < 3")
        note = self.accept(self.only(kind="story"))["result"]["note_id"]
        text = self.rows("SELECT content FROM person_notes WHERE id = ?", note)[0][0]
        self.assertNotIn("](", text)
        self.assertNotIn("<img", text)
        self.assertIn("2 < 3", text)

    def test_exports_hold_nothing_of_the_exchange(self):
        self.publish_all()
        self.say("story", person=self.stable("persons", JONAS), text=f"{MARKER} not accepted yet")
        self.collect()
        for path in ("/api/projects/export", f"/api/share-profiles/{self.profile['id']}/export"):
            with self.subTest(path), zipfile.ZipFile(io.BytesIO(self.local(path, raw=True))) as zf:
                self.assertFalse([n for n in zf.namelist() if "hub" in n])
                copy = self.root / "exported.db"
                copy.write_bytes(zf.read(next(n for n in zf.namelist() if n.endswith(".db"))))
                self.assertNotIn(MARKER.encode(), copy.read_bytes())
                db = sqlite3.connect(copy)
                try:
                    tables = [r[0] for r in db.execute("SELECT name FROM sqlite_master WHERE name LIKE 'hub_%' "
                                                       "AND type = 'table'")]
                    self.assertEqual(sorted(tables), ["hub_links", "hub_publications", "hub_pulls", "hub_submissions"])
                    self.assertEqual([db.execute(f"SELECT COUNT(*) FROM {t}").fetchone()[0] for t in tables], [0] * 4)
                finally:
                    db.close()
        self.local(f"/api/hub/inbox/{self.only(kind='story')['id']}/reject", method="POST")


if __name__ == "__main__":
    unittest.main()
