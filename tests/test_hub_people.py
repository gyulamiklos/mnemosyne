"""The tree and one person as the page of the hub draws them."""

import json
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
sys.path.insert(0, str(Path(__file__).resolve().parent))

from sample_family import CLARA as CLARAS_PHOTO, GROUP, MARKER, OTTO as OTTOS_PHOTO, PLACEHOLDERS
from test_hub_drafts import EMIL, HILDA, JONAS, KARLA, LARGE, LEO, UNKNOWN, ROSA, DraftCase
from test_hub_live import CLARA, LETTER, OTTO, LiveCase, keys_of
from backend import hub_package, hub_sync
from hub import allowlist, live

NAMES = {"id", "is_placeholder", "name", "title", "last_name", "first_name", "middle_name", "nickname"}
IN_THE_TREE = NAMES | {"sex", "birth_year", "birth_date", "birth_place", "death_year", "death_date", "face", "face_shape"}


class Everybody(DraftCase):
    def whole(self, cookie=None, **more) -> dict:
        return self.ok("/api/tree", cookie=cookie or self.cookie, **more)

    def test_who_is_there_and_nothing_held_back(self):
        trees = [self.whole(cookie) for cookie in (self.ada, self.edda, self.cookie)]
        self.assertEqual(trees[0], trees[1])
        self.assertEqual(trees[0], trees[2])
        tree = trees[0]
        self.assertEqual(tree["tree"], self.tree()["live"])
        people = {p["id"]: p for p in tree["people"]}
        self.assertEqual({i for i, p in people.items() if p.get("is_placeholder")}, PLACEHOLDERS)
        for i, p in people.items():
            self.assertLessEqual(set(p), {"id", "is_placeholder"} if i in PLACEHOLDERS else IN_THE_TREE)
            self.assertNotIn(None, p.values(), "what is empty is left out")
        self.assertEqual((people[CLARA]["first_name"], people[CLARA]["birth_year"]), ("Clara", 1910))
        self.assertIn("face", people[CLARA])
        self.assertTrue(0.4 <= people[CLARA]["face_shape"] <= 2.5)
        pairs = {(r["type"], r["a"], r["b"]) for r in tree["relations"]}
        self.assertTrue({("spouse", OTTO, HILDA), ("parent", ROSA, CLARA), ("parent", UNKNOWN, CLARA)} <= pairs)
        self.assertEqual(next(r for r in tree["relations"] if r["a"] == JONAS and r["b"] == KARLA)["marriage_year"], 1965)
        self.assertLessEqual({i for r in tree["relations"] for i in (r["a"], r["b"])}, set(people))
        self.assertNotIn(MARKER, json.dumps(tree))
        self.assertNotIn(str(self.data), json.dumps(tree))

    def test_it_opens_on_oneself_else_on_the_pinned_person_else_on_somebody_with_family(self):
        self.addCleanup(self.db, "UPDATE accounts SET person = NULL")
        self.addCleanup(self.db, "UPDATE live_tree SET start = NULL")
        start = self.whole()["start"]
        self.assertNotIn(start, PLACEHOLDERS)
        self.assertGreater(sum(start in (r["a"], r["b"]) for r in self.whole()["relations"]), 2)
        self.db("UPDATE live_tree SET start = ?", self.stable("persons", LEO))
        self.db("UPDATE accounts SET person = ? WHERE name_key = 'ada admin'", self.stable("persons", CLARA))
        self.assertEqual([self.whole(self.ada)[k] for k in ("me", "start")], [CLARA, CLARA])
        self.assertEqual([self.whole()[k] for k in ("me", "start")], [None, LEO])
        self.db("UPDATE live_tree SET start = 'somebody-who-has-left'")
        self.assertEqual(self.whole()["start"], start)

    def test_an_editor_sees_their_draft_and_can_look_at_live(self):
        self.ok(f"/api/persons/{CLARA}", "PATCH", {"nickname": "Lara"})

        def called(**more):
            return next(p for p in self.whole(**more)["people"] if p["id"] == CLARA).get("nickname")
        self.assertEqual(called(cookie=self.edda), "Lara")
        self.assertIsNone(called())
        self.assertIsNone(called(cookie=self.edda, project=self.tree()["live"]))
        self.assertEqual(self.call("/api/tree", cookie=self.emma, project=self.tree()["draft"])[0], 404)

    def test_everybody_has_one_face_the_one_on_their_latest_photo(self):
        def faces():
            tree = {p["id"]: p.get("face") for p in self.whole(self.edda)["people"] if p["id"] not in PLACEHOLDERS}
            app = {p["id"]: p["thumbnail_face_id"] for p in self.ok("/api/persons", cookie=self.edda) if p["id"] in tree}
            self.assertEqual(tree, app, "a phone and a computer show the same")
            return tree[OTTO]
        seen = set()
        for photo in (GROUP, OTTOS_PHOTO):
            self.ok(f"/api/images/{photo}", "PATCH", {"date": "2020-05-01T12:00:00"}, cookie=self.edda)
            seen.add(faces())
            self.ok(f"/api/images/{photo}", "PATCH", {"date": "1920-05-01T12:00:00"}, cookie=self.edda)
        self.assertEqual(len(seen), 2)

    def test_without_a_tree_of_theirs_there_is_nothing(self):
        stranger = self.enter(self.member(key=self.other_key))
        for path in ("/api/tree", f"/api/people/{CLARA}"):
            self.assertEqual(self.call(path, cookie=stranger)[0], 404, path)
            self.assertEqual(self.call(path, cookie=self.enter(self.event()))[0], 401, path)


