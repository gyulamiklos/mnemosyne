"""What is deleted from the hub's tree can be read nowhere on it: not in the branch it came from, and
not with the link of that branch, which gives the tree as it is now."""

import resource
import sqlite3
import sys
import unittest
from contextlib import closing
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
sys.path.insert(0, str(Path(__file__).resolve().parent))

from backend import hub_client, hub_package, hub_pull
from hub import access, database, history, live, package_format as fmt
from test_hub_drafts import JONAS, LEO, DraftCase, picture
from test_hub_live import CLARA
from test_hub_review import ReviewCase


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


class OffTheDisk(ReviewCase):
    """The words themselves, looked for in the bytes of live's folder while the hub runs and reads."""

    def bytes_of_live(self) -> bytes:
        return b"".join(p.read_bytes() for p in live.tree_folder(self.data, self.live_id()).iterdir())

    def still_there(self, words) -> list[str]:
        content = self.bytes_of_live()
        return [w for w in words if w.encode() in content]

    def make(self, cookie, tag: str) -> tuple[list[str], list[str]]:
        """(the words of one record of each kind, how to delete them). `tag` is in every word: a state
        that a test before has gone back to may still have its own."""
        def new(path, body=None, **more):
            return self.ok(path, "POST", body, cookie, **more)["id"]
        person = new("/api/persons", {"first_name": "Quillon" + tag, "last_name": "Vexworth" + tag, "name": f"Vexworth{tag} Quillon{tag}"})
        self.ok(f"/api/persons/{person}", "PATCH", {"occupation": "lampwright" + tag}, cookie)
        note = new(f"/api/persons/{JONAS}/notes", {"title": "Zephyrine" + tag, "content": f"mooncalf{tag} " * 2000})
        event = new("/api/events", {"title": "Jubilation" + tag, "date": "1931-07", "person_id": JONAS, "description": "gramophone" + tag})
        photo = new("/api/uploads/photo", raw=picture(60 + len(tag)), about={"filename": "x.jpg"})
        paper = new("/api/uploads/document", raw=b"A receipt", about={"filename": f"haberdash{tag}.txt"})
        self.ok(f"/api/documents/{paper}", "PATCH", {"title": "Peppercorn" + tag, "description": "wainscot" + tag}, cookie)
        [(stable,)] = self.rows(self.tree(cookie)["id"], f"SELECT stable_id FROM images WHERE id = {photo}")
        return (["Quillon" + tag, "Vexworth" + tag, "lampwright" + tag, "Zephyrine" + tag, "mooncalf" + tag, "Jubilation" + tag, "gramophone" + tag, stable,
                 "haberdash" + tag, "Peppercorn" + tag, "wainscot" + tag],
                [f"/api/persons/{person}", f"/api/notes/{note}", f"/api/events/{event}", f"/api/images/{photo}", f"/api/documents/{paper}"])

    def test_what_the_administrator_deletes(self):
        words, paths = self.make(self.ada, "A")
        self.assertEqual(self.still_there(words), words)
        for path in paths:
            self.ok("/api/persons", cookie=self.cookie)     # somebody is reading, so the write-ahead file stays
            self.ok(path, "DELETE", cookie=self.ada)
        self.assertEqual(self.still_there(words), [])

    def test_what_a_proposal_deletes(self):
        words, paths = self.make(self.ada, "BB")
        for path in paths:
            self.ok(path, "DELETE")
        self.assertEqual(self.decide(self.submit(), rest="accept")[0], 200)
        self.ok("/api/persons", cookie=self.cookie)
        self.assertEqual(self.still_there(words), [])

    def residue(self) -> tuple[Path, str]:
        """Live with a word in its unused pages, as a hub of before left it."""
        path = live.tree_folder(self.data, self.live_id()) / live.DB_NAME
        with closing(sqlite3.connect(path)) as db:
            db.execute("PRAGMA secure_delete = OFF")
            for sql in ("INSERT INTO person_notes (person_id, title, content, sort_order) VALUES (1, 'x', ?, 0)",
                        "DELETE FROM person_notes WHERE content = ?"):
                with db:
                    db.execute(sql, ("quicksilver " * 2000,))
            db.execute("PRAGMA wal_checkpoint(TRUNCATE)").fetchall()
        self.assertEqual(self.still_there(["quicksilver"]), ["quicksilver"])
        return path, "quicksilver"

    def let_go(self) -> None:
        with closing(database.connect(self.data)) as conn:
            conn.execute("UPDATE history SET kept = 1")
            with mock.patch.object(history, "KEPT", 0):
                history.tidy(conn, self.data, live.Trees())

    def an_entry(self) -> None:
        self.work(CLARA, "beekeeper")
        self.assertEqual(self.decide(self.submit(), rest="accept")[0], 200)

    def test_letting_go_of_an_earlier_state_cleans_live(self):
        self.an_entry()
        path, word = self.residue()
        with closing(live.read_only(path)) as reader:       # in the middle of reading
            rows = reader.execute("SELECT name FROM persons")
            first = rows.fetchone()
            self.let_go()
            self.assertGreater(len(rows.fetchall()), 5, first)
        self.work(CLARA, "miller", self.ada)      # the reader is gone, the next change finishes it
        self.assertEqual(self.still_there([word]), [])
        self.assertEqual(self.ok("/api/persons", cookie=self.cookie)[0].keys(), self.ok("/api/persons", cookie=self.ada)[0].keys())

    def test_a_full_disk_stops_nothing(self):
        self.an_entry()
        path, word = self.residue()
        before = self.dump()
        limits = resource.getrlimit(resource.RLIMIT_FSIZE)
        # SQLite meets the end of the disk in the middle of its work.
        resource.setrlimit(resource.RLIMIT_FSIZE, (path.stat().st_size // 2, limits[1]))
        try:
            with self.assertLogs("hub.live", "WARNING"):
                live.forget_deleted(path, anew=True)
        finally:
            resource.setrlimit(resource.RLIMIT_FSIZE, limits)
        with mock.patch.object(live, "SPARE_BYTES", 2**60):     # it is seen beforehand
            self.let_go()
        self.assertEqual(self.dump(), before)
        self.assertEqual(self.still_there([word]), [word])
        self.hub.stop()
        self.hub.start()
        self.assertEqual(self.still_there([word]), [], "the next start makes up for it")
        self.assertEqual(self.dump(), before)


if __name__ == "__main__":
    unittest.main()
