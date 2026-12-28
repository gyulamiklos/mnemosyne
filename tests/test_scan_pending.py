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

from PIL import Image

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

FOLDER = """
import sys
from unittest.mock import Mock, patch
import numpy as np
from backend import main, scanner
from backend.project_manager import project_manager
kind, folder = sys.argv[1:]
face = Mock(bbox=np.array([12., 11., 31., 30.]), embedding=np.ones(512), det_score=0.9)
walk = Mock(side_effect=OSError('broken folder')) if kind == 'broken' else scanner._register
model = Mock(side_effect=RuntimeError('no model')) if kind == 'model' else lambda size: Mock(get=lambda picture: [face])
with patch.object(scanner, '_get_face_app', model), patch.object(scanner, '_register', walk):
    scanner.start_scan(folder, project_manager.session_factory)
    scanner._thread.join(60)
status = scanner.get_status()
assert not status['running']
print(status['error'])
"""

RELEASE = """
from backend import maintenance
from backend.project_manager import project_manager
db = project_manager.session_factory()
print(maintenance._release_never_scanned(db), maintenance._release_never_scanned(db))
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

    def run_code(self, code, *args):
        done = subprocess.run([sys.executable, "-c", code, *args], cwd=ROOT, capture_output=True, text=True, timeout=120,
                              env={**os.environ, "MNEMOSYNE_APP_DIR": str(self.app)})
        self.assertEqual(done.returncode, 0, done.stderr[-2000:])
        return done.stdout.strip()

    def waiting(self, face=b""):
        """One photo that waits, with one named face on it."""
        image = self.sql("SELECT min(id) FROM images")[0][0]
        self.sql("DELETE FROM faces WHERE image_id = ?", image)
        self.sql("UPDATE images SET scan_status = 'pending', phash = NULL, scanned_at = NULL WHERE id = ?", image)
        self.sql("INSERT INTO faces (image_id, bbox_json, embedding, det_score, manually_assigned, dismissed) "
                 "VALUES (?, '[10, 10, 30, 30]', ?, 0, 1, 0)", image, face)
        return image

    def test_what_waits_is_scanned_even_if_the_folder_fails(self):
        image = self.waiting()
        self.assertEqual(self.run_code(FOLDER, "broken", str(self.app)), "broken folder")
        self.assertEqual(self.sql("SELECT scan_status FROM images WHERE id = ?", image), [("done",)])

    def test_a_scan_that_ends_early_says_why(self):
        image = self.waiting()
        self.assertEqual(self.run_code(FOLDER, "model", str(self.app)), "no model")
        self.assertEqual(self.sql("SELECT scan_status FROM images WHERE id = ?", image), [("pending",)])

    def test_a_named_face_from_the_hub_is_not_doubled(self):
        image = self.waiting()
        empty = Path(tempfile.mkdtemp(dir=self.app))
        self.assertEqual(self.run_code(FOLDER, "whole", str(empty)), "None")
        self.assertEqual(self.sql("SELECT manually_assigned, length(embedding) FROM faces WHERE image_id = ?", image),
                         [(1, 2048)])

    def test_a_date_that_is_not_in_the_file_stays(self):
        """A photo from the hub has no metadata; its date came beside it."""
        image = self.waiting()
        path = self.sql("SELECT path FROM images WHERE id = ?", image)[0][0]
        Image.open(path).convert("RGB").save(path, "JPEG", exif=b"")
        self.assertFalse(Image.open(path).getexif())
        for near in (False, True):
            with self.subTest(near_duplicate=near):
                self.sql("UPDATE images SET scan_status = 'pending', exif_date = '1931-05-06 07:08:09.000000' WHERE id = ?", image)
                if near:        # another photo that looks the same
                    self.sql("UPDATE images SET scan_status = 'done', phash = (SELECT phash FROM images WHERE id = ?) "
                             "WHERE id = (SELECT max(id) FROM images)", image)
                self.assertEqual(self.scan()[1:3], [1, 0])
                self.assertEqual(self.sql("SELECT scan_status = 'near_duplicate', exif_date FROM images WHERE id = ?", image),
                                 [(near, "1931-05-06 07:08:09.000000")])

    def test_a_photo_nobody_scanned_waits_again(self):
        image = self.waiting()
        self.sql("UPDATE images SET scanned_at = '2020-01-01 00:00:00.000000', scan_status = 'no_face' WHERE id <> ?", image)
        self.sql("UPDATE images SET scan_status = 'done' WHERE id = ?", image)
        self.assertEqual(self.run_code(RELEASE), "1 0")
        self.assertEqual(self.sql("SELECT scan_status FROM images WHERE id = ?", image), [("pending",)])
        self.sql("UPDATE images SET scan_status = 'done' WHERE id = ?", image)
        self.sql("UPDATE faces SET embedding = ? WHERE image_id = ?", b"1234", image)
        self.assertEqual(self.run_code(RELEASE), "0 0")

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
