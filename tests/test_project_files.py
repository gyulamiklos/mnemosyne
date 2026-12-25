"""Files of two projects with the same ids: an address never stands for a file of the other one."""

import shutil
import sys
import tempfile
import unittest
import urllib.error
import urllib.request
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

import two_projects
from test_backend import Server

FILES = ("/api/documents/1/file", "/api/documents/1/files/1", "/api/documents/2/file",
         "/api/images/1/view", "/api/images/1/file", "/api/faces/1/thumbnail")


class ProjectFiles(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.app = Path(tempfile.mkdtemp())
        cls.addClassCleanup(shutil.rmtree, cls.app, True)
        two_projects.build(cls.app)
        # A folder copied by hand: the id written in it is still that of the original.
        shutil.copytree(cls.app / "projects" / "red_1", cls.app / "projects" / "red_copy")
        server = Server(cls.app)
        cls.call = staticmethod(server.__enter__())
        cls.addClassCleanup(server.__exit__)
        cls.port = server.port

    def get(self, path, **headers):
        request = urllib.request.Request(f"http://127.0.0.1:{self.port}{path}", headers=headers)
        try:
            with urllib.request.urlopen(request, timeout=60) as answer:
                return answer.status, answer.headers, answer.read()
        except urllib.error.HTTPError as answer:
            with answer:
                return answer.code, answer.headers, answer.read()

    def open(self, project):
        while self.call("/api/maintenance/status")["running"]:
            pass
        self.call(f"/api/projects/{project}/activate", {})

    def test_an_address_belongs_to_one_project(self):
        seen = {}
        for project, other in (("red_1", "blue_1"), ("blue_1", "red_1")):
            self.open(project)
            for path in FILES:
                with self.subTest(project=project, path=path):
                    status, headers, body = self.get(f"{path}?project={project}")
                    self.assertEqual((status, headers["Cache-Control"]), (200, "no-cache"))
                    self.assertNotEqual(seen.setdefault(path, body) if project == "blue_1" else None, body)
                    seen[path] = body
                    status, headers, _ = self.get(f"{path}?project={other}")
                    self.assertEqual((status, headers["Cache-Control"]), (404, "no-store"))

    def test_without_a_name_the_browser_still_has_to_ask(self):
        self.open("red_1")
        for path in FILES:
            with self.subTest(path=path):
                self.assertEqual(self.get(path)[1]["Cache-Control"], "no-cache")

    def test_an_unchanged_file_is_not_sent_again(self):
        self.open("red_1")
        path = "/api/documents/1/file?project=red_1"
        _, headers, body = self.get(path)
        self.assertEqual(self.get(path, **{"If-None-Match": headers["ETag"]})[::2], (304, b""))
        self.assertEqual(self.get(path, **{"If-None-Match": '"another"'})[::2], (200, body))

    def test_a_copied_folder_is_a_project_of_its_own(self):
        self.open("red_copy")
        active = self.call("/api/projects/active")
        self.assertEqual(active["id"], "red_copy")
        self.assertEqual(self.get("/api/documents/1/file?project=red_copy")[0], 200)
        self.assertEqual(self.get("/api/documents/1/file?project=red_1")[0], 404)


if __name__ == "__main__":
    unittest.main()
