"""The hub's own tree: the desktop app's handlers through the allowlist, and nothing else of it."""

import contextlib
import hashlib
import io
import json
import os
import re
import shutil
import sqlite3
import subprocess
import sys
import time
import unittest
import urllib.error
import urllib.request
import zipfile
from pathlib import Path
from types import SimpleNamespace
from unittest import mock

from PIL import Image as Pil

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
sys.path.insert(0, str(Path(__file__).resolve().parent))

import sample_family as sample
from sample_family import MARKER
from test_hub import OPENER, ROOT, all_routes
from test_hub_package import LARGE, PackageCase
from backend import hub_package
from hub import allowlist, backup, desktop, live, package_format as fmt, roles
from hub.package_format import PackageError
from hub.tree import SHOWN_TYPES

CLARA, OTTO, LETTER, PAGE = 4, 1, 1, 5
# What the ids in the paths can be. Every row of the sample family has one of these.
IDS = range(1, 41)


SEALED = """
import pathlib, sys
from hub import desktop
main = desktop.load(pathlib.Path(sys.argv[1]))
desktop.check_sealed()
from backend import library_roots
from backend.project_manager import DesktopProjectUsed
for ask in (lambda: next(main.get_db()), main._docs_dir, main.list_projects, main.active_project,
            library_roots.active_context, lambda: main.project_manager.session_factory):
    try:
        ask()
    except DesktopProjectUsed:
        continue
    raise SystemExit('answered')
print('sealed', main.PROJECTS_DIR)
"""


def keys_of(value) -> set[str]:
    if isinstance(value, dict):
        return set(value).union(*map(keys_of, value.values()))
    return set().union(*map(keys_of, value)) if isinstance(value, list) else set()


class LiveCase(PackageCase):
    @classmethod
    def setUpClass(cls):
        super().setUpClass()
        case = cls()
        cls.filled = case.fill(cls.built.path)
        cls.cookie = case.enter(case.member())

    def runTest(self):      # lets setUpClass use the helpers
        pass

    def fill(self, path, key=None):
        return hub_package.send(path, f"http://127.0.0.1:{self.hub.port}", key or self.key, to="live")

    def ask(self, path, method="GET", body=None, cookie="own", **headers) -> tuple[int, dict, bytes]:
        headers = {k.replace("_", "-"): v for k, v in headers.items()} | {"Origin": self.hub.origin}
        if cookie:
            headers["Cookie"] = self.cookie if cookie == "own" else cookie
        request = urllib.request.Request(f"http://127.0.0.1:{self.hub.port}{path}", body, headers, method=method)
        try:
            answer = OPENER.open(request, timeout=30)
        except urllib.error.HTTPError as error:
            answer = error
        with answer:
            return answer.status, answer.headers, answer.read()

    def json(self, path):
        status, _, body = self.ask(path)
        self.assertEqual(status, 200, path)
        return json.loads(body)


