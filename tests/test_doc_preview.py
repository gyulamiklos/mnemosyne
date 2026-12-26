"""Previews of documents: what can be drawn is drawn small, what cannot is answered without an error,
and nothing of it is in an archive."""

import io
import os
import shutil
import sqlite3
import subprocess
import sys
import tempfile
import unittest
import urllib.error
import zipfile
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
sys.path.insert(0, str(Path(__file__).resolve().parent))

import sample_family as sample
from PIL import Image
from test_backend import ROOT, Server
from test_hub import Hub

RED, BLUE = (200, 30, 30), (30, 30, 200)


def pdf(*sizes, draw=b"0 0 1 rg 0 0 100000 100000 re f") -> bytes:
    """A PDF by hand, a blue page for each size."""
    objects = [b"<</Type/Catalog/Pages 2 0 R>>",
               b"<</Type/Pages/Count %d/Kids[%s]>>" % (len(sizes), b" ".join(b"%d 0 R" % (4 + n) for n in range(len(sizes)))),
               b"<</Length %d>>stream\n%s\nendstream" % (len(draw), draw)]
    objects += [b"<</Type/Page/Parent 2 0 R/MediaBox[0 0 %d %d]/Contents 3 0 R>>" % size for size in sizes]
    out, places = b"%PDF-1.7\n", []
    for n, body in enumerate(objects, 1):
        places.append(len(out))
        out += b"%d 0 obj%s endobj\n" % (n, body)
    start = len(out)
    out += b"xref\n0 %d\n0000000000 65535 f \n" % (len(objects) + 1) + b"".join(b"%010d 00000 n \n" % p for p in places)
    return out + b"trailer<</Size %d/Root 1 0 R>>\nstartxref\n%d\n%%%%EOF" % (len(objects) + 1, start)


def locked(data: bytes) -> bytes:
    from pypdf import PdfReader, PdfWriter
    writer, out = PdfWriter(clone_from=PdfReader(io.BytesIO(data))), io.BytesIO()
    writer.encrypt("secret", algorithm="RC4-128")
    writer.write(out)
    return out.getvalue()


def image(kind: str, size=(900, 600), colour=RED, mode="RGB", **more) -> bytes:
    out = io.BytesIO()
    Image.new(mode, size, colour).save(out, kind, **more)
    return out.getvalue()


