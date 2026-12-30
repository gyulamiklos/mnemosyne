"""One code for the whole family: what each choice of entry and of sight lets somebody see on every
route, the approval, and how one, all of them and the code itself are ended."""

import contextlib
import json
import re
import sqlite3
import sys
import tempfile
import unittest
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from unittest import mock
from urllib.parse import quote

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
sys.path.insert(0, str(Path(__file__).resolve().parent))

import test_hub_review
from test_hub import in_days
from test_hub_accounts import ADA, EDDA, WRONG, WithAccounts, cookies
from test_hub_drafts import FAIR, UNNAMED, picture
from test_hub_live import CLARA, LETTER, OTTO, LiveCase
from test_hub_review import ReviewCase
from hub import access, accounts, database, family, live, roles, sight
from hub.app import MAX_ACCOUNT_FAILURES

SIGHTS = (sight.TREE, sight.PHOTOS, sight.EVERYTHING)
GONE = '{"detail":"This code is not valid"}'
PASSWORD = "five kind lanterns"
# What the tree of the sample family does not have by itself, each where a choice has to hide it.
WORK, FAITH, STORY = "Zitherplayer", "Quietist", "Moonlit crossing"


class FamilyCase(WithAccounts, LiveCase):
    came = 0

    def code(self, cookie=None, **more) -> dict:
        answer = self.hub("/api/admin/codes", {"name": "Reunion", **more}, cookie=cookie or self.ada)
        self.assertEqual(answer.status, 201, answer.text)
        return answer.json()

    @staticmethod
    def token(code) -> str:
        return code["path"].removeprefix("/family#")

    def scan(self, code, name=None, cookie=None, address=None, what="join", password=PASSWORD):
        """Without a name it is one that nobody has."""
        FamilyCase.came += 1
        body = {"token": code if isinstance(code, str) else self.token(code)}
        more = {"name": name or f"Nina New {FamilyCase.came}", "password": password} if what == "join" else {}
        return self.hub(f"/api/family/{what}", body | more, cookie=cookie,
                        address=address or self.elsewhere())

    def join(self, code, name=None, **more) -> tuple[str, str, dict]:
        """(id, session cookie, answer)"""
        answer = self.scan(code, name, **more)
        self.assertEqual(answer.status, 201, answer.text)
        member_id = self.db("SELECT id FROM members ORDER BY rowid DESC LIMIT 1")[0][0]
        return member_id, cookies(answer)["member"], answer.json()

    def approve(self, member_id, person_id=None) -> int:
        return self.as_ada(f"/api/admin/members/{member_id}/approve", {"person_id": person_id}).status

    def sees(self, member_id, how) -> int:
        return self.as_ada(f"/api/admin/members/{member_id}/sight", {"sight": how}, "PUT").status

    def session(self, cookie) -> dict:
        return self.hub("/api/session", cookie=cookie).json()

    def live_file(self) -> Path:
        return live.tree_folder(self.data, self.db("SELECT tree_id FROM live_tree")[0][0]) / live.DB_NAME

    def of_live(self, sql) -> list[tuple]:
        with contextlib.closing(live.read_only(self.live_file())) as db:
            return db.execute(sql).fetchall()

    def seen_by(self, how, approved=False) -> str:
        member_id, cookie, _ = self.join(self.code(sight=how))
        if approved:
            self.assertEqual(self.approve(member_id), 204)
        return cookie


