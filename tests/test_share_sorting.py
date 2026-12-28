"""How what waits is put in groups, on an invented library without a database, and the sorting of a
profile over HTTP: answers, what is asked again, and what a word on the object does."""

import re
import sqlite3
import sys
import unittest
from contextlib import closing
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
sys.path.insert(0, str(Path(__file__).resolve().parent))

from backend import share_decide, share_sorting
from test_share_archive import COPY, EVENT, EVERYONE, KEPT, OPEN, PAPER, PHOTO, SCENE, ArchiveCase
from test_share_decide import ADA, DAN, FAMILY, data, document, event, image, said
from sample_family import CLARA, LANDSCAPE, OTTO


class Groups(unittest.TestCase):
    """Every photo shows Ada and Dan, who is not in the profile, unless it says otherwise."""

    def setUp(self):
        self.d = data()

    def photos(self, first, n, folder, day="1950-05-01", who=(ADA, DAN)):
        for i in range(first, first + n):
            self.d.images[i] = image(i, rel_path=f"{folder}/{i}.jpg", exif_date=day and f"{day} 10:00:00")
            self.d.faces += [(i, p, False) for p in who]
            self.d.portraits += [(i, p, 100.0, 0.9) for p in who]

    def event(self, number, images, **more):
        self.d.events[number] = event(number, **more)
        self.d.event_images += [(number, i) for i in images]

    def sort(self, signal=None, decisions=(), **rules):
        decided = share_decide.decide(self.d, {**FAMILY, "ask": {}, **rules}, OPEN, decisions)
        self.decided = decided
        answers = {"SELECT id, title FROM events": [(i, f"Event {i}") for i in self.d.events],
                   "SELECT id, name FROM library_roots": [(1, "Album")],
                   "SELECT id, title, filename, mime_type FROM documents": [(i, None, f"{i}.pdf", "application/pdf") for i in self.d.documents]}
        return share_sorting.sorting(answers.__getitem__, self.d, decided, signal)

    def shape(self, found):
        return [(g["by"], g["title"], len(g["items"])) for g in found["groups"]]

    def test_an_event_and_folders_by_month_the_largest_first(self):
        self.photos(1, 10, "trip")
        self.photos(20, 12, "trip")
        self.photos(40, 9, "home", "1950-06-02")
        self.photos(60, 9, "trip", "1950-07-02")
        self.event(1, range(20, 32))
        found = self.sort()
        self.assertEqual(self.shape(found), [("event", "Event 1", 12), ("folder", "trip", 10), ("folder", "home", 9), ("folder", "trip", 9)])
        self.assertEqual(found["waiting"], {"images": 40, "documents": 0})

    def test_a_large_month_is_split_by_day(self):
        self.photos(1, 150, "trip", "1950-05-01")
        self.photos(200, 90, "trip", "1950-05-02")
        self.assertEqual(self.shape(self.sort()), [("folder", "trip", 150), ("folder", "trip", 90)])

    def test_small_groups_are_joined_and_never_split(self):
        self.photos(1, 5, "a", "1950-05-01")
        self.photos(10, 5, "b", "1950-05-20")           # the same month
        self.photos(20, 5, "c", "1951-01-01")
        self.photos(30, 5, "d", "1951-09-01")           # the same year
        self.photos(40, 3, "e", None)
        self.photos(50, 2, "f", "1970-01-01")
        groups = self.sort()["groups"]
        self.assertEqual([(g["by"], g["from"], g["to"], len(g["items"])) for g in groups],
                         [("time", "1950-05-01", "1950-05-20", 10), ("time", "1951-01-01", "1951-09-01", 10), ("time", "1970-01-01", "1970-01-01", 5)])
        self.assertEqual([(g["names"], g["more"]) for g in groups], [(["a", "b"], 0), (["c", "d"], 0), (["e", "f"], 0)])

    def test_a_small_event_stands_alone_while_there_are_few_groups(self):
        self.photos(1, 3, "a")
        self.photos(10, 3, "b")
        self.event(1, range(1, 4))
        self.assertEqual(self.shape(self.sort()), [("event", "Event 1", 3), ("time", None, 3)])
        for n in range(2, 72):
            self.photos(n * 10, 3, "c")
            self.event(n, range(n * 10, n * 10 + 3))
        self.assertLessEqual(len(self.sort()["groups"]), share_sorting.MOST_GROUPS)

    def test_never_more_groups_than_somebody_goes_through(self):
        n = 1
        for year in range(1950, 1970):
            for month in range(1, 13):
                self.photos(n, 9, f"{year}", f"{year}-{month:02d}-05")
                n += 9
        groups = self.sort()["groups"]
        self.assertLessEqual(len(groups), share_sorting.MOST_GROUPS)
        ids = [i["id"] for g in groups for i in g["items"]]
        self.assertEqual((len(ids), len(set(ids))), (n - 1, n - 1), "each photo is in exactly one")

    def test_what_a_whole_event_or_folder_would_keep_is_what_it_then_keeps(self):
        self.photos(1, 10, "trip")
        self.photos(20, 15, "trip", who=(ADA,))         # these go
        self.photos(50, 1, "elsewhere", who=(ADA,))     # a copy of one of the event
        self.d.images[50]["content_hash"] = "h20"
        self.event(1, range(1, 25))
        self.photos(60, 9, "trip/day", "1950-06-01")
        self.d.documents = {1: document(1), 2: document(2)}
        self.d.source_documents, self.d.event_citations = {7: 1, 8: 2}, [(7, 1), (8, 1)]
        self.d.citations = [(8, ADA, None)]             # the second one goes all the same
        found = self.sort()
        whole = {g["by"]: g["whole"] for g in found["groups"]}
        self.assertEqual((whole["event"]["images"], whole["event"]["documents"]), (16, 1))
        self.assertEqual(whole["folder"]["path"], "trip/day")
        before = self.decided
        kept = {k: before.ids(k) | before.ids(k, "wait") for k in ("images", "documents")}
        for rules, decisions, told in (({}, [said("events", 1, "never")], whole["event"]),
                                       ({"stay": [{"by": "folder", "root": "root", "path": "trip/day"}]}, [], whole["folder"])):
            self.sort(decisions=decisions, **rules)
            for kind in kept:
                self.assertEqual(len(kept[kind] & self.decided.ids(kind, "stay")), told[kind], (kind, told))

    def test_signals_are_counted_and_chosen(self):
        self.photos(1, 10, "trip")
        self.photos(20, 9, "shots", who=(ADA,))
        for i in (1, *range(20, 29)):
            self.d.images[i]["rel_path"] = f"shots/{i}.png"
        found = self.sort()
        self.assertEqual({s["signal"]: s["images"] for s in found["signals"] if s["images"]}, {"outsider": 10, "screenshot": 10})
        only = self.sort("screenshot")
        self.assertEqual(sorted(i["id"] for g in only["groups"] for i in g["items"]), [1, *range(20, 29)])
        item = next(i for g in only["groups"] for i in g["items"] if i["id"] == 1)
        self.assertEqual((item["signals"], item["people"]), (["outsider", "screenshot"], [DAN]))

    def test_the_cover_shows_faces_first(self):
        self.photos(1, 30, "trip", who=())
        self.photos(40, 5, "trip")
        self.event(1, [*range(1, 31), *range(40, 45)])
        self.d.event_persons = [(1, ADA)]
        groups = self.sort()["groups"]
        self.assertEqual([(g["offer"], len(g["cover"])) for g in groups], [(False, 5), (True, 12)])
        self.assertEqual(share_sorting._cover(list(range(1, 45)), set(range(40, 45)))[-5:], list(range(40, 45)))

    def test_photos_with_nobody_on_them_are_offered(self):
        self.photos(1, 9, "trip", who=())
        self.event(1, range(1, 10))
        self.assertEqual(self.sort()["groups"], [], "the event does not go")
        self.d.event_persons = [(1, ADA)]
        found = self.sort()
        self.assertEqual([(g["offer"], len(g["items"])) for g in found["groups"]], [(True, 9)])
        self.assertEqual(found["waiting"]["images"], 0)
        # Without a photo the event stays at home; sending one brings it along.
        self.assertEqual(self.decided.verdicts["events"][1].reason, "no_photo")
        self.sort(decisions=[said("images", 1, "always")])
        self.assertEqual(self.decided.verdicts["events"][1].reason, "person")

    def test_documents_by_person_after_the_photos(self):
        self.photos(1, 9, "trip")
        for i in range(1, 21):
            self.d.documents[i] = document(i, year=1900 if i <= 10 else 1920)
            self.d.document_persons.append((i, DAN))
        groups = self.sort()["groups"]
        self.assertEqual([(g["kind"], g["by"], g["person_id"], len(g["items"])) for g in groups],
                         [("images", "folder", None, 9), ("documents", "person", ADA, 10), ("documents", "person", ADA, 10)])
        self.assertEqual(groups[1]["items"][0]["label"], "1.pdf")


