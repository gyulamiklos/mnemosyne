"""An attack on purpose: somebody with an account, a link or the key of an app who means harm.

What each role may call is in test_hub_roles.py, guessing passwords in test_hub_accounts.py, and what
must stay at home in test_rehearsal.py and test_hub_whole.py. Here is what a permitted request can
carry. `HUB_ATTACK=all` tries every value in every field, which takes some minutes."""

import contextlib
import hashlib
import http.client
import inspect
import io
import json
import os
import re
import sqlite3
import struct
import sys
import unittest
import zipfile
import zlib
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from urllib.parse import quote

from PIL import Image as Pil

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
sys.path.insert(0, str(Path(__file__).resolve().parent))

from test_hub_drafts import FAIR, LARGE, LEO, METHODS, WRITES, DraftCase, picture
from test_hub_live import CLARA, LETTER, OTTO
from test_hub_review import ReviewCase
from test_hub_upload import UploadCase
from backend import database, main
from hub import allowlist, live, media, package_format as fmt, roles

HALF = "\ud800"         # half of a character: JSON can spell it, UTF-8 cannot
EVERY = [HALF, 10**30, [], "9999-99-99", "\x00", "a" * 60_000, -1, 0, 1.5, 1e308, float("nan"), float("inf"), True, {},
         ["x"], [{"a": 1}], "", "0000-00-00", "1950-02-31", "٣٣٣٣", "../../x", "@[x](#pid-99999999999999999999999)",
         "[99999999999999999999999]", '{"a":1}']
VALUES = EVERY if os.environ.get("HUB_ATTACK") == "all" else EVERY[:4]
PAGES = ["/api/persons", "/api/relations", "/api/images", "/api/images/with-events", "/api/clusters", "/api/connections",
         "/api/events", "/api/documents", "/api/notes", "/api/sources", "/api/document-types", "/api/places",
         "/api/field-values", "/api/home", "/api/home?today=2026-02-28", "/api/search?q=a", "/api/tree", "/api/photos",
         "/api/timeline", *(f"/api/persons/{p}/{what}" for p in (CLARA, OTTO) for what in ("documents", "citations", "notes", "events")),
         f"/api/people/{CLARA}", f"/api/people/{OTTO}", f"/api/documents/{LETTER}/notes", f"/api/timeline/{FAIR}"]


class Attacker:
    """For the cases below: requests that no program of ours would make."""

    def raw(self, method, path, body=None, cookie=None, headers=None) -> tuple[int, bytes]:
        """`cookie`: Edda's unless it says something else, "" for nobody."""
        conn = http.client.HTTPConnection("127.0.0.1", self.hub.port, timeout=60)
        said = {"Origin": self.hub.origin}
        if body is not None:
            said["Content-Type"] = "application/json"
        if cookie != "":
            said["Cookie"] = cookie or self.edda
        try:
            conn.request(method, path, body, said | (headers or {}))
            answer = conn.getresponse()
            self.headers = answer.headers
            return answer.status, answer.read()
        finally:
            conn.close()

    def says(self, method, path, value, cookie=None, headers=None) -> tuple[int, bytes]:
        return self.raw(method, path, json.dumps(value).encode(), cookie, headers)

    def no_page_is_broken(self, where, cookie=None):
        for page in PAGES:
            status, answer = self.raw("GET", page, cookie=cookie)
            self.assertEqual(status, 200, (where, page, answer[:200]))

    def nothing_has_crashed(self):
        self.assertNotIn("Traceback", self.hub.log_path.read_text())


