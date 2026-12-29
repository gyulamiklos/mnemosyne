"""What a member uploads from a desktop app: who is recognised, what is asked, what goes into the
draft, and what a key can do. Point 2 of the spec's end-to-end check, with two real desktop apps,
is in `TwoApps`."""

import io
import json
import sqlite3
import sys
import time
import unittest
import zipfile
from datetime import date
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
sys.path.insert(0, str(Path(__file__).resolve().parent))

from PIL import Image as Pil

import other_family as other
import sample_family as sample
from sample_family import MARKER
from test_backend import Server
from test_hub_drafts import DraftCase, picture
from test_hub_live import CLARA, OTTO
from backend import hub_package, tree_compare as compare
from backend.hub_client import HubError
from hub import live, matching, package_format as fmt, uploads

EMIL, JONAS = 6, 13


class UploadCase(DraftCase):
    @classmethod
    def setUpClass(cls):
        super().setUpClass()
        cls.theirs = cls.root / "their-app"
        cls.theirs.mkdir()
        cls.their_db = other.build(cls.theirs, cls.stable("persons", CLARA)) / "photo_organizer.db"
        cls.address = f"http://127.0.0.1:{cls.hub.port}"

    def clean(self):
        self.db("DELETE FROM drafts WHERE tree_id IS NULL")
        super().clean()
        for cookie in (self.edda, self.ada):
            self.call("/api/upload", "DELETE", cookie=cookie)
        for table in ("uploads", "links", "app_keys"):
            self.db(f"DELETE FROM {table}")

    def app_key(self, cookie=None) -> str:
        return self.ok("/api/key", "POST", cookie=cookie, project=None)["key"]

    def package(self, name="theirs.zip", **more) -> Path:
        return hub_package.build(self.their_db, self.root / name, self.branch, "Other", self.root / "their-cache", **more).path

    def send(self, path=None, key=None) -> dict:
        return hub_package.send(path or self.package(), self.address, key or self.app_key())

    def upload(self, cookie=None) -> dict | None:
        return self.ok("/api/upload", cookie=cookie)

    def asked(self, cookie=None, open_only=True) -> dict[str, list[dict]]:
        out = {}
        for q in self.upload(cookie)["questions"]:
            if q["answer"] is None or not open_only:
                out.setdefault(q["kind"], []).append(q)
        return out

    def say(self, question, answer, cookie=None) -> dict:
        return self.ok("/api/upload/answer", "POST", {"question": question["id"], "answer": answer}, cookie, project=None)

    def take(self, submit=False, cookie=None, **more):
        return self.call("/api/upload/take", "POST", {"submit": submit, **more}, cookie, project=None)

    def settle(self, cookie=None, **said) -> list[str]:
        """Answers whatever is asked, as a careful sender would. The kinds that were asked, in order."""
        kinds = []
        while (now := self.upload(cookie))["open"]:
            q = next(q for q in now["questions"] if q["answer"] is None)
            first = q["theirs"] and q["theirs"].get("first_name")
            kinds.append(q["kind"])
            self.assertLess(len(kinds), 30)
            if q["kind"] == "same":
                answer = "same" if first == "Ottó" else "two"
            elif q["kind"] == "differs":
                answer = "here" if q["field"] == "first_name" else said.get("differs", "upload")
            elif q["kind"] == "loop":
                answer = next(o["relation"] for o in q["options"] if o["parent"]["first_name"] == "Paula")
            elif q["kind"] == "alone":
                answer = said.get("alone", "skip")
            else:
                answer = said.get("impossible", {"date": "1982-03-04"})
            self.say(q, answer, cookie)
        return kinds

    def change_theirs(self, sql, *args):
        def run(statement, *values):
            db = sqlite3.connect(self.their_db)
            db.execute(statement, values)
            db.commit()
            db.close()
        db = sqlite3.connect(self.their_db)
        before = list(db.iterdump())
        db.close()

        def back():
            db = sqlite3.connect(self.their_db)
            db.execute("PRAGMA writable_schema = 0")
            for (table,) in db.execute("SELECT name FROM sqlite_master WHERE type = 'table'").fetchall():
                db.execute(f'DROP TABLE "{table}"') if not table.startswith("sqlite_") else None
            db.commit()
            db.executescript("\n".join(before))
            db.close()
        self.addCleanup(back)
        run(sql, *args)

    def named(self, first, cookie=None, project=None) -> list[dict]:
        return [p for p in self.ok("/api/persons", cookie=cookie, project=project) if p["first_name"] == first]


