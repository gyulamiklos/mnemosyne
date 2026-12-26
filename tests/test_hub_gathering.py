"""The photos of a gathering on the hub: the link for its guests, which event and day they get, and
which of them look alike."""

import io
import sys
import unittest
from datetime import datetime, timedelta, timezone
from pathlib import Path

from PIL import Image as Pil, ImageDraw, ImageEnhance

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
sys.path.insert(0, str(Path(__file__).resolve().parent))

from test_hub_drafts import FAIR, LARGE, picture
from test_hub_live import CLARA
import test_hub_review     # not its class by name, or its tests would run here once more

LINKS = "/api/admin/gatherings"


def scene(seed: int) -> Pil.Image:
    """Something with light and dark places, another one for each seed."""
    image = Pil.new("RGB", (640, 480), (150, 160, 170))
    draw = ImageDraw.Draw(image)
    for n in range(14):
        x, y, tone = (seed * 97 + n * 211) % 600, (seed * 53 + n * 137) % 440, (seed * 71 + n * 89) % 255
        draw.rectangle((x, y, x + 60 + n * 9, y + 50 + n * 7), fill=(tone, (tone * 2 + seed * 30) % 255, 255 - tone))
    return image


def jpeg(image: Pil.Image, quality=90) -> bytes:
    out = io.BytesIO()
    image.save(out, "JPEG", quality=quality)
    return out.getvalue()


class Case(test_hub_review.Contributions):
    """Only the hands of that class; its tests run in their own file."""

    def clean(self):
        super().clean()
        self.db("DELETE FROM looks")

    def soon(self, days=7) -> str:
        return (datetime.now(timezone.utc) + timedelta(days=days)).isoformat()

    def link(self, status=201, **about):
        body = {"name": "Reunion", "expires_at": self.soon(), **about}
        code, answer = self.call(LINKS, "POST", body, self.ada, project=None)
        self.assertEqual(code, status, answer)
        return answer

    def alike(self) -> list[dict]:
        for _ in range(200):
            answer = self.ada_does("/api/review/alike")
            if not answer["left"]:
                return answer["groups"]
        self.fail("it never ends")


for name in [n for n in dir(test_hub_review.Contributions) if n.startswith("test_")]:
    setattr(Case, name, None)


class Links(Case):
    def test_a_link_of_the_administrator(self):
        made = self.link(event_id=FAIR)
        self.assertIn("/e/", made["link"])
        self.assertIn("<svg", made["qr"])
        told = self.ada_does(LINKS)
        self.assertNotIn(made["path"].split("/")[-1], str(told))
        row = next(g for g in told["gatherings"] if g["id"] == made["id"])
        self.assertEqual((row["name"], row["event"]["id"], row["photos"], row["waiting"]), ("Reunion", FAIR, 0, 0))

        guest = self.enter(made)
        self.send_photo(jpeg(scene(1)), guest, author="Gerda Guest")
        sent = self.only()
        self.assertEqual((sent["author"], sent["gathering"], sent["event"]["id"]),
                         ("Gerda Guest", {"id": made["id"], "name": "Reunion"}, FAIR))
        row = next(g for g in self.ada_does(LINKS)["gatherings"] if g["id"] == made["id"])
        self.assertEqual((row["photos"], row["waiting"]), (1, 1))

        self.assertEqual(self.call(f"{LINKS}/{made['id']}", "DELETE", cookie=self.ada, project=None)[0], 204)
        self.assertEqual(self.ask("/api/event", cookie=guest)[0], 401, "out at once")
        self.assertNotIn(made["id"], [g["id"] for g in self.ada_does(LINKS)["gatherings"]])
        self.assertEqual(self.only()["id"], sent["id"], "what has arrived stays")

    def test_what_is_refused(self):
        self.link(422, event_id=9999)
        self.link(422, event_id=10**30)
        self.link(422, expires_at=self.soon(400))
        self.link(422, expires_at=self.soon(-1))
        self.link(422, name="  ")
        foreign = self.event(key=self.other_key)
        self.assertEqual(self.call(f"{LINKS}/{foreign['id']}", "DELETE", cookie=self.ada, project=None)[0], 404)
        self.assertNotIn(foreign["id"], [g["id"] for g in self.ada_does(LINKS)["gatherings"]])

    def test_only_an_administrator(self):
        made = self.link()
        for cookie in (self.edda, self.cookie, self.guest):
            for method, path in (("GET", LINKS), ("POST", LINKS), ("DELETE", f"{LINKS}/{made['id']}"), ("GET", "/api/review/alike")):
                self.assertIn(self.call(path, method, {} if method == "POST" else None, cookie, project=None)[0], (401, 403), path)