class Seeing(FamilyCase):
    @classmethod
    def setUpClass(cls):
        super().setUpClass()
        case, tree = cls(), cls.tree_id()
        for path, method, body in (
                (f"/api/persons/{CLARA}", "PATCH", {"occupation": WORK, "religion": FAITH, "cause_of_death": "Longing"}),
                (f"/api/persons/{CLARA}/notes", "POST", {"title": STORY, "content": "Rowed by moonlight."}),
                (f"/api/events/{FAIR}", "PATCH", {"description": f"As told in [Clara's letter](#doc-{LETTER})."})):
            answer = case.as_ada(f"{path}?project={tree}", body, method)
            if answer.status not in (200, 201):
                raise RuntimeError(answer.text)

    @classmethod
    def tree_id(cls) -> str:
        with contextlib.closing(sqlite3.connect(cls.data / "hub.db")) as conn:
            return conn.execute("SELECT tree_id FROM live_tree").fetchone()[0]

    def readable(self):
        """(route, addresses) of everything a newcomer may ask for at all, with every number there can be."""
        for (method, path), may in sorted(roles.TABLE.items()):
            if method != "GET" or roles.NEWCOMER not in may:
                continue
            numbers = len(re.findall(r"{\w+:int}", path))
            plain = re.sub(r"{\w+:int}", "{}", path)
            ids = range(1, UNNAMED + 2) if numbers == 1 else range(1, 7)
            yield (method, path), [plain.format(a, b) for a in ids for b in range(1, 4)] if numbers == 2 else (
                [plain.format(a) for a in ids] if numbers else [plain])

    def hidden(self, how) -> set[str]:
        """Every text of the live tree this choice leaves out, read from the database itself."""
        asked = ["title, filename, description FROM documents", "filename FROM document_files", "title, content FROM person_notes",
                 "content FROM document_notes", "title, author, description FROM sources", "detail FROM citations",
                 "notes, occupation, religion, cause_of_death, education, nationality FROM persons"]
        if how == sight.TREE:
            asked += ["title, description FROM events", "stable_id FROM images", "stable_id FROM events",
                      "content_hash FROM images"]
        texts = {str(v) for part in asked for row in self.of_live(f"SELECT {part}") for v in row if v and len(str(v)) > 3}
        self.assertLessEqual({WORK, FAITH, STORY, "Clara's letter", "Parish register"}, texts)
        return texts

    def test_every_readable_route_with_each_choice(self):
        """Whether approved or not: refused is what the table says, and no answer holds a word of the rest."""
        self.assertEqual({s for r, s in roles.SIGHT.items() if roles.NEWCOMER in roles.TABLE[r]},
                         {sight.NOTHING, *SIGHTS})
        for how in SIGHTS:
            hidden = self.hidden(how) if how != sight.EVERYTHING else set()
            needles = {json.dumps(t, ensure_ascii=False)[1:-1].encode() for t in hidden}
            for approved in (False, True):
                cookie, answered = self.seen_by(how, approved), 0
                for route, addresses in self.readable():
                    allowed = sight.enough(how, roles.needed_sight(route))
                    got = 0
                    for path in addresses:
                        status, headers, body = self.ask(path, cookie=cookie)
                        if not allowed:
                            self.assertEqual((status, json.loads(body)), (403, {"detail": "Not allowed"}), f"{path} with {how}")
                            break       # the refusal comes before the number is looked at
                        self.assertIn(status, (200, 404) if "/text" not in path else (200, 400, 404), f"{path} with {how}")
                        got += status == 200
                        for needle in needles:
                            self.assertNotIn(needle, body + str(headers).encode(), f"{path} with {how}")
                    self.assertEqual(bool(got), allowed, f"{route} with {how}")
                    answered += got
                self.assertGreater(answered, {sight.TREE: 20, sight.PHOTOS: 100, sight.EVERYTHING: 120}[how])
        self.assertNotIn("Traceback", self.hub.log_path.read_text())

    def test_the_sights_are_not_all_the_same(self):
        """Or the test above could be content with empty answers."""
        family_, photos, everything = (self.seen_by(s) for s in SIGHTS)

        def get(path, cookie):
            status, _, body = self.ask(path, cookie=cookie)
            self.assertEqual(status, 200, path)
            return json.loads(body)
        whole = get("/api/tree", everything)
        for cookie in (family_, photos):
            self.assertEqual(get("/api/tree", cookie), whole, "people, relations, dates and faces")
        clara = [get(f"/api/people/{CLARA}", c) for c in (family_, photos, everything)]
        self.assertEqual([bool(c["photos"]) for c in clara], [False, True, True])
        self.assertEqual([bool(c["person"]["portrait"]) for c in clara], [False, True, True])
        self.assertEqual(clara[0]["person"]["face"], next(p["face"] for p in whole["people"] if p["id"] == CLARA))
        self.assertEqual([len(c["stories"]) > 0 for c in clara], [False, False, True])
        self.assertEqual([len(c["documents"]) > 0 for c in clara], [False, False, True])
        self.assertEqual([c["person"].get("occupation") for c in clara], [None, None, WORK])
        self.assertEqual(clara[0]["family"], clara[2]["family"])
        otto = [get(f"/api/people/{OTTO}", c)["events"] for c in (family_, photos, everything)]
        self.assertEqual([len(e) for e in otto], [0, 1, 1])
        self.assertEqual(get(f"/api/timeline/{FAIR}", photos)["event"]["description"], "As told in ?.")
        self.assertIn("Clara's letter", get(f"/api/timeline/{FAIR}", everything)["event"]["description"])
        self.assertEqual([bool(get("/api/home", c)["lead"]) for c in (family_, photos, everything)], [False, True, True])
        for word, found in ((WORK, (0, 0, 1)), ("Clara", (1, 1, 1))):
            self.assertEqual(tuple(get(f"/api/search?q={word}", c)["people"]["total"] for c in (family_, photos, everything)), found)
        for kind, word, found in (("documents", "letter", (0, 0, 1)), ("events", "fair", (0, 1, 1)),
                                  ("events", "Clara's", (0, 0, 1))):
            self.assertEqual(tuple(get(f"/api/search?q={quote(word)}", c)[kind]["total"] for c in (family_, photos, everything)),
                             found, word)

    def test_only_portraits_can_be_fetched_with_the_tree(self):
        cookie, everything = self.seen_by(sight.TREE), self.seen_by(sight.EVERYTHING)
        faces = {n for (n,) in self.of_live("SELECT id FROM faces")}
        shown = {p["face"] for p in json.loads(self.ask("/api/tree", cookie=cookie)[2])["people"] if "face" in p}
        self.assertTrue(shown and shown < faces)
        self.assertEqual({p["thumbnail_face_id"] for p in json.loads(self.ask("/api/persons", cookie=cookie)[2])} - {None}, shown)
        answers = {n: self.ask(f"/api/faces/{n}/thumbnail?size=512", cookie=cookie) for n in faces}
        self.assertEqual({n for n, a in answers.items() if a[0] == 200}, shown)
        self.assertEqual({a[0] for n, a in answers.items() if n not in shown}, {404})
        for n in shown:
            self.assertEqual(answers[n][2], self.ask(f"/api/faces/{n}/thumbnail?size=512", cookie=everything)[2])

    def test_a_tree_of_somebody_else_is_not_found(self):
        cookie = self.seen_by(sight.EVERYTHING, approved=True)
        _, editor = self.editor("Dora Draft", "twelve loud herons")
        live_id = self.tree_id()
        self.hub(f"/api/persons/{OTTO}?project={live_id}", {"nickname": "Drafted"}, "PATCH", cookie=editor)
        draft = self.hub("/api/draft", cookie=editor).json()["id"]
        self.assertNotIn(draft, (None, live_id))
        for how in (cookie, self.seen_by(sight.TREE)):
            self.assertEqual(self.ask(f"/api/persons?project={draft}", cookie=how)[0], 404)

    def test_a_table_or_a_column_nobody_has_thought_of_is_hidden(self):
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / "tree.db"
            with contextlib.closing(live.read_only(self.live_file())) as source, contextlib.closing(sqlite3.connect(path)) as db:
                source.backup(db)
                db.execute("ALTER TABLE persons ADD COLUMN diary TEXT DEFAULT 'secret'")
                db.execute("CREATE TABLE letters AS SELECT 'secret' AS body")
                db.commit()
            for how in (sight.NOTHING, sight.TREE, sight.PORTRAIT_FILES, sight.PHOTOS):
                def configure(engine):
                    sight.narrow(engine, how)
                engine = live.make_engine(path, configure)
                self.addCleanup(engine.dispose)
                with engine.connect() as conn:
                    self.assertEqual(conn.exec_driver_sql("SELECT * FROM letters").fetchall(), [], how)
                    self.assertEqual({r[0] for r in conn.exec_driver_sql("SELECT diary FROM persons")} - {None}, set(), how)
                    self.assertEqual(bool(conn.exec_driver_sql("SELECT * FROM persons").fetchall()),
                                     how in (sight.TREE, sight.PHOTOS))
                engine.dispose()

    def test_every_named_column_exists(self):
        for how, tables in sight.SHOWN.items():
            for table, columns in tables.items():
                there = {r[1] for r in self.of_live(f'PRAGMA table_info("{table}")')}
                self.assertLessEqual(set(columns.split()), there, (how, table))