class Reading(LiveCase):
    def answers(self):
        """(entry, path, headers, body) of every address the allowlist has for this family.
        What only an editor may call is in test_hub_drafts.py."""
        for entry in (e for e in allowlist.ENTRIES if allowlist.VIEWER in e.roles):
            self.assertFalse(entry.writes, entry.path)
            names = re.findall(r"{(\w+):int}", entry.path)
            answered = 0
            for first in IDS if names else (None,):
                for second in range(1, 4) if len(names) > 1 else (None,):
                    path = re.sub(r"{\w+:int}", "{}", entry.path).format(*(i for i in (first, second) if i))
                    status, headers, body = self.ask(path, entry.method)
                    self.assertIn(status, (200, 404) if "/text" not in path else (200, 400, 404), path)
                    if status == 200:
                        answered += 1
                    yield entry, path, headers, body
            self.assertTrue(answered, f"{entry.path} never answered")

    def test_every_listed_read_answers_and_none_holds_a_path_or_anything_held_back(self):
        held = [MARKER, str(self.app), str(self.data), str(self.root), "/home/", "C:\\", "file://"]
        for table, ids in (("persons", sample.PRIVATE_PERSONS), ("images", (sample.PRIVATE_PHOTO, sample.PRIVATE_COPY)),
                           ("documents", (2, 3)), ("events", (2, 3)), ("person_notes", (2, 3))):
            held += [self.stable(table, i) for i in ids]
        seen = 0
        for _, path, headers, body in self.answers():
            seen += 1
            for needle in held:
                self.assertNotIn(needle.encode(), str(headers).encode() + body, path)
            if headers["Content-Type"] == "application/json":
                self.assertFalse(keys_of(json.loads(body)) & allowlist.PATHS, path)
        self.assertGreater(seen, 200)
        self.assertNotIn("Traceback", self.hub.log_path.read_text())

    def test_the_answers_are_the_family(self):
        people = {p["id"]: p for p in self.json("/api/persons")}
        self.assertEqual(people[CLARA]["notes"], "Clara kept bees.")
        self.assertEqual({i for i, p in people.items() if p["is_placeholder"]}, sample.PLACEHOLDERS)
        self.assertIsNone(people[3]["name"])
        self.assertNotIn(10, people)
        marriage = next(r for r in self.json("/api/relations") if r["id"] == 1)
        self.assertEqual((marriage["type"], marriage["marriage_year"]), ("spouse", 1878))
        self.assertEqual([d["title"] for d in self.json(f"/api/persons/{CLARA}/documents")][0], "Clara's letter")
        self.assertEqual([n["title"] for n in self.json(f"/api/persons/{CLARA}/notes")], ["Childhood"])
        self.assertEqual(self.json(f"/api/persons/{OTTO}/citations")[0]["source_title"], "Parish register")
        self.assertEqual([e["title"] for e in self.json(f"/api/persons/{OTTO}/events")], ["Village fair"])
        self.assertEqual(self.json("/api/sources")[0]["title"], "Parish register")
        self.assertEqual(self.json(f"/api/documents/{LETTER}/text")["content"], "Dear ?, greetings.")
        self.assertIn(LETTER, [d["id"] for d in self.json("/api/documents")])
        photos = self.json("/api/images?sort=exif_date_desc")
        self.assertEqual(photos["items"][0]["id"], LARGE)
        self.assertEqual(photos["items"][0]["person_ids"], [OTTO])
        self.assertFalse(photos["items"][0]["unavailable"])
        self.assertEqual({p["person_id"] for p in self.json(f"/api/images/{sample.GROUP}/persons")}, {1, 2})

    def test_people_come_in_pages(self):
        everybody = [p["id"] for p in self.json("/api/persons")]
        pages = [self.json(f"/api/persons?offset={n}&limit=5") for n in range(0, len(everybody), 5)]
        self.assertEqual([p["id"] for page in pages for p in page], everybody)

    def test_pictures(self):
        for path, size in ((f"/api/images/{LARGE}/file", (1280, 2560)), (f"/api/images/{LARGE}/view?max_size=320", (160, 320)),
                           (f"/api/images/{LARGE}/view?max_size=1000000000", (1280, 2560)),
                           (f"/api/images/{LARGE}/view?max_size=-5", (160, 320)),
                           ("/api/faces/30/thumbnail?size=100", (160, 160)),
                           ("/api/faces/30/thumbnail?size=1000000", (512, 512))):
            for _ in range(2):      # made, then kept
                status, headers, body = self.ask(path)
                self.assertEqual((status, headers["Content-Type"]), (200, "image/jpeg"), path)
                with Pil.open(io.BytesIO(body)) as picture:
                    self.assertEqual(picture.size, size, path)
            self.assertEqual(self.ask(path, If_None_Match=headers["ETag"])[0], 304)
        kept = [f.name for f in (self.data / "kept").rglob("*") if f.is_file()]
        self.assertFalse([n for n in kept if not re.fullmatch(r"(face|view)-(64|160|320|512|640|1280|2560)[-\d]*\.jpg", n)])

    def test_a_page_with_a_script_is_only_downloaded(self):
        status, headers, body = self.ask(f"/api/documents/{PAGE}/file")
        self.assertEqual((status, headers["Content-Type"]), (200, "application/octet-stream"))
        self.assertIn(b"<script>", body)
        self.assertEqual(headers["Content-Disposition"], 'attachment; filename="page.html"')
        _, headers, _ = self.ask(f"/api/documents/{LETTER}/files/1")
        self.assertTrue(headers["Content-Type"].startswith("text/plain"))
        self.assertTrue(headers["Content-Disposition"].startswith("inline"))
        self.assertTrue(self.ask(f"/api/documents/{LETTER}/file?dl=1")[1]["Content-Disposition"].startswith("attachment"))

    def test_the_page_shows_what_the_hub_sends_as_itself(self):
        page = (Path(__file__).parent.parent / "frontend/src/hub/api.ts").read_text(encoding="utf-8")
        shown = set(re.findall(r"'([\w/+-]+)'", re.search(r"const SHOWN = new Set\(\[(.*?)\]", page)[1]))
        self.assertLessEqual(set(SHOWN_TYPES.values()), shown)
        self.assertEqual({t for t in shown if t.startswith("image/")}, {"image/jpeg"})
        self.assertFalse([t for t in shown if "html" in t or "svg" in t or "xml" in t])

    def test_an_address_of_another_tree_is_refused(self):
        tree = self.json("/api/member/tree")
        self.assertEqual(tree["title"], "Oak family")
        for path in ("/api/persons", f"/api/images/{LARGE}/file"):
            self.assertEqual(self.ask(f"{path}?project={tree['id']}")[0], 200)
            self.assertEqual(self.ask(f"{path}?project=another")[0], 404)

    def test_no_request_says_where_something_lies(self):
        for name in allowlist.PATHS:
            self.assertEqual(self.ask(f"/api/persons?{name}=x")[0], 422, name)
        for body in ({"path": "/etc"}, {"a": [{"stored_name": "../x"}]}):
            self.assertEqual(self.ask("/api/persons", body=json.dumps(body).encode(), Content_Type="application/json")[0], 422)

    def test_the_first_page_of_sixty_people_is_quick(self):
        """In a tree of 1500, on a hub of its own."""
        def crowd(source):
            for n in range(100, 1600):
                source.execute("INSERT INTO persons (id, stable_id, name, last_name, first_name, birth_year, is_private, is_placeholder)"
                               " VALUES (?, ?, ?, 'Crowd', ?, 1900, 0, 0)", (n, f"crowd-{n}", f"Crowd {n}", str(n)))
                source.execute("INSERT INTO clusters (id, label, person_id, is_private) VALUES (?, ?, ?, 0)", (n, n, n))
                source.execute("INSERT INTO faces (id, image_id, cluster_id, bbox_json, embedding, det_score, dismissed)"
                               " VALUES (?, ?, ?, '[1, 1, 9, 9]', x'00', 0.9, 0)", (n, LARGE, n))
        with contextlib.closing(sqlite3.connect(self.source)) as db:
            crowd(db)
            db.commit()
        other = Large("runTest")
        Large.setUpClass()
        self.addCleanup(Large.doClassCleanups)
        built = self.build("crowd.zip", other.branch)
        other.fill(built.path)
        cookie = other.enter(other.member())
        times = []
        for _ in range(3):
            began = time.monotonic()
            status, _, body = other.ask("/api/persons?limit=60", cookie=cookie)
            times.append(time.monotonic() - began)
            self.assertEqual((status, len(json.loads(body))), (200, 60))
        print(f"\nfirst page of 60: {', '.join(f'{t * 1000:.0f} ms' for t in times)}", file=sys.stderr)
        self.assertLess(times[0], 0.5, "the very first one, with nothing warmed up")


