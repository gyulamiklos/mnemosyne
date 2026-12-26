"""How the app gets to its hub: which addresses the key may travel to, the connection code of the
hub's page, and the first tree of an empty hub sent with it."""

import http.server
import json
import sys
import threading
import time
import unittest
import urllib.error
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
sys.path.insert(0, str(Path(__file__).resolve().parent))

import sample_family as sample
from backend import hub_client, hub_package
from backend.hub_client import HubError, OpenNetwork, check_address, on_open_network, open_request
from hub.package_format import CODE, ONLY_AN_ADMINISTRATOR, SEVERAL_BRANCHES, connection_code, read_connection_code
from sample_family import MARKER
from test_backend import Server
from test_hub import HubCase
from test_hub_accounts import WithAccounts


class Addresses(unittest.TestCase):
    def setUp(self):
        self.config = {}
        for name, does in (("_read_config", lambda: self.config), ("_write_config", self.config.update)):
            patched = mock.patch.object(hub_client, name, does)
            patched.start()
            self.addCleanup(patched.stop)

    def refused(self, address) -> str:
        with self.assertRaises(HubError, msg=address) as error:
            check_address(address)
        return error.exception.code

    def test_https_and_this_computer(self):
        for address in ("https://hub.example.com", "https://203.0.113.5:8443", "http://127.0.0.1:8100",
                        "http://localhost:8100", "http://[::1]:8100"):
            self.assertEqual(check_address(f" {address}/ "), address)
            self.assertFalse(on_open_network(address))
        self.assertEqual(check_address("HTTPS://Hub.Example.com/Tree"), "https://hub.example.com/Tree")

    def test_the_home_network(self):
        for host in ("192.168.1.5", "10.0.0.1", "10.255.255.254", "172.16.0.1", "172.31.255.1", "169.254.7.7", "[fe80::1]"):
            address = f"http://{host}:8100"
            self.assertEqual(check_address(address), address)
            self.assertTrue(on_open_network(address))
            self.assertFalse(on_open_network(address.replace("http:", "https:")))

    def test_without_encryption_nowhere_else(self):
        for host in (
                "hub.example.com", "203.0.113.5", "8.8.8.8", "0.0.0.0", "[::]", "[2001:db8::1]", "[fd00::1]",
                # next to the networks of a home
                "172.15.255.255", "172.32.0.1", "192.167.255.255", "192.169.0.1", "11.0.0.1", "169.253.1.1", "100.64.0.1",
                # names that look like one
                "192.168.1.5.example.com", "192.168.1.5.nip.io", "10.0.0.1.", "fritz.box", "nas.local", "nas", "localhost.example.com",
                # other forms of a number, which other programs would read
                "3232235781", "0xC0A80105", "0xc0.0xa8.1.5", "0300.0250.1.5", "192.168.261", "192.168.01.5", "127.1", "0177.0.0.1",
                "[::ffff:192.168.1.5]", "[::ffff:8.8.8.8]", "[::192.168.1.5]"):
            self.assertIn(self.refused(f"http://{host}:8100"), ("https", "address"), host)

    def test_tricks(self):
        for address in (
                "http://192.168.1.5@example.com", "http://192.168.1.5:8100@example.com", "http://example.com@192.168.1.5",
                "https://user:word@hub.example.com", "http://@192.168.1.5", "http://192.168.1.5\\@example.com",
                "http://example.com\\@192.168.1.5", "http://192.168.1.5\\.example.com", "http://192.168.1.5%2eexample.com",
                "http://192.168.1.5#.example.com", "http://192.168.1.5?.example.com", "http://192.168.1.5#", "http://192.168.1.5?",
                "http://192.168.1.5\n.example.com", "http://192.168.1.5\t", "http://192.168.1.5 .example.com", "http://192.168.1.5\x00",
                "http://192.168.1.5:port", "http://192.168.1.5:99999", "http://[fe80::1%25eth0]", "http://[192.168.1.5]", "http://[fe80::1",
                "http://１９２.168.1.5", "http://192。168。1。5", "https://hüb.example.com", "https://hub.example.com%00",
                "ftp://192.168.1.5", "file:///etc/hosts", "javascript:1", "//192.168.1.5", "192.168.1.5:8100", "http://", ""):
            if address.strip() != address:      # what stands around it is only copied along
                self.assertEqual(check_address(address), address.strip())
            else:
                self.assertEqual(self.refused(address), "address", address)

    def test_the_key_waits_for_a_yes_to_each_address(self):
        with mock.patch.object(hub_client._direct, "open") as sent:
            for _ in range(2):
                with self.assertRaises(OpenNetwork) as asked:
                    open_request("http://192.168.1.5:8100", "app-key", "/api/app/branch")
                self.assertEqual((asked.exception.code, asked.exception.address), ("open_network", "http://192.168.1.5:8100"))
            sent.assert_not_called()
            hub_client.allow_open_network("http://192.168.1.5:8100/")
            open_request("http://192.168.1.5:8100", "app-key", "/api/app/branch")
            sent.assert_called_once()
            for other in ("http://192.168.1.6:8100", "http://192.168.1.5:8101"):
                with self.assertRaises(OpenNetwork):
                    open_request(other, "app-key", "/api/app/branch")
        # A yes cannot be given to anything else.
        with self.assertRaises(HubError):
            hub_client.allow_open_network("http://example.com")
        self.assertEqual(self.config, {"hub_open_networks": ["http://192.168.1.5:8100"]})

    def test_no_redirect_is_followed_and_no_proxy_asked(self):
        asked = []

        class Elsewhere(http.server.BaseHTTPRequestHandler):
            def do_GET(self):
                asked.append(self.path)
                self.send_response(302)
                self.send_header("Location", "/taken")
                self.end_headers()

            def log_message(self, *_):
                pass
        with http.server.HTTPServer(("127.0.0.1", 0), Elsewhere) as server:
            threading.Thread(target=server.serve_forever, daemon=True).start()
            with mock.patch.dict("os.environ", {"http_proxy": "http://127.0.0.1:9", "no_proxy": ""}):
                with self.assertRaises(HubError) as error:
                    open_request(f"http://127.0.0.1:{server.server_port}", "app-key", "/api/app/branch")
            server.shutdown()
        self.assertEqual((asked, error.exception.status), (["/api/app/branch"], 302))


