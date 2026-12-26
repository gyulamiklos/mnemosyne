"""The comparison with the hub follows what the share profile says of the living. "Name only": what
is known of them here is neither offered nor sent. "Everything": all of it can go, as before."""

import json
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
sys.path.insert(0, str(Path(__file__).resolve().parent))

from test_hub_contributions import picture
from test_hub_drafts import JONAS, KARLA
from test_hub_live import CLARA
from backend.pull_compare import KINDS
from test_hub_take_home import Between, HomeCase, opened

WORDS = ("LIVINGPLACE", "LIVINGFAITH", "LIVINGTRADE", "LIVINGNOTE", "LIVINGWEDDING", "LIVINGROLE", "LIVINGCHILD")
PHOTO = "33333333-0000-4000-8000-00000000000"


class Living(HomeCase):
    def setUp(self):
        super().setUp()
        self.start_from_what_was_sent()
        self.karla = self.stable("persons", KARLA)
        self.app_call(f"/api/persons/{KARLA}", {"birth_place": "LIVINGPLACE", "religion": "LIVINGFAITH", "occupation": "LIVINGTRADE", "nickname": "Kari"}, "PATCH")
        self.app_call(f"/api/persons/{CLARA}", {"religion": "of long ago"}, "PATCH")
        self.app_call(f"/api/persons/{KARLA}/notes", {"title": "LIVINGNOTE", "content": "LIVINGNOTE"})
        self.here("UPDATE relations SET marriage_place = 'LIVINGWEDDING' WHERE ? IN (person_a_id, person_b_id) AND type = 'spouse'", KARLA)
        self.event = self.app_call("/api/events", {"title": "Harvest home", "date": "1950", "person_id": CLARA})["id"]
        self.here("INSERT INTO event_persons (event_id, person_id, role, featured) VALUES (?, ?, 'LIVINGROLE', 0)", self.event, KARLA)
        self.child = self.app_call("/api/persons", {"first_name": "Nelly", "last_name": "Sample", "birth_date": "1999-01-02", "birth_place": "LIVINGCHILD"})["id"]
        self.app_call("/api/relations", {"person_a_id": KARLA, "person_b_id": self.child, "type": "parent"})
        folder = self.project / "imported"
        folder.mkdir(exist_ok=True)
        (folder / "new.jpg").write_bytes(picture(90))
        self.here("INSERT INTO images (stable_id, path, mtime, scan_status) VALUES (?, ?, 1, 'done')", PHOTO + "7", str(folder / "new.jpg"))
        [(self.photo,)] = self.here("SELECT id FROM images WHERE stable_id = ?", PHOTO + "7")
        [(cluster,)] = self.here("SELECT COALESCE((SELECT id FROM clusters WHERE person_id = ? AND label != -1 LIMIT 1), 0)", KARLA)
        if not cluster:
            self.here("INSERT INTO clusters (id, label, person_id) VALUES (990, 990, ?)", KARLA)
            cluster = 990
        self.here("INSERT INTO faces (image_id, cluster_id, bbox_json, det_score, embedding, dismissed) VALUES (?, ?, '[1, 1, 9, 9]', 0.9, x'00', 0)", self.photo, cluster)

    def look_with(self, policy: str) -> dict:
        profile = self.app_call("/api/share-profiles", {"name": "Hub", "rules": {"include": [{"rule": "everyone"}], "ask": None},
                                                        "options": {"living_policy": policy}})["id"]
        branch = self.look()["branch_id"]
        self.here("INSERT INTO hub_publications (branch_id, profile_id, digest, published_at, counts_json, items_json) "
                  "VALUES (?, ?, 'x', '2026-01-01', '{}', '{}')", branch, profile)
        return self.look()

    def send_all(self, seen) -> bytes:
        """Everything there is, asked for by a page that knows no limits."""
        Between.said.clear()
        details = {k: {r["id"]: [c["field"] for c in r["changes"]] + ["birth_place", "birth_date", "religion", "occupation", "marriage_place", "people_here"]
                       for r in seen["records"][k]} for k in KINDS}
        details["persons"].setdefault(self.karla, ["birth_place", "religion", "occupation"])
        self.assertEqual(self.settle(seen, send_fields=details, send={
            k: [r["id"] for r in seen["records"][k] if r["status"] == "only_here"] for k in KINDS})["open"] is not None, True)
        return b"".join(map(opened, Between.said))

    def relation(self) -> str:
        return self.here("SELECT stable_id FROM relations WHERE ? IN (person_a_id, person_b_id) AND type = 'spouse'", KARLA)[0][0]


class NameOnly(Living):
    def test_nothing_known_of_them_is_offered_or_sent(self):
        seen = self.look_with("redact")
        self.assertGreater(seen["kept_names"], 0)
        [karla] = [r for r in seen["records"]["persons"] if r["id"] == self.karla]
        self.assertEqual([c["field"] for c in karla["changes"] if c["can_send"]], ["nickname"], "a name is not held back")
        self.assertEqual([r for r in seen["records"]["relations"] if r["id"] == self.relation()], [])
        self.assertEqual([r for r in seen["records"]["person_notes"] if r["label"] == "LIVINGNOTE"], [])
        [clara] = [r for r in seen["records"]["persons"] if r["id"] == self.stable("persons", CLARA)]
        self.assertTrue(clara["changes"][0]["can_send"], "the dead go as before")
        [child] = [r for r in seen["records"]["persons"] if r["here_id"] == self.child]
        self.assertTrue(child["name_only"])
        said = self.send_all(seen)
        for word in WORDS:
            self.assertNotIn(word.encode(), said, word)
        for word in (b"Nelly", b"Kari", b"of long ago", b"Harvest home", PHOTO.encode() + b"7"):
            self.assertIn(word, said)
        self.assertNotIn(b"1999-01-02", said)


class Everything(Living):
    def test_all_of_it_goes(self):
        seen = self.look_with("include")
        self.assertEqual(seen["kept_names"], 0)
        said = self.send_all(seen)
        for word in (*WORDS, "Nelly", "Kari", "1999-01-02"):
            self.assertIn(word.encode(), said, word)


class ProfileGone(Living):
    def test_the_careful_answer_stands(self):
        seen = self.look_with("include")
        [(profile,)] = self.here("SELECT profile_id FROM hub_publications")
        self.app_call(f"/api/share-profiles/{profile}", None, "DELETE", raw=True)
        seen = self.look()
        self.assertTrue(seen["kept_lost"])
        self.assertGreater(seen["kept_names"], 0)
        self.assertNotIn("LIVINGFAITH", json.dumps([c for r in seen["records"]["persons"] for c in r["changes"] if c["can_send"]]))


if __name__ == "__main__":
    unittest.main()