class ComingIn(FamilyCase):
    def test_at_once_one_looks_and_sends_nothing_until_approved(self):
        code = self.code()
        before = self.scan(code, what="look")
        self.assertEqual((before.status, before.json()),
                         (200, {"me": None, "entry": "at once", "sight": "photos", "title": "Oak family"}))
        self.assertIsNone(before.cookie())
        member_id, cookie, made = self.join(code, "  Nina New ")
        self.assertEqual({k: made[k] for k in ("name", "role", "person_id", "sight", "claims_id", "password")},
                         {"name": "Nina New", "role": "newcomer", "person_id": None, "sight": "photos", "claims_id": None, "password": "set"})
        self.assertEqual(self.session(cookie), made, "and nothing else is told, no link either")
        self.assertEqual(self.ask("/api/photos", cookie=cookie)[0], 200)

        tree = self.db("SELECT tree_id FROM live_tree")[0][0]
        story = {"kind": "story", "client_id": "family-000000001", "person": CLARA, "text": "x"}

        def send():
            return (self.hub(f"/api/contributions?project={tree}", story, cookie=cookie).status,
                    self.ask("/api/contributions/photo", "POST", picture(3), cookie=cookie, X_Contribution=quote("{}"))[0])
        self.assertEqual(send(), (403, 403))
        self.assertEqual(self.db("SELECT COUNT(*) FROM submissions WHERE member_id = ?", member_id), [(0,)])
        self.assertEqual(self.approve(member_id, CLARA), 204)
        self.assertEqual(self.session(cookie) | {"role": "viewer", "person_id": CLARA, "sight": "photos"}, self.session(cookie))
        self.assertEqual(send(), (201, 201))
        self.assertEqual(self.approve(member_id, OTTO), 409, "somebody was faster")
        self.assertEqual(self.ask(f"/api/persons/{CLARA}/notes", cookie=cookie)[0], 403, "still what the code said")

    def test_after_approval_one_sees_nothing_before(self):
        code = self.code(entry="after approval", sight="everything")
        self.assertEqual(self.scan(code, what="look").json(),
                         {"me": None, "entry": "after approval", "sight": "everything", "title": None})
        member_id, cookie, made = self.join(code)
        self.assertEqual((made["role"], made["sight"]), ("newcomer", "nothing"))
        allowed = {("GET", "/api/session"), ("DELETE", "/api/session"), ("PUT", "/api/session/password")}
        for (method, template), may in sorted(roles.TABLE.items()):
            if roles.ANYBODY in may or (method, template) in allowed:
                continue
            path = re.sub(r"{\w+(:int)?}", str(CLARA), template)
            status, _, body = self.ask(path, method, None if method == "GET" else b"{}", cookie=cookie, Content_Type="application/json")
            self.assertIn(status, (401, 403), f"{method} {template}")
            self.assertNotIn(b"Oak", body)
        for name in ("Oak", "Clara", "Otto", "Ada", "Reunion"):
            self.assertNotIn(name, json.dumps([made["name"], self.session(cookie), self.scan(code, what="look", cookie=cookie).json()]))
        self.assertEqual(self.sees(member_id, "tree"), 204)
        self.assertEqual(self.session(cookie)["sight"], "nothing", "another choice is no approval")
        self.assertEqual(self.sees(member_id, "everything"), 204)
        self.assertEqual(self.approve(member_id), 204)
        self.assertEqual((self.session(cookie)["role"], self.session(cookie)["sight"]), ("viewer", "everything"))
        self.assertEqual(self.ask(f"/api/persons/{CLARA}/notes", cookie=cookie)[0], 200)

    def test_coming_back_with_name_and_password(self):
        for entry, sight_, status in (("at once", "tree", 200), ("after approval", "tree", 403)):
            name = f"Lena {entry}"
            member_id, cookie, _ = self.join(self.code(entry=entry, sight=sight_), name)
            other_phone = self.sign_in(f" {name.upper()} ", PASSWORD)["member"]
            self.assertEqual(self.session(other_phone), self.session(cookie))
            self.assertEqual(self.ask("/api/tree", cookie=other_phone)[0], status)
            self.assertEqual(self.ask("/api/photos", cookie=other_phone)[0], 403)
            wrong = self.try_password(name, "five kind lantern")
            self.assertEqual((wrong.status, wrong.text, wrong.cookie()), (401, WRONG, None))
            self.assertEqual(self.as_ada(f"/api/admin/members/{member_id}", method="DELETE").status, 204)
            self.assertEqual(self.try_password(name, PASSWORD).text, WRONG)

    def test_wrong_passwords_are_slowed_down(self):
        self.join(self.code(), "Slow Sam")
        for _ in range(MAX_ACCOUNT_FAILURES):
            self.assertEqual(self.try_password("Slow Sam", "wrong one here").status, 401)
        self.assertEqual(self.try_password("Slow Sam", PASSWORD).status, 429)

    def test_signing_in_closes_the_account_of_this_browser(self):
        self.join(self.code(), "Tablet Tina")
        _, editor = self.editor("Tablet Tom", "twenty blue kites")
        answer = self.try_password("Tablet Tina", PASSWORD, cookie=editor)
        self.assertEqual((answer.json()["name"], self.inside(editor)), ("Tablet Tina", 401))
        self.assertIn("account", cookies(answer), "its cookie is taken away as well")

    def test_nobody_signs_in_with_the_name_of_another(self):
        code = self.code()
        self.join(code, "Sole Name")
        self.enter(self.member("Linked Aunt"))
        for name in ("sole  name", "ADA ADMIN", "Linked Aunt"):
            self.assertEqual(self.scan(code, name).status, 409, name)
        self.assertEqual(self.accept(self.invite("Sole Name"), "Sole Name", "twenty blue kites").status, 409)
        with ThreadPoolExecutor(4) as pool:
            answers = list(pool.map(lambda _: self.scan(code, "Quick Quinn").status, range(4)))
        self.assertEqual(sorted(answers), [201, 409, 409, 409])

    def test_another_password(self):
        _, cookie, _ = self.join(self.code(entry="after approval"), "Petra Pass")
        other = self.sign_in("Petra Pass", PASSWORD)["member"]

        def change(current, new, by=cookie):
            return self.hub("/api/session/password", {"current": current, "new": new}, "PUT", cookie=by).status
        self.assertEqual((change("not this one", "six warm blankets"), change("", "six warm blankets")), (422, 422))
        self.assertEqual((change(PASSWORD, "short"), change(PASSWORD, "petra pass")), (422, 422))
        self.assertEqual(change(PASSWORD, "six warm blankets"), 204)
        self.assertEqual((self.inside(cookie), self.inside(other)), (200, 401))
        self.assertEqual((self.try_password("Petra Pass", PASSWORD).status, self.try_password("Petra Pass", "six warm blankets").status), (401, 200))
        self.assertEqual(change("", "six warm blankets", self.enter(self.member("Old Uncle"))), 409, "a link has no password")

    def test_a_forgotten_password(self):
        code = self.code()
        member_id, cookie, _ = self.join(code, "Fiona Forgot")
        self.assertEqual(self.approve(member_id, CLARA), 204)

        def forget():
            return self.as_ada(f"/api/admin/members/{member_id}/password", method="DELETE")
        lost, made = forget().json(), forget().json()
        self.assertEqual(made["link"], self.hub.origin + made["path"])
        self.assertIn("<svg", made["qr"])
        self.assertEqual(self.hub(lost["path"], method="POST", address=self.elsewhere()).status, 404, "only the last one works")
        self.assertEqual(self.inside(cookie), 401)
        for guess in ("", PASSWORD):
            self.assertEqual(self.try_password("Fiona Forgot", guess).status, 401)
        self.assertEqual(self.scan(code, "Fiona Forgot").status, 409, "the name stays hers")
        self.assertEqual(self.accept(self.invite("X"), "Fiona Forgot", "twenty blue kites").status, 409)

        back = self.enter(made)
        self.assertEqual((self.session(back)["password"], self.session(back)["person_id"]), ("choose", CLARA))
        self.assertEqual(self.rename("Fiona Else", back, ""), 422)
        self.assertEqual(self.hub("/api/session/password", {"current": "", "new": "six warm blankets"}, "PUT", cookie=back).status, 204)
        self.assertEqual(self.session(back)["password"], "set")
        self.assertEqual(self.hub(made["path"], method="POST", address=self.elsewhere()).status, 404, "the link is used up")
        self.assertEqual(self.hub("/api/session/password", {"current": "", "new": "seven cold rivers"}, "PUT", cookie=back).status, 422)
        self.sign_in("Fiona Forgot", "six warm blankets")

        aunt = self.member("Link Only")
        for nobody in (aunt["id"], self.id_of(ADA[0]), "nothing"):
            self.assertEqual(self.as_ada(f"/api/admin/members/{nobody}/password", method="DELETE").status, 404)
        self.assertEqual(self.session(self.enter(aunt))["name"], "Link Only", "her link goes on")

    def test_scanned_again_one_is_who_one_was(self):
        code, other = self.code(), self.code(sight="everything")
        member_id, cookie, made = self.join(code)
        count = self.db("SELECT COUNT(*) FROM members")
        me = self.session(cookie)
        for scanned in (code, other):
            self.assertEqual(self.scan(scanned, what="look", cookie=cookie).json()["me"], me)
            again = self.scan(scanned, "Another Name", cookie=cookie)
            self.assertEqual((again.status, again.json(), again.cookie()), (200, me, None))
        old_viewer, (_, editor) = self.enter(self.member("Old Aunt")), self.editor(*EDDA)
        self.assertEqual(self.scan(code, cookie=old_viewer).json()["name"], "Old Aunt")
        self.assertEqual(self.scan(code, cookie=editor).json()["role"], "editor")
        self.assertEqual(self.db("SELECT COUNT(*) FROM members")[0][0], count[0][0] + 1, "only the aunt")
        self.db("UPDATE family_codes SET expires_at = 1 WHERE id = ?", code["id"])
        self.assertEqual(self.scan(code, cookie=cookie).status, 200, "also when it lets nobody new in")

    def test_two_people_are_two_members(self):
        code = self.code()
        (one, first, _), (two, second, _) = self.join(code, "Same Name"), self.join(code, "Same Name B")
        self.assertNotEqual((one, first), (two, second))
        self.approve(one, CLARA)
        self.assertEqual((self.session(first)["person_id"], self.session(second)["person_id"]), (CLARA, None))

    def test_another_name_for_oneself(self):
        code = self.code()
        (one, cookie, _), (_, other, _) = self.join(code, "Nella New"), self.join(code, "Taken  Tom")
        elsewhere = self.sign_in("Nella New", PASSWORD)["member"]
        self.assertEqual(self.approve(one), 204)
        old_viewer = self.enter(self.member("Old Aunt"))
        renamed = self.editor("Renate Before", "twenty blue kites")[1]
        self.assertEqual(self.rename("Renate After", renamed, "twenty blue kites"), 204)

        for name in ("taken tom", "TAKEN TOM ", "Old Aunt", "ada admin", "renate before"):
            self.assertEqual(self.rename(name, cookie), 409, name)
        self.assertEqual((self.rename("  ", cookie), self.rename("x" * 201, cookie)), (422, 422))
        self.assertEqual((self.rename("Nella Newest", cookie, ""), self.rename("Nella Newest", cookie, "not this one")), (422, 422))
        self.assertEqual(self.rename("Nella Newest", cookie), 204)
        self.assertEqual(self.session(cookie)["name"], "Nella Newest")
        self.assertEqual(self.inside(elsewhere), 401, "on another device she signs in anew")
        self.assertEqual((self.try_password("Nella New", PASSWORD).status, self.try_password("Nella Newest", PASSWORD).status), (401, 200))
        listed = {m["id"]: m["name"] for m in self.as_ada("/api/admin/members").json()["viewers"]}
        self.assertEqual(listed[one], "Nella Newest")
        self.assertEqual(self.rename("Nella New", other), 409, "what she was called stays hers")
        self.assertEqual(self.rename("Nella New", cookie), 204, "also for herself")
        self.assertEqual(self.as_ada(f"/api/admin/members/{one}", method="DELETE").status, 204)
        self.assertEqual(self.rename("Nella Newest", other), 204, "until she is gone")
        self.assertEqual(self.rename("Older Aunt", old_viewer), 204)

    def test_a_newcomer_reserves_no_names(self):
        """Or anybody with the code could take the names of the whole family, one after the other."""
        code = self.code()
        (waits, cookie, _), (_, other, _) = self.join(code, "Greedy"), self.join(code, "Somebody")
        for name in ("Berta Later", "Carl Later", "Greedy Again"):
            self.assertEqual(self.rename(name, cookie), 204)
        self.editor("Berta Later", "twenty blue kites")
        self.assertEqual(self.rename("Carl Later", other), 204)
        self.assertEqual(self.as_ada(f"/api/admin/members/{waits}", method="DELETE").status, 204)
        self.assertEqual(self.db("SELECT COUNT(*) FROM former_names")[0][0], 0, "of a refused one no name is kept")

    def rename(self, name, cookie, password=PASSWORD):
        return self.hub("/api/session/name", {"name": name, "password": password}, "PUT", cookie=cookie).status

    def test_asking_for_names_is_slowed_down(self):
        _, cookie, _ = self.join(self.code(), "Curious")
        for _ in range(MAX_ACCOUNT_FAILURES):
            self.assertEqual(self.rename("Ada Admin", cookie), 409)
        self.assertEqual(self.rename("Ada Admin", cookie), 429)

    def test_an_expired_a_withdrawn_and_an_invented_code(self):
        expired, withdrawn = self.code(), self.code()
        self.db("UPDATE family_codes SET expires_at = ? WHERE id = ?", access.now(), expired["id"])
        self.assertEqual(self.as_ada(f"/api/admin/codes/{withdrawn['id']}", method="DELETE").status, 204)
        members = self.db("SELECT COUNT(*) FROM members")
        for code in (expired, withdrawn, "x" * 43, ""):
            for what in ("look", "join"):
                answer = self.scan(code, what=what)
                self.assertEqual((answer.status, answer.text, answer.cookie()), (404, GONE, None))
        self.assertEqual(self.db("SELECT COUNT(*) FROM members"), members)

    def test_what_cannot_be_sent(self):
        code = self.code()
        for body in ({"name": ""}, {"name": "   "}, {"name": "x" * 201}, {"name": None}, {"name": "A", "role": "viewer"},
                     {"name": "A", "sight": "everything"}, {"name": "A", "approved_at": 1}, {},
                     {"name": "A", "password": None}, {"name": "A", "password": "seven77"}, {"name": "A", "password": "password1"},
                     {"name": "Five Kind Lanterns"}, {"name": "A", "password": "x1y2z" * 41}):
            answer = self.hub("/api/family/join", {"token": self.token(code), "password": PASSWORD, **body}, address=self.elsewhere())
            self.assertEqual(answer.status, 422, body)
            self.assertNotIn(self.token(code), answer.text)
        foreign = self.hub("/api/family/join", {"token": self.token(code), "name": "A", "password": PASSWORD}, origin="https://elsewhere.example")
        self.assertEqual(foreign.status, 403)
        self.assertEqual(self.hub("/family").text, "<p>built page</p>")

    def test_a_link_of_another_branch_stays_as_it_was(self):
        """And says nothing about how much is seen of the tree."""
        self.publish_other()
        aunt = self.enter(self.member("Pine Aunt", key=self.other_key))
        _, cookie, _ = self.join(self.code(sight="tree"), cookie=aunt)
        self.assertEqual([b["id"] for b in self.hub("/api/member/branches", cookie=cookie).json()], [self.other_branch])
        self.assertEqual(self.ask(f"/api/member/branches/{self.other_branch}/people", cookie=cookie)[0], 200)
        self.assertEqual(self.ask(f"/api/member/branches/{self.branch}/people", cookie=cookie)[0], 404)
        self.assertEqual((self.ask("/api/tree", cookie=cookie)[0], self.ask("/api/photos", cookie=cookie)[0]), (200, 403))
        self.assertEqual(self.hub("/api/member/branches", cookie=self.join(self.code())[1]).status, 403)

    def publish_other(self) -> None:
        """The other branch gets a published package of its own."""
        self.publish(self.build("other.zip", self.other_branch).path, self.other_key)