class Values(Attacker, DraftCase):
    def test_the_type_a_body_claims_does_not_matter(self):
        """FastAPI reads `Application/JSON` as JSON, so what a request may not say is looked for there too."""
        for kind in ("application/json", "Application/JSON", "application/JSON; charset=utf-8", "application/vnd.x+json"):
            for said in ({"title": "x", "is_private": True}, {"title": "x", "stored_name": "../hub.db"}, {"title": "x", "path": "/etc"}):
                with self.subTest(kind=kind, said=said):
                    self.assertEqual(self.says("POST", f"/api/sources?project={self.tree()['id']}", said, headers={"Content-Type": kind})[0], 422)
        self.assertIsNone(self.tree()["draft"])
        self.assertEqual(self.raw("GET", "/api/persons", headers={"Content-Type": "application/json"})[0], 200, "without a body")

    def test_a_body_without_an_end(self):
        tree, deep = self.tree()["id"], b"[" * 20_000
        for method, path in (("GET", "/api/persons"), ("DELETE", f"/api/persons/{LEO}?project={tree}"),
                             ("PATCH", f"/api/persons/{CLARA}?project={tree}"), ("POST", "/api/session"), ("POST", "/api/draft/submit")):
            for body in (deep, deep + b"]" * 20_000, b'{"a":' * 9000 + b"1" + b"}" * 9000):
                self.assertIn(self.raw(method, path, body)[0], (400, 422), path)
        for said in ("[" * 30_000, "%ff%fe", '{"client_id":'):
            for path in ("photo", "recording"):
                status, _ = self.raw("POST", f"/api/contributions/{path}?project={tree}", b"", self.cookie, {"X-Contribution": said})
                self.assertEqual(status, 422)
        self.nothing_has_crashed()

    def test_no_value_breaks_a_page(self):
        """In every field of every write of the desktop app's handlers. What is refused is refused, and
        after what is taken every page still answers."""
        tried = 0
        for entry in (e for e in allowlist.ENTRIES if e.writes):
            path, body = WRITES[entry.handler][-1]
            fields = set(body or {})
            for parameter in inspect.signature(getattr(main, entry.handler)).parameters.values():
                if hasattr(parameter.annotation, "model_fields"):
                    fields |= set(parameter.annotation.model_fields)
                elif parameter.annotation is dict:
                    of = {"persons": database.Person, "documents": database.Document}.get(entry.path.split("/")[2])
                    fields |= {c.name for c in of.__table__.columns} if of else set()
            tree = self.tree()["id"]
            for field in sorted(fields - allowlist.PATHS):
                for value in VALUES:
                    status, answer = self.says(entry.method, f"{path.format(1)}?project={tree}", {**(body or {}), field: value})
                    tried += 1
                    self.assertLess(status, 500, (entry.handler, field, value))
                    if status == 200:
                        tree = self.headers["X-Tree"]
            if fields:
                self.no_page_is_broken(entry.handler)
                if self.tree()["draft"]:
                    self.ok("/api/draft/told")
                    self.clean()
        self.assertGreater(tried, 700)
        self.nothing_has_crashed()

    def test_numbers_and_addresses_that_cannot_be(self):
        tried = 0
        for method, template in sorted(roles.TABLE):
            if ":int}" in template:
                for number in ("0", "9223372036854775808", "9" * 30):
                    path = re.sub(r"{\w+:int}", number, template)
                    status, _ = self.raw(method, path if method == "GET" else f"{path}?project={self.tree()['id']}",
                                         None if method == "GET" else b"{}")
                    tried += 1
                    self.assertLess(status, 500, f"{method} {path}")
        self.assertGreater(tried, 200)
        inside = [b"root:", b"import ", str(self.data).encode()]
        for path in ("/app/..%2f..%2fapp.py", "/app/%2e%2e/%2e%2e/etc/passwd", "/static/..%2fapp.py", "/static/%00", "/app//etc/passwd",
                     "/i/..%2f..%2fetc", "/api/persons?project=../../hub.db", "/api/persons?project=%00", "/api/search?q=%ED%A0%80",
                     "/api/images/1/view?max_size=-1", "/api/images/1/view?max_size=99999999999999999999", "/api/home?today=0001-01-01",
                     "/api/home?today=9999-12-31"):
            for cookie in (self.ada, self.edda, self.cookie, ""):
                status, answer = self.raw("GET", path, cookie=cookie)
                self.assertLess(status, 500, path)
                self.assertFalse([w for w in inside if w in answer], path)
        self.nothing_has_crashed()