class Codes(unittest.TestCase):
    CODE = connection_code("http://192.168.1.5:8100", "app-abc")

    def test_there_and_back(self):
        self.assertEqual(read_connection_code(self.CODE), ("http://192.168.1.5:8100", "app-abc"))
        broken_by_a_mail = f"  {self.CODE[:30]}\r\n {self.CODE[30:]}\n"
        self.assertEqual(hub_client.read_connection(broken_by_a_mail), ("http://192.168.1.5:8100", "app-abc"))
        self.assertNotIn("192.168", self.CODE)

    def test_what_is_wrong_is_told_apart(self):
        for given, code in (
                (self.CODE[:-3], "code_broken"), (CODE, "code_broken"), (self.CODE.replace("A", "B", 1), "code_broken"),
                ("https://hub.example.com/i/" + "a" * 43, "code_link"), ("https://hub.example.com", "code_address"),
                ("app-abc", "code_key"), ("hello", "code"), ("", "code"),
                (connection_code("http://example.com", "app-abc"), "https"),
                (connection_code("http://192.168.1.5@example.com", "app-abc"), "address")):
            with self.assertRaises(HubError, msg=given) as error:
                hub_client.read_connection(given)
            self.assertEqual(error.exception.code, code, given)

    def test_only_two_texts_are_a_code(self):
        import base64
        import hashlib
        for said in (b'{"a": 1}', b'["a"]', b'["a", 1]', b'["a", "b", "c"]', b"\xff", b"1"):
            made = CODE + base64.urlsafe_b64encode(hashlib.sha256(said).digest()[:4] + said).decode().rstrip("=")
            with self.assertRaises(ValueError, msg=said):
                read_connection_code(made)