class Large(PackageCase):
    fill, ask, runTest = LiveCase.fill, LiveCase.ask, LiveCase.runTest


class Boundaries(LiveCase):
    def test_nothing_else_of_the_desktop_app_exists(self):
        """Its complete list of routes, read from the program. Where the hub has a route of its own with the
        same address, that one answers; who may call it is tested in test_hub_every_route.py."""
        listed = {(e.method, e.path.replace(":int", "")) for e in allowlist.ENTRIES}
        main = desktop.load(self.data)
        routes = {(m, path) for path, methods in all_routes(main.app.routes) for m in methods - {"HEAD"}}
        self.assertLessEqual(listed, routes)
        self.assertGreater(len(routes), 180)
        own = {(m, path.replace(":int", "")) for m, path in roles.OWN}
        nothing = self.ask("/api/no-such-thing")
        for method, path in sorted(routes - listed - own):
            for value in ("1", "nothing"):
                asked = re.sub(r"{[^}]+}", value, path)
                for who in ({}, {"cookie": None}, {"cookie": None, "Authorization": f"Bearer {self.key}"}):
                    status, _, body = self.ask(asked, method, None if method == "GET" else b"{}",
                                               Content_Type="application/json", **who)
                    self.assertEqual((status, body), (404, nothing[2]), f"{method} {asked}")

    def test_only_members_of_its_branch_read_it(self):
        stranger, guest = self.enter(self.member(key=self.other_key)), self.enter(self.event())
        for method, path, readers in [("GET", "/api/member/tree", allowlist.READERS)] + [
                (e.method, re.sub(r"{\w+:int}", "1", e.path), e.roles) for e in allowlist.ENTRIES]:
            self.assertEqual(self.ask(path, method, cookie=None)[0], 401, path)
            self.assertEqual(self.ask(path, method, cookie=guest)[0], 401, path)
            self.assertEqual(self.ask(path, method, cookie=None, Authorization=f"Bearer {self.key}")[0], 401, path)
            status, _, body = self.ask(path, method, cookie=stranger)
            self.assertEqual((status, body), (404, b'{"detail":"Not found"}') if allowlist.VIEWER in readers
                             else (403, b'{"detail":"Not allowed"}'), f"{method} {path}")

    def test_a_revoked_link_closes_it(self):
        link = self.member()
        cookie = self.enter(link)
        self.assertEqual(self.ask("/api/persons", cookie=cookie)[0], 200)
        self.hub(f"/api/publisher/members/{link['id']}", method="DELETE", key=self.key)
        self.assertEqual(self.ask("/api/persons", cookie=cookie)[0], 401)

    def test_a_role_that_is_not_listed_is_refused(self):
        """`authorize` itself; test_hub_roles.py calls every route as every role."""
        from fastapi import HTTPException
        from hub import accounts, app, roles
        request = SimpleNamespace(method="GET", scope={"route": SimpleNamespace(path="/api/x")}, cookies={},
                                  url=SimpleNamespace(path="/api/x"),
                                  app=SimpleNamespace(state=SimpleNamespace(settings=SimpleNamespace(secure=True))))

        def call(role, table):
            account = accounts.Account("1", "A", role, None, "")
            with mock.patch.object(roles, "TABLE", table), \
                    mock.patch.object(accounts, "session_account", return_value=account):
                return app.authorize(request, None)
        only_admin = {("GET", "/api/x"): frozenset({roles.ADMIN})}
        self.assertEqual(call(roles.ADMIN, only_admin).account.role, roles.ADMIN)
        for role, table in ((roles.EDITOR, only_admin), (roles.VIEWER, only_admin), ("guest", only_admin),
                            ("", only_admin), (roles.ADMIN, {})):
            with self.assertRaises(HTTPException) as refused:
                call(role, table)
            self.assertEqual(refused.exception.status_code, 403)

    def test_an_id_no_database_has(self):
        for path in (f"/api/images/{10**30}", f"/api/persons/{10**30}/notes", f"/api/persons?offset={10**30}",
                     "/api/images/-1", "/api/images/1.5"):
            self.assertEqual(self.ask(path)[0], 404, path)

    def test_the_desktop_apps_own_project_is_sealed(self):
        """In a process of its own, as the hub is one."""
        folder = self.root / "sealed"
        folder.mkdir()
        done = subprocess.run([sys.executable, "-c", SEALED, str(folder)], cwd=ROOT, capture_output=True, text=True)
        self.assertEqual(done.stdout.strip(), f"sealed {folder / 'desktop' / 'projects'}", done.stderr)