class Trees(Attacker, ReviewCase):
    def test_every_route_with_a_tree_that_is_not_theirs(self):
        """Somebody else's draft, what it began from, one that was thrown away, a submitted one."""
        self.work(CLARA, "secretword", self.emma)
        emmas = self.tree(self.emma)["draft"]
        [(base,)] = self.db("SELECT base_id FROM drafts WHERE tree_id = ?", emmas)
        self.work(CLARA, "thrown")
        thrown = self.tree()["draft"]
        self.ok("/api/draft", "DELETE")
        self.work(CLARA, "of Edda")
        people = {"Edda": self.edda, "Ada": self.ada, "a viewer": self.cookie, "nobody": ""}
        for what, tree in (("a draft", emmas), ("its base", base), ("thrown away", thrown), ("a path", f"../{emmas}")):
            for who, cookie in people.items():
                self.sweep(f"{what} by {who}", tree, cookie)
        self.ok("/api/draft/submit", "POST", {"message": None}, self.emma)
        for who in ("Edda", "a viewer", "nobody"):
            self.sweep(f"a submitted one by {who}", emmas, people[who])
        self.assertEqual(self.person(CLARA, self.emma)["occupation"], "secretword", "nobody has changed it")
        self.nothing_has_crashed()

    def sweep(self, where, tree, cookie):
        asked = 0
        for method, template in sorted(roles.TABLE):
            # Whoever ends their own draft or session on the way is not refused anything.
            if template.startswith(("/api/draft", "/api/session", "/api/key")):
                continue
            path = re.sub(r"{\w+}", "nothing", re.sub(r"{\w+:int}", str(CLARA), template))
            status, answer = self.raw(method, f"{path}?project={tree}", None if method == "GET" else b"{}", cookie)
            asked += 1
            self.assertNotIn(b"secretword", answer, (where, method, template))
            handler = (method, template) in {(e.method, e.path) for e in allowlist.ENTRIES}
            self.assertIn(status, (401, 403, 404, 409, 422) if handler else range(200, 500), (where, method, template))
        self.assertGreater(asked, 120)

    def test_what_was_deleted_is_gone_under_every_address(self):
        self.ok(f"/api/persons/{LEO}", "DELETE", cookie=self.ada)
        for path in (f"/api/people/{LEO}", f"/api/persons/{LEO}/documents"):
            status, answer = self.raw("GET", path, cookie=self.cookie)
            self.assertTrue(status == 404 or json.loads(answer) == [], path)
        for path, body in ((f"/api/persons/{LEO}/notes", {"content": "x"}), (f"/api/persons/{LEO}/citations", {"source_id": 1, "fact": "birth"}),
                           ("/api/relations", {"type": "parent", "person_a_id": CLARA, "person_b_id": LEO})):
            self.assertIn(self.call(path, "POST", body)[0], (404, 422), path)
        status, _ = self.says("POST", f"/api/contributions?project={self.live_id()}", {
            "kind": "story", "client_id": "attack-0000000001", "person": LEO, "text": "x"}, self.cookie)
        self.assertEqual(status, 404)