class TheAdministrator(FamilyCase):
    def test_who_somebody_says_they_are_counts_once_it_is_approved(self):
        member_id, cookie, _ = self.join(self.code())

        def say(number):
            return self.hub("/api/session/person", {"person_id": number}, "PUT", cookie=cookie).status

        def waiting():
            return next(n for n in self.listed()["newcomers"] if n["id"] == member_id)
        self.assertEqual(say(CLARA), 204)
        self.assertEqual((self.session(cookie)["person_id"], self.session(cookie)["claims_id"]), (None, CLARA))
        self.assertIsNone(json.loads(self.ask("/api/home", cookie=cookie)[2])["me"])
        self.assertIsNone(json.loads(self.ask("/api/tree", cookie=cookie)[2])["me"])
        self.assertEqual((waiting()["claims_id"], waiting()["person_id"], waiting()["sight"], waiting()["role"]),
                         (CLARA, None, "photos", "newcomer"))
        self.assertIn(CLARA, [p["id"] for p in self.listed()["people"]], "with a face and relatives")
        self.assertEqual((say(3), say(9999), say(-1), say(10**30)), (422,) * 4)
        self.assertEqual(self.approve(member_id, OTTO), 204, "the administrator knows better")
        self.assertEqual((self.session(cookie)["person_id"], self.session(cookie)["claims_id"]), (OTTO, None))
        self.assertNotIn(member_id, [n["id"] for n in self.listed()["newcomers"]])
        self.assertIn(member_id, [v["id"] for v in self.listed()["viewers"]])
        self.assertEqual(say(CLARA), 204)
        self.assertEqual(self.session(cookie)["person_id"], OTTO, "later as well it is only said")
        self.assertEqual(self.as_ada(f"/api/admin/members/{member_id}/person", {"person_id": CLARA}, "PUT").status, 204)
        self.assertEqual((self.session(cookie)["person_id"], self.session(cookie)["claims_id"]), (CLARA, None))

    def test_another_sight_for_one_of_them(self):
        code = self.code(sight="tree")
        (one, first, _), (_, second, _) = self.join(code), self.join(code)
        self.approve(one)
        self.assertEqual(self.sees(one, "photos"), 204)
        self.assertEqual([self.ask("/api/photos", cookie=c)[0] for c in (first, second)], [200, 403])
        self.assertEqual(self.sees(one, "tree"), 204)
        self.assertEqual(self.ask("/api/photos", cookie=first)[0], 403, "from the next request")
        self.assertEqual((self.sees(one, "nothing"), self.sees(one, "all")), (422, 422))
        self.assertEqual((self.sees("nobody", "tree"), self.approve("nobody")), (404, 404))

    def test_one_is_refused_and_one_is_sent_away(self):
        code = self.code()
        (refused, first, _), (gone, second, _), (_, third, _) = (self.join(code, n) for n in ("Rita Refused", "Gina Gone", "Sam Stays"))
        self.approve(gone)
        for member_id in (refused, gone):
            self.assertEqual(self.as_ada(f"/api/admin/members/{member_id}", method="DELETE").status, 204)
            self.assertEqual(self.approve(member_id), 404)
        self.assertEqual([self.inside(c) for c in (first, second, third)], [401, 401, 200])
        self.assertEqual([self.try_password(n, PASSWORD).status for n in ("Rita Refused", "Gina Gone", "Sam Stays")], [401, 401, 200])
        self.assertEqual(self.db("SELECT password_hash FROM members WHERE revoked_at IS NOT NULL AND password_hash IS NOT NULL"), [])
        for cookie in (first, second):
            self.assertEqual((self.scan(code, cookie=cookie).status, self.scan(code, what="look", cookie=cookie).status), (403, 403))
        self.assertEqual(self.db("SELECT name, claims FROM members WHERE id = ?", refused), [("", None)])
        self.assertEqual(self.db("SELECT name FROM members WHERE id = ?", gone), [("Gina Gone",)])
        invited = self.enter(self.invite("Rita Refused", "viewer"), cookie=first)
        self.assertEqual(self.session(invited), {"name": "Rita Refused", "role": "viewer", "person_id": None}, "a link of their own helps")

    def test_the_code_alone_and_everybody_who_came_with_it(self):
        code, other = self.code(), self.code(name="Another")
        (one, first, _), (_, second, _), (_, third, _) = self.join(code), self.join(code), self.join(other)
        self.approve(one)

        def listed():
            return next((c for c in self.as_ada("/api/admin/codes").json() if c["id"] == code["id"]), None)
        self.assertEqual({k: listed()[k] for k in ("name", "entry", "sight", "withdrawn_at", "members", "waiting")},
                         {"name": "Reunion", "entry": "at once", "sight": "photos", "withdrawn_at": None, "members": 2, "waiting": 1})
        self.assertEqual(self.as_ada(f"/api/admin/codes/{code['id']}", method="DELETE").status, 204)
        self.assertEqual(self.scan(code).status, 404)
        self.assertEqual([self.inside(c) for c in (first, second, third)], [200] * 3)
        self.assertIsNotNone(listed()["withdrawn_at"], "still there to send its people away")
        self.assertEqual(self.as_ada(f"/api/admin/codes/{code['id']}/members", method="DELETE").status, 204)
        self.assertEqual([self.inside(c) for c in (first, second, third)], [401, 401, 200])
        self.assertIsNone(listed())
        for path in ("/api/admin/codes/nothing", "/api/admin/codes/nothing/members"):
            self.assertEqual(self.as_ada(path, method="DELETE").status, 404)

    def test_a_code_for_editors(self):
        def join(code, name, **more):
            answer = self.scan(code, name, **more)
            self.assertEqual(answer.status, 201, answer.text)
            return cookies(answer)["account"], answer.json()
        code = self.code(role="editor", entry="after approval", sight="tree")
        cookie, me = join(code, "Elsie Editor")
        self.assertEqual((me["role"], me["publishes"]), ("editor", True))
        self.assertEqual(self.hub("/api/documents", cookie=cookie).status, 200, "the choice of a sight is for viewers")
        self.assertEqual(self.hub("/api/admin/members", cookie=cookie).status, 403)
        self.assertEqual(self.scan(code, "Elsie Editor").status, 409, "a name is given out once")
        self.assertEqual(self.scan(code, cookie=cookie).json()["name"], "Elsie Editor", "who is in stays who they are")

        with self.subTest("a viewer may become one, and a viewer's code makes none"):
            _, viewer, _ = self.join(self.code())
            self.assertIsNone(self.scan(code, cookie=viewer, what="look").json()["me"])
            second, _ = join(code, "Vera Editor", cookie=viewer)
            self.assertEqual(self.session(second)["role"], "editor")
            self.assertEqual(self.db("SELECT COUNT(*) FROM accounts WHERE code_id IS NOT NULL AND code_id <> ?", code["id"]), [(0,)])

        def listed():
            return next((c for c in self.as_ada("/api/admin/codes").json() if c["id"] == code["id"]), None)
        self.assertEqual({k: listed()[k] for k in ("role", "entry", "sight", "members", "waiting")},
                         {"role": "editor", "entry": "at once", "sight": "everything", "members": 2, "waiting": 0})
        everybody = self.as_ada("/api/admin/members").json()["accounts"]
        self.assertEqual({a["name"] for a in everybody if a["code_id"] == code["id"]}, {"Elsie Editor", "Vera Editor"})
        self.assertIn("Elsie Editor", next(a for a in everybody if a["name"] == ADA[0])["let_in"])
        self.assertEqual(self.as_ada(f"/api/admin/codes/{code['id']}", method="DELETE").status, 204)
        self.assertEqual(self.scan(code).status, 404)
        self.assertEqual(self.inside(cookie), 200)
        self.assertEqual(self.as_ada(f"/api/admin/codes/{code['id']}/members", method="DELETE").status, 204)
        self.assertEqual([self.inside(c) for c in (cookie, second)], [401, 401])
        self.assertIsNone(listed())

    def test_how_long_a_code_lasts(self):
        def days(code):
            return round((self.db("SELECT expires_at - created_at FROM family_codes WHERE id = ?", code["id"])[0][0]) / 86400)
        self.assertEqual((days(self.code()), days(self.code(expires_at=in_days(3))), days(self.code(expires_at=in_days(300)))), (30, 3, 300))
        for wrong in ({"expires_at": in_days(-1)}, {"expires_at": in_days(400)}, {"expires_at": "2030-01-01"}, {"name": " "},
                      {"entry": "always"}, {"sight": "nothing"}, {"branch_id": "x"}):
            self.assertEqual(self.as_ada("/api/admin/codes", {"name": "A", **wrong}).status, 422, wrong)

    def test_the_app_that_publishes_does_not_see_who_waits(self):
        member_id, _, _ = self.join(self.code(), "Willa Waiting")

        def names():
            return [m["name"] for m in self.hub("/api/publisher/members", key=self.key).json()]
        self.assertNotIn("Willa Waiting", names())
        self.approve(member_id)
        self.assertIn("Willa Waiting", names())


