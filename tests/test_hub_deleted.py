"""What is deleted from the hub's tree can be read nowhere on it: not in the branch it came from, and
not with the link of that branch, which gives the tree as it is now."""

import sqlite3
import sys
import unittest
from contextlib import closing
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
sys.path.insert(0, str(Path(__file__).resolve().parent))

from backend import hub_client, hub_package, hub_pull
from hub import access, package_format as fmt
from test_hub_drafts import JONAS, LEO, DraftCase
from test_hub_live import CLARA


class Deleted(DraftCase):
    def fill(self, path, key=None):
        return hub_package.send(path, f"http://127.0.0.1:{self.hub.port}", key or self.key, to="package?first=true")

    def nothing_is_kept(self):
        self.assertEqual(self.db("SELECT COUNT(*) FROM packages"), [(0,)])
        self.assertEqual([p for p in (self.data / "packages").rglob("*") if p.is_file()], [])

    def test_1_a_deleted_person_is_gone_from_the_branch_too(self):
        photos = self.ok("/api/images", cookie=self.ada)["items"]
        leo = self.stable("persons", LEO)
        before = self.member("Before", can_download=True)
        self.ok(f"/api/persons/{LEO}", "DELETE", cookie=self.ada)
        self.ok(f"/api/images/{photos[0]['id']}", "DELETE", cookie=self.ada)
        self.ok(f"/api/persons/{JONAS}", "PATCH", {"occupation": "beekeeper"}, self.ada)
        self.nothing_is_kept()
        for link in (before, self.member("Afterwards", can_download=True)):
            cookie = self.enter(link)
            for path in ("", "/people", f"/people/{leo}", f"/people/{self.stable('persons', CLARA)}", "/photos", "/unnamed-faces"):
                self.assertEqual(self.ask(f"/api/member/branches/{self.branch}{path}", cookie=cookie)[0], 404, path)

            # As an app takes it, with its own checks.
            branch = hub_client.Branch(f"http://127.0.0.1:{self.hub.port}", link["path"].split("/")[-1])
            said = branch.info()
            content, manifest = hub_pull._download(self.root, branch, self.branch, lambda *_: None)
            self.assertEqual((said["id"], said["title"]), (self.branch, manifest["title"]))
            self.assertLessEqual(sum(p.stat().st_size for p in content.rglob("*") if p.is_file()), said["bytes"] * 11 // 10 + 2**20)
            with closing(sqlite3.connect(content / fmt.DATABASE)) as db:
                people = dict(db.execute("SELECT stable_id, occupation FROM persons"))
                images = {s for (s,) in db.execute("SELECT stable_id FROM images")}
            self.assertNotIn(leo, people)
            self.assertEqual(people[self.stable("persons", JONAS)], "beekeeper")
            self.assertEqual(len(images), len(photos) - 1)

    def test_2_no_package_of_it_is_taken_any_more(self):
        for ending in ("", "?first=true"):
            status, _, answer = self.ask(f"/api/publisher/package{ending}", "PUT", self.built.path.read_bytes(), cookie=None,
                                         Authorization=f"Bearer {self.key}", Content_Type="application/zip")
            self.assertEqual(status, 409, answer)
        self.nothing_is_kept()

    def test_3_what_an_earlier_version_kept_goes_at_the_start(self):
        kept, revoked = access.new_id(), access.new_id()
        for name in (kept, revoked):
            folder = self.data / "packages" / self.branch / name
            folder.mkdir(parents=True)
            (folder / "project.db").write_bytes(b"what was deleted since")
            self.db("INSERT INTO packages VALUES (?, ?, 'Oak branch', 'x', '2026-01-01', '{}', 1)", name, self.branch)
        self.db("UPDATE branches SET package_id = ?, previous_package_id = ? WHERE id = ?", kept, revoked, self.branch)
        self.hub.stop()
        self.hub.start()
        self.nothing_is_kept()


if __name__ == "__main__":
    unittest.main()
