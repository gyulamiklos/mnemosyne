"""The three-way comparison on its own: no database, no hub."""

import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from backend import pull_compare as c
from backend.privacy import placeholder_stable_id


def version(**persons):
    out = {kind: {} for kind in c.KINDS}
    out["persons"] = {sid: {**dict.fromkeys(c.FIELDS["persons"]), "is_placeholder": False, **p}
                      for sid, p in persons.items()}
    return out


def compare(base, local, incoming, **same):
    ids = {kind: {} for kind in c.KINDS}
    ids["persons"] = {s: s for s in incoming["persons"] | (base or incoming)["persons"] if s in local["persons"]} | same
    return {r["id"]: r for r in c.compare(base, local, incoming, ids)["persons"]}


class Compare(unittest.TestCase):
    def fields(self, row):
        return {x["field"]: x["conflict"] for x in row["changes"]}

    def test_who_changed_what(self):
        base = version(a={"religion": "old", "education": "old", "notes": "old", "occupation": "old"})
        local = version(a={"religion": "mine", "education": "old", "notes": "mine", "occupation": "same"})
        there = version(a={"religion": "old", "education": "new", "notes": "theirs", "occupation": "same"})
        row = compare(base, local, there)["a"]
        self.assertEqual(row["status"], "changed")
        self.assertEqual(self.fields(row), {"education": False, "notes": True})

    def test_no_change_there_offers_nothing(self):
        base = version(a={"notes": "x"})
        self.assertEqual(compare(base, version(a={"notes": "mine"}), base), {})

    def test_emptied_there_is_offered(self):
        row = compare(version(a={"notes": "x"}), version(a={"notes": "x"}), version(a={}))["a"]
        self.assertEqual(self.fields(row), {"notes": False})

    def test_without_a_base_only_a_gap_is_an_offer(self):
        row = compare(None, version(a={"notes": "mine"}), version(a={"notes": "theirs", "religion": "new"}))["a"]
        self.assertEqual(self.fields(row), {"notes": True, "religion": False})

    def test_new_gone_and_left_out(self):
        base = version(gone={}, declined={}, stays={})
        found = compare(base, version(gone={}, stays={}), version(declined={}, stays={}, fresh={}))
        self.assertEqual({s: r["status"] for s, r in found.items()},
                         {"gone": "gone", "declined": "left_out", "fresh": "new"})

    def test_a_placeholder_says_nothing_of_somebody_known(self):
        hidden = placeholder_stable_id("a")
        there = version(**{hidden: {"is_placeholder": True}})
        self.assertEqual(c.match_persons([hidden], version(a={"notes": "mine"})["persons"], {}), {hidden: "a"})
        self.assertEqual(compare(None, version(a={"notes": "mine"}), there, **{hidden: "a"}), {})
        # Known by name last time and held back now: neither gone nor changed.
        self.assertEqual(compare(version(a={"notes": "x"}), version(a={"notes": "x"}), there, **{hidden: "a"}), {})

    def test_the_person_behind_a_placeholder_is_new(self):
        hidden = placeholder_stable_id("a")
        base, local = version(**{hidden: {"is_placeholder": True}}), version(**{hidden: {"is_placeholder": True}})
        self.assertEqual(c.match_persons(["a"], local["persons"], {}), {"a": hidden})
        self.assertEqual(compare(base, local, version(a={"first_name": "Ada"}), a=hidden)["a"]["status"], "new")

    def test_only_names_added_there_are_offered(self):
        def photo(*people):
            return {**version(ada={}, bea={}, cleo={}), "images": {"p": {"people": sorted(people)}}}
        same = {**{k: {} for k in c.KINDS}, "images": {"p": "p"}, "persons": {s: s for s in ("ada", "bea", "cleo")}}
        found = c.compare(photo("ada"), photo("bea"), photo("ada", "cleo"), same)["images"]
        self.assertEqual([x["theirs"] for x in found[0]["changes"]], [["cleo"]])
        self.assertEqual(c.compare(photo("ada", "bea"), photo("ada", "bea"), photo("ada"), same)["images"], [])


if __name__ == "__main__":
    unittest.main()
