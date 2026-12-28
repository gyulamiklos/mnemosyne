"""Editors whose work goes live without a review, and the history of what administrators write
straight into the tree. The family is invented."""

import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
sys.path.insert(0, str(Path(__file__).resolve().parent))

from hub import history
from test_hub_drafts import LEO
from test_hub_live import CLARA, OTTO
from test_hub_review import ReviewCase


class PublishCase(ReviewCase):
    def setUp(self):
        super().setUp()
        self.edda_id = self.db("SELECT id FROM accounts WHERE name_key LIKE 'edda%'")[0][0]
        self.publishes(True)
        self.addCleanup(self.publishes, False)

    def publishes(self, yes, account=None, cookie=None):
        return self.call(f"/api/admin/members/{account or self.edda_id}/publishes", "PUT", {"publishes": yes}, cookie or self.ada, project=None)[0]

    def publish(self, **body):
        return self.call("/api/draft/submit", "POST", body)

    def occupation(self, number=CLARA):
        return self.person(number, self.cookie)["occupation"]


class Publishing(PublishCase):
    def test_what_is_submitted_goes_live_with_an_entry(self):
        self.work(CLARA, "beekeeper")
        self.assertIsNone(self.occupation(), "a draft until then")
        status, answer = self.publish()
        self.assertEqual((status, answer["state"]), (200, None))
        self.assertEqual(self.occupation(), "beekeeper")
        self.assertEqual(self.waiting(), [])
        entry = self.entries()[0]
        self.assertEqual((entry["done_by"], entry["proposed_by"], entry["count"], entry["direct"]), ("Edda Editor", ["Edda Editor"], 1, False))
        self.assertEqual(self.back(entry["id"])[0], 200)
        self.assertIsNone(self.occupation())

    def test_only_an_administrator_says_who_publishes(self):
        self.assertEqual(self.publishes(True, cookie=self.emma), 403)
        ada = self.db("SELECT id FROM accounts WHERE name_key = 'ada admin'")[0][0]
        self.assertEqual(self.publishes(False, account=ada), 404, "an administrator always does")
        self.assertTrue(self.ok("/api/session")["publishes"])
        self.publishes(False)
        self.assertNotIn("publishes", self.ok("/api/session"))
        self.work(CLARA, "beekeeper")
        self.assertEqual(self.publish()[1]["state"], "submitted")
        self.publishes(True)
        self.assertEqual(self.publish()[0], 409, "what waits goes on waiting")
        self.assertIsNone(self.occupation())

    def test_a_new_editor_publishes(self):
        new, cookie = self.editor("Nadia New", "nine purple kettles", publishes=True)
        self.addCleanup(self.ada_does, f"/api/admin/members/{new}", "DELETE")
        self.assertTrue(self.ok("/api/session", cookie=cookie)["publishes"])

    def test_where_somebody_else_wrote_too_the_editor_decides(self):
        for says, stays in (("draft", "beekeeper"), ("live", "teacher"), ({"value": "baker"}, "baker")):
            with self.subTest(says=says):
                self.work(CLARA, "beekeeper")
                self.work(OTTO, f"miller of {stays}")
                self.work(CLARA, "teacher", self.ada)
                status, asked = self.publish()
                self.assertEqual((status, len(asked["open"])), (409, 1))
                self.assertEqual(self.occupation(), "teacher", "nothing went live")
                told = self.ok("/api/draft/undecided")["items"]
                self.assertEqual([(i["live"], i["after"]) for i in told], [("teacher", "beekeeper")])
                if says == "draft":
                    self.assertEqual(told[0]["live_by"], {"names": ["Ada Admin"]})
                self.assertEqual(self.publish(choices={told[0]["id"]: says})[0], 200)
                self.assertEqual((self.occupation(), self.occupation(OTTO)), (stays, f"miller of {stays}"))
                self.work(CLARA, None, self.ada)

    def test_nothing_is_left_if_live_stays_in_everything(self):
        self.work(CLARA, "beekeeper")
        self.work(CLARA, "teacher", self.ada)
        told = self.ok("/api/draft/undecided")["items"]
        before = len(self.entries())
        self.assertEqual(self.publish(choices={told[0]["id"]: "live"})[1]["state"], None)
        self.assertEqual((self.occupation(), len(self.entries())), ("teacher", before))


class Direct(PublishCase):
    def direct(self):
        return [(e["done_by"], e["count"]) for e in self.entries() if e["direct"]]

    def test_the_work_of_a_day_is_one_entry(self):
        self.work(CLARA, "beekeeper", self.ada)
        self.work(CLARA, "teacher", self.ada)
        self.work(OTTO, "miller", self.ada)
        self.assertEqual(self.direct(), [("Ada Admin", 2)])
        entry = self.entries()[0]
        items = self.ada_does(f"/api/history/{entry['id']}")["items"]
        self.assertEqual({(i["field"], i["before"], i["after"]) for i in items}, {("occupation", None, "teacher"), ("occupation", None, "miller")})
        self.assertEqual(self.back(entry["id"])[0], 200)
        self.assertEqual((self.occupation(), self.occupation(OTTO)), (None, None))
        self.assertEqual(self.back(self.entries()[0]["id"])[0], 200)
        self.assertEqual((self.occupation(), self.occupation(OTTO)), ("teacher", "miller"), "and back again")

    def test_another_day_or_somebody_in_between_begins_a_new_one(self):
        self.work(CLARA, "beekeeper", self.ada)
        self.db("UPDATE history SET at = at - 172800")
        self.work(CLARA, "teacher", self.ada)
        self.work(OTTO, "miller")
        self.publish()
        self.work(CLARA, "baker", self.ada)
        self.assertEqual([(e["direct"], e["count"]) for e in self.entries()], [(True, 1), (False, 1), (True, 1), (True, 1)])
        self.back(self.entries()[1]["id"])
        self.assertEqual((self.occupation(), self.occupation(OTTO)), ("teacher", None))

    def test_what_changes_nothing_or_is_refused_leaves_none(self):
        trees = self.trees()
        self.assertEqual(self.call("/api/persons/99999", "PATCH", {"occupation": "baker"}, self.ada)[0], 404)
        self.assertEqual(self.call("/api/relations", "POST", {"person_a_id": LEO, "person_b_id": LEO, "type": "parent"}, self.ada)[0] // 100, 4)
        self.work(CLARA, None, self.ada)
        self.assertEqual((self.entries(), self.trees()), ([], trees))
        self.work(CLARA, "beekeeper", self.ada)
        self.work(CLARA, None, self.ada)
        self.assertEqual(self.entries(), [], "nothing is different in the end")

    def test_it_is_no_news(self):
        self.work(CLARA, "beekeeper", self.ada)
        self.entries()
        self.assertEqual(self.ok("/api/home?today=2026-06-10", cookie=self.cookie)["news"], [])

    def test_what_is_let_go_of_has_been_told(self):
        for n in range(history.KEPT + 2):
            self.work(CLARA, f"work {n}", self.ada)
            self.db("UPDATE history SET at = at - 172800")
        entries = self.entries()
        self.assertEqual([e["can_go_back"] for e in entries], [True] * history.KEPT + [False] * 2)
        self.assertEqual({e["count"] for e in entries}, {1})
        self.assertEqual(len(self.trees()), history.KEPT + 1)
        self.db("DELETE FROM history")


if __name__ == "__main__":
    unittest.main()