class Sent(Attacker, ReviewCase):
    def test_what_viewers_and_guests_say(self):
        """Whatever gets through waits in the review, which has to open, and can be accepted."""
        tree, tried = self.live_id(), 0
        for kind, said in (("story", {"person": CLARA, "text": "x"}),
                           ("correction", {"person": CLARA, "field": "occupation", "value": "v", "seen": "s", "reason": "r"}),
                           ("correction", {"photo": 8, "field": "date", "value": "1950-01-01", "seen": ""}),
                           ("relative", {"person": CLARA, "relation": "child", "first_name": "A", "birth_date": "1950", "note": "n"}),
                           ("identify", {"photo": 8, "box": [1, 2, 3, 4], "name": "Zoe"})):
            for field in (*said, "client_id", "kind", "author", "status"):
                for value in VALUES:
                    tried += 1
                    status, _ = self.says("POST", f"/api/contributions?project={tree}",
                                          {"kind": kind, "client_id": f"attack-{tried:012}", **said, field: value}, self.cookie)
                    self.assertLess(status, 500, (kind, field, value))
        guest = self.enter(self.event())
        for field in ("author", "note", "filename"):
            for value in (*VALUES, "../../../x.jpg", "a\r\nSet-Cookie: x=1"):
                tried += 1
                status, _ = self.raw("POST", "/api/event/photos", picture(tried % 250), guest, {
                    "X-Contribution": quote(json.dumps({"author": "G", "filename": "a.jpg", field: value}))})
                self.assertLess(status, 500, (field, value))
        items = self.ada_does("/api/review?limit=200")["items"]
        self.assertGreater(len(items), 10)
        for item in items:
            for more in ({"person_id": 10**30}, {"existing_person_id": 10**30}, {"event_id": 10**30}, {"person_ids": [10**30]},
                         {"title": HALF}, {"value": HALF}, {"new_person": {"first_name": "Q", "is_private": "1"}}, {}):
                status, _ = self.says("POST", f"/api/review/contributions?project={tree}", {
                    "decisions": [{"id": item["id"], "version": item["version"], "decision": "accept", **more}]}, self.ada)
                self.assertLess(status, 500, (item["kind"], more))
                if status == 200:
                    break
        self.no_page_is_broken("accepted", self.ada)
        self.ada_does("/api/review?state=decided")
        self.nothing_has_crashed()


def png(width: int, height: int) -> bytes:
    """One colour, so a small file for many pixels."""
    def chunk(name, data):
        return struct.pack(">I", len(data)) + name + data + struct.pack(">I", zlib.crc32(name + data))
    pack = zlib.compressobj(9)
    row = b"\0" * (1 + 3 * width)
    data = b"".join(pack.compress(row) for _ in range(height)) + pack.flush()
    return (b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", width, height, 8, 2, 0, 0, 0))
            + chunk(b"IDAT", data) + chunk(b"IEND", b""))