class HandedOut(FamilyCase):
    """What an administrator has made to let others in ends with their role. Whoever is in stays."""

    def administrator(self, name, password="twelve blue kettles") -> tuple[str, str]:
        account_id, cookie = self.editor(name, password)
        self.role(account_id, "administrator")
        return account_id, cookie

    def role(self, account_id, role):
        self.assertEqual(self.as_ada(f"/api/admin/members/{account_id}/role", {"role": role}, "PUT").status, 204)

    def hand_out(self, cookie, name) -> tuple[dict, dict, dict]:
        def invite(role):
            answer = self.hub("/api/admin/invitations", {"name": f"{name} {role}", "role": role}, cookie=cookie)
            self.assertEqual(answer.status, 201, answer.text)
            return answer.json()
        return invite("editor"), self.code(cookie), invite("viewer")

    def works(self, handed, name) -> list[int]:
        """As somebody who tries all three."""
        invitation, code, link = handed
        return [self.accept(invitation, f"{name} Invited", "thirteen red apples").status, self.scan(code).status,
                self.hub(link["path"], method="POST").status]

    def account(self, account_id) -> dict:
        return next(a for a in self.listed()["accounts"] if a["id"] == account_id)

    def ends(self, name, step):
        account_id, cookie = self.administrator(name)
        others, theirs, used = self.hand_out(self.ada, f"{name} Ada"), self.hand_out(cookie, f"{name} open"), self.hand_out(cookie, f"{name} used")
        came_in = [cookies(self.accept(used[0], f"{name} Friend", "fourteen tin drums"))["account"], self.join(used[1], f"{name} Scanned")[1],
                   self.enter(used[2])]
        self.assertEqual(self.account(account_id)["handed_out"], {"invitations": 1, "codes": 2, "links": 1})
        self.assertEqual(sorted(self.account(account_id)["let_in"]), [f"{name} Scanned", f"{name} used viewer"])
        step(account_id)
        self.assertEqual(self.works(theirs, f"{name} open"), [404, 404, 404])
        self.assertEqual(self.scan(used[1]).status, 404)
        self.assertEqual([self.inside(c) for c in came_in], [200] * 3)
        self.assertEqual(self.hub(used[2]["path"], method="POST").status, 303, "the link of somebody who is in stays theirs")
        self.assertEqual(self.works(others, f"{name} Ada"), [201, 201, 303])
        return account_id

    def test_with_a_removal(self):
        def remove(account_id):
            self.assertEqual(self.as_ada(f"/api/admin/members/{account_id}", method="DELETE").status, 204)
        self.ends("Rhea", remove)

    def test_with_a_lower_role(self):
        account_id = self.ends("Lois", lambda account_id: self.role(account_id, "editor"))
        self.assertEqual(self.account(account_id)["handed_out"], {"invitations": 0, "codes": 0, "links": 0})
        self.role(account_id, "administrator")
        self.assertEqual(self.account(account_id)["handed_out"], {"invitations": 0, "codes": 0, "links": 0}, "nothing comes back")

    def test_the_same_role_again_withdraws_nothing(self):
        account_id, cookie = self.administrator("Same Again")
        handed = self.hand_out(cookie, "Same")
        self.role(account_id, "administrator")
        self.assertEqual(self.works(handed, "Same"), [201, 201, 303])

    def test_the_last_administrator_keeps_theirs(self):
        handed = self.hand_out(self.ada, "Last")
        self.assertEqual(self.as_ada(f"/api/admin/members/{self.id_of(ADA[0])}", method="DELETE").status, 409)
        self.assertEqual(self.works(handed, "Last"), [201, 201, 303])

    def test_a_link_without_a_maker_is_counted(self):
        before = self.listed()["links_without_maker"]
        self.invite("With a maker", "viewer")
        self.assertEqual(self.listed()["links_without_maker"], before)
        self.member(name="From the app")
        self.assertEqual(self.listed()["links_without_maker"], before + 1)