class EmptyHub(WithAccounts, HubCase):
    """A new hub and a new app: the code of the administrator is all it takes."""

    @classmethod
    def setUpClass(cls):
        super().setUpClass()
        cls.app = cls.root / "app"
        cls.app.mkdir()
        cls.project = sample.build(cls.app)
        cls.address = f"http://127.0.0.1:{cls.hub.port}"

    def own_key(self, cookie) -> str:
        answer = self.hub("/api/key", {}, cookie=cookie)
        self.assertEqual(answer.status, 201)
        return answer.json()["key"]

    def test_from_the_code_to_a_tree_and_back(self):
        # An editor cannot fill it, neither asked politely nor by force.
        editors = self.own_key(self.editor()[1])
        self.assertEqual(self.hub("/api/app/branch", key=editors).status, 409)
        self.assertEqual(self.hub("/api/app/package?first=true", {}, "PUT", key=editors).status, 409)

        made = self.hub("/api/key", {}, cookie=self.ada).json()
        address, key = read_connection_code(made["code"])
        # The hub of the tests thinks there is HTTPS before it, so its page has another origin than the app can use.
        self.assertEqual((address, key), (self.hub.origin, made["key"]))
        self.assertNotIn(made["code"], self.hub.log_path.read_text())
        # With two branches nobody can tell which is meant, and it says so.
        several = self.hub("/api/app/branch", key=key)
        self.assertEqual((several.status, several.json()["detail"]), (409, SEVERAL_BRANCHES))
        self.assertEqual(self.hub("/api/app/package?first=true", {}, "PUT", key=key).status, 409)
        with Server(self.app) as local, self.assertRaises(urllib.error.HTTPError) as refused:
            local("/api/hub/connect", {"code": connection_code(self.address, key)})
        with refused.exception as error:
            self.assertEqual(json.loads(error.read())["code"], "several_branches")
        self.db("UPDATE branches SET revoked_at = 1 WHERE id = ?", self.other_branch)
        with Server(self.app) as local:
            def finished(job):
                deadline = time.monotonic() + 60
                while (state := local("/api/hub/publish/status"))["running"]:
                    self.assertLess(time.monotonic(), deadline)
                    time.sleep(0.05)
                self.assertEqual((state["id"], state["error"]), (job, None))
                return state["result"]
            code = connection_code(self.address, key)
            connected = local("/api/hub/connect", {"code": code})
            self.assertEqual((connected["configured"], connected["personal"], connected["open_network"]), (True, True, False))
            self.assertNotIn(key, json.dumps(connected))
            self.assertEqual(connected["title"], "Oak branch", "the empty branch of the terminal is used as it is")
            self.assertEqual(local("/api/hub/tree"), {"has_tree": False})
            self.assertIs(self.hub("/api/session", cookie=self.ada).json()["tree"], False)

            # A wrong one says so, and what was there stays.
            for wrong, why in (({"code": code[:-2]}, "code_broken"), ({"url": self.address, "key": "app-wrong"}, "refused"),
                               ({"url": "http://127.0.0.1:9", "key": key}, "unreachable"), ({"url": self.address, "key": " "}, "key"),
                               ({"code": connection_code("http://192.168.1.5:8100", key)}, "open_network"),
                               ({"code": connection_code(self.address, editors)}, "no_tree")):
                with self.assertRaises(urllib.error.HTTPError) as refused:
                    local("/api/hub/connect", wrong)
                with refused.exception as error:
                    self.assertEqual(json.loads(error.read())["code"], why)
            self.assertEqual(local("/api/hub/status")["url"], self.address)

            rules, options = {"include": [{"rule": "everyone"}], "ask": None}, {"living_policy": "include"}
            profile = local("/api/share-profiles", {"name": "Everybody", "rules": rules, "options": options})
            seen = finished(local("/api/hub/review", {"rules": rules, "options": options})["job"])["hub"]
            self.assertEqual((seen["first"], seen["personal"]), (True, True))
            self.assertEqual(finished(local("/api/hub/publish", {"profile_id": profile["id"], "digest": seen["digest"],
                                                                 "first": True})["job"])["open"], 0)
            people = self.hub("/api/persons", cookie=self.ada)
            self.assertEqual(people.status, 200)
            self.assertTrue(people.json())
            self.assertNotIn(MARKER, people.text)

            self.assertNotIn("tree", self.hub("/api/session", cookie=self.ada).json())
            self.assertEqual(local("/api/hub/tree"), {"has_tree": True})

            # From now on it is there: a second one is not the first, and an editor's key opens it too.
            self.assertEqual(self.hub("/api/app/package?first=true", {}, "PUT", key=key).status, 409)
            self.assertEqual(self.hub("/api/app/branch", key=editors).json()["has_tree"], True)

            # What was sent is what both began from: nothing differs. A document of
            # nobody goes with no choice of people, so it is only here.
            job = local("/api/hub/home/compare", method="POST")["job"]
            deadline = time.monotonic() + 60
            while (state := local("/api/hub/pull/status"))["running"]:
                self.assertLess(time.monotonic(), deadline)
                time.sleep(0.05)
            self.assertEqual((state["id"], state["error"]), (job, None))
            self.assertEqual([(kind, r["status"], r["label"]) for kind, rows in state["result"]["records"].items() for r in rows],
                             [("images", "only_here", ""), ("documents", "only_here", "House plan")])


class NoBranch(WithAccounts, HubCase):
    """A hub on which nobody has made a branch in the terminal."""

    def setUp(self):
        self.db("UPDATE branches SET revoked_at = 1")

    def in_use(self) -> list[tuple]:
        return self.db("SELECT id, title FROM branches WHERE revoked_at IS NULL")

    def own_key(self, cookie, **said) -> str:
        return self.hub("/api/key", said, cookie=cookie).json()["key"]

    def test_the_code_of_an_administrator_makes_the_first_one(self):
        key = self.own_key(self.ada, title="  Elm family ")
        [(branch, title)] = self.in_use()
        self.assertEqual(title, "Elm family")
        for _ in range(2):
            self.assertEqual(self.hub("/api/app/branch", key=key).json(),
                             {"id": branch, "title": title, "has_tree": False, "personal": True, "waiting": False})
        # Another code finds it there, whatever title comes with it.
        self.own_key(self.ada, title="Another family")
        self.assertEqual(self.in_use(), [(branch, title)])

    def test_a_code_from_before_works_too_and_many_questions_make_one_branch(self):
        key = self.own_key(self.ada)
        self.setUp()
        with ThreadPoolExecutor(8) as several:
            answers = list(several.map(lambda _: self.hub("/api/app/branch", key=key), range(8)))
        self.assertEqual({a.status for a in answers}, {200})
        self.assertEqual({a.json()["id"] for a in answers}, {self.in_use()[0][0]})
        self.assertEqual(len(self.in_use()), 1)

    def test_nobody_else_makes_one(self):
        key = self.own_key(self.editor()[1], title="Elm family")
        for answer in (self.hub("/api/app/branch", key=key), self.hub("/api/app/package?first=true", {}, "PUT", key=key)):
            self.assertEqual((answer.status, answer.json()["detail"]), (409, ONLY_AN_ADMINISTRATOR))
        self.assertEqual(self.in_use(), [])


if __name__ == "__main__":
    unittest.main()