class Files(Attacker, DraftCase):
    def send(self, content: bytes, kind="document", name="x") -> tuple[int, dict]:
        status, answer = self.raw("POST", f"/api/uploads/{kind}?project={self.tree()['id']}", content,
                                  headers={"X-Contribution": quote(json.dumps({"filename": name})), "Content-Type": "text/html"})
        return status, json.loads(answer)

    def test_a_page_in_disguise_is_never_a_page(self):
        for content, status in ((b"<!doctype html><script>1</script>", 200), (b"<svg xmlns='http://www.w3.org/2000/svg' onload='1'/>", 200),
                                (b"%PDF-<script>1</script>", 200), (b"%!PS-Adobe-3.0 EPSF-3.0\n", 200), (b"MZ\x90\0" * 9, 415),
                                (b"PK\3\4" + b"\0" * 90, 415), (b"GIF89a" + b"\0" * 50, 415), (b"II*\0" + b"\0" * 90, 415), (b"", 415)):
            got, answer = self.send(content, name="page.html")
            self.assertEqual(got, status, content)
            if got == 200:
                self.assertEqual(self.raw("GET", f"/api/documents/{answer['id']}/file")[0], 200)
                self.assertIn(self.headers["Content-Type"], ("text/plain; charset=utf-8", "application/pdf"))
                self.assertEqual(self.headers["X-Content-Type-Options"], "nosniff")
                self.assertIn("default-src 'none'", self.headers["Content-Security-Policy"])

    def test_a_name_is_only_a_name(self):
        for i, name in enumerate(("../../../etc/passwd", "..\\..\\x.jpg", "a\r\nSet-Cookie: x=1.jpg", 'a";filename="b.html', "x\0.jpg", "/")):
            status, answer = self.send(b"%PDF-1.4 " + str(i).encode(), name=name)
            self.assertEqual(status, 200)
            self.assertEqual(self.raw("GET", f"/api/documents/{answer['id']}/file")[0], 200)
            self.assertIsNone(self.headers["Set-Cookie"])
            shown = self.headers["Content-Disposition"]
            self.assertFalse([c for c in ("..", "/", "\\", ".html\"") if c in shown.partition("''")[0].partition(";")[2]], shown)
            self.assertTrue(shown.rstrip('"').endswith(".pdf"), shown)
        self.assertTrue(all(re.fullmatch(r"[0-9a-f]{64}\.[a-z0-9]+", name) for name in self.files()))

    def test_a_small_file_with_a_huge_picture(self):
        self.assertEqual(self.send(png(20_000, 20_000), "photo")[0], 413)

        def most() -> int:
            return int(re.search(r"VmHWM:\s+(\d+)", Path(f"/proc/{self.hub.process.pid}/status").read_text())[1]) // 1024
        if not Path("/proc/self/status").is_file():
            self.skipTest("the memory is read from /proc")
        before = most()
        self.assertEqual(self.send(png(12_000, 10_000), "photo")[0], 200)
        # Its pixels take 480 MB. A second copy of them would not fit on a small server.
        self.assertLess(most() - before, 650)

    def test_a_photo_that_needs_no_turning_loses_its_metadata_too(self):
        exif = Pil.Exif()
        exif[0x010F] = "HELDBACK camera"
        for form, more in (("JPEG", {"comment": b"HELDBACK"}), ("PNG", {}), ("WEBP", {"xmp": b"HELDBACK"})):
            file = self.root / f"bare.{form}"
            Pil.new("RGB", (90, 60), "teal").save(file, form, exif=exif, **more)
            made = media.photo(file)
            self.addCleanup(made.path.unlink)
            self.assertNotIn(b"HELDBACK", made.path.read_bytes())
            self.assertNotIn(b"HELDBACK", media.preview(file, 1280))
            with Pil.open(made.path) as picture:
                self.assertEqual((picture.size, dict(picture.getexif())), ((90, 60), {}))


