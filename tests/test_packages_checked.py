"""A package is checked the same way wherever it comes in, and before it costs memory. What the app
says to a package or an answer it cannot use is in test_hub_answers.py."""

import asyncio
import contextlib
import hashlib
import json
import sqlite3
import subprocess
import sys
import tempfile
import time
import unittest
import zipfile
from pathlib import Path
from types import SimpleNamespace
from unittest import mock

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
sys.path.insert(0, str(ROOT / "tests"))

from test_hub_package import PackageCase
from backend import database, hub_package
from hub import app as hub_app, live, package_format as fmt, packages

BRANCH = "branch-1"
# One good row in every table, with every column said.
GOOD = {
    "persons": {"id": 1, "stable_id": "person-1", "sex": "F", "hidden_auto_events": '["birth"]', "is_placeholder": 0,
                "birth_year": 1900, "christening_year": 1900, "death_year": 1980, "burial_year": 1980, "thumbnail_face_id": 1},
    "person_positions": {"kind": "occupation", "what": "Baker", "place": None, "date_from": None, "date_to": None},
    "relations": {"stable_id": "relation-1", "type": "sibling", "marriage_year": 1920, "divorce_year": 1930},
    "images": {"stable_id": "image-1", "exif_date": "1950-01-02 03:04:05.000000", "width": 4, "height": 3, "given_date": "1950"},
    "faces": {"bbox_json": "[1, 1, 2, 2]", "det_score": 0.5},
    "documents": {"stable_id": "document-1", "stored_name": "document-1.txt", "is_text": 1, "year": 1950},
    "document_files": {"stored_name": ""},
    "person_notes": {"stable_id": "note-1"}, "events": {"stable_id": "event-1", "year": 1950},
    "sources": {"stable_id": "source-1", "url": "https://example.com/", "year": 1950},
}
NUMBERS = {"id", "sort_order", "marker"}
FILES = {"images/image-1.jpg": b"photo", "thumbs/image-1.jpg": b"small", "documents/document-1.txt": b"Dear all"}


def rows(number: int) -> dict[str, list[list]]:
    out = {}
    for table, columns in fmt.TABLES.items():
        points = {column for column, _, _ in fmt.REFERENCES[table]}
        good = GOOD.get(table, {}) | ({"label": 1} if table == "clusters" else {})
        out[table] = [[good[c] if c in good else 1 if c in NUMBERS | points else f"some {c}" for c in columns]]
    out["persons"][0][fmt.TABLES["persons"].index("occupation")] = "Baker"
    out["persons"][0][fmt.TABLES["persons"].index("education")] = None
    return {t: r if t in fmt.tables_in(number) else [] for t, r in out.items()}


def package(folder: Path, *statements, number: int = 3, digest: bool = True, files=None) -> Path:
    """A package that is whole, but for what the statements do to its database."""
    files = FILES if files is None else files
    path = folder / "crafted.db"
    path.unlink(missing_ok=True)
    with contextlib.closing(sqlite3.connect(path)) as db:
        fmt.create_tables(db, number)
        fmt.insert_rows(db, rows(number), number)
        for statement in statements:
            db.execute(*((statement,) if isinstance(statement, str) else statement))
        db.commit()
        manifest = {"format": number, "branch_id": BRANCH, "title": "Oak", "published_at": "2020-01-01", "counts": {}}
        manifest["digest"] = fmt.digest(manifest, fmt.read_rows(db), {
            n: hashlib.sha256(b).hexdigest() for n, b in files.items()}) if digest else "none"
    out = folder / "crafted.zip"
    with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as zf:
        zf.writestr(fmt.MANIFEST, json.dumps(manifest))
        zf.write(path, fmt.DATABASE)
        for name, content in files.items():
            zf.writestr(name, content)
    return out


def again(table: str, column: str, says: str) -> list[str]:
    """The table made anew, with another definition of one column."""
    columns = fmt.TABLES[table]
    kept = [c for c in columns if c != column]
    return [f"ALTER TABLE {table} RENAME TO old",
            f"CREATE TABLE {table} ({', '.join(f'{c} {says}' if c == column else c for c in columns)})",
            f"INSERT INTO {table} ({', '.join(kept)}) SELECT {', '.join(kept)} FROM old", "DROP TABLE old"]