class Matching(UploadCase):
    def test_what_is_known_and_what_is_asked(self):
        self.assertEqual(self.send(), {"open": self.upload()["open"]})
        now = self.upload()
        self.assertEqual((now["people"], now["photos"], now["certain"]), (8, 1, 1))
        asked = self.asked()
        self.assertEqual(sorted((q["theirs"]["first_name"], q["here"]["first_name"]) for q in asked["same"]),
                         [("Jónás", "Jonas"), ("Ottó", "Otto")])
        [born] = asked["differs"]
        self.assertEqual((born["here"]["first_name"], born["field"], born["values"]), ("Clara", "birth_date", {"here": "1910", "upload": "1911"}))
        [loop] = asked["loop"]
        self.assertEqual({(o["parent"]["first_name"], o["child"]["first_name"]) for o in loop["options"]}, {("Peter", "Paula"), ("Paula", "Peter")})
        self.assertIn("Nora", [q["theirs"]["first_name"] for q in asked["alone"]])
        [dead] = asked["impossible"]
        self.assertEqual((dead["theirs"]["first_name"], dead["field"], dead["theirs"]["facts"]["death_date"]), ("Victor", "death_date", "1932"))
        text = json.dumps(now)
        self.assertNotIn(MARKER, text)
        self.assertNotIn(str(self.data), text)

    def test_a_namesake_with_other_dates_stays_somebody_else(self):
        self.send()
        self.assertNotIn("Emil", json.dumps([q["theirs"] and q["theirs"]["first_name"] for q in self.upload()["questions"] if q["kind"] == "same"]))
        self.settle()
        self.assertEqual(self.take()[0], 200)
        self.assertEqual(sorted(p["birth_year"] for p in self.named("Emil")), [1882, 1912])

    def test_a_similar_name_is_two_people_unless_somebody_says_otherwise(self):
        self.send()
        self.settle()
        self.take()
        self.assertEqual((len(self.named("Otto")), len(self.named("Ottó"))), (1, 0), "said to be the same")
        self.assertEqual((len(self.named("Jonas")), len(self.named("Jónás"))), (1, 1), "said to be two")
        otto = self.named("Otto")[0]
        self.assertEqual((otto["id"], otto["occupation"]), (OTTO, "miller"), "an empty field is filled")

    def test_nothing_unsettled_gets_anywhere(self):
        self.send()
        before = self.upload()
        for submit in (False, True):
            status, answer = self.take(submit)
            self.assertEqual((status, len(answer["open"])), (409, before["open"]))
        self.assertIsNone(self.ok("/api/draft")["state"], "there is no draft yet")
        self.work(CLARA, "teacher")
        self.assertEqual(self.call("/api/draft/submit", "POST", {}), (409, {"detail": "There is an upload to settle first"}))
        self.settle()
        self.assertEqual(self.take(True)[0], 200)
        self.assertEqual(self.ok("/api/draft")["state"], "submitted")

    def test_an_answer_has_to_fit(self):
        self.send()
        asked = self.asked()
        same, born, alone, dead = asked["same"][0], asked["differs"][0], asked["alone"][0], asked["impossible"][0]
        placeholder = str(min(sample.PLACEHOLDERS))
        for question, wrong in ((same, "keep"), (same, {"date": "1900"}), (born, {"date": "1900"}), (alone, {"child": "nobody"}),
                                (alone, {"child": placeholder}), (alone, {"parent": str(CLARA)}), (dead, {"date": "1950-13"}),
                                (dead, {"date": "soon"}), (dead, {}), (alone, {"child": str(CLARA), "spouse": str(CLARA)})):
            status, answer = self.call("/api/upload/answer", "POST", {"question": question["id"], "answer": wrong}, project=None)
            self.assertEqual(status, 422, (question["kind"], wrong, answer))
        self.assertEqual(self.call("/api/upload/answer", "POST", {"question": "0", "answer": "two"}, project=None)[0], 409)
        # A date that does not help is asked about again, and an answer can be taken back.
        self.say(dead, {"date": "1949"})
        self.assertEqual(self.asked()["impossible"][0]["theirs"]["facts"]["death_date"], "1949")
        for answer in ("two", None):
            shown = self.say(same, answer)
            self.assertEqual(next(q for q in shown["questions"] if q["id"] == same["id"])["answer"], answer)

    def test_somebody_alone_is_connected_or_left_out(self):
        self.send()
        nora = next(q for q in self.asked()["alone"] if q["theirs"]["first_name"] == "Nora")
        shown = self.say(nora, {"child": str(CLARA)})
        said = next(q for q in shown["questions"] if q["id"] == nora["id"])["answer"]
        self.assertEqual(said["child"]["first_name"], "Clara")
        self.settle()
        self.take()
        [nora] = self.named("Nora")
        self.assertIn({"person_a_id": CLARA, "person_b_id": nora["id"], "type": "parent"},
                      [{k: r[k] for k in ("person_a_id", "person_b_id", "type")} for r in self.ok("/api/relations")])

    def test_the_draft_has_what_was_said(self):
        self.send()
        self.settle()
        status, done = self.take()
        self.assertEqual(status, 200)
        self.assertGreater(done["taken"], 8)
        self.assertIsNone(self.upload())
        clara = self.person(CLARA)
        self.assertEqual((clara["birth_year"], clara["occupation"], clara["death_year"]), (1911, "beekeeper", 1990))
        self.assertEqual(self.named("Victor")[0]["death_date"], "1982-03-04")
        self.assertEqual(self.named("Nora"), [], "left out")
        peter, paula = self.named("Peter")[0]["id"], self.named("Paula")[0]["id"]
        parents = {(r["person_a_id"], r["person_b_id"]) for r in self.ok("/api/relations") if r["type"] == "parent"}
        self.assertIn((peter, paula), parents)
        self.assertNotIn((paula, peter), parents)
        notes = self.ok(f"/api/persons/{CLARA}/notes")
        self.assertIn(f"(#pid-{peter})", next(n["content"] for n in notes if n["title"] == "Bees"))
        fair = next(e for e in self.ok("/api/events") if e["title"] == "Honey fair")
        self.assertEqual([p["person_id"] for p in fair["persons"]], [CLARA])
        photos = {i[0] for i in self.rows(self.tree()["id"], "SELECT id FROM images")}
        self.assertEqual(len(photos - {i[0] for i in self.rows(self.tree()["live"], "SELECT id FROM images")}), 1)
        self.assertNotIn("Victor", json.dumps(self.ok("/api/persons", cookie=self.cookie)), "live is as it was")
        self.assertEqual(self.changes_of_live(), [])

    def changes_of_live(self):
        """Nothing of what was there is gone from the draft."""
        now = self.tree()
        gone = []
        for table in ("persons", "relations", "images", "events", "documents", "sources", "person_notes"):
            there = {r[0] for r in self.rows(now["id"], f"SELECT stable_id FROM {table}")}
            gone += [r[0] for r in self.rows(now["live"], f"SELECT stable_id FROM {table}") if r[0] not in there]
        return gone


