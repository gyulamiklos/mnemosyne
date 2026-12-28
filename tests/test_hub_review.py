"""The review on the hub: what the administrator is told, what a decision does to live, the history
and the way back, and what viewers and guests send. Points 3 to 5 and 7 of the spec's end-to-end
check are in `WholeWay`."""

import contextlib
import io
import json
import subprocess
import sys
import unittest
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

from PIL import Image as Pil

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
sys.path.insert(0, str(Path(__file__).resolve().parent))

from test_hub import ROOT, in_days
from test_hub_contributions import webm
from test_hub_drafts import (COMMENT, FAIR, HILDA, KARLA, LARGE, LEO,
                             METHODS, UNKNOWN, UNNAMED, WRITES, DraftCase, picture)
from test_hub_live import CLARA, LETTER, OTTO, keys_of
from hub import allowlist, backup, database, history, live


class ReviewCase(DraftCase):
    sent = 0

    def setUp(self):
        self.first = self.db("SELECT COALESCE(MAX(number), 0) FROM history")[0][0]
        super().setUp()

    def clean(self):
        """Live as it was before the test, by the way back itself, and nothing left to decide."""
        self.db("DELETE FROM drafts")
        made = self.db("SELECT id FROM history WHERE number > ? ORDER BY number LIMIT 1", self.first)
        if made:
            self.back(made[0][0])
        for number in (CLARA, OTTO, HILDA):     # the administrator's own changes
            self.work(number, None, self.ada)
        for table in ("submissions", "history"):
            self.db(f"DELETE FROM {table}")
        with contextlib.closing(database.connect(self.data)) as conn:
            history.tidy(conn, self.data, live.Trees())

    def ada_does(self, path, method="GET", body=None, **more):
        return self.ok(path, method, body, self.ada, **more)

    def submit(self, cookie=None, message=None) -> str:
        """The proposal's id."""
        self.ok("/api/draft/submit", "POST", {"message": message}, cookie)
        return next(i["id"] for i in reversed(self.waiting()) if i["what"] == "proposal")

    def waiting(self, state="waiting") -> list[dict]:
        return self.ada_does(f"/api/review?state={state}")["items"]

    def look(self, proposal) -> dict:
        return self.ada_does(f"/api/review/{proposal}")

    def decide(self, proposal, seen=None, **body):
        seen = seen or self.look(proposal)
        return self.call(f"/api/review/{proposal}/decide", "POST", {"version": seen["version"], **body}, self.ada,
                         project=None)

    def back(self, entry, live_id=None):
        return self.call(f"/api/history/{entry}/back", "POST", {"live": live_id or self.live_id()}, self.ada, project=None)

    def live_id(self) -> str:
        return self.db("SELECT tree_id FROM live_tree")[0][0]

    def entries(self) -> list[dict]:
        return self.ada_does("/api/history")["items"]

    def dump(self, tree_id=None) -> list[str]:
        path = live.tree_folder(self.data, tree_id or self.live_id()) / live.DB_NAME
        with contextlib.closing(live.read_only(path)) as db:
            return list(db.iterdump())

    def one(self, seen, kind, action="changed", field=None) -> dict:
        found = [i for i in seen["items"] if (i["kind"], i["action"]) == (kind, action) and field in (None, i["field"])]
        self.assertEqual(len(found), 1, [(i["kind"], i["action"], i["field"]) for i in seen["items"]])
        return found[0]