class WhoAnAccountIs(FamilyCase):
    """What an editor or an administrator says about themselves counts at once, but only once."""
    TAKEN, SET = "This person belongs to another member. Ask an administrator", "You are somebody in the tree already. Only an administrator can change it"

    def setUp(self):
        self.addCleanup(self.nobody_is_anybody)

    def nobody_is_anybody(self):
        self.db("UPDATE accounts SET person = NULL")
        self.db("UPDATE members SET person = NULL, claims = NULL")

    def say(self, cookie, number, project=None):
        path = "/api/session/person" + (f"?project={project}" if project else "")
        return self.hub(path, {"person_id": number}, "PUT", cookie=cookie)

    def refused(self, cookie, number, why, project=None):
        answer = self.say(cookie, number, project)
        self.assertEqual((answer.status, answer.json()["detail"]), (409, why))

    def set_by_ada(self, member_id, number):
        self.assertEqual(self.as_ada(f"/api/admin/members/{member_id}/person", {"person_id": number}, "PUT").status, 204)

    def of(self, account_id) -> int | None:
        return next(a for a in self.listed()["accounts"] if a["id"] == account_id)["person_id"]

    def edit(self, cookie, path, body, method="POST", project=None):
        project = project or self.hub("/api/member/tree", cookie=cookie).json()["id"]
        answer = self.hub(f"{path}?project={project}", body, method, cookie=cookie)
        self.assertIn(answer.status, (200, 201), answer.text)
        return answer.json()

    def test_it_counts_at_once_and_the_administrators_see_it(self):
        account_id, editor = self.editor("Ines Here")
        for cookie, whose, number in ((editor, account_id, CLARA), (self.ada, self.id_of(ADA[0]), OTTO)):
            self.assertIsNone(self.session(cookie)["person_id"])
            self.assertEqual(self.say(cookie, number).status, 204)
            self.assertEqual(self.session(cookie)["person_id"], number)
            self.assertEqual(self.hub("/api/home", cookie=cookie).json()["me"]["id"], number)
            self.assertEqual(self.hub("/api/tree", cookie=cookie).json()["me"], number)
            self.assertEqual(self.of(whose), number)
            self.assertIn(number, [p["id"] for p in self.listed()["people"]], "with a face and relatives")

    def test_an_open_invitation_does_not_make_two_of_one_person(self):
        invitation = self.invite("Ida Invited", person_id=CLARA)
        _, editor = self.editor("Ivan First")
        self.assertEqual(self.say(editor, CLARA).status, 204)
        late = cookies(self.accept(invitation, "Ida Invited", "thirteen red apples"))["account"]
        self.assertIsNone(self.session(late)["person_id"], "the page asks them who they are")
        self.assertEqual(self.say(late, OTTO).status, 204)

    def test_once_chosen_only_an_administrator_changes_it(self):
        account_id, editor = self.editor("Ivo Once")
        self.assertEqual(self.say(editor, None).status, 204, "nobody yet, and nobody still")
        self.assertEqual((self.say(editor, CLARA).status, self.say(editor, CLARA).status), (204, 204), "twice the same is no change")
        for number in (OTTO, None):
            self.refused(editor, number, self.SET)
        self.assertEqual(self.of(account_id), CLARA)
        self.set_by_ada(account_id, OTTO)
        self.refused(editor, CLARA, self.SET)
        self.assertEqual(self.say(self.ada, CLARA).status, 204)
        self.refused(self.ada, 5, self.SET)
        self.set_by_ada(account_id, None)
        self.assertEqual(self.say(editor, 5).status, 204, "an administrator has set them free")

    def test_somebody_elses_person(self):
        (first_id, first), (_, second) = self.editor("Jana First"), self.editor("Jory Second")
        self.assertEqual(self.say(first, CLARA).status, 204)
        for cookie in (second, self.ada):
            self.refused(cookie, CLARA, self.TAKEN)
            self.assertIsNone(self.session(cookie)["person_id"], "nothing has changed")
        self.assertEqual(self.as_ada(f"/api/admin/members/{first_id}", method="DELETE").status, 204)
        self.assertEqual(self.say(second, CLARA).status, 204, "the other one is not in any more")

    def test_a_members_person(self):
        """An approved one's is taken. What is only said takes nothing, or a newcomer could keep somebody out."""
        member_id, _, _ = self.join(self.code(entry="after approval"))
        _, viewer, _ = self.join(self.code())
        self.assertEqual(self.say(viewer, CLARA).status, 204)
        self.assertEqual((self.session(viewer)["person_id"], self.session(viewer)["claims_id"]), (None, CLARA))
        account_id, editor = self.editor("Kira Claimed")
        self.assertEqual(self.say(editor, CLARA).status, 204)
        self.set_by_ada(account_id, None)
        self.assertEqual(self.approve(member_id, CLARA), 204)
        self.refused(editor, CLARA, self.TAKEN)
        self.assertEqual(self.as_ada(f"/api/admin/members/{member_id}", method="DELETE").status, 204)
        self.assertEqual(self.say(editor, CLARA).status, 204, "sent away, so not in any more")

    def test_two_at_the_same_moment(self):
        cookies_ = [self.editor(f"Lia Race {n}")[1] for n in range(4)]
        with ThreadPoolExecutor(4) as pool:
            answers = list(pool.map(lambda c: self.say(c, OTTO).status, cookies_))
        self.assertEqual(sorted(answers), [204, 409, 409, 409])
        self.assertEqual(self.db("SELECT COUNT(*) FROM accounts WHERE person IS NOT NULL")[0][0], 1)

    def test_who_is_not_in_the_tree(self):
        _, editor = self.editor("Mona Nobody")
        for cookie in (editor, self.ada):
            for number in (3, 9999, -1, 10**30):        # 3 is a "?"
                self.assertEqual(self.say(cookie, number).status, 422, number)
            self.assertIsNone(self.session(cookie)["person_id"])

    def test_somebody_who_is_only_in_a_draft(self):
        """The next free number is given in the draft and in live, to two different people."""
        account_id, editor = self.editor("Nils Draft")
        mine = self.edit(editor, "/api/persons", {"first_name": "Only", "last_name": "Drafted"})["id"]
        self.assertEqual(self.say(editor, mine).status, 422)
        theirs = self.edit(self.ada, "/api/persons", {"first_name": "Truly", "last_name": "Living"})["id"]
        self.assertEqual(theirs, mine)
        shown = self.hub("/api/member/tree", cookie=editor).json()
        for project in (None, shown["draft"]):
            self.assertEqual(self.say(editor, mine, project).status, 422, "not the one who has this number in live")
        self.assertIsNone(self.of(account_id))
        self.assertEqual(self.say(self.ada, mine, shown["draft"]).status, 404, "the draft of somebody else")
        self.assertEqual(self.say(editor, theirs, shown["live"]).status, 204, "looking at live")
        self.assertEqual(self.of(account_id), theirs)

    def test_in_a_draft_one_can_still_be_chosen_who_is_in_live(self):
        account_id, editor = self.editor("Olga Draft")
        self.edit(editor, f"/api/persons/{CLARA}", {"occupation": "beekeeper"}, "PATCH")
        self.assertEqual(self.say(editor, CLARA).status, 204)
        self.assertEqual((self.of(account_id), self.session(editor)["person_id"]), (CLARA, CLARA))
        self.assertEqual(self.hub("/api/home", cookie=editor).json()["me"]["id"], CLARA)

    def test_nobody_gains_a_right(self):
        """Every address without a number answers an editor as before, and so does the row of the account."""
        account_id, editor = self.editor("Pia Rights")
        paths = sorted(p for (method, p) in roles.TABLE if method == "GET" and p.startswith("/api/") and "{" not in p)

        def state():
            row = self.db("SELECT role, publishes, code_id, removed_at FROM accounts WHERE id = ?", account_id)
            return row, {p: self.hub(p, cookie=editor).status for p in paths}
        before = state()
        self.set_by_ada(self.id_of(ADA[0]), OTTO)
        self.assertEqual(self.say(editor, CLARA).status, 204)
        self.assertEqual(state(), before)
        self.assertEqual(before[1]["/api/admin/members"], 403)

    def test_an_account_before_the_link_in_the_same_browser(self):
        """The account says it, and the viewer whose link was opened there stays as they are."""
        member_id, link, _ = self.join(self.code())
        account_id, editor = self.editor("Rita Both")
        self.assertEqual(self.say(f"{editor}; {link}", CLARA).status, 204)
        self.assertEqual(self.of(account_id), CLARA)
        self.assertEqual(self.db("SELECT person, claims FROM members WHERE id = ?", member_id), [(None, None)])

    def test_without_a_session_or_from_another_site(self):
        _, editor = self.editor("Sara Site")
        self.assertEqual(self.say(None, CLARA).status, 401)
        self.assertEqual(self.hub("/api/session/person", {"person_id": CLARA}, "PUT", cookie=editor, origin="https://elsewhere.example").status, 403)
        self.assertEqual(self.hub("/api/session/person", {"person_id": CLARA, "id": "x"}, "PUT", cookie=editor).status, 422)
        self.assertIsNone(self.session(editor)["person_id"])