class Again(UploadCase):
    def test_the_same_tree_again_brings_nothing(self):
        key = self.app_key()
        self.send(key=key)
        self.settle(differs="here")
        self.take()
        self.work(OTTO, "retired miller")
        before = self.changes()
        self.assertEqual(self.send(key=key), {"open": 0}, "nothing is asked twice")
        self.assertEqual(self.upload()["taken"], 0)
        self.assertEqual(self.take()[1], {"taken": 0, "submitted": False})
        self.assertEqual(self.changes(), before)
        self.assertEqual(self.person(OTTO)["occupation"], "retired miller", "what was changed here since is not undone")

    def test_only_what_is_new_comes(self):
        key = self.app_key()
        self.send(key=key)
        self.settle()
        self.take()
        count = len(self.changes())
        self.change_theirs("UPDATE persons SET nickname = 'Bee', occupation = 'mayor' WHERE id = ?", other.CLARA)
        self.assertEqual(self.send(key=key), {"open": 0})
        self.assertEqual(self.take()[1]["taken"], 2)
        clara = self.person(CLARA)
        self.assertEqual((clara["nickname"], clara["occupation"]), ("Bee", "mayor"), "it was still as they had sent it")
        self.assertEqual(len(self.changes()), count + 1)

    def test_both_sides_changed_is_asked(self):
        key = self.app_key()
        self.send(key=key)
        self.settle()
        self.take()
        self.work(CLARA, "teacher")
        self.change_theirs("UPDATE persons SET occupation = 'mayor' WHERE id = ?", other.CLARA)
        self.send(key=key)
        [work] = self.asked()["differs"]
        self.assertEqual((work["field"], work["values"]), ("occupation", {"here": "teacher", "upload": "mayor"}))

    def test_an_upload_deletes_nothing(self):
        key = self.app_key()
        self.send(key=key)
        self.settle()
        self.take()
        self.change_theirs("DELETE FROM relations WHERE id = 1")
        before = self.changes()
        self.send(key=key)
        self.take()
        self.assertEqual(self.changes(), before)

    def test_a_draft_thrown_away_takes_its_memory_with_it(self):
        key = self.app_key()
        self.send(key=key)
        self.settle()
        self.take()
        self.ok("/api/draft", "DELETE")
        self.send(key=key)
        self.assertTrue(self.asked()["differs"], "the answer went with the draft")


    def test_what_was_rejected_can_be_proposed_again(self):
        key = self.app_key()
        self.send(key=key)
        self.settle()
        self.take(True)
        [proposal] = [i["id"] for i in self.ok("/api/review?state=waiting", cookie=self.ada)["items"]]
        seen = self.ok(f"/api/review/{proposal}", cookie=self.ada)
        self.ok(f"/api/review/{proposal}/decide", "POST", {"version": seen["version"], "rest": "refuse"}, self.ada, project=None)
        self.addCleanup(self.db, "DELETE FROM drafts WHERE state = 'rejected'")
        self.send(key=key)
        self.settle()       # what was answered before still counts
        self.take()
        clara, otto = self.person(CLARA), self.person(OTTO)
        self.assertEqual((clara["birth_date"], otto["occupation"]), ("1911", "miller"))


