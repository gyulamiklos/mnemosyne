"""The button of the *Not scanned yet* filter: a scan of what waits, without a folder.

The face model is a stand-in that finds nobody, so nothing is downloaded.
"""

import os
import shutil
import sqlite3
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
sys.path.insert(0, str(Path(__file__).resolve().parent))

import sample_family as sample

SCAN = """
from unittest.mock import Mock, patch
from backend import main, scanner
with patch.object(scanner, '_get_face_app', lambda size: Mock(get=lambda picture: [])):
    main.scan_the_pending()
    scanner._thread.join(60)
status = scanner.get_status()
assert not status['running']
print(status['total'], status['processed'], status['errors'], status['not_found'])
"""


class ScanPending(unittest.TestCase):
    def setUp(self):
        self.app = Path(tempfile.mkdtemp())
        self.addCleanup(shutil.rmtree, self.app, True)
        self.db = sample.build(self.app) / "photo_organizer.db"

    def sql(self, statement, *values):
        conn = sqlite3.connect(self.db)
        try:
            rows = conn.execute(statement, values).fetchall()
            conn.commit()
            return rows
        finally:
            conn.close()

    def scan(self):
        done = subprocess.run([sys.executable, "-c", SCAN], cwd=ROOT, capture_output=True, text=True, timeout=120,
                              env={**os.environ, "MNEMOSYNE_APP_DIR": str(self.app)})
        self.assertEqual(done.returncode, 0, done.stderr[-2000:])
        return [int(n) for n in done.stdout.split()]

    def test_none_is_left_and_nothing_else_is_touched(self):
        waiting = [row[0] for row in self.sql("SELECT id FROM images ORDER BY id LIMIT 2")]
        self.sql("UPDATE images SET scan_status = 'pending' WHERE id IN (?, ?)", *waiting)
        others = "SELECT id, scan_status, scanned_at, missing_since FROM images WHERE id NOT IN (?, ?) ORDER BY id"
        before = self.sql(others, *waiting)
        self.assertEqual(self.scan(), [2, 2, 0, 0])
        self.assertEqual(self.sql("SELECT count(*) FROM images WHERE scan_status = 'pending'"), [(0,)])
        self.assertEqual(self.sql(others, *waiting), before)

    def test_a_photo_that_is_not_there_keeps_waiting(self):
        image = self.sql("SELECT min(id) FROM images")[0][0]
        self.sql("UPDATE images SET scan_status = 'pending' WHERE id = ?", image)
        path = Path(self.sql("SELECT path FROM images WHERE id = ?", image)[0][0])
        path.rename(path.with_suffix(".away"))
        self.assertEqual(self.scan(), [0, 0, 0, 1])
        self.assertEqual(self.sql("SELECT scan_status FROM images WHERE id = ?", image), [("pending",)])
        path.with_suffix(".away").rename(path)
        self.assertEqual(self.scan(), [1, 1, 0, 0])
        self.assertEqual(self.sql("SELECT scan_status FROM images WHERE id = ?", image), [("no_face",)])


if __name__ == "__main__":
    unittest.main()