class OnePerson(DraftCase):
    def one(self, number, cookie=None) -> dict:
        return self.ok(f"/api/people/{number}", cookie=cookie or self.cookie)

    def test_everything_about_somebody(self):
        clara = self.one(CLARA)
        self.assertEqual((clara["person"]["first_name"], clara["person"]["death_year"]), ("Clara", 1990))
        self.assertEqual([p.get("first_name") for p in clara["family"]["parents"]], [None, "Rosa"])
        self.assertEqual([p["first_name"] for p in clara["family"]["children"]], ["Jonas"])
        self.assertTrue(all("family" in p and "birth_year" in p for p in clara["family"]["children"]), "never a name alone")
        self.assertEqual([p["id"] for p in clara["photos"]], [CLARAS_PHOTO])
        portrait = clara["person"]["portrait"]
        self.assertEqual(portrait["id"], CLARAS_PHOTO)
        self.assertTrue(all(0 <= at <= max(portrait["width"], portrait["height"]) for at in portrait["box"]))
        # The notes as the app lists them; the old single `persons.notes` beside them is not one.
        self.assertEqual([s["content"] for s in clara["stories"]], ["Raised by ?; see ?."])
        self.assertIn(LETTER, [d["id"] for d in clara["documents"]])
        self.assertFalse(keys_of(clara) & (allowlist.PATHS | {"stable_id", "is_private", "notes"}))

    def test_photos_by_date_and_those_without_one_last(self):
        self.assertEqual([(p["id"], p["date"]) for p in self.one(OTTO)["photos"]],
                         [(LARGE, "2001-02-03"), (GROUP, None), (OTTOS_PHOTO, None)])

    def test_a_marriage_is_told_with_the_spouse(self):
        [karla] = self.one(JONAS)["family"]["spouses"]
        self.assertEqual((karla["first_name"], karla["marriage_year"]), ("Karla", 1965))
        self.assertEqual(self.one(LEO)["family"]["siblings"], [])
        self.assertIn(EMIL, [p["id"] for p in self.one(OTTO)["family"]["children"]])

    def test_nobody_says_a_word_that_was_held_back(self):
        for person in self.ok("/api/tree", cookie=self.cookie)["people"]:
            said = json.dumps(self.one(person["id"]))
            self.assertNotIn(MARKER, said)
            self.assertNotIn(str(self.data), said)

    def test_somebody_held_back(self):
        unknown = self.one(UNKNOWN)
        self.assertEqual(unknown["person"], {"id": UNKNOWN, "is_placeholder": True})
        self.assertEqual(set(unknown), {"tree", "person", "family"})
        self.assertEqual([p["first_name"] for p in unknown["family"]["parents"]], ["Otto", "Hilda"])
        [rosa] = unknown["family"]["spouses"]
        self.assertFalse({"marriage_year", "marriage_place"} & set(rosa))

    def test_nobody_there(self):
        for number in (999, 10**30):
            self.assertEqual(self.call(f"/api/people/{number}")[0], 404)

    def test_an_editor_sees_what_they_have_written(self):
        self.ok(f"/api/persons/{CLARA}", "PATCH", {"occupation": "beekeeper", "birth_date": "1910-05-04"})
        mine = self.one(CLARA, self.edda)["person"]
        self.assertEqual((mine["occupation"], mine["birth_date"], mine["birth_year"]), ("beekeeper", "1910-05-04", 1910))
        self.assertNotIn("occupation", self.one(CLARA)["person"])


class Pinned(LiveCase):
    """The first tree says whom the desktop app had pinned."""
    def fill(self, path, key=None):
        return hub_package.send(path, f"http://127.0.0.1:{self.hub.port}", key or self.key, to=f"live?start={self.stable('persons', JONAS)}")

    def test_it_opens_there(self):
        self.assertEqual(self.json("/api/tree")["start"], JONAS)

    def test_somebody_held_back_is_never_named_to_the_hub(self):
        folder = live.tree_folder(self.data, self.json("/api/member/tree")["id"]) / live.DB_NAME
        self.assertEqual(hub_sync._sent_person(folder, JONAS), self.stable("persons", JONAS))
        for nobody in (UNKNOWN, 10, 999, None):
            self.assertIsNone(hub_sync._sent_person(folder, nobody), nobody)


if __name__ == "__main__":
    unittest.main()