class Packages(Attacker, UploadCase):
    """Somebody has the key of an app and not our app."""

    def craft(self, *statements, files=None) -> bytes:
        """The package of the other family, changed, and with the right digest."""
        with zipfile.ZipFile(self.package()) as zf:
            entries = {name: zf.read(name) for name in zf.namelist()}
        path = self.root / "craft.db"
        path.write_bytes(entries["project.db"])
        with contextlib.closing(sqlite3.connect(path)) as db:
            for statement in statements:
                db.execute(*statement)
            db.commit()
            rows, number = fmt.read_rows(db), fmt.stored_format(db)
        entries |= {"project.db": path.read_bytes()} | (files or {})
        manifest = json.loads(entries["package.json"])
        manifest["format"] = number
        manifest["digest"] = fmt.digest(manifest, rows, {n: hashlib.sha256(b).hexdigest() for n, b in entries.items()
                                                         if n not in ("package.json", "project.db")})
        return self.zipped(entries | {"package.json": json.dumps(manifest).encode()})

    @staticmethod
    def zipped(entries: dict[str, bytes]) -> bytes:
        out = io.BytesIO()
        with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as zf:
            for name, content in entries.items():
                zf.writestr(name, content)
        return out.getvalue()

    def put(self, content: bytes) -> tuple[int, bytes]:
        return self.raw("PUT", "/api/app/package", content, "", {"Authorization": f"Bearer {self.key_}", "Content-Type": "application/zip"})

    def setUp(self):
        super().setUp()
        self.key_ = self.app_key()

    def test_what_no_tree_can_hold(self):
        source = "INSERT INTO sources (id, stable_id, title, url) VALUES (900, 'source-1', 'Evil', ?)"
        note = "INSERT INTO person_notes (id, stable_id, person_id, content, sort_order) SELECT 900, 'note-1', MIN(id), 'x', ? FROM persons"
        document = ("INSERT INTO documents (id, stable_id, stored_name, filename, mime_type, title, is_text) "
                    "VALUES (900, 'document-1', 'evil.txt', 'x', 'text/plain', 'E', 1)")
        for reason, statements, files in (
                ("An address", [(source, ("javascript:alert(1)",))], {}), ("An address", [(source, ("file:///etc/passwd",))], {}),
                ("birth_year", [("UPDATE persons SET birth_year = 'abc'",)], {}),
                ("marriage_year", [("UPDATE relations SET marriage_year = 'x'",)], {}),
                ("unknown type", [("UPDATE relations SET type = 'owner'",)], {}),
                ("hidden_auto_events", [("UPDATE persons SET hidden_auto_events = '[1, {}]'",)], {}),
                ("hidden_auto_events", [("UPDATE persons SET hidden_auto_events = ?", ("[" * 20_000,))], {}),
                ("sort_order", [(note, ("abc",))], {}), ("cannot be read", [("UPDATE images SET exif_date = 'garbage'",)], {}),
                ("unusable date", [("ALTER TABLE images ADD COLUMN given_date",), ("UPDATE images SET given_date = 'garbage'",)], {}),
                ("stable_id", [("UPDATE persons SET stable_id = '../../x' WHERE id = 1",)], {}),
                ("placeholder", [("UPDATE persons SET is_placeholder = 1",)], {}),
                ("unexpected trigger", [("CREATE TRIGGER t AFTER INSERT ON persons BEGIN SELECT 1; END",)], {}),
                ("a text that is none", [(document,)], {"documents/evil.txt": b"\xff\xfe\0"}),
                ("do not match", [], {"../../evil": b"x"}), ("do not match", [], {"/tmp/evil": b"x"}),
                ("do not match", [], {"images/none.jpg": b"\0" * 50 * 2**20})):
            with self.subTest(reason, statements=statements):
                status, answer = self.put(self.craft(*statements, files=files))
                self.assertEqual(status, 422, answer)
                self.assertIn(reason, json.loads(answer)["detail"])
        self.assertIsNone(self.upload())
        self.assertEqual(list((self.data / "packages" / "incoming").iterdir()), [])
        self.nothing_has_crashed()

    def test_ids_links_and_numbers_that_are_not_so(self):
        """`craft` writes the rows into tables made here, so the ones without keys are made first."""
        def loose(table, *statements):
            columns = ", ".join(fmt.TABLES[table])
            return [(f"CREATE TABLE loose ({columns})",), (f"INSERT INTO loose SELECT {columns} FROM {table}",),
                    (f"DROP TABLE {table}",), (f"ALTER TABLE loose RENAME TO {table}",), *statements]
        for what, statements in (
                ("the same number twice", loose("persons", ("UPDATE persons SET id = (SELECT MIN(id) FROM persons)",))),
                ("the same id twice", loose("persons", ("UPDATE persons SET stable_id = 'same'",))),
                ("no id", loose("persons", ("UPDATE persons SET stable_id = NULL",))),
                ("a number that is none", loose("persons", ("UPDATE persons SET id = 'one'",))),
                ("a row about nobody", loose("relations", ("UPDATE relations SET person_a_id = 12345",))),
                ("a view", [("CREATE VIEW v AS SELECT 1",)])):
            with self.subTest(what):
                status, answer = self.put(self.craft(*statements))
                self.assertEqual(status, 422, answer)
        # An entry that says it is a link is a file with an address in it, and so no picture.
        with zipfile.ZipFile(io.BytesIO(self.craft())) as zf:
            entries = {name: zf.read(name) for name in zf.namelist()}
        picture_name = next(n for n in entries if n.startswith("images/"))
        out = io.BytesIO()
        with zipfile.ZipFile(out, "w") as zf:
            for name, content in entries.items():
                link = zipfile.ZipInfo(name)
                link.external_attr = (0o120777 if name == picture_name else 0o100644) << 16
                zf.writestr(link, b"/etc/passwd" if name == picture_name else content)
        self.assertEqual(self.put(out.getvalue())[0], 422)
        self.assertIsNone(self.upload())
        self.assertEqual(list((self.data / "packages" / "incoming").iterdir()), [])
        self.nothing_has_crashed()

    def test_two_at_once(self):
        """From the same app. One of them is what waits, whole, and nothing of the other is left."""
        content = self.craft()
        with ThreadPoolExecutor(4) as pool:
            answers = [status for status, _ in pool.map(self.put, [content] * 4)]
        self.assertLessEqual(set(answers), {201, 409}, answers)
        self.assertIn(201, answers)
        self.assertIsNotNone(self.upload())
        self.assertEqual(self.db("SELECT COUNT(*) FROM uploads WHERE tree_id IS NOT NULL"), [(1,)])
        self.assertEqual(list((self.data / "packages" / "incoming").iterdir()), [])
        known = {i for (i,) in self.db("SELECT tree_id FROM uploads UNION SELECT tree_id FROM live_tree")}
        self.assertEqual({p.name for p in (self.data / "trees").iterdir()} - known, set())
        self.nothing_has_crashed()

    def test_a_package_that_is_none(self):
        with zipfile.ZipFile(self.package()) as zf:
            entries = {name: zf.read(name) for name in zf.namelist()}
        for content in (b"", b"PK\3\4", self.zipped({}), self.zipped(entries | {"package.json": b"[" * 900_000}),
                        self.zipped(entries | {"project.db": b"SQLite format 3\0" + b"\xff" * 5000})):
            self.assertEqual(self.put(content)[0], 422)
        self.nothing_has_crashed()

    def test_strange_but_possible(self):
        """Taken, settled and reviewed, and every page still opens."""
        page = ("INSERT INTO documents (id, stable_id, stored_name, filename, mime_type, title, is_text) "
                "VALUES (900, 'document-1', 'evil.html', '../../e.html', 'text/html', 'E', 0)")
        for what, statements, files in (
                ("years nobody lives in", [("UPDATE persons SET birth_year = 99999999999",)], {}),
                ("a date that is none", [("UPDATE persons SET birth_date = '99999-99-99'",)], {}),
                ("signs in names", [("UPDATE persons SET last_name = char(0) || '<script>'",)], {}),
                ("a face beside the photo", [("UPDATE faces SET bbox_json = '[99999999999999999999999, -5, 2, 3]'",)], {}),
                ("everybody is their own parent", [("UPDATE relations SET person_b_id = person_a_id",)], {}),
                ("a page with a script", [(page,)], {"documents/evil.html": b"<script>1</script>"})):
            with self.subTest(what):
                self.assertEqual(self.put(self.craft(*statements, files=files))[0], 201)
                for _ in range(200):
                    now = self.upload()
                    question = next((q for q in now["questions"] if q["answer"] is None), None)
                    if question is None:
                        break
                    says = question["says"]
                    self.say(question, next((s for s in ("two", "upload", "skip", "empty") if s in says), says[0]))
                self.assertEqual(self.take()[0], 200)
                self.no_page_is_broken(what)
                for face in self.rows(self.tree()["id"], "SELECT id FROM faces"):
                    self.assertLess(self.raw("GET", f"/api/faces/{face[0]}/thumbnail")[0], 500)
                if files:
                    [made] = [d for d in self.ok("/api/documents") if d["title"] == "E"]
                    self.raw("GET", f"/api/documents/{made['id']}/file")
                    self.assertEqual((self.headers["Content-Type"], self.headers["Content-Disposition"]),
                                     ("application/octet-stream", 'attachment; filename="e.html"'))
                if self.tree()["draft"]:
                    self.ok("/api/draft/submit", "POST", {})
                    [proposal] = [i for i in self.ok("/api/review", cookie=self.ada)["items"] if i["what"] == "proposal"]
                    self.ok(f"/api/review/{proposal['id']}", cookie=self.ada)
                self.clean()
                self.key_ = self.app_key()
        self.nothing_has_crashed()

    def test_an_island_left_out_with_its_parents_and_children(self):
        """Nora, who knows nobody, gets a child that is older than she is."""
        self.change_theirs("INSERT INTO persons (id, stable_id, name, first_name, birth_year, birth_date, is_private, is_placeholder) "
                           "VALUES (50, 'island-child-1', 'Ivo', 'Ivo', 1900, '1900', 0, 0)")
        db = sqlite3.connect(self.their_db)
        db.execute("INSERT INTO relations (id, stable_id, type, person_a_id, person_b_id, is_private) VALUES (50, 'island-1', 'parent', 5, 50, 0)")
        db.commit()
        db.close()
        self.send(key=self.key_)
        self.settle(alone="skip")
        self.assertEqual(self.take()[0], 200)
        self.assertEqual(self.named("Ivo") + self.named("Nora"), [])