class Filling(LiveCase):
    def changed(self, *statements) -> Path:
        """An unpacked package whose database was changed by hand."""
        folder = self.root / f"by-hand-{time.monotonic_ns()}"
        with zipfile.ZipFile(self.built.path) as zf:
            zf.extractall(folder)
        with contextlib.closing(sqlite3.connect(folder / fmt.DATABASE)) as db:
            for statement in statements:
                db.execute(statement)
            db.commit()
        return folder

    def test_a_private_record_is_refused(self):
        cases = [[f"ALTER TABLE {t} ADD COLUMN is_private INTEGER DEFAULT 0", f"UPDATE {t} SET is_private = 1 WHERE id = 1"]
                 for t in ("persons", "relations", "images", "documents", "events", "person_notes")]
        cases += [["UPDATE persons SET nickname = 'Somebody' WHERE id = 3"],
                  ["UPDATE relations SET marriage_year = 1908 WHERE id = 5"],
                  ["INSERT INTO event_persons VALUES (1, 3, 'participant')"],
                  ["INSERT INTO person_notes (id, stable_id, person_id, content) VALUES (90, 'n-90', 3, 'x')"]]
        for number, statements in enumerate(cases):
            files = self.root / "refused-files"
            with self.assertRaises(PackageError, msg=statements):
                live._write_tree(self.changed(*statements), self.root / f"refused-{number}.db", files)
        live._write_tree(self.changed(), self.root / "good.db", files)

    def test_a_private_record_is_refused_over_http(self):
        """On an empty hub: what is refused leaves nothing, and the good package is taken after it."""
        empty = Large("runTest")
        Large.setUpClass()
        self.addCleanup(Large.doClassCleanups)
        cookie = empty.enter(empty.member())
        self.assertEqual(empty.ask("/api/persons", cookie=cookie)[0], 404, "no tree yet")
        good = empty.build("good.zip", empty.branch).path
        with zipfile.ZipFile(good) as zf:
            entries = {n: zf.read(n) for n in zf.namelist()}
        for number, statements in enumerate((["ALTER TABLE persons ADD COLUMN is_private INTEGER DEFAULT 1"],
                                             ["UPDATE persons SET nickname = 'Somebody' WHERE id = 3"])):
            path = empty.root / f"changed-{number}.db"
            path.write_bytes(entries[fmt.DATABASE])
            with contextlib.closing(sqlite3.connect(path)) as db:
                for statement in statements:
                    db.execute(statement)
                db.commit()
                # With a digest that fits, or the package would be refused for that alone.
                manifest = json.loads(entries[fmt.MANIFEST])
                manifest["digest"] = fmt.digest(manifest, fmt.read_rows(db), {
                    n: hashlib.sha256(c).hexdigest() for n, c in entries.items() if n not in (fmt.MANIFEST, fmt.DATABASE)})
            bad = empty.root / f"bad-{number}.zip"
            with zipfile.ZipFile(bad, "w") as zf:
                for name, content in (entries | {fmt.DATABASE: path.read_bytes(), fmt.MANIFEST: json.dumps(manifest)}).items():
                    zf.writestr(name, content)
            status, _, body = empty.ask("/api/publisher/live", "PUT", bad.read_bytes(), cookie=None,
                                        Authorization=f"Bearer {empty.key}")
            self.assertEqual(status, 422, body)
            self.assertIn(b"placeholder with data" if number else b"does not have the expected tables", body)
            self.assertEqual(empty.ask("/api/persons", cookie=cookie)[0], 404)
            self.assertEqual(list((empty.data / "trees").glob("*")), [])
        empty.fill(good)
        self.assertEqual(empty.ask("/api/persons", cookie=cookie)[0], 200)

    def test_a_second_tree_is_refused(self):
        before = self.ask("/api/persons")[2]
        with self.assertRaises(Exception) as refused:
            self.fill(self.built.path)
        self.assertIn("has a tree already", str(refused.exception))
        self.assertEqual(self.ask("/api/persons")[2], before)

    def test_files_lie_there_once_by_their_hash(self):
        files = [f for f in (self.data / "files").iterdir()]
        for file in files:
            self.assertEqual(file.name.partition(".")[0], hashlib.sha256(file.read_bytes()).hexdigest())
        with contextlib.closing(sqlite3.connect(next((self.data / "trees").rglob(live.DB_NAME)))) as db:
            self.assertEqual({f.name for f in files}, live.file_names(db))
            for table, columns in (("images", "path, source_path, meta_json"), ("documents", "stored_name")):
                self.assertNotIn(str(self.root), str(db.execute(f"SELECT {columns} FROM {table}").fetchall()))
            self.assertFalse(db.execute("SELECT 1 FROM library_roots").fetchall())

    def test_a_file_is_on_the_disk_before_the_tree_names_it(self):
        """Or a power failure leaves a name without a picture, when the original is gone already."""
        source, folder = self.root / "new-photo.jpg", self.root / "a-store"
        source.write_bytes(b"a picture")
        folder.mkdir()
        done = []
        with mock.patch("os.fsync", lambda _: done.append("flushed")), \
                mock.patch("os.replace", lambda a, b, real=os.replace: (done.append("named"), real(a, b))):
            live.store(source, folder)
        self.assertEqual(done, ["flushed", "named", "flushed"])

    def test_a_relative_data_folder_is_no_path_in_the_answers(self):
        """The guard looks for the folder's name, and "data" is a word people write."""
        self.assertEqual(live.HubProject(Path("data"), "x").data_dir, Path("data").resolve())

    def test_the_sessions_cannot_write(self):
        from sqlalchemy import text
        from sqlalchemy.exc import OperationalError
        tree = next((self.data / "trees").iterdir()).name
        trees = live.Trees()
        self.addCleanup(trees.close)
        with trees.session(live.HubProject(self.data, tree)) as db, self.assertRaises(OperationalError):
            db.execute(text("UPDATE persons SET name = 'x'"))

    def test_a_backup_holds_the_tree(self):
        copy = self.root / "backup"
        backup.snapshot(self.data, copy)
        self.addCleanup(shutil.rmtree, copy, True)
        self.assertEqual(backup.problems(copy), [])
        self.assertFalse((copy / "kept").exists() or (copy / "desktop").exists())
        file = next((copy / "files").iterdir())
        file.unlink()               # a second name for the hub's own file, so never write into it
        file.write_bytes(b"damaged")
        self.assertEqual(len(backup.problems(copy)), 1)

    def test_a_restart_keeps_the_tree_and_removes_what_is_left_over(self):
        before = self.ask("/api/persons")[2]
        left = [self.data / "trees" / "half", self.data / "kept" / ("0" * 64)]
        for folder in left:
            folder.mkdir(parents=True)
            (folder / "x").write_text("x")
        left.append(self.data / "files" / ("0" * 64 + ".jpg"))
        left[-1].write_text("x")
        self.hub.stop()
        self.hub.start()
        self.assertEqual(self.ask("/api/persons")[2], before)
        self.assertEqual([p for p in left if p.exists()], [])


if __name__ == "__main__":
    unittest.main()