class WholeWay(ReviewCase):
    def test_points_3_to_5_and_7(self):
        before = self.dump()
        # 3. In the browser only: a person, a photo and an event.
        self.work(CLARA, "beekeeper")
        self.ok(f"/api/persons/{CLARA}", "PATCH", {"nickname": "Bee"})
        photo = self.ok("/api/uploads/photo", "POST", raw=picture(5), about={"filename": "bees.jpg"})["id"]
        self.ok(f"/api/images/{photo}/faces", "POST", {"box": [1, 1, 30, 30], "person_id": CLARA})
        event = self.ok("/api/events", "POST", {"title": "First honey", "date": "1931-07", "person_id": CLARA})["id"]
        self.ok(f"/api/events/{event}/images", "POST", {"image_id": photo})
        proposal = self.submit(message="About Clara")
        self.assertIsNone(self.person(CLARA, self.cookie)["occupation"], "nothing is live yet")

        # 4. It goes back with a message, is corrected and submitted again.
        seen = self.look(proposal)
        self.assertEqual((seen["author"]["name"], seen["message"], seen["count"]), ("Edda Editor", "About Clara", len(seen["items"])))
        self.assertEqual(self.call(f"/api/review/{proposal}/return", "POST", {"version": seen["version"], "message": "Since when?"},
                                   self.ada)[1], {"state": "returned"})
        mine = self.ok("/api/draft")
        self.assertEqual((mine["state"], mine["answer"]), ("returned", "Since when?"))
        self.assertEqual(self.waiting(), [])
        self.work(CLARA, "beekeeper since 1930")

        # 5. Meanwhile the administrator has changed the same field.
        self.work(CLARA, "teacher", self.ada)
        earlier = self.dump()
        self.assertEqual(self.submit(), proposal, "the same draft")
        seen = self.look(proposal)
        work = self.one(seen, "persons", field="occupation")
        self.assertEqual((work["conflict"], work["before"], work["live"], work["after"]),
                         (True, None, "teacher", "beekeeper since 1930"))
        name = self.one(seen, "persons", field="nickname")
        for body in ({"rest": "accept"}, {"choices": {work["id"]: "accept"}, "rest": "accept"}, {}):
            status, answer = self.decide(proposal, seen, **body)
            self.assertEqual(status, 409)
            self.assertIn({"id": work["id"], "reason": "undecided", "because": []}, answer["open"])
        self.assertEqual(self.dump(), earlier, "nothing has happened")

        status, answer = self.decide(proposal, seen, rest="accept", message="Thank you",
                                     choices={work["id"]: {"value": "teacher, beekeeper since 1930"}, name["id"]: "refuse"})
        self.assertEqual((status, answer), (200, {"state": "partly accepted"}))
        for cookie in (self.cookie, self.ada, self.edda):
            clara = self.person(CLARA, cookie)
            self.assertEqual((clara["occupation"], clara["nickname"]), ("teacher, beekeeper since 1930", None))
        shown = next(e for e in self.ok("/api/events", cookie=self.cookie) if e["title"] == "First honey")
        self.assertEqual([p["person_id"] for p in shown["persons"]], [CLARA])
        self.assertEqual(self.ask(f"/api/images/{shown['images'][0]['image_id']}/file", cookie=self.cookie)[0], 200)

        # The editor learns what became of it, and the next change starts a new draft.
        self.assertEqual(self.ok("/api/draft")["state"], None)
        over = self.ok("/api/draft/decided")[0]
        self.assertEqual((over["state"], over["answer"], over["message"]), ("partly accepted", "Thank you", None))
        self.assertEqual({i["field"]: i["decision"] for i in over["items"] if i["kind"] == "persons"},
                         {"occupation": {"value": "teacher, beekeeper since 1930"}, "nickname": "refuse"})

        # 7. Back to the state before, and it is there. And back again.
        after, entry = self.dump(), self.entries()[0]
        self.assertEqual((entry["what"], entry["done_by"], entry["proposed_by"], entry["count"], entry["can_go_back"]),
                         ("proposal", "Ada Admin", ["Edda Editor"], len(seen["items"]) - 1, True))
        said = self.ada_does(f"/api/history/{entry['id']}")["items"]
        self.assertIn(("occupation", "Clara"), [(i["field"], i["record"].get("first_name")) for i in said])
        self.assertNotIn("nickname", [i["field"] for i in said], "a refused one did not go live")
        self.assertEqual(self.back(entry["id"])[0], 200)
        self.assertEqual(self.dump(), earlier)
        self.assertEqual(self.person(CLARA, self.cookie)["occupation"], "teacher")
        undo = self.entries()[0]
        self.assertEqual((undo["what"], undo["done_by"], undo["back_to"]["id"]), ("back", "Ada Admin", entry["id"]))
        self.assertEqual(self.back(undo["id"])[0], 200)
        self.assertEqual(self.dump(), after)
        self.assertEqual(self.ask(f"/api/images/{shown['images'][0]['image_id']}/file", cookie=self.cookie)[0], 200)
        self.assertNotEqual(before, earlier)


