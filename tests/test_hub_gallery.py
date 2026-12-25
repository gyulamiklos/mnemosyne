"""The photos and the events as the page of the hub draws them."""

import json
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
sys.path.insert(0, str(Path(__file__).resolve().parent))

from sample_family import CLARA as CLARAS_PHOTO, GROUP, LANDSCAPE, MARKER, OTTO as OTTOS_PHOTO, PLACEHOLDERS
from test_hub_drafts import CONTRACT, FAIR, HILDA, KARLA, LARGE, UNKNOWN, UNNAMED, DraftCase
from test_hub_live import CLARA, LETTER, OTTO, keys_of
from hub import allowlist

NOT_SAID = allowlist.PATHS | {"stable_id", "is_private", "embedding", "content_hash", "det_score", "notes"}
ALL = ("/api/photos", "/api/timeline", f"/api/photos/{GROUP}", f"/api/timeline/{FAIR}")


class Gallery(DraftCase):
    def get(self, path, cookie=None, **more) -> dict:
        return self.ok(path, cookie=cookie or self.cookie, **more)


class Photos(Gallery):
    def test_every_photo_the_newest_first_and_those_without_a_day_last(self):
        told = self.get("/api/photos")
        self.assertEqual(told["tree"], self.tree()["live"])
        days = [p["date"] for p in told["photos"]]
        dated = [d for d in days if d]
        self.assertEqual(days, sorted(dated, reverse=True) + [None] * (len(days) - len(dated)))
        self.assertLessEqual({GROUP, LANDSCAPE, CLARAS_PHOTO, OTTOS_PHOTO, LARGE}, {p["id"] for p in told["photos"]})
        self.assertTrue(all(set(p) == {"id", "width", "height", "date"} and p["width"] > 0 < p["height"] for p in told["photos"]))
        in_the_app = {i["id"] for i in self.ok("/api/images?limit=500", cookie=self.cookie)["items"]}
        self.assertEqual({p["id"] for p in told["photos"]}, in_the_app, "the same as in the desktop app's list")

    def test_who_is_on_one_and_where_it_was(self):
        one = self.get(f"/api/photos/{GROUP}")
        self.assertEqual(one["photo"]["id"], GROUP)
        people = {f["person"]["id"]: f["person"] for f in one["faces"] if f["person"]}
        self.assertEqual(set(people), {OTTO, HILDA})
        self.assertTrue(all({"family", "birth_year", "face"} <= set(p) for p in people.values()), "never a name alone")
        self.assertEqual([(e["id"], e["title"], e["date"]) for e in one["events"]], [(FAIR, "Village fair", "1890")])
        self.assertTrue(all(len(f["box"]) == 4 for f in one["faces"]))

    def test_a_face_without_a_name_is_there_to_be_named(self):
        number, = self.rows(self.tree()["live"], f"SELECT image_id FROM faces WHERE id = {UNNAMED}")[0]
        face = next(f for f in self.get(f"/api/photos/{number}")["faces"] if f["id"] == UNNAMED)
        self.assertIsNone(face["person"])
        said = {"client_id": "gallery-000000001", "kind": "identify", "photo": number, "box": face["box"], "name": "Aunt Example"}
        self.assertEqual(self.call("/api/contributions", "POST", said, cookie=self.cookie)[0], 201, "the box is the one the hub knows")
        self.assertIsNone(next(f for f in self.get(f"/api/photos/{number}")["faces"] if f["id"] == UNNAMED)["person"], "it waits")
        self.ok(f"/api/faces/{UNNAMED}/person", "PUT", {"person_id": KARLA})
        mine = next(f for f in self.get(f"/api/photos/{number}", self.edda)["faces"] if f["id"] == UNNAMED)
        self.assertEqual(mine["person"]["id"], KARLA)

    def test_what_was_told_about_one(self):
        self.ok(f"/api/documents/{LETTER}/images", "POST", {"image_id": CLARAS_PHOTO})
        self.assertEqual(self.get(f"/api/photos/{CLARAS_PHOTO}", self.edda)["texts"], [{"id": LETTER, "title": "Clara's letter"}])
        self.assertEqual(self.get(f"/api/photos/{CLARAS_PHOTO}")["texts"], [], "only in the draft")


class Timeline(Gallery):
    def test_every_event_with_its_first_photos(self):
        told = self.get("/api/timeline")
        fair = next(e for e in told["events"] if e["id"] == FAIR)
        self.assertEqual((fair["title"], fair["date"], [p["id"] for p in fair["photos"]]), ("Village fair", "1890", [GROUP]))

    def test_the_newest_first_and_those_without_a_day_last(self):
        made = [self.ok("/api/events", "POST", {"title": t, "date": d, "person_id": OTTO})["id"] for t, d in (("Old", "1850-02"), ("New", "2001-05-06"), ("Some day", None))]
        order = [e["id"] for e in self.get("/api/timeline", self.edda)["events"]]
        self.assertEqual([i for i in order if i in (*made, FAIR)], [made[1], FAIR, made[0], made[2]])
        self.assertFalse(set(made) & {e["id"] for e in self.get("/api/timeline")["events"]}, "only in the draft")

    def test_one_with_who_was_there(self):
        fair = self.get(f"/api/timeline/{FAIR}")
        self.assertEqual([p["id"] for p in fair["people"]][:2], [OTTO, HILDA])
        self.assertTrue(all("family" in p for p in fair["people"]))
        for p in fair["people"]:
            if p["id"] in PLACEHOLDERS:
                self.assertEqual({k for k, v in p.items() if v}, {"id", "is_placeholder", "family"})
        self.assertEqual([p["id"] for p in fair["photos"]], [GROUP])
        self.assertIn("With", fair["event"]["description"])


class Refused(Gallery):
    def test_nothing_held_back_and_no_path(self):
        numbers = [p["id"] for p in self.get("/api/photos")["photos"]]
        for path in (*ALL, *(f"/api/photos/{n}" for n in numbers)):
            told = self.get(path)
            said = json.dumps(told)
            self.assertNotIn(MARKER, said, path)
            self.assertNotIn(str(self.data), said, path)
            self.assertFalse(keys_of(told) & NOT_SAID, path)

    def test_nobody_there(self):
        for path in ("/api/photos/", "/api/timeline/"):
            for number in (999, 10**30):
                self.assertEqual(self.call(f"{path}{number}")[0], 404, path)

    def test_each_role_and_nobody_else(self):
        stranger = self.enter(self.member(key=self.other_key))
        guest = self.enter(self.event())
        for path in ALL:
            answers = [self.get(path, cookie) for cookie in (self.ada, self.edda, self.cookie)]
            self.assertTrue(answers[0] == answers[1] == answers[2], path)
            self.assertEqual(self.call(path, cookie=stranger)[0], 404, path)
            self.assertEqual(self.call(path, cookie=guest)[0], 401, path)
            self.assertEqual(self.call(path, cookie=self.emma, project="no-such-tree")[0], 404, path)


if __name__ == "__main__":
    unittest.main()