class DayAndEvent(Case):
    def photo_row(self, number):
        return self.ok(f"/api/photos/{number}", cookie=self.cookie)

    def test_the_day_of_the_camera_is_told_before_anybody_decides(self):
        self.send_photo(picture(5), self.guest, author="Gerda Guest")
        self.send_photo(jpeg(scene(2)), self.guest, author="Gerda Guest")
        self.assertEqual([i["taken"] for i in self.waiting()], ["1999-08-07", None])

    def test_accepted_into_the_event_with_a_day(self):
        self.send_photo(jpeg(scene(3)), self.guest, author="Gerda Guest")
        self.take(self.only(), event_id=FAIR, date="1950-06-01T00:00:00")
        number = self.rows(self.live_id(), "SELECT MAX(id) FROM images")[0][0]
        seen = self.photo_row(number)
        self.assertEqual((seen["photo"]["date"], [e["id"] for e in seen["events"]]), ("1950-06-01", [FAIR]))
        self.assertIn(number, [p["id"] for p in self.ok(f"/api/timeline/{FAIR}", cookie=self.cookie)["photos"]])

    def test_a_photo_the_tree_has_keeps_its_day(self):
        raw = jpeg(scene(4))
        self.send_photo(raw, self.guest, author="Gerda Guest")
        self.take(self.only(), date="1950-06-01T00:00:00")
        self.send_photo(raw)
        sent = self.only()
        self.assertIsNotNone(sent["known_image_id"])
        self.take(sent, date="1999-01-01T00:00:00", event_id=FAIR)
        seen = self.photo_row(sent["known_image_id"])
        self.assertEqual((seen["photo"]["date"], [e["id"] for e in seen["events"]]), ("1950-06-01", [FAIR]))

    def test_a_correction_of_the_day_changes_it(self):
        now = self.photo_row(LARGE)["photo"]["date"]
        self.say("correction", photo=LARGE, field="date", value="1931-07-26", **({"seen": now} if now else {}))
        sent = self.only()
        self.assertEqual((sent["present_value"], sent["suggested_value"], sent["conflict"]), (now or "", "1931-07-26", False))
        self.take(sent, date="1931-07-26T00:00:00")
        self.assertEqual(self.photo_row(LARGE)["photo"]["date"], "1931-07-26")

        self.say("correction", photo=LARGE, field="date", seen="1900-01-01", value="1932-01-01")
        old = self.only()
        self.assertTrue(old["conflict"])
        self.assertEqual(self.verdict((old, "accept", {"date": "1932-01-01T00:00:00"}))[0], 409, "a conflict is not decided silently")
        self.take(old, date="1932-01-01T00:00:00", replaces="1931-07-26")
        self.assertEqual(self.photo_row(LARGE)["photo"]["date"], "1932-01-01")

    def test_a_year_alone_stays_a_year(self):
        now = self.photo_row(LARGE)["photo"]["date"]
        self.say("correction", photo=LARGE, field="date", value="1931", **({"seen": now} if now else {}))
        sent = self.only()
        self.assertEqual(sent["suggested_value"], "1931")
        self.take(sent, date="1931")
        self.assertEqual(self.photo_row(LARGE)["photo"]["date"], "1931")

    def test_what_is_no_date_becomes_a_text(self):
        now = self.photo_row(LARGE)["photo"]["date"]
        self.say("correction", photo=LARGE, field="date", value="the summer after the war")
        sent = self.only()
        self.assertIsNone(sent["suggested_value"])
        self.take(sent)
        seen = self.photo_row(LARGE)
        self.assertEqual((seen["photo"]["date"], "Test Member" in [t["title"] for t in seen["texts"]]), (now, True))