class Told(ReviewCase):
    """In words a person can read."""

    def test_who_and_what(self):
        self.work(CLARA, "beekeeper")
        nora = self.ok("/api/persons", "POST", {"first_name": "Nora", "last_name": "Sample", "birth_year": 1995})["id"]
        self.ok("/api/relations", "POST", {"type": "parent", "person_a_id": LEO, "person_b_id": nora})
        self.ok(f"/api/persons/{OTTO}/notes", "POST", {"content": f"Knew @[Clara](#pid-{CLARA})"})
        self.ok("/api/relations/10", "PATCH", {"divorce_year": 1980})
        seen = self.look(self.submit())
        work = self.one(seen, "persons")
        self.assertEqual((work["record"]["first_name"], work["record"]["last_name"], work["field"], work["before"], work["after"]),
                         ("Clara", "Sample", "occupation", None, "beekeeper"))
        card = seen["people"][work["people"][0]]
        self.assertEqual((card["birth_year"], card["death_year"]), (1910, 1990))
        self.assertEqual([p.get("first_name") for p in card["family"]["parents"]], ["Rosa", None], "a '?' stays one")
        self.assertEqual([p["first_name"] for p in card["family"]["children"]], ["Jonas"])
        self.assertEqual(self.ask(f"/api/faces/{card['portrait']['number']}/thumbnail?project={card['portrait']['project']}",
                                  cookie=self.ada)[0], 200)
        new = self.one(seen, "relations", "new")
        self.assertEqual([new["after"][end]["first_name"] for end in ("person_a", "person_b")], ["Leo", "Nora"])
        person = self.one(seen, "persons", "new")
        self.assertEqual(new["needs"], [person["id"]])
        groups = {g["about"].get("first_name"): g["items"] for g in seen["groups"]}
        self.assertEqual(set(groups["Nora"]), {person["id"], new["id"]}, "her relation stands with her")
        self.assertEqual(sum(map(len, groups.values())), len(seen["items"]))
        self.assertEqual(self.one(seen, "person_notes", "new")["after"]["person"]["first_name"], "Otto")
        self.assertFalse(keys_of(seen) & allowlist.PATHS)
        self.assertNotIn("HELDBACK", json.dumps(seen))
        listed = self.waiting()[0]
        self.assertEqual((listed["count"], listed["conflicts"], listed["state"]), (len(seen["items"]), 0, "submitted"))

    def test_every_kind_of_change_can_be_told_and_taken(self):
        for name, steps in WRITES.items():
            path, body = steps[0]
            if len(steps) == 1 and name not in ("delete_person", "merge_persons", "delete_source") and path != "page":
                if path in ("photo", "document"):
                    self.ok(f"/api/uploads/{path}", "POST", raw=picture(), about={"filename": "a.jpg"})
                else:       # some speak of what an earlier one deleted
                    self.assertIn(self.call(path, METHODS.get(name) or name.split()[0], body)[0], (200, 404), name)
        proposal = self.submit()
        seen = self.look(proposal)
        self.assertGreater(len({i["kind"] for i in seen["items"]}), 12)
        for item in seen["items"]:
            self.assertIsNotNone(item["record"], item)
            self.assertNotIn(None, item["along"], item)
        self.assertEqual(sorted(i for g in seen["groups"] for i in g["items"]), sorted(i["id"] for i in seen["items"]))
        self.assertNotIn(None, [g["about"] for g in seen["groups"]] + list(seen["people"].values()))
        self.assertFalse(keys_of(seen) & allowlist.PATHS)
        draft = self.tree()["draft"]
        wanted = {t: self.rows(draft, f"SELECT COUNT(*) FROM {t}") for t in ("persons", "events", "documents", "images", "citations")}
        self.assertEqual(self.decide(proposal, seen, rest="accept"), (200, {"state": "accepted"}))
        self.assertEqual({t: self.rows(self.live_id(), f"SELECT COUNT(*) FROM {t}") for t in wanted}, wanted)
        self.assertFalse(keys_of(self.look(proposal)) & allowlist.PATHS)

    def test_a_deletion_says_what_goes_along(self):
        self.ok(f"/api/persons/{KARLA}", "DELETE")
        seen = self.look(self.submit())
        gone = self.one(seen, "persons", "deleted")
        self.assertEqual((gone["record"]["first_name"], gone["live"]["birth_date"]), ("Karla", "1942"))
        self.assertEqual({a["kind"] for a in gone["along"]}, {"relations"})
        self.assertIn("Jonas", json.dumps(gone["along"]))

    def test_an_editor_reads_their_own_changes(self):
        self.assertEqual(self.call("/api/draft/told")[0], 404, "no draft yet")
        self.work(CLARA, "beekeeper")
        self.ok(f"/api/persons/{KARLA}", "DELETE")
        self.work(CLARA, "teacher", self.ada)
        told = self.ok("/api/draft/told")
        self.assertEqual([i["id"] for i in told["items"]], [i["id"] for i in self.changes()], "the ids by which they are undone")
        work, gone = self.one(told, "persons", field="occupation"), self.one(told, "persons", "deleted")
        self.assertEqual((work["record"]["first_name"], work["before"], work["after"]), ("Clara", None, "beekeeper"))
        self.assertNotIn("teacher", json.dumps([work["before"], work["after"], work.get("live")]))
        self.assertEqual((gone["record"]["first_name"], {a["kind"] for a in gone["along"]}), ("Karla", {"relations"}))
        self.assertFalse(keys_of(told) & allowlist.PATHS)
        for card in told["people"].values():
            if card["portrait"]:
                self.assertEqual(self.ask(f"/api/faces/{card['portrait']['number']}/thumbnail?project={card['portrait']['project']}",
                                          cookie=self.edda)[0], 200)
        self.assertEqual(self.call("/api/draft/told", cookie=self.emma)[0], 404, "nobody else's")
        self.submit()
        self.assertEqual(len(self.ok("/api/draft/told")["items"]), 2, "also while it waits")

    def test_who_made_the_other_value_of_a_conflict(self):
        def who(says):
            """What a conflict says after `says` has changed live."""
            self.work(CLARA, "beekeeper")
            says()
            proposal = self.submit()
            item = self.one(self.look(proposal), "persons", field="occupation")
            self.assertTrue(item["conflict"])
            self.decide(proposal, rest="refuse")
            self.work(CLARA, None, self.ada)
            return item["live_by"]

        def emma(**body):
            self.work(CLARA, "teacher", self.emma)
            proposal = self.submit(self.emma)
            seen = self.look(proposal)
            self.assertNotIn("live_by", seen["items"][0], "only where there is a conflict")
            self.assertEqual(self.decide(proposal, seen, **body)[0], 200)

        def emma_and_ada():
            emma(rest="accept")
            self.work(CLARA, "baker", self.ada)

        def there_and_back():
            emma(rest="accept")
            self.work(CLARA, "baker", self.ada)
            self.assertEqual(self.back(self.entries()[0]["id"])[0], 200)

        self.assertEqual(who(lambda: self.work(CLARA, "teacher", self.ada)), {"names": ["Ada Admin"]})
        self.assertEqual(who(lambda: emma(rest="accept")), {"names": ["Emma Second"]})
        self.assertEqual(who(emma_and_ada), {"names": ["Ada Admin"]}, "she wrote over it")
        self.assertIsNone(who(there_and_back))

    def test_the_pictures_of_a_proposal_open_for_the_administrator_only_while_it_waits(self):
        photo = self.ok("/api/uploads/photo", "POST", raw=picture(6), about={})["id"]
        draft = self.tree()["draft"]
        path = f"/api/images/{photo}/view?project={draft}"
        self.assertEqual(self.ask(path, cookie=self.ada)[0], 404, "not submitted")
        proposal = self.submit()
        seen = self.look(proposal)
        new = self.one(seen, "images", "new")["record"]
        self.assertEqual((new["number"], new["project"]), (photo, draft))
        self.assertEqual(self.ask(path, cookie=self.ada)[0], 200)
        for cookie in (self.cookie, self.emma):
            self.assertEqual(self.ask(path, cookie=cookie)[0], 404)
        self.assertEqual(self.call(f"/api/persons/{CLARA}", "PATCH", {"sex": "F"}, self.ada, project=draft)[0], 409)
        self.call(f"/api/review/{proposal}/return", "POST", {"version": seen["version"], "message": "?"}, self.ada)
        self.assertEqual(self.ask(path, cookie=self.ada)[0], 404, "it is the editor's own again")
        self.assertEqual(self.look(proposal)["items"], [])