class Sorting(ArchiveCase):
    """Over HTTP. Somebody private is on two of the family's photos, so these wait."""

    def sorting(self, profile, **query):
        extra = "?" + "&".join(f"{k}={v}" for k, v in query.items()) if query else ""
        return self.call(f"/api/share-profiles/{profile}/sorting{extra}")

    def waiting(self, profile):
        return {i["id"] for g in self.sorting(profile)["groups"] if g["kind"] == "images" and not g["offer"] for i in g["items"]}

    def answered(self, profile):
        return self.call(f"/api/share-profiles/{profile}/answered")

    def asking(self, **rules):
        return self.profile({"ask": {}, **rules})

    def test_a_new_profile_asks_and_goes_on_asking(self):
        made = self.call("/api/share-profiles", {"name": "New", "rules": EVERYONE, "options": OPEN})
        self.addCleanup(self.call, f"/api/share-profiles/{made['id']}", None, "DELETE", raw=True)
        self.assertEqual(made["rules"]["ask"], {})
        waiting = self.waiting(made["id"])
        self.assertTrue(waiting)
        self.call(f"/api/share-profiles/{made['id']}", {"rules": EVERYONE}, "PATCH")     # from a client that knows no signals
        self.assertEqual(self.waiting(made["id"]), waiting)
        self.assertFalse(waiting & self.archive(made["id"])[0]["images"])

    def test_an_answered_group_is_not_asked_again_until_told(self):
        profile = self.asking()
        waiting = sorted(self.waiting(profile))
        self.decide(profile, "images", waiting, "always", source="group", batch_label="Spring")
        self.assertEqual(self.waiting(profile), set())
        self.assertLessEqual(set(waiting), self.archive(profile)[0]["images"])
        entry, = self.answered(profile)
        self.assertEqual((entry["label"], entry["answer"], sorted(entry["ids"])), ("Spring", "always", waiting))
        self.decide(profile, "images", entry["ids"], "rules")
        self.assertEqual((sorted(self.waiting(profile)), self.answered(profile)), (waiting, []))

    def test_undo_brings_back_a_former_never(self):
        profile = self.asking()
        one = min(self.waiting(profile))
        self.decide(profile, "images", [one])
        got = self.decide(profile, "images", [one], "always", source="group", batch_label="Spring", numbers=False)
        self.assertEqual(list(got), ["before"])
        self.assertIn(one, self.archive(profile)[0]["images"])
        self.call(f"/api/share-profiles/{profile}/restore", {"before": got["before"]})
        self.assertNotIn(one, self.archive(profile)[0]["images"])
        self.assertEqual(self.saved(profile)["rules"]["exclude"], [{"rule": "images", "ids": [one]}])

    def test_answers_one_by_one_stand_together(self):
        profile = self.asking()
        for number in (OTTO, CLARA):
            self.decide(profile, "images", [number], batch="same", batch_label="Spring", numbers=False)
        entry, = self.answered(profile)
        self.assertEqual(sorted(entry["ids"]), sorted([OTTO, CLARA]))

    def test_a_signal_can_be_answered_as_a_whole(self):
        profile = self.asking()
        found = self.sorting(profile)
        signal = next(s["signal"] for s in found["signals"] if s["images"])
        self.assertEqual(sum(len(g["items"]) for g in self.sorting(profile, signal=signal)["groups"] if g["kind"] == "images"),
                         next(s["images"] for s in found["signals"] if s["signal"] == signal))
        got = self.decide(profile, "images", [], "never", ask={signal: "stay"})
        self.assertFalse(next(s["images"] for s in self.sorting(profile)["signals"] if s["signal"] == signal))
        self.assertEqual(self.answered(profile), [{"signal": signal}])
        self.call(f"/api/share-profiles/{profile}/restore", {"before": got["before"]})
        self.assertEqual(self.sorting(profile), found)

    def test_a_photo_that_comes_into_a_folder_that_stays_is_not_asked_about(self):
        profile = self.asking(stay=[{"by": "folder", "root": "root-lake", "path": "2019"}])
        self.addCleanup(self.sql, ("DELETE FROM faces WHERE image_id = 90", ()), ("DELETE FROM images WHERE id = 90", ()))
        with closing(sqlite3.connect(self.db, timeout=20)) as db, db:
            db.execute("INSERT INTO images (id, stable_id, path, mtime, scan_status, root_id, rel_path) "
                       "VALUES (90, 'image-90', '/old/new.png', 1.0, 'done', 1, '2019/Lake/new.png')")
            db.execute("INSERT INTO faces (id, image_id, cluster_id, bbox_json, embedding, det_score) SELECT 90, 90, cluster_id, bbox_json, embedding, det_score "
                       "FROM faces WHERE id = ?", (PHOTO,))
        self.assertNotIn(90, self.waiting(profile))
        self.assertIn(90, self.waiting(self.asking()), "a picture of a screen, asked about elsewhere")


