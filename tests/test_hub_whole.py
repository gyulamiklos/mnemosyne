"""The end-to-end check of docs/specs/2026-12-24-shared-hub.md, points 1 to 8, as one story: a real hub
and two real desktop apps, and at the end everything the hub answers, stores and logs is searched for
what had to stay at home. Point 9, the phone, is `scripts/browser/hub_whole.mjs`: it plays this first and then
opens the hub it leaves behind (`HUB_WHOLE_KEEP`).

A is the administrator with an app, B an editor with an app, C an editor with a browser only."""

import contextlib
import io
import itertools
import json
import os
import re
import shutil
import socketserver
import sqlite3
import sys
import threading
import time
import unittest
import zipfile
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
sys.path.insert(0, str(Path(__file__).resolve().parent))

import other_family as other
import sample_family as sample
from sample_family import MARKER
from test_backend import Server
from test_hub_attack import Attacker
from test_hub_contributions import picture as plain_picture
from test_hub_drafts import picture
from test_hub_live import CLARA, OTTO
from test_hub_review import ReviewCase
from test_hub_take_home import Between, HomeCase
from test_hub_upload import UploadCase
from hub import live, roles

A, B, C = "Ada Admin", "Edda Editor", "Emma Second"
EVERYBODY = {"rules": {"include": [{"rule": "everyone"}], "ask": None}, "options": {"living_policy": "include"}}
AT_HOME = {"persons": sample.PRIVATE_PERSONS, "relations": (16, 17), "documents": (2, 3), "events": (2, 3), "person_notes": (2, 3),
           "sources": (2, 3), "images": (sample.ONLY_PRIVATE, sample.PRIVATE_PHOTO, sample.ITS_DUPLICATE, sample.PRIVATE_COPY)}
NUMBERS = range(1, 31)