class Deciding(ReviewCase):
    def test_everything_at_once(self):
        self.work(CLARA, "beekeeper")
        self.ok(f"/api/persons/{LEO}", "DELETE")
        self.ok(f"/api/documents/{LETTER}/text", "PUT", {"content": "Dear all"})
        wanted = {t: self.rows(self.tree()["draft"], f"SELECT * FROM {t} ORDER BY id") for t in ("persons", "relations", "documents")}
        self.assertEqual(self.decide(self.submit(), rest="accept"), (200, {"state": "accepted"}))
        for table, rows in wanted.items():
            self.assertEqual(self.rows(self.live_id(), f"SELECT * FROM {table} ORDER BY id"), rows)
        self.assertEqual(self.ok(f"/api/documents/{LETTER}/text", cookie=self.cookie)["content"], "Dear all")

    def test_rejected(self):
        trees, files, before = self.trees(), self.files(), self.dump()
        self.work(CLARA, "beekeeper")
        self.ok("/api/uploads/photo", "POST", raw=picture(4), about={})
        proposal = self.submit()
        path = f"/api/review/{proposal}/reject"
        self.assertEqual(self.call(path, "POST", {"version": self.look(proposal)["version"], "message": "Not ours"}, self.ada),
                         (200, {"state": "rejected"}))
        self.assertEqual((self.dump(), self.trees(), self.files(), self.entries()), (before, trees, files, []))
        self.assertEqual([(i["state"], i["answer"], i["count"]) for i in self.waiting("decided")], [("rejected", "Not ours", 2)])
        self.assertEqual({i["decision"] for i in self.look(proposal)["items"]}, {"refuse"})
        self.assertEqual(self.ok("/api/draft")["state"], None)

    def test_what_hangs_on_a_refused_one(self):
        nora = self.ok("/api/persons", "POST", {"first_name": "Nora"})["id"]
        self.ok("/api/relations", "POST", {"type": "parent", "person_a_id": LEO, "person_b_id": nora})
        self.work(CLARA, "beekeeper")
        proposal, before = self.submit(), self.dump()
        seen = self.look(proposal)
        person, relation = self.one(seen, "persons", "new"), self.one(seen, "relations", "new")
        trees = self.trees()
        status, answer = self.decide(proposal, seen, rest="accept", choices={person["id"]: "refuse"})
        self.assertEqual((status, answer["open"]),
                         (409, [{"id": relation["id"], "reason": "needs", "because": [person["id"]]}]))
        self.assertEqual((self.dump(), self.trees()), (before, trees))
        self.assertEqual(self.decide(proposal, seen, rest="accept", choices={person["id"]: "refuse", relation["id"]: "refuse"}),
                         (200, {"state": "partly accepted"}))
        self.assertEqual(self.person(CLARA, self.cookie)["occupation"], "beekeeper")
        self.assertNotIn("Nora", [p["first_name"] for p in self.ok("/api/persons", cookie=self.cookie)])

    def test_either_value_of_a_conflict(self):
        for says, result, state in (("draft", "beekeeper", "accepted"), ("live", "teacher", "rejected"),
                                    ({"value": "both"}, "both", "partly accepted")):
            self.work(CLARA, "beekeeper")
            self.work(CLARA, "teacher", self.ada)
            proposal = self.submit()
            conflict = self.look(proposal)["items"][0]["id"]
            for bad in ({"value": 5}, "theirs"):
                self.assertEqual(self.decide(proposal, choices={conflict: bad})[0], 422, bad)
            self.assertEqual(self.decide(proposal, choices={conflict: says}), (200, {"state": state}))
            self.assertEqual(self.person(CLARA, self.cookie)["occupation"], result)
            self.work(CLARA, None, self.ada)

    def test_a_third_value_has_to_fit(self):
        """In the review and in the editor's own update alike."""
        source = self.ada_does("/api/sources", "POST", {"title": "Web page"})["id"]
        self.addCleanup(self.call, f"/api/sources/{source}", "DELETE", None, self.ada)
        for path, field, mine, theirs, bad, good, column in (
                (f"/api/sources/{source}", "url", "https://a.example", "https://b.example", "javascript:alert(1)",
                 "https://c.example", "sources.url"),
                (f"/api/images/{LARGE}", "date", "1950-01-01T00:00:00", "1951-01-01T00:00:00", "about 1950",
                 "1952", "images.given_date")):
            self.ok(path, "PATCH", {field: mine})
            self.ok(path, "PATCH", {field: theirs}, self.ada)
            conflict = self.ok("/api/draft/conflicts")[0]["id"]
            self.assertEqual(self.call("/api/draft/update", "POST", {"choices": {conflict: {"value": bad}}})[0], 422, field)
            proposal = self.submit()
            for wrong in (bad, 1950):
                self.assertEqual(self.decide(proposal, choices={conflict: {"value": wrong}})[0], 422, field)
            self.assertEqual(self.decide(proposal, choices={conflict: {"value": good}})[0], 200, field)
            table, name = column.split(".")
            self.assertIn(good, self.rows(self.live_id(), f"SELECT {name} FROM {table} WHERE id = {path.split('/')[-1]}")[0][0])
            self.ok("/api/images?limit=200", cookie=self.cookie)
            self.ok("/api/sources", cookie=self.cookie)

    def test_an_old_page_decides_nothing(self):
        self.work(CLARA, "beekeeper")
        self.work(OTTO, "miller")
        proposal = self.submit()
        old = self.look(proposal)
        self.work(CLARA, "teacher", self.ada)
        before = self.dump()
        for what, more in (("decide", {"rest": "accept"}), ("return", {"message": "x"}), ("reject", {})):
            status, answer = self.call(f"/api/review/{proposal}/{what}", "POST", {"version": old["version"], **more}, self.ada)
            self.assertEqual((status, answer), (409, {"detail": history.CHANGED_SINCE}), what)
        self.assertEqual((self.dump(), self.waiting()[0]["state"]), (before, "submitted"))
        # Returned and submitted again: what the other window shows is not what waits now.
        old = self.look(proposal)
        self.call(f"/api/review/{proposal}/return", "POST", {"version": old["version"], "message": "?"}, self.ada)
        self.assertEqual(self.decide(proposal, old, rest="refuse")[0], 409)
        self.work(OTTO, "innkeeper")
        self.submit()
        self.assertEqual(self.decide(proposal, old, rest="refuse")[0], 409)
        self.assertEqual(self.decide(proposal, rest="refuse")[0], 200)
        status, answer = self.decide(proposal, {"version": "x"}, rest="accept")
        self.assertEqual((status, answer), (409, {"detail": "This is rejected already"}))

    def test_two_administrators_at_the_same_moment(self):
        self.work(CLARA, "beekeeper")
        proposal = self.submit()
        body = json.dumps({"version": self.look(proposal)["version"], "rest": "accept"}).encode()

        def go(_):
            return self.ask(f"/api/review/{proposal}/decide", "POST", body, cookie=self.ada, Content_Type="application/json")[0]
        with ThreadPoolExecutor(6) as pool:
            self.assertEqual(sorted(pool.map(go, range(6))), [200] + [409] * 5)
        self.assertEqual(len(self.entries()), 1)

    def test_only_an_administrator(self):
        self.work(CLARA, "beekeeper")
        proposal = self.submit()
        seen = self.look(proposal)
        for path, method, body in (("/api/review", "GET", None), (f"/api/review/{proposal}", "GET", None),
                                   (f"/api/review/{proposal}/decide", "POST", {"version": seen["version"], "rest": "accept"}),
                                   ("/api/history", "GET", None)):
            for cookie in (self.edda, self.emma, self.cookie):
                self.assertEqual(self.call(path, method, body, cookie, project=None)[0], 403, path)
        self.assertEqual(self.ok("/api/draft/decided", cookie=self.emma), [])
        self.assertEqual(self.call("/api/review/nothing", cookie=self.ada)[0], 404)

    def test_a_draft_that_is_not_submitted_is_nobody_elses_affair(self):
        self.work(CLARA, "beekeeper")
        draft = self.db("SELECT id FROM drafts")[0][0]
        self.assertEqual(self.call(f"/api/review/{draft}", cookie=self.ada)[0], 404)
        self.assertEqual(self.call(f"/api/review/{draft}/reject", "POST", {"version": "x"}, self.ada)[0], 404)

    def test_open_pages_and_other_drafts_go_on(self):
        """What is accepted gives live another id. Whoever had it open does not notice."""
        old = self.live_id()
        self.work(OTTO, "miller", self.emma)
        self.work(CLARA, "beekeeper")
        self.decide(self.submit(), rest="accept")
        self.assertNotEqual(self.live_id(), old)
        self.assertEqual(self.person(CLARA, self.cookie, project=old)["occupation"], "beekeeper", "of now, not of then")
        self.ok(f"/api/persons/{HILDA}", "PATCH", {"occupation": "weaver"}, self.ada, project=old)
        self.assertEqual(self.person(HILDA, self.cookie)["occupation"], "weaver")
        self.assertEqual(self.ok("/api/draft", cookie=self.emma)["live_moved"], True)
        self.assertEqual(self.decide(self.submit(self.emma), rest="accept")[0], 200)
        self.assertEqual([self.person(n, self.cookie)["occupation"] for n in (OTTO, CLARA)], ["miller", "beekeeper"])
        first = self.entries()[-1]["id"]
        self.back(first)
        for method, status in (("GET", 404), ("PATCH", 409)):       # a number may be somebody else now
            self.assertEqual(self.call(f"/api/persons/{HILDA}" if method == "PATCH" else "/api/persons", method,
                                       {"sex": "F"} if method == "PATCH" else None, self.ada, project=old)[0], status)


