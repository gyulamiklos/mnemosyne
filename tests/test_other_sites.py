"""The desktop app's server and whatever else the browser on this computer has open.

It asks nobody who they are, so what tells its own page from another one is all there is."""

import http.client
import io
import json
import shutil
import sqlite3
import sys
import tempfile
import time
import unittest
import zipfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

import sample_family as sample
from test_backend import Server

ELSEWHERE = "https://elsewhere.example"


class AppCase(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.app = Path(tempfile.mkdtemp())
        cls.addClassCleanup(shutil.rmtree, cls.app, True)
        sample.build(cls.app)
        server = Server(cls.app)
        cls.call = staticmethod(server.__enter__())
        cls.addClassCleanup(server.__exit__)
        cls.port = server.port

    def ask(self, method, path, body=None, **headers):
        conn = http.client.HTTPConnection("127.0.0.1", self.port, timeout=60)
        try:
            conn.request(method, path, body, {k.replace("_", "-"): v for k, v in headers.items()})
            answer = conn.getresponse()
            return answer.status, answer.headers, answer.read()
        finally:
            conn.close()

    def upload(self, path, field, name, kind, content, **headers):
        body = (f'--x\r\nContent-Disposition: form-data; name="{field}"; filename="{name}"\r\n'
                f"Content-Type: {kind}\r\n\r\n").encode() + content + b"\r\n--x--\r\n"
        return self.ask("POST", path, body, Content_Type="multipart/form-data; boundary=x", **headers)


class OtherSites(AppCase):
    def test_a_name_that_leads_here_is_not_the_app(self):
        """Whoever owns a name can point it at this computer."""
        for host in ("elsewhere.example", f"elsewhere.example:{self.port}", f"localhost.elsewhere.example:{self.port}",
                     f"127.0.0.1.elsewhere.example:{self.port}", "", "localhost@elsewhere.example"):
            for path in ("/api/persons", "/"):
                with self.subTest(host=host, path=path):
                    self.assertEqual(self.ask("GET", path, Host=host)[0], 403)
        for host in (f"localhost:{self.port}", f"127.0.0.1:{self.port}", "LOCALHOST", f"[::1]:{self.port}"):
            with self.subTest(host=host):
                self.assertEqual(self.ask("GET", "/api/persons", Host=host)[0], 200)

    def test_another_site_changes_and_reads_nothing(self):
        before = self.call("/api/documents")
        for headers in ({"Origin": ELSEWHERE}, {"Origin": "null"}, {"Origin": f"http://localhost.elsewhere.example:{self.port}"},
                        {"Origin": f"https://127.0.0.1.elsewhere.example"}, {"Sec_Fetch_Site": "cross-site"},
                        {"Origin": ELSEWHERE, "Sec_Fetch_Site": "cross-site"}):
            with self.subTest(headers=headers):
                self.assertEqual(self.upload("/api/documents/upload", "files", "a.txt", "text/plain", b"x", **headers)[0], 403)
                self.assertEqual(self.ask("POST", "/api/maintenance/start", **headers)[0], 403)
                self.assertEqual(self.ask("GET", "/api/persons", **headers)[0], 403)
        self.assertEqual(self.call("/api/documents"), before)

    def test_its_own_page_is_not_held_up(self):
        """Also in development, where the page comes from another port."""
        for headers in ({"Origin": f"http://localhost:{self.port}", "Sec_Fetch_Site": "same-origin"},
                        {"Origin": "http://localhost:5173"}, {"Origin": "http://127.0.0.1:5173"}, {}):
            with self.subTest(headers=headers):
                self.assertEqual(self.ask("GET", "/api/persons", **headers)[0], 200)
                status, _, made = self.upload("/api/documents/upload", "files", "a.txt", "text/plain", b"x", **headers)
                self.assertEqual(status, 201)
                self.call(f"/api/documents/{json.loads(made)['id']}", method="DELETE", raw=True)
        self.assertEqual(self.ask("GET", "/", Sec_Fetch_Site="cross-site")[0], self.ask("GET", "/")[0], "a link to the app")

    def test_no_other_site_shows_the_app_in_a_frame(self):
        """On every answer; the app itself still frames its documents."""
        for path in ("/", "/family", "/favicon.png", "/api/persons", "/api/documents", "/api/nowhere"):
            with self.subTest(path):
                self.assertIn("frame-ancestors 'self'", self.ask("GET", path)[1]["Content-Security-Policy"] or "")
        refused = self.ask("GET", "/", Host="elsewhere.example")
        self.assertEqual((refused[0], refused[1]["Content-Security-Policy"]), (403, "frame-ancestors 'self'"))


class FilesOfOthers(AppCase):
    def test_a_document_cannot_act_as_the_app(self):
        """A document can come from anybody: the hub, a branch, an archive."""
        page = b"<script>1</script>"
        for kind, name, held in (("text/html", "a.html", True), ("image/svg+xml", "a.svg", True), ("application/xhtml+xml", "a.xhtml", True),
                                 ("text/xml", "a.xml", True), ("TEXT/HTML; charset=utf-8", "a.txt", True), ("unknown/unknown", "a", True),
                                 ("text/plain;x,text/html", "a.txt", True), ("application/json;a,text/html", "a.json", True),
                                 ("text/plain, text/html", "a.txt", True), ("text/plain; charset=utf-8,text/html", "a.txt", True),
                                 ("text/plain; charset=utf-8", "a.txt", False), ("audio/webm;codecs=opus", "a.webm", False),
                                 ("application/pdf", "a.pdf", False), ("image/jpeg", "a.jpg", False), ("audio/mpeg", "a.mp3", False),
                                 ("text/plain", "a.txt", False)):
            with self.subTest(kind):
                status, _, made = self.upload("/api/documents/upload", "files", name, kind, page)
                self.assertEqual(status, 201)
                path = f"/api/documents/{json.loads(made)['id']}/file"
                status, headers, body = self.ask("GET", path)
                self.assertEqual((status, body), (200, page))
                policy = headers["Content-Security-Policy"] or ""
                self.assertEqual("sandbox" in policy and "default-src 'none'" in policy, held, policy)
                self.assertNotIn("allow-", policy)
                again = self.ask("GET", path, If_None_Match=headers["ETag"])
                self.assertEqual((again[0], again[1]["Content-Security-Policy"] or ""), (304, policy), "one the browser has kept")


class Archives(AppCase):
    """A project archive somebody else has made."""

    def setUp(self):
        self.settled()
        self.outside = self.app / "outside.txt"
        self.outside.write_text("precious")
        self.home = self.call("/api/projects/active")["id"]
        self.content = self.call("/api/projects/export", raw=True)

    def settled(self):
        while self.call("/api/maintenance/status")["running"]:
            time.sleep(0.05)

    def crafted(self, *statements) -> bytes:
        out, db = io.BytesIO(), self.app / "crafted.db"
        with zipfile.ZipFile(io.BytesIO(self.content)) as sent, zipfile.ZipFile(out, "w") as made:
            db.write_bytes(sent.read("project.db"))
            conn = sqlite3.connect(db)
            for statement in statements:
                conn.execute(*statement)
            conn.commit()
            conn.close()
            for name in sent.namelist():
                made.writestr(name, db.read_bytes() if name == "project.db" else sent.read(name))
        return out.getvalue()

    def projects(self):
        return {p.name for p in (self.app / "projects").iterdir()}

    def test_nothing_outside_the_project_is_touched(self):
        before = self.projects()
        for where in ("../../outside.txt", str(self.outside), "..\\..\\outside.txt", "C:outside.txt", ".."):
            for table, column in (("documents", "stored_name"), ("images", "path")):
                if table == "images" and ("\\" in where or ":" in where):
                    continue        # a name like any other here
                with self.subTest(table=table, where=where):
                    crafted = self.crafted((f"UPDATE {table} SET {column} = ? WHERE id = (SELECT MIN(id) FROM {table})", (where,)))
                    status, _, answer = self.upload("/api/projects/import", "file", "a.zip", "application/zip", crafted)
                    self.assertEqual(self.outside.read_text() if self.outside.exists() else None, "precious")
                    self.assertEqual(status, 400, answer)
                    self.assertIn(b"Unsafe path", answer)
                    self.assertEqual(self.projects(), before, "nothing of it is left")

    def test_a_name_nobody_can_read_does_not_hide_the_others(self):
        before = self.projects()
        for table, columns, first in (("document_files", "document_id, stored_name, filename, sort_order", "(SELECT MIN(id) FROM documents)"),
                                      ("documents", "title, stored_name, filename, is_private", "'a'")):
            with self.subTest(table):
                crafted = self.crafted(*((f"INSERT INTO {table} ({columns}) VALUES ({owner}, {name}, 'a', 0)",) for owner, name in
                                         ((first, "'../../../outside.txt'"), ("999999", "CAST(X'ff' AS TEXT)"))))
                status, _, answer = self.upload("/api/projects/import", "file", "a.zip", "application/zip", crafted)
                self.assertEqual(status, 400, answer)
                self.assertEqual(self.projects(), before, "nothing of it is left")

    def test_nothing_changes_after_the_check(self):
        name = "'../../outside.txt'"
        for what in (f"CREATE TRIGGER t AFTER UPDATE ON images BEGIN UPDATE documents SET stored_name = {name}; END",
                     "CREATE VIEW v AS SELECT 1", f"ALTER TABLE documents ADD COLUMN more AS ({name})"):
            with self.subTest(what):
                before = self.projects()
                status, _, answer = self.upload("/api/projects/import", "file", "a.zip", "application/zip", self.crafted((what,)))
                self.assertEqual(status, 400, answer)
                self.assertEqual(self.projects(), before)

    def test_one_of_ours_still_opens(self):
        status, _, answer = self.upload("/api/projects/import", "file", "a.zip", "application/zip", self.content)
        self.assertEqual(status, 200, answer)
        self.settled()
        made = json.loads(answer)["id"]
        self.assertEqual(self.call("/api/projects/active")["id"], made)
        for document in self.call("/api/documents"):
            self.assertEqual(self.ask("GET", f"/api/documents/{document['id']}/file")[0], 200)
        self.call(f"/api/projects/{self.home}/activate", {})


if __name__ == "__main__":
    unittest.main()
