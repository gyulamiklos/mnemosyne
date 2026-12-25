"""The invented family for judging a design: enough of everything, always the same, and
nothing private in the data for the mock-up."""

import json
import sqlite3
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "scripts"))

import sample_archive as sample  # noqa: E402


def _dump(project: Path) -> list[str]:
    conn = sqlite3.connect(project / "photo_organizer.db")
    try:
        return [line.replace(str(project), "") for line in conn.iterdump()]
    finally:
        conn.close()


def _files(folder: Path) -> dict[str, bytes]:
    return {str(p.relative_to(folder)): p.read_bytes() for p in sorted(folder.rglob("*"))
            if p.is_file() and not p.name.startswith("photo_organizer.db")}


class SampleArchive(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tmp = tempfile.TemporaryDirectory()
        cls.addClassCleanup(cls.tmp.cleanup)
        base = Path(cls.tmp.name)
        cls.project = sample.build(base / "one", edge=240)
        cls.again = sample.build(base / "two", edge=240)
        cls.web = base / "web"
        cls.data = sample.web(cls.project, cls.web)
        cls.conn = sqlite3.connect(cls.project / "photo_organizer.db")
        cls.addClassCleanup(cls.conn.close)

    def one(self, sql):
        return self.conn.execute(sql).fetchone()[0]

    def test_there_is_enough_of_everything(self):
        for table, low, high in (("persons", 55, 65), ("images", 85, 95), ("events", 23, 27), ("documents", 30, 30),
                                 ("person_notes", 12, 25), ("sources", 8, 12), ("citations", 25, 60)):
            with self.subTest(table):
                self.assertTrue(low <= self.one(f"SELECT COUNT(*) FROM {table}") <= high)
        self.assertEqual(self.one("SELECT COUNT(*) FROM persons WHERE is_private"), len(sample.PRIVATE))
        self.assertGreater(self.one("SELECT COUNT(*) FROM faces f JOIN clusters c ON c.id = f.cluster_id "
                                    "WHERE c.person_id IS NULL"), 10)
        first, last = self.conn.execute("SELECT MIN(year), MAX(year) FROM events").fetchone()
        self.assertEqual(last - first, 150)

    def test_the_family_has_the_shapes_a_design_has_to_carry(self):
        parents = {}
        for a, b in self.conn.execute("SELECT person_a_id, person_b_id FROM relations WHERE type = 'parent'"):
            parents.setdefault(b, []).append(a)

        def depth(p):
            return 1 + max(map(depth, parents.get(p, [])), default=0)
        ids = [r[0] for r in self.conn.execute("SELECT id FROM persons")]
        self.assertEqual(max(map(depth, ids)), 5)
        info = json.loads((self.project / "project.json").read_text(encoding="utf-8"))
        self.assertEqual(info["default_proband_id"], self.data["start"])
        grandparents = {g for p in parents[self.data["start"]] for g in parents[p]}
        self.assertEqual(len(grandparents), 4)
        self.assertTrue(all(len(parents[g]) == 2 for g in grandparents))
        related = {i for r in self.conn.execute("SELECT person_a_id, person_b_id FROM relations") for i in r}
        self.assertEqual(len(set(ids) - related), 1)
        self.assertEqual(self.one("SELECT MAX(n) FROM (SELECT COUNT(*) n FROM relations WHERE type = 'spouse' GROUP BY person_a_id)"), 2)
        self.assertGreater(self.one("SELECT COUNT(*) FROM persons WHERE birth_date IS NULL"), 0)

    def test_nobody_is_in_a_picture_before_birth_or_after_death(self):
        life = {p[0]: (sample._born(p[0]), int(p[7][:4]) if p[7] else 9999) for p in sample.PEOPLE}
        for key, _, date, *_, people, _ in sample.PHOTOS:
            for who in people:
                if date and who in life:
                    with self.subTest(photo=key, who=who):
                        self.assertTrue(life[who][0] <= int(date[:4]) <= life[who][1])

    def test_two_runs_give_the_same(self):
        self.assertEqual(_dump(self.project), _dump(self.again))
        self.assertEqual(_files(self.project), _files(self.again))

    def test_a_second_run_replaces_only_a_sample(self):
        with tempfile.TemporaryDirectory() as tmp:
            other = Path(tmp) / "projects" / sample.PROJECT_ID
            other.mkdir(parents=True)
            (other / "project.json").write_text('{"name": "mine"}', encoding="utf-8")
            with self.assertRaises(SystemExit):
                sample.build(Path(tmp), edge=240)
            self.assertTrue((other / "project.json").is_file())

    def test_no_private_person_is_in_the_web_data(self):
        text = (self.web / "family.json").read_text(encoding="utf-8")
        self.assertEqual(json.loads(text), self.data)
        for person in sample.PEOPLE:
            (self.assertNotIn if person[0] in sample.PRIVATE else self.assertIn)(person[2], text)
        private = {r[0] for r in self.conn.execute("SELECT id FROM persons WHERE is_private")}
        self.assertFalse(private & {p["id"] for p in self.data["persons"]})
        self.assertFalse(private & {i for r in self.data["relations"] for i in (r["person_a_id"], r["person_b_id"])})
        self.assertEqual(len(self.data["persons"]), len(sample.PEOPLE) - len(private))
        for table in ("images", "events", "documents", "person_notes"):
            hidden = {r[0] for r in self.conn.execute(f"SELECT id FROM {table} WHERE is_private")}
            self.assertTrue(hidden)
            self.assertFalse(hidden & {row["id"] for row in self.data[table]}, table)

    def test_every_file_of_the_web_data_is_there_and_no_other(self):
        named = {p[k] for p in self.data["images"] for k in ("file", "thumb")}
        named |= {p["file"] for p in self.data["documents"] + self.data["document_files"] if "file" in p}
        self.assertEqual(named | {"family.json"}, set(_files(self.web)))


if __name__ == "__main__":
    unittest.main()