class Back(ReviewCase):
    def put_live(self, what):
        self.work(CLARA, what)
        self.assertEqual(self.decide(self.submit(), rest="accept")[0], 200)

    def test_only_the_last_twenty_are_kept(self):
        for n in range(history.KEPT + 2):
            self.put_live(f"work {n}")
        entries = self.entries()
        self.assertEqual([e["can_go_back"] for e in entries], [True] * history.KEPT + [False] * 2)
        self.assertEqual(len(self.trees()), history.KEPT + 1)
        self.assertEqual(self.back(entries[-1]["id"])[0], 409)
        self.assertEqual(self.back(entries[history.KEPT - 1]["id"])[0], 200)
        self.assertEqual(self.person(CLARA, self.cookie)["occupation"], "work 1")
        self.db("UPDATE history SET kept = 0 WHERE number <= ?", self.first + 2)
        self.work(CLARA, None, self.ada)
        self.db("DELETE FROM history")

    def test_not_from_an_old_page(self):
        self.put_live("beekeeper")
        old, entry = self.live_id(), self.entries()[0]["id"]
        self.put_live("miller")
        self.assertEqual(self.back(entry, old), (409, {"detail": history.CHANGED_SINCE}))
        self.assertEqual(self.person(CLARA, self.cookie)["occupation"], "miller")
        self.assertEqual(self.back("nothing")[0], 404)

    def test_what_was_changed_directly_can_be_had_back(self):
        self.put_live("beekeeper")
        self.work(OTTO, "miller", self.ada)
        self.back(self.entries()[0]["id"])
        self.assertIsNone(self.person(OTTO, self.cookie)["occupation"])
        self.back(self.entries()[0]["id"])
        self.assertEqual(self.person(OTTO, self.cookie)["occupation"], "miller")

    def test_a_draft_begun_before_going_back(self):
        nora = self.ada_does("/api/persons", "POST", {"first_name": "Early"})["id"]
        self.addCleanup(self.call, f"/api/persons/{nora}", "DELETE", None, self.ada)
        self.put_live("beekeeper")
        self.work(CLARA, "miller", self.emma)
        self.back(self.entries()[0]["id"])
        seen = self.look(self.submit(self.emma))
        self.assertEqual([(i["before"], i["live"], i["after"], i["conflict"]) for i in seen["items"]],
                         [("beekeeper", None, "miller", True)])

    def test_kept_states_survive_a_restart_and_are_in_a_backup(self):
        photo = self.ok("/api/uploads/photo", "POST", raw=picture(3), about={})["id"]
        self.decide(self.submit(), rest="accept")
        self.back(self.entries()[0]["id"])
        self.assertEqual(self.ask(f"/api/images/{photo}/file", cookie=self.cookie)[0], 404)
        trees, files = self.trees(), self.files()
        self.assertEqual(len(trees), 3)
        copy = self.root / "backup-with-history"
        backup.snapshot(self.data, copy)
        self.assertEqual(backup.problems(copy), [])
        self.assertEqual({f.name for f in (copy / "files").iterdir()}, files)
        self.hub.stop()
        self.hub.start()
        self.assertEqual((self.trees(), self.files()), (trees, files))
        self.back(self.entries()[0]["id"])
        self.assertEqual(self.ask(f"/api/images/{photo}/file", cookie=self.cookie)[0], 200, "the photo is there again")