class OnTheObject(ArchiveCase):
    def membership(self, kind, *ids):
        found = self.call("/api/share-profiles/membership", {"kind": kind, "ids": ids})
        return found, {p["id"]: p for p in found["profiles"]}

    def test_never_from_the_gallery_is_missing_from_the_archive(self):
        profile, other = self.profile(), self.profile(name="Aunts")
        self.assertIn(OTTO, self.archive(profile)[0]["images"])
        self.decide(profile, "images", [OTTO])
        found, by = self.membership("images", OTTO)
        self.assertEqual((by[profile]["set"], by[profile]["item"]["reason"]), ({"always": 0, "never": 1, "rules": 0}, "never"))
        self.assertEqual(by[other]["item"]["answer"], "go")
        self.assertNotIn(OTTO, self.archive(profile)[0]["images"])
        self.assertIn(OTTO, self.archive(other)[0]["images"])

    def test_many_at_once(self):
        profile = self.profile()
        self.decide(profile, "images", [LANDSCAPE], "always")
        self.decide(profile, "images", [OTTO])
        found, by = self.membership("images", OTTO, CLARA, LANDSCAPE)
        self.assertEqual((found["count"], by[profile]["set"]), (3, {"always": 1, "never": 1, "rules": 1}))
        self.assertEqual(by[profile]["answers"], {"go": 2, "wait": 0, "stay": 1})
        self.assertIsNone(by[profile]["item"])

    def test_every_kind(self):
        profile = self.profile()
        for kind, number in (("documents", PAPER), ("events", EVENT), ("persons", 1), ("notes", 1)):
            with self.subTest(kind):
                self.assertEqual(self.membership(kind, number)[1][profile]["item"]["answer"], "go")
                self.decide(profile, kind, [number])
                self.assertEqual(self.membership(kind, number)[1][profile]["item"]["reason"], "never")
                self.assertNotIn(number, self.archive(profile)[0]["person_notes" if kind == "notes" else kind])
                self.decide(profile, kind, [number], "rules")

    def test_never_in_any_profile(self):
        profile = self.profile()
        self.addCleanup(self.sql, ("DELETE FROM share_decisions WHERE profile_id IS NULL", ()))
        for _ in range(2):          # twice does no harm
            self.call("/api/share-profiles/anywhere", {"kind": "images", "ids": [PHOTO, SCENE], "never": True}, raw=True)
        self.assertEqual(self.membership("images", PHOTO, SCENE)[0]["anywhere"], 2)
        later = self.profile(name="Made later")
        for p in (profile, later):
            found, files = self.archive(p)
            self.assertFalse({PHOTO, COPY, SCENE} & found["images"])
            self.assertFalse([n for n in files if f"{KEPT}-boat" in n])
        self.call("/api/share-profiles/anywhere", {"kind": "images", "ids": [PHOTO, SCENE], "never": False}, raw=True)
        self.assertIn(PHOTO, self.archive(profile)[0]["images"])

    def test_private_is_told(self):
        import sample_family
        profile = self.profile()
        found, by = self.membership("images", sample_family.PRIVATE_PHOTO)
        self.assertEqual((found["private"], by[profile]["item"]["reason"]), (1, "private"))

    def test_a_profile_that_cannot_be_followed_does_not_hide_the_others(self):
        lost, good = self.profile({"stay": [{"by": "folder", "root": "gone", "path": ""}]}), self.profile()
        _, by = self.membership("images", OTTO)
        self.assertEqual((by[lost]["lost"], by[lost]["answers"], by[good]["lost"]), (True, None, False))


class NotInTheHub(unittest.TestCase):
    def test_hub_page_has_no_sharing(self):
        """The page for relatives switches it off, and nothing it is built from holds the panel or the sorting."""
        src = Path(__file__).resolve().parent.parent / "frontend" / "src"
        self.assertRegex((src / "hub/desk/Desk.tsx").read_text(encoding="utf-8"), r"\bshare: null\b")
        todo, seen = [src / "hub/main.tsx", src / "hub/event.tsx"], set()
        while todo:
            file = todo.pop()
            if file in seen or not file.is_file():
                continue
            seen.add(file)
            for name in re.findall(r"""(?:from|import)\s*\(?\s*['"](\.[^'"]+)['"]""", file.read_text(encoding="utf-8")):
                base = (file.parent / name).resolve()
                todo += [base, base.with_name(base.name + ".tsx"), base.with_name(base.name + ".ts"), base / "index.ts"]
        names = {f.name for f in seen}
        self.assertIn("PhotoViewer.tsx", names, "the walk reaches what the hub reuses")
        self.assertFalse({n for n in names if n.startswith("Share")})


del ArchiveCase     # its subclasses are here; it has no tests of its own

if __name__ == "__main__":
    unittest.main()