class Limits(FamilyCase):
    def test_too_many_from_one_address(self):
        code, address = self.code(), self.elsewhere()
        with ThreadPoolExecutor(8) as pool:
            answers = list(pool.map(lambda n: self.scan(code, f"Guest {n}", address=address), range(family.MAX_JOINS_ADDRESS + 3)))
        self.assertEqual(sorted(a.status for a in answers), [201] * family.MAX_JOINS_ADDRESS + [429] * 3)
        self.assertGreater(int(next(a for a in answers if a.status == 429).headers["Retry-After"]), 0)
        self.assertEqual(self.scan(code, address=address, cookie=cookies(next(a for a in answers if a.status == 201))["member"]).status, 200,
                         "who is in already is not kept waiting")
        self.assertEqual(self.scan(code).status, 201, "another address goes on")

    def test_too_many_with_one_code(self):
        code = self.code()
        self.db("DELETE FROM sessions")
        self.db("DELETE FROM members WHERE code_id IS NOT NULL")
        with ThreadPoolExecutor(8) as pool:
            answers = list(pool.map(lambda n: self.scan(code, f"Guest {n}"), range(family.MAX_JOINS_CODE + 3)))
        self.assertEqual(sorted(a.status for a in answers), [201] * family.MAX_JOINS_CODE + [429] * 3)
        self.assertEqual(self.scan(self.code()).status, 201, "another code goes on")

    def test_a_ceiling_of_waiting_people(self):
        code = self.code()
        waiting = self.db("SELECT COUNT(*) FROM members WHERE approved_at IS NULL AND revoked_at IS NULL")[0][0]
        for n in range(family.MAX_WAITING - waiting - 1):
            self.db("INSERT INTO members (id, branch_id, name, token_hash, created_at, code_id, sight) VALUES (?, ?, 'W', ?, 1, ?, 'tree')",
                    f"w{n}", self.branch, f"w{n}", code["id"])
        last, _, _ = self.join(code)
        full = self.scan(code)
        self.assertEqual((full.status, full.cookie()), (503, None))
        self.approve(last)
        self.assertEqual(self.scan(code).status, 201)
        self.as_ada(f"/api/admin/codes/{code['id']}/members", method="DELETE")

    def test_guessing_a_code_is_slowed_down(self):
        address = self.elsewhere()
        for n in range(access.MAX_FAILURES):
            self.assertEqual(self.scan(f"guess-{n}", what=("look", "join")[n % 2], address=address).status, 404)
        self.assertEqual(self.scan(self.code(), address=address).status, 429, "a good one as well")

    def test_no_token_is_kept_or_logged(self):
        code = self.code(name="Token Test")
        self.scan(code, what="look")
        member_id, _, _ = self.join(code)
        made = self.as_ada(f"/api/admin/members/{member_id}/password", method="DELETE").json()
        cookie = self.enter(made)
        with contextlib.closing(sqlite3.connect(self.data / "hub.db")) as conn:
            dump = "\n".join(conn.iterdump())
        listed = json.dumps([self.listed(), self.as_ada("/api/admin/codes").json()])
        for secret in (self.token(code), made["path"].split("/")[-1], cookie.split("=")[1]):
            for where in (dump, self.hub.log_path.read_text(), listed):
                self.assertNotIn(secret, where)
            self.assertIn(access.hash_token(secret), dump)
        for where in (dump, self.hub.log_path.read_text(), listed):
            self.assertNotIn(PASSWORD, where)
            self.assertNotIn("scrypt", listed)