CRASH = """
import os, pathlib, sys
from hub import database, drafts, history, live, review
data, when, account = pathlib.Path(sys.argv[1]), sys.argv[2], sys.argv[3]
conn = database.connect(data)
leave = lambda *a, **k: os._exit(7)
if when == 'before the copy is live':
    history.go_live = leave
elif when == 'inside the transaction':
    review._close = leave
else:
    history.tidy = leave
own = conn.execute("SELECT * FROM drafts").fetchone()
tree = drafts.Access(data, live.Trees(), conn, live.current(conn)['tree_id'], account, False, None)
seen = review.version(own, drafts.versions(data, own, tree.live_id).against_live())
review.decide(tree, own['id'], seen, {}, 'accept', None)
"""


class NumbersOnce(ReviewCase):
    """A page that still shows somebody who was deleted must not write on whoever came after them."""

    def add(self, cookie, first="Nora") -> int:
        return self.ok("/api/persons", "POST", {"first_name": first, "last_name": "Sample"}, cookie)["id"]

    def test_of_somebody_deleted_directly(self):
        first = self.add(self.ada)
        self.ada_does(f"/api/persons/{first}", "DELETE")
        second = self.add(self.ada, "Nelly")
        self.addCleanup(self.call, f"/api/persons/{second}", "DELETE", cookie=self.ada)
        self.assertGreater(second, first)
        self.assertEqual(self.call(f"/api/persons/{first}", "PATCH", {"occupation": "baker"}, self.ada)[0], 404)

    def test_of_somebody_deleted_by_a_proposal(self):
        first = self.add(self.ada)
        self.ok(f"/api/persons/{first}", "DELETE")
        self.assertEqual(self.decide(self.submit(), rest="accept")[0], 200)
        self.assertGreater(self.add(self.ada, "Nelly"), first)
        self.assertGreater(self.add(self.edda, "Nina"), first, "nor in the next draft")


class Interrupted(ReviewCase):
    def test_all_of_a_decision_or_nothing(self):
        self.work(CLARA, "beekeeper")
        self.submit()
        ada = self.db("SELECT id FROM accounts WHERE name = 'Ada Admin'")[0][0]
        for when, done in (("before the copy is live", False), ("inside the transaction", False), ("afterwards", True)):
            self.hub.stop()
            died = subprocess.run([sys.executable, "-c", CRASH, str(self.data), when, ada], cwd=ROOT, capture_output=True, text=True)
            self.assertEqual(died.returncode, 7, died.stderr)
            self.hub.start()
            self.assertEqual(self.person(CLARA, self.cookie)["occupation"], "beekeeper" if done else None, when)
            self.assertEqual((len(self.waiting()), len(self.entries())), (0, 1) if done else (1, 0), when)
            self.assertEqual(len(self.trees()), 2 if done else 3, when)