class Many(Attacker, DraftCase):
    def test_many_requests_at_once(self):
        """Sixty at a time from three people, while somebody guesses passwords from forty addresses."""
        ways = ("/api/persons", "/api/tree", "/api/home", f"/api/images/{LARGE}/view?max_size=2560", "/api/photos")

        def reads(i):
            return self.raw("GET", ways[i % 5], cookie=(self.edda, self.cookie, self.ada)[i % 3])[0]

        def guesses(i):
            return self.says("POST", "/api/session", {"name": "Ada Admin", "password": f"a wrong one {i}"}, "",
                             {"X-Forwarded-For": f"10.9.0.{i + 1}"})[0]
        with ThreadPoolExecutor(60) as pool:
            wrong, right = pool.map(guesses, range(40)), pool.map(reads, range(300))
            self.assertEqual(Counter(right), {200: 300})
            wrong = Counter(wrong)
        self.assertLessEqual(set(wrong), {401, 429, 503})
        self.assertLessEqual(wrong[401], 10)
        self.assertEqual(self.raw("GET", "/api/session", cookie=self.ada)[0], 200)
        self.nothing_has_crashed()

    def test_an_address_cannot_be_made_up(self):
        """The proxy adds the real one at the end; what the caller wrote before it does not count."""
        answers = [self.raw("GET", f"/i/{'y' * 43}", cookie="", headers={"X-Forwarded-For": f"1.2.3.{i}, 10.7.7.7"})[0] for i in range(24)]
        self.assertEqual((answers[0], answers[-1]), (404, 429))

    def test_forged_origins_and_methods(self):
        port = self.hub.port
        for origin in ("https://evil.example", "null", f"https://127.0.0.1:{port}.evil.example", f"http://127.0.0.1:{port}",
                       f"https://127.0.0.1:{port}/", "https://127.0.0.1", ""):
            self.assertEqual(self.raw("DELETE", "/api/key", cookie=self.ada, headers={"Origin": origin})[0], 403, origin)
        self.assertEqual(self.raw("DELETE", "/api/key", cookie=self.ada, headers={"Host": "evil.example"})[0], 403)
        for method in ("HEAD", "OPTIONS", "TRACE", "PUT"):
            self.assertEqual(self.raw(method, "/api/persons", cookie=self.cookie)[0], 404, method)
            self.assertIsNone(self.headers["Access-Control-Allow-Origin"])


if __name__ == "__main__":
    unittest.main()