class Broken(UploadCase):
    def test_a_damaged_package_changes_nothing(self):
        key = self.app_key()
        self.send(key=key)
        self.work(CLARA, "teacher")
        said, trees, files, draft = self.upload(), self.trees(), self.files(), self.tree()
        whole = self.package().read_bytes()
        cases = {"cut": whole[:len(whole) // 2], "empty": b"", "no archive": b"x" * 5000}
        with zipfile.ZipFile(io.BytesIO(whole)) as zf:
            out = io.BytesIO()
            with zipfile.ZipFile(out, "w") as changed:
                for name in zf.namelist():
                    if not name.startswith("images/"):
                        changed.writestr(name, zf.read(name))
            cases["a photo missing"] = out.getvalue()
        elsewhere = hub_package.build(self.their_db, self.root / "wrong.zip", self.other_branch, "Other", self.root / "their-cache").path
        cases["for another branch"] = elsewhere.read_bytes()
        for name, content in cases.items():
            (self.root / "bad.zip").write_bytes(content)
            with self.subTest(name), self.assertRaises(HubError) as refused:
                self.send(self.root / "bad.zip", key)
            self.assertEqual(refused.exception.status, 422)
        self.assertEqual((self.upload(), self.trees(), self.files(), self.tree()), (said, trees, files, draft))
        self.assertEqual(self.person(CLARA)["occupation"], "teacher")

    def test_a_connection_that_breaks_off(self):
        import socket
        key, trees = self.app_key(), self.trees()
        whole = self.package().read_bytes()
        with socket.create_connection(("127.0.0.1", self.hub.port)) as line:
            line.sendall((f"PUT /api/app/package HTTP/1.1\r\nHost: x\r\nAuthorization: Bearer {key}\r\n"
                          f"Content-Length: {len(whole)}\r\n\r\n").encode() + whole[:2000])
        time.sleep(0.5)
        self.assertIsNone(self.upload())
        self.assertEqual(self.trees(), trees)
        incoming = self.data / "packages" / "incoming"
        self.assertEqual(list(incoming.iterdir()) if incoming.exists() else [], [])

    def test_a_private_record_is_refused(self):
        """An app that filters wrongly, or one that is not ours."""
        key = self.app_key()
        with mock.patch.object(hub_package.export_utils, "build_export_db", side_effect=self.unfiltered):
            path = self.package("private.zip")
        with self.assertRaises(HubError) as refused:
            self.send(path, key)
        self.assertEqual(refused.exception.status, 422)
        self.assertIsNone(self.upload())

    @staticmethod
    def unfiltered(source, dest, *_, **__):
        """A "?" with data, which only somebody private has."""
        import shutil
        shutil.copyfile(source, dest)
        db = sqlite3.connect(dest)
        db.execute("UPDATE persons SET is_placeholder = 1 WHERE is_private")
        photos = {r[0]: (r[1], r[2]) for r in db.execute("SELECT id, path, content_hash FROM images WHERE is_private = 0")}
        db.execute("DELETE FROM images WHERE is_private")
        db.commit()
        db.close()
        return photos

    def test_nothing_is_received_while_the_draft_is_in_review(self):
        self.work(CLARA, "teacher")
        self.ok("/api/draft/submit", "POST", {})
        with self.assertRaises(HubError) as refused:
            self.send()
        self.assertEqual(refused.exception.status, 409)

    def test_a_draft_from_before_becoming_an_administrator(self):
        """Nobody is reviewing it, so waiting would not help."""
        account_id, cookie = self.editor("Petra Promoted", "nine narrow boats")
        key = self.app_key(cookie)
        self.work(CLARA, "teacher", cookie)
        self.assertEqual(self.as_ada(f"/api/admin/members/{account_id}/role", {"role": "administrator"}, "PUT").status, 204)
        with self.assertRaises(HubError) as refused:
            self.send(key=key)
        self.assertEqual((refused.exception.status, uploads.OLD_DRAFT in str(refused.exception)), (409, True))
        # The page still shows it to them, and what they undo there no longer stands in the way.
        [change] = self.ok("/api/draft/told", cookie=cookie)["items"]
        self.ok(f"/api/draft/changes/{change['id']}", "DELETE", cookie=cookie)
        self.send(key=key)
        self.assertEqual(self.db("SELECT COUNT(*) FROM drafts WHERE account_id = ?", account_id), [(0,)])

    def test_a_new_administrator_submits_and_accepts_the_draft_they_had(self):
        account_id, cookie = self.editor("Paul Promoted", "nine narrow boats")
        self.work(CLARA, "lace maker", cookie)
        self.assertEqual(self.as_ada(f"/api/admin/members/{account_id}/role", {"role": "administrator"}, "PUT").status, 204)
        self.ok("/api/draft/submit", "POST", {}, cookie)
        [proposal] = [i["id"] for i in self.ok("/api/review?state=waiting", cookie=cookie)["items"]]
        seen = self.ok(f"/api/review/{proposal}", cookie=cookie)
        self.ok(f"/api/review/{proposal}/decide", "POST", {"version": seen["version"], "rest": "accept"}, cookie)
        self.assertEqual(self.ok("/api/draft", cookie=cookie)["state"], None)

    def test_somebody_who_is_removed_leaves_nothing_behind(self):
        trees = self.trees()
        account_id, cookie = self.editor("Rolf Removed", "nine narrow boats")
        self.work(CLARA, "teacher", cookie)
        self.send(key=self.app_key(cookie))
        self.assertGreater(len(self.trees()), len(trees))
        self.assertEqual(self.as_ada(f"/api/admin/members/{account_id}", method="DELETE").status, 204)
        self.assertEqual(self.trees(), trees)
        self.assertEqual(self.db("SELECT COUNT(*) FROM drafts WHERE account_id = ?", account_id), [(0,)])

    def test_what_somebody_had_submitted_waits_on_after_they_are_removed(self):
        account_id, cookie = self.editor("Sara Submitted", "nine narrow boats")
        self.work(CLARA, "teacher", cookie)
        self.ok("/api/draft/submit", "POST", {}, cookie)
        self.as_ada(f"/api/admin/members/{account_id}", method="DELETE")
        [proposal] = [i["id"] for i in self.ok("/api/review?state=waiting", cookie=self.ada)["items"]]
        seen = self.ok(f"/api/review/{proposal}", cookie=self.ada)
        said = {"version": seen["version"], "message": "Please look again"}
        self.assertEqual(self.call(f"/api/review/{proposal}/return", "POST", said, self.ada, project=None)[0], 409)
        self.ok(f"/api/review/{proposal}/decide", "POST", {"version": seen["version"], "rest": "refuse"}, self.ada, project=None)

    def test_a_restart_keeps_what_is_being_settled(self):
        self.send()
        said = self.upload()
        self.hub.stop()
        self.hub.start()
        self.assertEqual(self.upload(), said)


class Keys(UploadCase):
    def test_it_opens_its_own_three_doors_and_no_other(self):
        from hub import roles
        key = self.app_key()
        self.assertEqual(self.hub("/api/app/branch", key=key).json()["personal"], True)
        for (method, path), may in sorted(roles.TABLE.items()):
            if roles.ANYBODY in may or path.startswith("/api/app/"):
                continue
            path = path.replace(":int", "").replace("{", "").replace("}", "")
            self.assertIn(self.hub(path, {} if method != "GET" else None, method, key=key).status, (401, 403, 404, 422), path)
        for other_key in (self.key, "nonsense"):
            self.assertEqual(self.hub("/api/app/branch", key=other_key, address=self.elsewhere()).status, 401)

    def test_a_new_one_ends_the_old_and_so_does_a_removed_account(self):
        def status(key):
            return self.hub("/api/app/branch", key=key, address=self.elsewhere()).status
        old = self.app_key()
        new = self.app_key()
        self.assertEqual((status(old), status(new)), (401, 200))
        self.assertIsNotNone(self.ok("/api/key")["used_at"])
        self.assertNotIn(new, json.dumps(self.ok("/api/key")))
        self.assertEqual(self.db("SELECT COUNT(*) FROM app_keys WHERE token_hash = ?", new), [(0,)])
        self.ok("/api/key", "DELETE", project=None)
        self.assertEqual(status(new), 401)
        gone, cookie = self.editor("Greta Gone", "twelve old lanterns")
        key = self.app_key(cookie)
        self.assertEqual(status(key), 200)
        self.assertEqual(self.as_ada(f"/api/admin/members/{gone}", method="DELETE").status, 204)
        self.assertEqual(status(key), 401)

    def test_a_new_password_ends_it(self):
        _, cookie = self.editor("Pia Password", "twelve old lanterns")
        key = self.app_key(cookie)
        self.ok("/api/session/password", "PUT", {"current": "twelve old lanterns", "new": "thirteen new lanterns"}, cookie, project=None)
        self.assertEqual(self.hub("/api/app/branch", key=key).status, 401)

    def test_an_upload_belongs_to_its_sender_alone(self):
        self.send()
        tree_id = self.upload()["questions"][0]["theirs"]["project"]
        self.assertTrue(self.ok("/api/persons", project=tree_id))
        self.assertIsNone(self.upload(self.emma))
        for cookie in (self.emma, self.ada, self.cookie):
            self.assertEqual(self.call("/api/persons", cookie=cookie, project=tree_id)[0], 404)
        self.assertEqual(self.call(f"/api/persons/{other.CLARA}", "PATCH", {"nickname": "x"}, project=tree_id)[0], 409)

    def test_an_administrators_goes_live_and_back(self):
        before = self.db("SELECT tree_id FROM live_tree")[0][0]
        people = self.rows(before, "SELECT * FROM persons")
        self.send(key=self.app_key(self.ada))
        self.assertTrue(self.upload(self.ada)["at_once"])
        self.settle(self.ada)
        self.assertEqual(self.take(cookie=self.ada)[0], 200)
        self.assertEqual(len(self.named("Paula", self.cookie)), 1)
        entry = self.ok("/api/history", cookie=self.ada)["items"][0]
        self.assertEqual(entry["proposed_by"], ["Ada Admin"])
        now = self.db("SELECT tree_id FROM live_tree")[0][0]
        self.ok(f"/api/history/{entry['id']}/back", "POST", {"live": now}, self.ada, project=None)
        self.assertEqual(self.rows(self.db("SELECT tree_id FROM live_tree")[0][0], "SELECT * FROM persons"), people)

    def test_live_comes_as_a_package(self):
        self.work(CLARA, "secret of the draft")
        self.ok(f"/api/persons/{OTTO}", "PATCH", {"nickname": "Live"}, self.ada)
        self.addCleanup(self.ok, f"/api/persons/{OTTO}", "PATCH", {"nickname": None}, self.ada)
        from backend.hub_client import open_request
        with open_request(self.address, self.app_key(), "/api/app/package") as answer:
            (self.root / "live.zip").write_bytes(answer.read())
        manifest = fmt.unpack(self.root / "live.zip", self.root / "unpacked", self.branch, 2**30, lambda size: None)
        self.assertEqual(manifest["title"], "Oak family")
        db = sqlite3.connect(self.root / "unpacked" / fmt.DATABASE)
        self.addCleanup(db.close)
        self.assertEqual(db.execute("SELECT nickname FROM persons WHERE id = ?", (OTTO,)).fetchone(), ("Live",))
        self.assertNotIn("secret of the draft", "".join(db.iterdump()))
        with zipfile.ZipFile(self.built.path) as zf:
            sent = {n for n in zf.namelist() if n.startswith(("images/", "documents/"))}
        self.assertEqual({p.relative_to(self.root / "unpacked").as_posix() for p in (self.root / "unpacked").rglob("*")
                          if p.is_file() and p.parent.name in ("images", "documents")}, sent)
        incoming = self.data / "packages" / "incoming"
        self.assertEqual(list(incoming.iterdir()) if incoming.exists() else [], [])


def tree(**people) -> compare.Tree:
    """Only persons and relations: `parent=[(a, b)]`."""
    relations = people.pop("parent", ())
    out = compare.Tree(*({k: {} for k in compare.KINDS} for _ in range(3)))
    for i, (name, said) in enumerate(people.items(), 1):
        record = {f.name: None for f in compare.TABLES["persons"].fields} | {"is_placeholder": False} | said
        out.records["persons"][name], out.numbers["persons"][name], out.rows["persons"][name] = record, i, {"id": i}
    for i, (a, b) in enumerate(relations, 1):
        name = f"{a}-{b}"
        out.records["relations"][name] = {f.name: None for f in compare.TABLES["relations"].fields} | {
            "type": "parent", "person_a": a, "person_b": b}
        out.numbers["relations"][name], out.rows["relations"][name] = i, {"id": i}
    return out


def who(first, last="Sample", birth=None, death=None, **more):
    return {"first_name": first, "last_name": last, "birth_date": birth, "death_date": death, **more}


class Rules(unittest.TestCase):
    """The matching by itself."""

    def plan(self, here, upload, links={}, answers={}):
        return matching.settle(here, upload, links, {}, answers, date(2026, 12, 24))

    def kinds(self, plan):
        return [q.kind for q in plan.open]

    def test_two_of_one_name(self):
        here = tree(old=who("Anna", birth="1900-05-01"))
        for birth, asked in (("1900-05-01", True), ("1903", True), (None, True), ("1906", False), ("1931", False)):
            plan = self.plan(here, tree(new=who("Anna", birth=birth)))
            self.assertEqual("same" in self.kinds(plan), asked, birth)
            self.assertEqual(plan.people, {}, "never decided here")
            self.assertEqual(len(plan.tree.records["persons"]), 2)
        self.assertNotIn("same", self.kinds(self.plan(tree(old=who("Anna", sex="F")), tree(new=who("Anna", sex="M")))))
        self.assertIn("same", self.kinds(self.plan(tree(old=who("Ágnes", "Mintafi")), tree(new=who("Agnes", "Mintafy")))))

    def test_a_confirmed_link_is_certain(self):
        here, sent = tree(old=who("Anna", birth="1900")), tree(new=who("Anne", "Otherwise", birth="1950"))
        plan = self.plan(here, sent, {"new": "old"})
        self.assertEqual((plan.certain, plan.people), (1, {"new": "old"}))
        self.assertEqual(self.plan(here, sent, {"new": "gone"}).certain, 0)

    def test_the_second_candidate_follows_the_first(self):
        here = tree(a=who("Anna", birth="1900"), b=who("Anna", birth="1902"))
        sent = tree(new=who("Anna", birth="1901"))
        first = self.plan(here, sent).open[0]
        second = self.plan(here, sent, answers={first.id: "two"}).open[0]
        self.assertEqual({first.here, second.here}, {"a", "b"})

    def test_a_circle_through_the_tree(self):
        here = tree(a=who("A"), b=who("B"), c=who("C"), parent=[("a", "b"), ("b", "c")])
        sent = tree(a=who("A"), c=who("C"), parent=[("c", "a")])
        [loop] = self.plan(here, sent).open
        self.assertEqual([o["relation"] for o in loop.options], ["c-a"], "only their own can be wrong")
        self.assertNotIn("c-a", self.plan(here, sent, answers={loop.id: "c-a"}).tree.records["relations"])

    def test_a_third_parent(self):
        here = tree(a=who("A"), b=who("B"), kid=who("Kid"), parent=[("a", "kid"), ("b", "kid")])
        [crowd] = self.plan(here, tree(kid=who("Kid"), z=who("Zoe", "Other"), parent=[("z", "kid")])).open
        self.assertEqual((crowd.kind, crowd.person), ("parents", "kid"))

    def test_two_who_were_alone_are_given_the_same_child(self):
        here = tree(a=who("A"), kid=who("Kid"), parent=[("a", "kid")])
        sent = tree(x=who("Xaver", "Other"), z=who("Zoe", "Different"))
        answers = {q.id: {"parent": "kid"} for q in self.plan(here, sent).open}
        self.assertEqual(len(answers), 2)
        [crowd] = self.plan(here, sent, answers=answers).open
        self.assertEqual((crowd.kind, crowd.person, len(crowd.options)), ("parents", "kid", 2), "taking it would be refused")
        answers[crowd.id] = crowd.options[0]["relation"]
        self.assertEqual(self.plan(here, sent, answers=answers).open, [])

    def test_dates_that_cannot_be(self):
        here = tree(mum=who("Mum", birth="1900", death="1950"))
        for kid, f in ((who("Kid", birth="1890"), "birth_date"), (who("Kid", birth="1960"), "birth_date"),
                       (who("Kid", birth="1930", death="1929-12"), "death_date"), (who("Kid", birth="2030"), "birth_date")):
            open_ = self.plan(here, tree(mum=who("Mum"), kid=kid, parent=[("mum", "kid")])).open
            self.assertEqual([(q.kind, q.person, q.field) for q in open_][:1], [("impossible", "kid", f)], kid)
        fine = tree(mum=who("Mum"), kid=who("Kid", birth="1930-05", death="1930"), parent=[("mum", "kid")])
        self.assertEqual(self.plan(here, fine).open, [])

    def test_what_was_wrong_here_before_is_not_theirs(self):
        here = tree(a=who("A", birth="1950", death="1900"), b=who("B", birth="1940"), parent=[("a", "b")])
        self.assertEqual(self.plan(here, tree(a=who("A", occupation="baker"))).open, [])

    def test_nothing_goes_missing(self):
        here = tree(a=who("A", occupation="baker"), b=who("B"), parent=[("a", "b")])
        plan = self.plan(here, tree(a=who("A")))
        self.assertEqual(plan.tree.records, here.records)


    def faces(self, here: tuple, upload: tuple, **answers):
        """`{person: box}` on a photo both have, and the plan with it."""
        both = []
        for people, faces in (here, upload):
            out = tree(**people)
            out.records["images"]["photo"] = {f.name: None for f in compare.TABLES["images"].fields}
            out.rows["images"]["photo"], out.numbers["images"]["photo"] = {"id": 1, "content_hash": "same"}, 1
            for i, (person, box) in enumerate(faces, 1):
                name = f"photo/{box}"
                out.records["faces"][name] = {f.name: None for f in compare.TABLES["faces"].fields} | {
                    "image": "photo", "person": person, "bbox_json": box}
                out.rows["faces"][name], out.numbers["faces"][name] = {"id": i}, i
            both.append(out)
        return matching.settle(*both, {}, {}, answers, date(2026, 1, 1))

    def test_a_face_is_its_own_and_not_its_neighbours(self):
        people = {"a": who("Ada"), "b": who("Bela")}
        left, right, moved = "[10, 10, 50, 50]", "[14, 10, 54, 50]", "[9, 10, 49, 50]"
        same = (people, [("a", left), ("b", right)])
        self.assertEqual(self.faces(same, (people, [("b", right), ("a", left)])).questions, [])
        near = self.faces(same, (people, [("b", right), ("a", moved)]))
        self.assertEqual((near.questions, len(near.tree.records["faces"])), ([], 2))

    def test_who_is_on_a_photo_waits_for_who_they_are(self):
        here, upload = {"a": who("Ada", birth="1900")}, {"x": who("Ada", birth="1900")}
        box = "[10, 10, 50, 50]"
        plan = self.faces((here, [("a", box)]), (upload, [("x", box)]))
        self.assertEqual([q.kind for q in plan.questions], ["same"])
        [question] = plan.questions
        plan = self.faces((here, [("a", box)]), (upload, [("x", box)]), **{question.id: "same"})
        self.assertEqual(plan.open, [])
        plan = self.faces((here, [("a", box)]), (upload, [("x", box)]), **{question.id: "two"})
        self.assertIn(("differs", "person"), [(q.kind, q.field) for q in plan.open])


class LargerHere(UploadCase):
    """A photo added on the hub is there in full size; an app has it, and sends it, no larger than a package allows."""

    def test_the_boxes_are_placed_on_the_photo_of_the_hub(self):
        number = self.ok("/api/uploads/photo", "POST", cookie=self.ada, raw=picture(size=(4000, 3000)), about={"filename": "x.jpg"})["id"]
        [(photo,)] = self.rows(self.db("SELECT tree_id FROM live_tree")[0][0], f"SELECT stable_id FROM images WHERE id = {number}")
        small = self.root / "from-the-hub.jpg"
        Pil.new("RGB", (2560, 1920), (90, 90, 120)).save(small)
        self.change_theirs("INSERT INTO images (id, stable_id, path, mtime, scan_status, is_private) VALUES (50, ?, ?, 1.0, 'done', 0)",
                           photo, str(small))
        for box in ("[1000, 500, 1200, 800]", "[2000.4, 1000, 2560, 1920]"):
            self.change_theirs("INSERT INTO faces (image_id, bbox_json, embedding, det_score, cluster_id, manually_assigned, dismissed) "
                               "VALUES (50, ?, x'00', 0.9, 1, 1, 0)", box)

        def boxes():
            return self.rows(self.tree()["id"], f"SELECT bbox_json FROM faces WHERE image_id = {number} ORDER BY id")
        placed = [("[1562, 781, 1875, 1250]",), ("[3125, 1562, 4000, 3000]",)]
        self.send()
        self.settle()
        self.assertEqual(self.take()[0], 200)
        self.assertEqual(boxes(), placed)
        self.send()
        self.settle()
        self.assertEqual(self.upload()["taken"], 0, "sent once more, they are the same faces")


class TwoApps(UploadCase):
    """Point 2 with real programs: A's app has filled the hub, B's sends its own tree. The clicks of B
    are in scripts/browser/hub_upload.mjs."""

    def test_point_2(self):
        with Server(self.theirs) as local:
            def finished(job):
                deadline = time.monotonic() + 60
                while (state := local("/api/hub/publish/status"))["running"]:
                    self.assertLess(time.monotonic(), deadline)
                    time.sleep(0.05)
                self.assertEqual((state["id"], state["error"]), (job, None))
                return state["result"]
            local("/api/hub/settings", {"url": self.address, "key": self.app_key()}, "PUT")
            self.assertTrue(local("/api/hub/status")["personal"])
            self.assertEqual(local("/api/hub/test", method="POST"), {"title": "Oak family"})
            rules, options = {"include": [{"rule": "everyone"}], "ask": None}, {"living_policy": "include"}
            profile = local("/api/share-profiles", {"name": "Cousins", "rules": rules, "options": options})
            seen = finished(local("/api/hub/review", {"rules": rules, "options": options})["job"])["hub"]
            self.assertEqual((seen["first"], seen["personal"]), (False, True))
            sent = finished(local("/api/hub/publish", {"profile_id": profile["id"], "digest": seen["digest"]})["job"])
            self.assertEqual(sent["open"], self.upload()["open"])
        self.assertNotIn(MARKER, json.dumps(self.upload()))
        kinds = self.settle()
        self.assertEqual(set(kinds), {"same", "differs", "loop", "alone", "impossible"})
        self.assertEqual(self.take(True, message="From my own tree")[1]["submitted"], True)
        [proposal] = [i for i in self.ok("/api/review", cookie=self.ada)["items"] if i["what"] == "proposal"]
        self.assertEqual((proposal["author"]["name"], proposal["message"]), ("Edda Editor", "From my own tree"))
        seen = self.ok(f"/api/review/{proposal['id']}", cookie=self.ada)
        self.assertEqual([i for i in seen["items"] if i["conflict"] or i["action"] == "deleted"], [])
        new = {i["after"]["first_name"] for i in seen["items"] if (i["kind"], i["action"]) == ("persons", "new")}
        self.assertEqual(new, {"Emil", "Jónás", "Victor", "Peter", "Paula"})


if __name__ == "__main__":
    unittest.main()