class News(ReviewCase):
    """What went live is told only as far as one sees it."""
    send_photo, verdict = test_hub_review.Contributions.send_photo, test_hub_review.Contributions.verdict

    def say(self, kind, **about) -> int:
        body = {"kind": kind, "client_id": f"news-{kind:->16}", **about}
        return self.call("/api/contributions", "POST", body, self.cookie, project=self.live_id())[0]

    def kinds(self) -> dict[str, set[str]]:
        """Sight → what the news of the first page are about."""
        out = {}
        for how in SIGHTS:
            code = self.as_ada("/api/admin/codes", {"name": "A", "sight": how}).json()
            joined = self.hub("/api/family/join", {"token": FamilyCase.token(code), "name": f"Nina {how} {self.elsewhere()}", "password": PASSWORD}, address=self.elsewhere())
            page = json.loads(self.ask("/api/home", cookie=cookies(joined)["member"])[2])
            out[how] = {n["kind"] for n in page["news"]}
        return out

    def test_what_was_sent_in(self):
        self.assertEqual(self.say("story", person=CLARA, text="She sang."), 201)
        self.assertEqual(self.say("correction", person=OTTO, field="occupation", value="miller"), 201)
        self.assertEqual(self.say("relative", person=OTTO, relation="child", first_name="Nora"), 201)
        self.send_photo(picture(7))
        self.assertEqual(len(self.waiting()), 4)
        self.assertEqual(self.verdict(*[(i, "accept", {}) for i in self.waiting()])[0], 200)
        self.assertEqual(self.kinds(), {sight.TREE: {"new_person"}, sight.PHOTOS: {"new_person", "photos"},
                                        sight.EVERYTHING: {"new_person", "person", "photos", "story"}})

    def test_a_proposal(self):
        self.work(CLARA, "beekeeper")
        self.ok(f"/api/persons/{OTTO}/notes", "POST", {"title": "A", "content": "B"})
        self.ok("/api/documents/text", "POST", {"title": "C", "content": "D", "person_id": OTTO})
        self.ok("/api/events", "POST", {"title": "First honey", "date": "1931-07", "person_id": CLARA})
        self.assertEqual(self.decide(self.submit(), rest="accept")[0], 200)
        self.assertEqual(self.kinds(), {sight.TREE: set(), sight.PHOTOS: {"event"},
                                        sight.EVERYTHING: {"event", "story", "document", "person"}})


class Migration(unittest.TestCase):
    def test_an_existing_hub_keeps_its_members(self):
        with tempfile.TemporaryDirectory() as folder:
            data, (token, token_hash), (session, session_hash) = Path(folder), access.new_token(), access.new_token()
            with mock.patch.object(database, "MIGRATIONS", database.MIGRATIONS[:10]):
                database.migrate(data)
            with contextlib.closing(sqlite3.connect(data / database.DB_NAME)) as conn, conn:
                conn.execute("INSERT INTO branches (id, title, created_at) VALUES ('b', 'Oak', 1)")
                conn.execute("INSERT INTO members (id, branch_id, name, can_download, token_hash, created_at, person) "
                             "VALUES ('m', 'b', 'Vera', 1, ?, 7, 'p')", (token_hash,))
                conn.execute("INSERT INTO members (id, branch_id, name, token_hash, created_at, revoked_at) VALUES ('r', 'b', 'Rob', 'r', 7, 8)")
                conn.execute("INSERT INTO sessions (token_hash, member_id, created_at, expires_at) VALUES (?, 'm', 1, ?)",
                             (session_hash, access.now() + 1000))
            seen = []
            for _ in range(2):
                database.migrate(data)
                with contextlib.closing(database.connect(data)) as conn:
                    seen.append("\n".join(conn.iterdump()))
                    (grant,) = access.member_grants(conn, session)
                    self.assertEqual((grant.member_id, grant.member_name, grant.can_download, grant.whole), ("m", "Vera", True, True))
                    self.assertTrue(access.download_for(conn, token).whole)
                    self.assertEqual(tuple(conn.execute("SELECT person, code_id, claims, approved_at FROM members WHERE id = 'm'").fetchone()),
                                     ("p", None, None, 7))
                    with self.assertRaises(access.UnknownToken):
                        access.member_link(conn, "other")
            self.assertEqual(seen[0], seen[1])

    def test_a_link_from_before_has_no_maker_and_goes_on(self):
        with tempfile.TemporaryDirectory() as folder:
            data, (token, token_hash) = Path(folder), access.new_token()
            with mock.patch.object(database, "MIGRATIONS", database.MIGRATIONS[:13]):
                database.migrate(data)
            with contextlib.closing(sqlite3.connect(data / database.DB_NAME)) as conn, conn:
                conn.execute("INSERT INTO branches (id, title, created_at) VALUES ('b', 'Oak', 1)")
                conn.executemany("INSERT INTO accounts (id, name, name_key, role, password_hash, created_at) VALUES (?, ?, ?, 'administrator', 'x', 1)",
                                 [("a", "Ada", "ada"), ("o", "Olga", "olga")])
                conn.execute("INSERT INTO members (id, branch_id, name, token_hash, created_at, approved_at, sight) "
                             "VALUES ('m', 'b', 'Vera', ?, 7, 7, 'everything')", (token_hash,))
            seen = []
            for _ in range(2):
                database.migrate(data)
                with contextlib.closing(database.connect(data)) as conn:
                    seen.append("\n".join(conn.iterdump()))
                    self.assertEqual(tuple(conn.execute("SELECT made_by, opened_at FROM members").fetchone()), (None, None))
            self.assertEqual(seen[0], seen[1])
            with contextlib.closing(database.connect(data)) as conn:
                self.assertTrue(accounts.remove(conn, "o"))
                self.assertEqual(access.member_link(conn, token), "m")

    def test_a_row_that_says_nothing_sees_nothing(self):
        with tempfile.TemporaryDirectory() as folder:
            database.migrate(Path(folder))
            with contextlib.closing(database.connect(Path(folder))) as conn:
                conn.execute("INSERT INTO branches (id, title, created_at) VALUES ('b', 'Oak', 1)")
                conn.execute("INSERT INTO members (id, branch_id, name, token_hash, created_at) VALUES ('m', 'b', 'Vera', 'h', 1)")
                session, _ = access.open_member_session(conn, "m", None)
                (grant,) = access.member_grants(conn, session)
                self.assertEqual((grant.approved, grant.sight), (False, sight.NOTHING))


if __name__ == "__main__":
    unittest.main()