class Previews(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.app = Path(tempfile.mkdtemp())
        cls.addClassCleanup(shutil.rmtree, cls.app, True)
        cls.project = sample.build(cls.app)
        cls.docs, cls.kept = cls.project / "documents", cls.project / "previews"
        cls.next = 100
        server = Server(cls.app)
        cls.call = staticmethod(server.__enter__())
        cls.addClassCleanup(server.__exit__)

    def document(self, name: str, data: bytes, is_text=False, extra=0) -> int:
        number = type(self).next = self.next + 1
        (self.docs / f"{number}-{name}").write_bytes(data)
        with closing(sqlite3.connect(self.project / "photo_organizer.db", timeout=20)) as db, db:
            db.execute("INSERT INTO documents (id, stable_id, person_id, stored_name, filename, is_text) VALUES (?, ?, 1, ?, ?, ?)",
                       (number, f"document-{number}", f"{number}-{name}", name, is_text))
            db.execute("INSERT INTO document_persons (document_id, person_id) VALUES (?, 1)", (number,))
            for n in range(extra):
                db.execute("INSERT INTO document_files (document_id, stored_name, filename, sort_order) VALUES (?, 'extra1.txt', 'x.txt', ?)", (number, n))
        return number

    def look(self, number: int) -> dict:
        return self.call(f"/api/documents/{number}/preview")

    def drawn(self, number: int, large=False) -> Image.Image:
        data = self.call(f"/api/documents/{number}/preview/picture{'?large=true' if large else ''}", raw=True)
        return Image.open(io.BytesIO(data), formats=["JPEG"]).convert("RGB")

    def assertColour(self, picture, colour):
        got = picture.getpixel((picture.width // 2, picture.height // 2))
        self.assertTrue(all(abs(a - b) < 12 for a, b in zip(got, colour)), got)

    def assertNothing(self, number: int):
        self.assertEqual(self.look(number)["look"], "none")
        self.assertNoPicture(number)

    def assertNoPicture(self, number: int):
        for large in ("", "?large=true"):
            with self.assertRaises(urllib.error.HTTPError) as refused:
                self.call(f"/api/documents/{number}/preview/picture{large}")
            self.assertEqual(refused.exception.code, 404)

    def test_an_image(self):
        number = self.document("scan.jpg", image("JPEG"), extra=2)
        self.assertEqual([self.look(number)[k] for k in ("look", "pages", "files")], ["picture", None, 3])
        self.assertEqual(self.drawn(number).size, (320, 213))
        self.assertEqual(self.drawn(number, large=True).size, (900, 600))       # never made larger
        self.assertColour(self.drawn(number), RED)

    def test_an_image_that_lies_on_its_side(self):
        exif = Image.Exif()
        exif[0x0112] = 6
        self.assertEqual(self.drawn(self.document("side.jpg", image("JPEG", exif=exif))).size, (213, 320))

    def test_other_images(self):
        for name, data, colour in (
            ("scan.heic", image("HEIF"), RED),
            ("clear.png", image("PNG", colour=(0, 0, 0, 0), mode="RGBA"), (255, 255, 255)),
            ("deep.tif", image("TIFF", colour=0x8000, mode="I;16"), (128, 128, 128)),
            ("fax.tif", image("TIFF", colour=1, mode="1"), (255, 255, 255)),
            ("print.jpg", image("JPEG", colour=(0, 0, 0, 0), mode="CMYK"), (255, 255, 255)),
        ):
            with self.subTest(name):
                self.assertColour(self.drawn(self.document(name, data)), colour)

    def test_a_pdf(self):
        number = self.document("letter.pdf", pdf((595, 842), (595, 842), (595, 842)))
        self.assertEqual([self.look(number)[k] for k in ("look", "pages")], ["picture", 3])
        self.assertEqual(max(self.drawn(number).size), 320)
        self.assertEqual(max(self.drawn(number, large=True).size), 1600)
        self.assertColour(self.drawn(number), (0, 0, 255))

    def test_an_enormous_page_is_drawn_at_the_size_that_was_asked(self):
        for size in ((2_000_000, 1_500_000), (2_000_000, 1), (1, 2_000_000)):
            with self.subTest(size):
                self.assertEqual(max(self.drawn(self.document("huge.pdf", pdf(size))).size), 320)

    def test_an_enormous_image_is_not_opened(self):
        data = bytearray(image("PNG", (10, 10)))
        data[16:24] = (60000).to_bytes(4, "big") * 2
        import zlib
        data[29:33] = zlib.crc32(data[12:29]).to_bytes(4, "big")
        self.assertNothing(self.document("huge.png", bytes(data)))

    def test_what_is_damaged_or_locked_has_no_preview(self):
        good = pdf((595, 842))
        for name, data in (("damaged.pdf", b"%PDF-1.7\n" + os.urandom(3000)), ("cut.pdf", good[:60]), ("no-page.pdf", pdf()),
                           ("locked.pdf", locked(good)), ("empty.pdf", b""), ("sound.mp3", b"ID3\x04\0\0" + os.urandom(3000)),
                           ("page.html", b"<!doctype html><p>Dear Otto")):
            with self.subTest(name):
                self.assertNothing(self.document(name, data))

    def test_a_damaged_image(self):
        self.assertNoPicture(self.document("cut.jpg", image("JPEG", (3000, 2000))[:900]))

    def test_a_missing_file_and_a_missing_document(self):
        number = self.document("gone.jpg", image("JPEG"))
        (self.docs / f"{number}-gone.jpg").unlink()
        self.assertNothing(number)
        self.assertNoPicture(99999)

    def test_texts(self):
        number = self.document("chronicle.md", "# Mill\n\nWritten by the *stove*.\n".encode(), is_text=True)
        got = self.look(number)
        self.assertEqual([got[k] for k in ("look", "text", "cut", "is_text")], ["text", "# Mill\n\nWritten by the *stove*.", False, True])
        self.assertNoPicture(number)
        self.assertEqual(self.look(self.document("old.txt", "Őszi eső".encode("cp1250")))["text"], "Őszi eső")
        long = self.look(self.document("long.txt", ("ő" * 30_000).encode()))
        self.assertEqual((len(long["text"]), long["cut"]), (4000, True))
        odd = self.look(self.document("odd.txt", ("a" + "ő" * 30_000).encode()))      # cut inside a letter
        self.assertEqual((len(odd["text"]), odd["cut"]), (4000, True))

    def test_another_file_has_another_picture_and_a_deleted_one_none(self):
        number = self.document("scan.jpg", image("JPEG"))
        self.assertColour(self.drawn(number), RED)
        before, version = {p.name for p in self.kept.iterdir()}, self.look(number)["version"]
        (self.docs / f"{number}-scan.jpg").write_bytes(image("JPEG", (800, 700), BLUE))
        self.assertNotEqual(self.look(number)["version"], version)
        self.assertColour(self.drawn(number), BLUE)
        mine = {p.name for p in self.kept.iterdir()} - before
        self.assertEqual(len(mine), 1)
        self.assertEqual(len([p for p in self.kept.iterdir() if p.name[:24] == next(iter(mine))[:24]]), 1)
        self.call(f"/api/documents/{number}", method="DELETE")
        self.assertFalse(mine & {p.name for p in self.kept.iterdir()})

    def test_many_at_once(self):
        numbers = [self.document(f"{n}.pdf", pdf((595, 842 + n))) for n in range(12)]
        with ThreadPoolExecutor(12) as pool:
            sizes = list(pool.map(lambda n: max(self.drawn(n).size), numbers * 3))
        self.assertEqual(set(sizes), {320})

    def test_no_export_holds_them(self):
        shown = [self.document("scan.jpg", image("JPEG", (1000, 777))), self.document("letter.pdf", pdf((500, 700)))]
        for number in shown:
            self.drawn(number), self.drawn(number, large=True)
        made = {p.read_bytes() for p in self.kept.iterdir()}
        names = {p.name for p in self.kept.iterdir()}
        self.assertGreaterEqual(len(made), 4)
        profile = self.call("/api/share-profiles", {"name": "Cousins", "rules": {"include": [{"rule": "everyone"}], "ask": None},
                                                    "options": {"living_policy": "include"}})
        archives = {"project": "/api/projects/export", "shared": f"/api/share-profiles/{profile['id']}/export",
                    "gedcom": "/api/export/gedcom?photo_mode=all"}
        for what, address in archives.items():
            with self.subTest(what), zipfile.ZipFile(io.BytesIO(self.call(address, raw=True))) as archive:
                inside = archive.namelist()
                self.assertTrue([n for n in inside if "scan" in n], inside)
                self.assertFalse([n for n in inside if "preview" in n or Path(n).name in names])
                self.assertFalse([n for n in inside if archive.read(n) in made])

        from backend import hub_package
        with tempfile.TemporaryDirectory() as tmp:
            package = Path(tmp) / "package.zip"
            hub_package.build(self.project / "photo_organizer.db", package, "branch", "Tree", Path(tmp) / "cache")
            with zipfile.ZipFile(package) as archive:
                self.assertTrue([n for n in archive.namelist() if n.startswith("documents/")])
                self.assertFalse([n for n in archive.namelist() if "preview" in n or archive.read(n) in made])


class WithoutPdfium(unittest.TestCase):
    """As on a server, where the package is not installed."""

    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp())
        self.addCleanup(shutil.rmtree, self.tmp, True)
        (self.tmp / "missing").mkdir()
        (self.tmp / "missing" / "pypdfium2.py").write_text("raise ModuleNotFoundError('not installed here')")
        self.settings = {"PYTHONPATH": str(self.tmp / "missing"), "MNEMOSYNE_APP_DIR": str(self.tmp)}

    def test_the_hub_starts(self):
        (self.tmp / "data").mkdir()
        hub = Hub(self.tmp / "data", self.settings)
        self.addCleanup(hub.stop)
        hub.start()
        self.assertEqual(hub("/healthz").status, 200)

    def test_a_pdf_has_no_preview_then(self):
        (self.tmp / "documents").mkdir()
        (self.tmp / "documents" / "a.pdf").write_bytes(pdf((595, 842)))
        code = ("import sys; from pathlib import Path; from backend import doc_preview as d; file = Path(sys.argv[1])\n"
                "assert d.describe(file)['look'] == 'none' and d.picture(file) is None")
        done = subprocess.run([sys.executable, "-c", code, str(self.tmp / "documents" / "a.pdf")], cwd=ROOT,
                              capture_output=True, text=True, env={**os.environ, **self.settings})
        self.assertEqual(done.returncode, 0, done.stderr[-2000:])


if __name__ == "__main__":
    unittest.main()