class Case(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.folder = Path(tmp.name)

    def unpack(self, archive: Path) -> dict:
        with tempfile.TemporaryDirectory(dir=self.folder) as there:
            return fmt.unpack(archive, Path(there) / "content", BRANCH, 2**30, lambda size: None)


class Values(Case):
    def refused(self, reason, *statements, **more):
        with self.subTest(statements=[str(s)[:90] for s in statements]), self.assertRaisesRegex(fmt.PackageError, reason):
            self.unpack(package(self.folder, *statements, **more))

    def test_a_good_one_of_each_format_goes_through(self):
        for number in fmt.FORMATS:
            self.assertEqual(self.unpack(package(self.folder, number=number))["format"], number)

    def test_every_column_holds_what_it_is_for(self):
        for table, columns in fmt.TABLES.items():
            for column in columns:
                number = column in NUMBERS or column.endswith("_year") or type(dict(zip(columns, rows(3)[table][0]))[column]) in (int, float)
                if column == "id" or column == "stable_id":     # typed columns, which SQLite and the test below look after
                    continue
                self.refused("", (f"UPDATE {table} SET {column} = ?", ("abc" if number else 5,)))
                self.refused("", (f"UPDATE {table} SET {column} = ?", (b"abc",)), digest=False)

    def test_what_is_read_out_of_a_text(self):
        for date in ("garbage", "", "1950", "1950-02-31 00:00:00", "1950-01-02 03:04:05+02:00", "9999999-01-01"):
            self.refused("images: exif_date cannot be read", ("UPDATE images SET exif_date = ?", (date,)))
        for url in ("javascript:alert(1)", "file:///etc/passwd", " https://example.com"):
            self.refused("sources: An address", ("UPDATE sources SET url = ?", (url,)))
        for said in ("[1]", "{}", "x", "[" * 20_000):
            self.refused("persons: hidden_auto_events", ("UPDATE persons SET hidden_auto_events = ?", (said,)))
        for kind in ("owner", None):
            self.refused("relations: unknown type", ("UPDATE relations SET type = ?", (kind,)))
        self.refused("persons: birth_year", "UPDATE persons SET birth_year = 1900.5")
        self.refused("persons: is_placeholder", "UPDATE persons SET is_placeholder = 2")
        self.refused("a text that is none", files=FILES | {"documents/document-1.txt": b"\xff\xfe\0"})

    def test_a_title_nobody_can_send_on(self):
        archive = package(self.folder)
        with zipfile.ZipFile(archive) as zf:
            entries = {n: zf.read(n) for n in zf.namelist()}
        for title in ("\ud800", "x" * 201):
            manifest = json.loads(entries[fmt.MANIFEST]) | {"title": title}
            with zipfile.ZipFile(archive, "w") as zf:
                for name, content in (entries | {fmt.MANIFEST: json.dumps(manifest).encode()}).items():
                    zf.writestr(name, content)
            with self.assertRaisesRegex(fmt.PackageError, "package.json"):
                self.unpack(archive)

    def test_the_package_knows_the_same_types_as_the_project(self):
        """Whoever adds a column to the package says there what it holds."""
        models = {m.local_table.name: m for m in database.Base.registry.mappers}
        for table, columns in fmt.TABLES.items():
            for column in columns:
                if column in models[table].columns:
                    self.assertEqual(live.kind_of(models[table].columns[column]), fmt.kind_of(table, column), (table, column))


UNPACK = """
import resource, sys
from pathlib import Path
from hub import package_format as fmt
resource.setrlimit(resource.RLIMIT_AS, (2**30, 2**30))
try:
    fmt.unpack(Path(sys.argv[1]), Path(sys.argv[2]), "branch-1", 2**30, lambda size: None)
    said = "taken"
except fmt.PackageError as error:
    said = str(error)
except MemoryError:
    said = "out of memory"
peak = next(line for line in open("/proc/self/status") if line.startswith("VmHWM"))     # of this process alone
print(int(peak.split()[1]) // 1024, said)
"""


@unittest.skipUnless(sys.platform == "linux", "the limit on memory is that of Linux")
class Memory(Case):
    """In a process that may take 1 GB of addresses, so that a failure costs this computer nothing."""

    def tried(self, *statements, **more) -> tuple[int, str]:
        archive = package(self.folder, *statements, digest=False, **more)
        self.assertLess(archive.stat().st_size, 10 * 2**20)
        done = subprocess.run([sys.executable, "-c", UNPACK, str(archive), str(self.folder / f"to-{time.monotonic_ns()}")],
                              cwd=ROOT, capture_output=True, text=True, timeout=300)
        used, _, said = done.stdout.strip().partition(" ")
        self.assertTrue(used, done.stderr[-2000:])
        return int(used), said

    def refused(self, reason, *statements, **more):
        used, said = self.tried(*statements, **more)
        self.assertIn(reason, said)
        self.assertLess(used, 150, "MB")

    MANY = "WITH n(i) AS (SELECT 100 UNION ALL SELECT i + 1 FROM n WHERE i < {}) "

    def test_a_column_that_is_worked_out(self):
        for kind in ("VIRTUAL", "STORED"):
            says = f"GENERATED ALWAYS AS (hex(zeroblob({20_000_000 if kind == 'VIRTUAL' else 10}))) {kind}"
            self.refused("computed", *again("person_notes", "content", says),
                         self.MANY.format(200) + "INSERT INTO person_notes (id, stable_id) SELECT i, 'n-' || i FROM n")

    def test_a_column_that_says_the_same_for_every_row(self):
        long = "x" * 10_000_000
        self.refused("computed", "ALTER TABLE person_notes RENAME TO old", "CREATE TABLE person_notes AS SELECT id, stable_id, person_id, title, sort_order FROM old",
                     "DROP TABLE old", self.MANY.format(300) + "INSERT INTO person_notes (id, stable_id) SELECT i, 'n-' || i FROM n",
                     f"ALTER TABLE person_notes ADD COLUMN content DEFAULT '{long}'")

    def test_a_check_that_works_something_out(self):
        # Under the limit on a value it is never worked out, and the rest of the package is good.
        used, said = self.tried("PRAGMA ignore_check_constraints = ON", *again("clusters", "label", "CHECK (length(hex(zeroblob(300000000))) > 0)"))
        self.assertEqual(said, "the digest does not match the content")
        self.assertLess(used, 150, "MB")

    def test_a_value_without_an_end(self):
        self.refused("too long", ("UPDATE person_notes SET content = ?", ("x" * 200_000_000,)))

    def test_more_rows_than_any_family_has(self):
        self.refused("too many rows", self.MANY.format(2_100_000) + "INSERT INTO document_persons SELECT 1, 1, NULL FROM n")


class Published(PackageCase):
    def test_a_branch_is_checked_like_the_tree_of_the_hub(self):
        for column, value in (("exif_date", "garbage"), ("exif_date", 5)):
            with zipfile.ZipFile(self.built.path) as zf:
                entries = {n: zf.read(n) for n in zf.namelist()}
            path = self.root / "bad.db"
            path.write_bytes(entries[fmt.DATABASE])
            with contextlib.closing(sqlite3.connect(path)) as db:
                db.execute(f"UPDATE images SET {column} = ?", (value,))
                db.commit()
                manifest = json.loads(entries[fmt.MANIFEST])
                manifest["digest"] = fmt.digest(manifest, fmt.read_rows(db), {
                    n: hashlib.sha256(b).hexdigest() for n, b in entries.items() if n not in (fmt.MANIFEST, fmt.DATABASE)})
            bad = self.root / "bad.zip"
            with zipfile.ZipFile(bad, "w") as zf:
                for name, content in (entries | {fmt.DATABASE: path.read_bytes(), fmt.MANIFEST: json.dumps(manifest).encode()}).items():
                    zf.writestr(name, content)
            with self.assertRaisesRegex(hub_package.HubError, "images: exif_date") as refused:
                self.publish(bad)
            self.assertEqual(refused.exception.status, 422)
        self.publish(self.built.path)


class Arriving(Case):
    def test_a_package_without_its_size_leaves_the_reserve_free(self):
        """The disk has room for 1 MB beside the reserve, and 40 MB come without a word on how many."""
        start = packages.RESERVE_BYTES + 2**20

        def free(_):
            taken = sum(p.stat().st_size for p in self.folder.rglob("*") if p.is_file())
            return SimpleNamespace(free=start - taken)

        async def stream():
            for _ in range(40):
                came.append(1)
                yield b"\0" * 2**20
        came = []
        with mock.patch.object(packages.shutil, "disk_usage", free), self.assertRaises(hub_app.HTTPException) as refused:
            asyncio.run(hub_app.take_package(SimpleNamespace(headers={}, stream=stream),
                                             SimpleNamespace(max_package_bytes=2**30, data_dir=self.folder), BRANCH, None))
        self.assertEqual(refused.exception.status_code, 507)
        self.assertLess(len(came), 10)
        self.assertEqual(list((self.folder / "packages" / "incoming").iterdir()), [])


if __name__ == "__main__":
    unittest.main()