class Whole(Attacker, UploadCase, ReviewCase):
    job, compare, take_home, find = HomeCase.job, HomeCase.look, HomeCase.settle, HomeCase.find
    here, private_rows, nothing_private_was_said = HomeCase.here, HomeCase.private_rows, HomeCase.nothing_private_was_said

    @classmethod
    def setUpClass(cls):
        super().setUpClass()
        cls.their_db = cls.source       # A's from here on; that of B is in `theirs`

    def fill(self, *_):
        """Point 1 begins here: the app of A fills the empty hub, through its own endpoints."""
        cls = type(self)
        Between.to, Between.said = f"http://127.0.0.1:{self.hub.port}", []
        between = socketserver.ThreadingTCPServer(("127.0.0.1", 0), Between)
        between.daemon_threads = True
        threading.Thread(target=between.serve_forever, daemon=True).start()
        cls.addClassCleanup(between.server_close)
        cls.addClassCleanup(between.shutdown)
        cls.between = f"http://127.0.0.1:{between.server_address[1]}"
        server = Server(cls.app)
        cls.app_call = staticmethod(server.__enter__())
        cls.addClassCleanup(server.__exit__)
        self.app_call("/api/hub/settings", {"url": cls.between, "key": self.key}, "PUT")
        return self.publish_from(self.app_call, first=True)

    def setUp(self):
        self.held = [MARKER, other.stable("person", other.PRIVATE), str(self.app), str(self.theirs),
                     *(self.stable(table, i) for table, ids in AT_HOME.items() for i in ids),
                     *(h for (h,) in self.here("SELECT content_hash FROM images WHERE id IN (2, 3, 4, 7)"))]
        self.assertTrue(all(len(h) >= len(MARKER) for h in self.held))

    def publish_from(self, app, first=False) -> dict:
        def finished(job):
            deadline = time.monotonic() + 60
            while (state := app("/api/hub/publish/status"))["running"]:
                self.assertLess(time.monotonic(), deadline)
                time.sleep(0.05)
            self.assertEqual((state["id"], state["error"]), (job, None))
            return state["result"]
        profile = app("/api/share-profiles", {"name": "Family", **EVERYBODY})
        seen = finished(app("/api/hub/review", EVERYBODY)["job"])["hub"]
        self.assertEqual(seen["first"], first)
        return finished(app("/api/hub/publish", {"profile_id": profile["id"], "digest": seen["digest"], "first": first})["job"])

    def proposal(self, author) -> dict:
        [found] = [i for i in self.waiting() if i["what"] == "proposal" and i["author"]["name"] == author]
        return ReviewCase.look(self, found["id"]) | {"id": found["id"]}

    # --- the search ----------------------------------------------------------------------

    def search(self):
        """Every read of the hub as everybody who may, with every number and id there is."""
        key = {"Authorization": f"Bearer {self.app_key(self.ada)}"}
        callers = {roles.ADMIN: (self.ada, {}), roles.EDITOR: (self.edda, {}), "another editor": (self.emma, {}),
                   roles.VIEWER: (self.vera, {}), roles.GUEST: (self.gus, {}), "nobody": ("", {}),
                   roles.PUBLISHER: ("", {"Authorization": f"Bearer {self.key}"}), roles.APP: ("", key)}
        ids = {"proposal_id": [r[0] for r in self.db("SELECT id FROM drafts")], "entry_id": [r[0] for r in self.db("SELECT id FROM history")],
               "contribution_id": [r[0] for r in self.db("SELECT id FROM submissions")], "branch_id": [self.branch]}
        asked = []
        for (method, template), may in sorted(roles.TABLE.items()):
            if method != "GET":
                continue
            names = re.findall(r"{(\w+)(:int)?}", template)
            chosen = [list(NUMBERS) if number and i == 0 else [1, 2, 3] if number else ids.get(name) or ["nothing"]
                      for i, (name, number) in enumerate(names)]
            plain = re.sub(r"{[\w:]+}", "{}", template)
            for caller, (cookie, headers) in callers.items():
                allowed = caller in may or caller == "another editor" and roles.EDITOR in may
                every = itertools.product(*chosen) if allowed else [tuple(c[0] for c in chosen)]
                asked += [(caller, plain.format(*c), cookie, headers) for c in every]

        def look(one):
            caller, path, cookie, headers = one
            attacker = type(self)("test_points_1_to_8")        # `raw` keeps the headers of its answer
            status, body = attacker.raw("GET", path, None, cookie, headers | {"X-Forwarded-For": self.elsewhere()})
            if body.startswith(b"PK\3\4"):
                with zipfile.ZipFile(io.BytesIO(body)) as zf:
                    body = b"".join(n.encode() + zf.read(n) for n in zf.namelist())
            return caller, path, status, str(attacker.headers).encode() + body
        opened = dict.fromkeys(callers, 0)
        with ThreadPoolExecutor(6) as pool:
            for caller, path, status, content in pool.map(look, asked):
                self.assertLess(status, 500, (caller, path))
                opened[caller] += status == 200 and path.startswith("/api/")
                self.holds_none(f"{path} for {caller}", content)
        self.assertEqual((opened["nobody"], opened[roles.GUEST]), (0, 1), "a guest reads the name of the gathering")
        for reader in (roles.ADMIN, roles.EDITOR, roles.VIEWER):
            self.assertGreater(opened[reader], 150)
        self.assertEqual(opened[roles.APP], 2)
        for file in self.data.rglob("*"):
            if file.is_file():
                self.holds_none(file.relative_to(self.data), str(file.relative_to(self.data)).encode() + file.read_bytes())
        log = self.hub.log_path.read_text()
        self.assertNotIn("Traceback", log)
        self.holds_none("the log", log.encode())
        for name in ("Clara", "Emil", "beekeeper", *self.tokens):
            self.assertNotIn(name, log)

    def holds_none(self, where, content: bytes):
        for needle in self.held:
            if needle.encode() in content:
                self.fail(f"{needle!r} is in {where}")

    # --- the story -----------------------------------------------------------------------

    def test_points_1_to_8(self):
        links = {"viewer": self.invite("Vera Viewer", "viewer", person_id=CLARA), "guest": self.event()}
        self.vera, self.gus = (self.enter(link) for link in links.values())
        self.tokens = [self.key, *(link["path"].split("/")[-1] for link in links.values()),
                       *(c.split("=", 1)[1] for c in (self.ada, self.edda, self.emma, self.vera, self.gus))]
        with self.subTest("1: A's upload is there, and nothing held back is"):
            self.assertIn("Clara", [p["first_name"] for p in self.ok("/api/persons", cookie=self.vera)])
            self.search()
        with self.subTest("2: B sends an overlapping tree and settles it"):
            self.point_2()
        self.point_3()
        self.point_4_and_5()
        self.point_6()
        self.point_7()
        self.point_8()
        self.search()
        self.nothing_private_was_said()
        if keep := os.environ.get("HUB_WHOLE_KEEP"):
            self.hub.stop()
            shutil.copytree(self.data, Path(keep) / "data")
            (Path(keep) / "who.json").write_text(json.dumps({
                "editor": C, "password": "eleven loud kettles", "viewerLink": links["viewer"]["path"], "guestLink": links["guest"]["path"]}), encoding="utf-8")
            self.hub.start()

    def point_2(self):
        with Server(self.theirs) as local:
            local("/api/hub/settings", {"url": f"http://127.0.0.1:{self.hub.port}", "key": self.app_key(self.edda)}, "PUT")
            self.publish_from(local)
        asked = self.asked()
        self.assertEqual(self.upload()["certain"], 1, "Clara, who has the same id")
        self.assertIn("Ottó", [q["theirs"]["first_name"] for q in asked["same"]], "a similar name is only a question")
        self.assertEqual(self.take(True)[0], 409, "nothing goes on while something is open")
        self.assertEqual(set(UploadCase.settle(self)), {"same", "differs", "loop", "alone", "impossible"})
        self.assertTrue(self.take(True, message="From my own tree")[1]["submitted"])
        self.assertEqual(self.named("Paula", self.vera), [], "not live before the review")

    def point_3(self):
        """In the browser only."""
        self.work(CLARA, "beekeeper", self.emma)
        self.ok(f"/api/persons/{OTTO}", "PATCH", {"nickname": "Otti"}, self.emma)
        photo = self.ok("/api/uploads/photo", "POST", raw=picture(5), about={"filename": "bees.jpg"}, cookie=self.emma)["id"]
        event = self.ok("/api/events", "POST", {"title": "First honey", "date": "1931-07-02", "person_id": CLARA}, self.emma)["id"]
        self.ok(f"/api/events/{event}/images", "POST", {"image_id": photo}, self.emma)
        self.ok("/api/draft/submit", "POST", {"message": "About Clara"}, self.emma)
        self.assertNotIn("First honey", [e["title"] for e in self.ok("/api/events", cookie=self.vera)])

    def point_4_and_5(self):
        of_b = self.proposal(B)
        emil = next(i for i in of_b["items"] if (i["kind"], i["action"]) == ("persons", "new") and i["after"]["first_name"] == "Emil")
        hangs = [i["id"] for i in of_b["items"] if emil["id"] in i.get("needs", ())]
        status, answer = self.decide(of_b["id"], of_b, rest="accept", choices={i: "refuse" for i in (emil["id"], *hangs)})
        self.assertEqual((status, answer), (200, {"state": "partly accepted"}))
        self.assertEqual((len(self.named("Paula", self.vera)), len(self.named("Emil", self.vera))), (1, 1), "the Emil of B was refused")

        of_c = self.proposal(C)
        self.assertEqual(self.call(f"/api/review/{of_c['id']}/return", "POST", {"version": of_c["version"], "message": "Since when?"},
                                   self.ada)[0], 200)
        self.assertEqual(self.ok("/api/draft", cookie=self.emma)["answer"], "Since when?")
        self.work(CLARA, "beekeeper since 1930", self.emma)
        self.work(CLARA, "teacher", self.ada)       # 5: the same field, meanwhile
        self.before_c = self.dump()
        self.ok("/api/draft/submit", "POST", {"message": None}, self.emma)
        again = self.proposal(C)
        work = self.one(again, "persons", field="occupation")
        self.assertEqual((work["conflict"], work["live"], work["after"]), (True, "teacher", "beekeeper since 1930"))
        self.assertEqual(self.decide(again["id"], again, rest="accept")[0], 409, "a conflict is never decided silently")
        self.assertEqual(self.decide(again["id"], again, rest="accept", choices={work["id"]: "draft"})[1], {"state": "accepted"})
        self.assertEqual(self.person(CLARA, self.vera)["occupation"], "beekeeper since 1930")
        self.of_c = self.entries()[0]
        self.assertEqual(self.of_c["proposed_by"], [C])

    def point_6(self):
        self.app_call("/api/hub/settings", {"url": self.between, "key": self.app_key(self.ada)}, "PUT")
        private = self.private_rows()
        self.assertTrue(any(private.values()))
        seen = self.compare()
        self.assertNotIn(MARKER, json.dumps(seen))
        [clara] = self.find(seen, "persons", "changed", self.stable("persons", CLARA))
        [otto] = self.find(seen, "persons", "changed", self.stable("persons", OTTO))
        self.assertIn("nickname", [c["field"] for c in otto["changes"]])
        self.take_home(seen, take={k: [r["id"] for r in self.find(seen, k, "new")] for k in ("events", "images")},
                       fields={"persons": {clara["id"]: ["occupation"], otto["id"]: []}})
        self.assertEqual(self.here("SELECT occupation FROM persons WHERE id = ?", CLARA), [("beekeeper since 1930",)])
        self.assertEqual(self.here("SELECT nickname FROM persons WHERE id = ?", OTTO), [(None,)], "refused")
        self.assertEqual(len(self.here("SELECT 1 FROM events WHERE title = 'First honey'")), 1)
        self.assertEqual(self.private_rows(), private)

    def point_7(self):
        after = self.dump()
        self.assertEqual(self.back(self.of_c["id"])[0], 200)
        self.assertEqual(self.dump(), self.before_c)
        self.assertEqual(self.person(CLARA, self.vera)["occupation"], "teacher")
        self.assertEqual(self.back(self.entries()[0]["id"])[0], 200, "and that can be undone")
        self.assertEqual(self.dump(), after)

    def point_8(self):
        """What the table gives a viewer and a guest works, and everything else is refused."""
        live_id = self.live_id()
        self.assertEqual(self.says("POST", f"/api/contributions?project={live_id}", {
            "kind": "story", "client_id": "whole-0000000001", "person": CLARA, "text": "She sang to the bees."}, self.vera)[0], 201)
        # Without metadata of its own: an original waits as it was sent, and only the administrator sees it, drawn anew.
        for path, cookie, about in (("/api/contributions/photo", self.vera, {"filename": "v.jpg"}),
                                    ("/api/event/photos", self.gus, {"filename": "g.jpg", "author": "Gus"})):
            self.assertEqual(self.raw("POST", path, plain_picture(70 + len(about)), cookie, {"X-Contribution": json.dumps(about)})[0], 201)
        self.assertEqual(len(self.waiting()), 3)
        before, refused = self.dump(), 0
        for (method, template), may in sorted(roles.TABLE.items()):
            for role, cookie in ((roles.VIEWER, self.vera), (roles.GUEST, self.gus)):
                if not may & {role, roles.ANYBODY}:
                    path = re.sub(r"{\w+}", "nothing", re.sub(r"{\w+:int}", str(CLARA), template))
                    status, _ = self.raw(method, f"{path}?project={live_id}", None if method == "GET" else b"{}", cookie)
                    self.assertIn(status, (401, 403), (role, method, template))
                    refused += 1
        self.assertGreater(refused, 200)
        self.assertEqual(self.dump(), before)


if __name__ == "__main__":
    unittest.main()