class Contributions(ReviewCase):
    def setUp(self):
        super().setUp()
        self.guest = self.enter(self.event())

    def say(self, kind, status=201, project="live", **about):
        Contributions.sent += 1
        return self.call("/api/contributions", "POST", {"kind": kind, "client_id": f"client-{self.sent:012}", **about}, self.cookie,
                         project=self.live_id() if project == "live" else project)[0]

    def send_photo(self, raw, cookie=None, **about):
        path = "/api/contributions/photo" if cookie is None else "/api/event/photos"
        self.assertEqual(self.call(path, "POST", cookie=cookie or self.cookie, raw=raw, about=about, project=None)[0], 201)

    def verdict(self, *decisions, project="live"):
        """`(contribution, how, {options})`"""
        body = {"decisions": [{"id": c["id"], "version": c["version"], "decision": how, **more} for c, how, more in decisions]}
        return self.call("/api/review/contributions", "POST", body, self.ada, project=self.live_id() if project == "live" else project)

    def take(self, contribution, **more):
        status, answer = self.verdict((contribution, "accept", more))
        self.assertEqual(status, 200, answer)

    def only(self) -> dict:
        items = self.waiting()
        self.assertEqual([i["what"] for i in items], ["contribution"])
        return items[0]

    def test_a_correction(self):
        self.assertEqual(self.say("correction", person=CLARA, field="occupation", value="beekeeper"), 201)
        sent = self.only()
        self.assertEqual((sent["author"], sent["person"]["first_name"], sent["present_value"], sent["suggested_value"], sent["conflict"]),
                         ("Test Member", "Clara", "", "beekeeper", False))
        self.assertIsNone(self.person(CLARA, self.cookie)["occupation"])
        before = self.dump()
        self.take(sent)
        self.assertEqual(self.person(CLARA, self.cookie)["occupation"], "beekeeper")
        entry = self.entries()[0]
        self.assertEqual((entry["what"], entry["done_by"], entry["proposed_by"], entry["count"]),
                         ("contributions", "Ada Admin", ["Test Member"], 1))
        self.assertEqual(self.ada_does(f"/api/history/{entry['id']}")["items"][0]["suggested_value"], "beekeeper")
        self.back(entry["id"])
        self.assertEqual(self.dump(), before)

    def test_a_correction_of_something_that_has_changed(self):
        self.say("correction", person=CLARA, field="occupation", seen="", value="beekeeper")
        old = self.only()
        self.work(CLARA, "teacher", self.ada)
        self.assertEqual(self.verdict((old, "accept", {}))[1]["detail"], history.CHANGED_SINCE)
        now = self.only()
        self.assertEqual((now["present_value"], now["conflict"]), ("teacher", True))
        status, answer = self.verdict((now, "accept", {}))
        self.assertEqual((status, answer["id"]), (409, now["id"]), "a conflict is not decided silently")
        self.take(now, replaces="teacher", value="teacher and beekeeper")
        self.assertEqual(self.person(CLARA, self.cookie)["occupation"], "teacher and beekeeper")

    def test_a_story_a_name_and_a_relative(self):
        self.say("story", person=CLARA, text="She sang. [x](http://example.org)")
        box = json.loads(self.rows(self.live_id(), f"SELECT bbox_json FROM faces WHERE id = {UNNAMED}")[0][0])
        self.assertEqual(self.say("identify", photo=LARGE, box=box, person=KARLA), 201)
        self.say("relative", person=LEO, relation="child", first_name="Nora", birth_date="1995. 3. 2.", note="Our youngest")
        items = self.waiting()
        self.assertEqual({i["kind"] for i in items}, {"story", "identify", "relative"})
        before = len(self.trees())
        self.assertEqual(self.verdict(*[(i, "accept", {}) for i in items])[0], 200)
        self.assertEqual(len(self.trees()), before + 1, "one step for all of them")
        note = next(n for n in self.ok(f"/api/persons/{CLARA}/notes", cookie=self.cookie) if n["title"] == "Test Member")
        self.assertEqual(note["content"], "She sang. [x] (http://example.org)")
        self.assertIn(KARLA, [p["person_id"] for p in self.ok(f"/api/images/{LARGE}/persons", cookie=self.cookie)])
        nora = next(p for p in self.ok("/api/persons", cookie=self.cookie) if p["first_name"] == "Nora")
        self.assertEqual((nora["birth_date"], nora["birth_year"]), ("1995-03-02", 1995))
        self.assertIn((LEO, nora["id"]), [(r["person_a_id"], r["person_b_id"]) for r in self.ok("/api/relations", cookie=self.cookie)])

    def test_photos_of_guests_and_viewers(self):
        self.send_photo(picture(1), self.guest, author="Gerda Guest", note="At the well")
        self.send_photo(picture(2, "PNG"), self.guest, author="Gerda Guest", note="At the well")
        self.send_photo(picture(3))
        items = self.waiting()
        self.assertEqual([i["author"] for i in items], ["Gerda Guest", "Gerda Guest", "Test Member"])
        path = f"/api/review/contributions/{items[1]['id']}/file"
        _, headers, shown = self.ask(path, cookie=self.ada)
        self.assertEqual((headers["Content-Type"], Pil.open(io.BytesIO(shown)).size), ("image/jpeg", (120, 80)))
        for cookie in (self.edda, self.cookie):
            self.assertEqual(self.ask(path, cookie=cookie)[0], 403)
        self.assertEqual(self.verdict((items[0], "accept", {"event_id": FAIR}), (items[1], "accept", {"date": "1950-06-01T00:00:00"}),
                                      (items[2], "refuse", {}))[0], 200)
        fair = next(e for e in self.ok("/api/events", cookie=self.cookie) if e["id"] == FAIR)
        new = self.rows(self.live_id(), "SELECT id, COALESCE(given_date, exif_date) FROM images ORDER BY id DESC LIMIT 2")[::-1]
        self.assertEqual([date[:10] for _, date in new], ["1999-08-07", "1950-06-01"], "of the camera, and as chosen")
        self.assertEqual([number in [i["image_id"] for i in fair["images"]] for number, _ in new], [True, False])
        stored = b"".join((self.data / "files" / f).read_bytes() for f in self.files())
        self.assertNotIn(COMMENT, stored)
        notes = [d for d in self.ok("/api/documents", cookie=self.cookie) if d["title"] == "Gerda Guest"]
        self.assertEqual([len(d["images"]) for d in notes], [2], "the same words are one text")
        self.assertEqual(self.db("SELECT COUNT(*) FROM submissions WHERE waiting_bytes > 0"), [(1,)])
        self.assertEqual(len(list((self.data / "submissions").glob("*/*.*"))), 1, "only the refused one keeps its file")

        refused = next(i for i in self.waiting("decided") if i["status"] == "rejected")
        self.assertEqual(self.verdict((refused, "accept", {}))[0], 409)
        self.assertEqual(self.verdict((refused, "reopen", {}))[0], 200)
        self.take(self.only())
        self.assertEqual(self.waiting(), [])

    def test_a_photo_that_going_back_took_away_may_come_again(self):
        path = "/api/contributions/photo"
        for expected in (1, 0):
            self.assertEqual(self.call(path, "POST", cookie=self.cookie, raw=picture(5), about={}, project=None)[0], 201)
            self.assertEqual(len(self.waiting()), expected, "and a repetition of one that is there does not")
            if expected:
                self.take(self.only())
        self.assertEqual(self.back(self.entries()[0]["id"])[0], 200)
        self.assertEqual(self.call(path, "POST", cookie=self.cookie, raw=picture(5), about={}, project=None)[0], 201)
        self.take(self.only())

    def test_two_links_in_one_browser(self):
        """What the second one sends must not carry the name of the first."""
        aunt = self.enter(self.member("Old Aunt"))
        self.db("UPDATE members SET created_at = created_at - 60 WHERE name = 'Old Aunt'")
        cousin = self.enter(self.member("Young Cousin"), aunt)
        self.assertEqual(self.call("/api/contributions", "POST", {"kind": "story", "client_id": "client-two-links", "person": CLARA,
                                                                  "text": "Hello"}, cousin, project=self.live_id())[0], 201)
        self.assertEqual(self.only()["author"], "Young Cousin")

    def test_no_links_while_the_branch_is_revoked(self):
        self.addCleanup(self.db, "UPDATE branches SET revoked_at = NULL WHERE id = ?", self.branch)
        self.db("UPDATE branches SET revoked_at = 1 WHERE id = ?", self.branch)
        for path, body in (("/api/admin/invitations", {"name": "Vera", "role": "viewer"}),
                           ("/api/admin/gatherings", {"name": "Party", "expires_at": in_days(2)})):
            status, answer = self.call(path, "POST", body, self.ada, project=None)
            self.assertEqual(status, 409, (path, answer))

    def test_a_recording(self):
        path = "/api/contributions/recording"
        about = {"client_id": "client-recording-01", "person": CLARA}
        self.assertEqual(self.call(path, "POST", cookie=self.cookie, raw=webm(b"A_OPUS"), about=about, project=self.live_id())[0], 201)
        sent = self.only()
        _, headers, sound = self.ask(f"/api/review/contributions/{sent['id']}/file", cookie=self.ada)
        self.assertEqual((headers["Content-Type"], sound), ("audio/webm", webm(b"A_OPUS")))
        self.take(sent, title="How it was")
        document = next(d for d in self.ok(f"/api/persons/{CLARA}/documents", cookie=self.cookie) if d["title"] == "How it was")
        self.assertEqual(self.ask(f"/api/documents/{document['id']}/file", cookie=self.cookie)[2], webm(b"A_OPUS"))

    def test_all_or_none(self):
        self.say("correction", person=CLARA, field="occupation", value="beekeeper")
        self.say("correction", person=CLARA, field="birth_date", seen="1910", value="long ago")
        first, second = self.waiting()
        before, files = self.dump(), self.files()
        status, answer = self.verdict((first, "accept", {}), (second, "accept", {}))
        self.assertEqual((status, answer["id"]), (422, second["id"]))
        self.assertEqual((self.dump(), self.files(), len(self.waiting()), self.entries()), (before, files, 2, []))
        self.assertEqual(self.verdict((first, "accept", {}), (second, "accept", {"value": "1910-05"}))[0], 200)
        self.assertEqual(self.person(CLARA, self.cookie)["birth_date"], "1910-05")

    def test_twice_and_from_an_old_page(self):
        self.say("correction", person=CLARA, field="occupation", value="beekeeper")
        sent, old = self.only(), self.live_id()
        self.take(sent)
        self.assertEqual(self.verdict((sent, "accept", {}))[0], 409)
        self.assertEqual(len(self.entries()), 1)
        self.say("correction", person=CLARA, field="nickname", value="Bee")
        self.back(self.entries()[0]["id"])
        self.assertEqual(self.verdict((self.only(), "accept", {}), project=old)[0], 409, "its numbers may mean others")
        self.assertEqual(self.verdict((self.only(), "accept", {}), project=None)[0], 409)

    def test_what_cannot_be_sent(self):
        for status, more in ((404, {"person": UNKNOWN}), (404, {"person": 9999}), (404, {"person": 10**30}),
                             (422, {"person": self.stable("persons", CLARA)}), (422, {"person": True}), (422, {}),
                             (422, {"person": CLARA, "path": "/etc"})):
            self.assertEqual(self.say("story", text="x", **more), status, more)
        self.assertEqual(self.say("identify", photo=LARGE, box=[0, 0, 1, 1], person=KARLA), 404, "there is no face")
        self.assertEqual(self.say("story", person=CLARA, text="x", project=None), 422)
        self.assertEqual(self.say("story", person=CLARA, text="x", project="other"), 409)
        for cookie in (self.edda, self.ada):
            self.assertEqual(self.call("/api/contributions", "POST", {}, cookie)[0], 403)
        self.assertEqual(self.waiting(), [])

    def test_what_other_branches_send_is_not_in_the_list(self):
        other = self.enter(self.event(key=self.other_key))
        self.send_photo(picture(9), other, author="A stranger")
        self.assertEqual(self.waiting(), [])
        foreign = self.db("SELECT id FROM submissions")[0][0]
        self.assertEqual(self.ask(f"/api/review/contributions/{foreign}/file", cookie=self.ada)[0], 404)
        self.assertEqual(self.verdict(({"id": foreign, "version": "x"}, "accept", {}))[0], 404)

    def test_in_one_list_with_the_proposals(self):
        self.say("story", person=CLARA, text="x")
        self.work(CLARA, "beekeeper")
        self.submit()
        self.assertEqual({i["what"] for i in self.waiting()}, {"proposal", "contribution"})
        page = self.ada_does("/api/review?limit=1&offset=1")
        self.assertEqual((page["total"], len(page["items"])), (2, 1))


if __name__ == "__main__":
    unittest.main()