class Alike(Case):
    def test_the_same_moment_is_together_and_others_are_not(self):
        first = scene(1)
        smaller = first.resize((320, 240))
        self.send_photo(jpeg(first), self.guest, author="Gerda Guest", filename="1.jpg")
        self.send_photo(jpeg(scene(2)), self.guest, author="Gerda Guest", filename="2.jpg")
        self.send_photo(jpeg(smaller, 60), self.guest, author="Greg Guest", filename="3.jpg")
        self.send_photo(jpeg(ImageEnhance.Brightness(first).enhance(1.05)), self.guest, author="Gina Guest", filename="4.jpg")
        self.send_photo(jpeg(first), filename="5.jpg")
        self.send_photo(jpeg(scene(3)), filename="6.jpg")
        ids = {i["file"]["name"]: i["id"] for i in self.waiting()}
        groups = self.alike()
        self.assertEqual(groups, [{"sent": [{"id": ids["1.jpg"], "same": False}, {"id": ids["3.jpg"], "same": False},
                                            {"id": ids["4.jpg"], "same": False}, {"id": ids["5.jpg"], "same": True}], "tree": []}])

    def test_beside_the_photo_of_the_tree(self):
        self.send_photo(jpeg(scene(7)), self.guest, author="Gerda Guest")
        self.take(self.only())
        number = self.rows(self.live_id(), "SELECT MAX(id) FROM images")[0][0]
        self.send_photo(jpeg(scene(7).resize((400, 300)), 70), self.guest, author="Greg Guest")
        sent = self.only()
        self.assertIsNone(sent["known_image_id"], "another file")
        [group] = self.alike()
        self.assertEqual(([s["id"] for s in group["sent"]], [p["id"] for p in group["tree"]]), ([sent["id"]], [number]))
        self.assertEqual((group["tree"][0]["width"], group["tree"][0]["height"]), (640, 480))

    def test_plain_pictures_are_not_all_the_same(self):
        for seed in (1, 3, 5):
            self.send_photo(picture(seed))
        self.assertEqual(self.alike(), [])

    def test_a_damaged_one_is_passed_over(self):
        self.send_photo(jpeg(scene(1))[:900], self.guest, author="Gerda Guest")
        self.send_photo(jpeg(scene(2)), self.guest, author="Gerda Guest")
        self.assertEqual(self.alike(), [])

    def test_nothing_is_kept_of_what_is_gone(self):
        self.send_photo(jpeg(scene(1)), self.guest, author="Gerda Guest")
        self.alike()
        kept = self.db("SELECT COUNT(*) FROM looks")[0][0]
        self.db("DELETE FROM submissions")
        self.send_photo(jpeg(scene(2)), self.guest, author="Gerda Guest")
        self.alike()
        self.assertEqual(self.db("SELECT COUNT(*) FROM looks")[0][0], kept, "the new one, and not the old one as well")


class OnePlace(Case):
    def test_the_app_of_the_publisher_does_not_take_it_away(self):
        """What is sent to the hub's own tree is decided in its review."""
        self.say("story", person=CLARA, text="x")
        self.send_photo(jpeg(scene(1)), self.guest, author="Gerda Guest")
        answer = self.hub("/api/publisher/submissions", key=self.key).json()
        self.assertEqual(answer, {"total": 0, "items": [], "reviewed_here": True})
        for item in self.waiting():
            at = f"/api/publisher/submissions/{item['id']}"
            self.assertEqual(self.hub(f"{at}/file", key=self.key).status, 404)
            self.assertEqual(self.hub(f"{at}/saved", {"sha256": "0" * 64}, key=self.key).status, 404)
            self.assertEqual(self.hub(f"{at}/status", {"status": "rejected"}, "PUT", key=self.key).status, 404)
        self.assertEqual(len(self.waiting()), 2)


if __name__ == "__main__":
    unittest.main()
