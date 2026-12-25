"""The rehearsal for a gathering: the whole way with real processes, and a search for what must
stay at home in everything the hub stores, answers and logs.

The search knows the marker of the invented family, and also the ids and content hashes of every
held-back row, because a photo without a name would not carry the marker.
"""

import io
import itertools
import json
import re
import sys
import unittest
import urllib.error
import urllib.request
import zipfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
sys.path.insert(0, str(Path(__file__).resolve().parent))

import sample_family as sample
from sample_family import MARKER
from test_hub import OPENER, ROOT, all_routes
from test_hub_contributions import picture, webm
from test_hub_exchange import CLARA, ExchangeCase
from test_hub_package import LARGE
from hub import roles
from hub.app import create_app
from hub.settings import Settings

KARLA, HOUSE_PLAN = 14, 5
FAMILY = ("Otto", "Hilda", "Clara", "Rosa", "Emil", "Frida", "Gustav", "Jonas", "Karla", "Leo")

# Everything of the sample family that is private, hangs on something private, or is excluded
# by the profile of this test.
AT_HOME = {
    "persons": sorted(sample.PRIVATE_PERSONS),
    "relations": [16, 17],
    "images": [sample.ONLY_PRIVATE, sample.PRIVATE_PHOTO, sample.ITS_DUPLICATE, sample.PRIVATE_COPY,
               sample.OTTO],
    "documents": [2, 3, HOUSE_PLAN],
    "events": [2, 3],
    "person_notes": [2, 3],
    "sources": [2, 3],
}


def hub_routes(data: Path) -> list[tuple[str, str]]:
    app = create_app(Settings(data, True, "", 0))
    return [(m, path) for path, methods in all_routes(app.routes) for m in sorted(methods - {"HEAD"})]


class Rehearsal(ExchangeCase):
    asked = 0

    def setUp(self):
        self.links = {"member": self.member("Test Member"), "guest": self.event(),
                      "other member": self.member("Other Member", key=self.other_key),
                      "other app": self.member("Other App", can_download=True)}
        self.cookie, self.guest = self.enter(self.links["member"]), self.enter(self.links["guest"])
        self.callers = {
            "member": {"Cookie": self.cookie}, "guest": {"Cookie": self.guest},
            "other member": {"Cookie": self.enter(self.links["other member"])}, "nobody": {},
            "other app": {"Authorization": f"Bearer {self.links['other app']['path'].split('/')[-1]}"},
            "publisher": {"Authorization": f"Bearer {self.key}"},
            "other publisher": {"Authorization": f"Bearer {self.other_key}"},
        }
        self.secrets = [self.key, self.other_key,
                        *(link["path"].split("/")[-1] for link in self.links.values()),
                        *(h["Cookie"].split("=", 1)[1] for h in self.callers.values() if "Cookie" in h)]
        self.held_ids = {t: [self.stable(t, i) for i in ids] for t, ids in AT_HOME.items()}
        hashes = [r[0] for r in self.rows(
            f"SELECT content_hash FROM images WHERE id IN ({', '.join(map(str, AT_HOME['images']))})")]
        self.held = [MARKER, *itertools.chain(*self.held_ids.values()), *hashes]
        self.assertTrue(all(len(h) >= len(MARKER) for h in self.held))

    def ask(self, method, path, headers, body=None) -> tuple[int, bytes]:
        """Status, and headers and body together, as bytes: pictures are searched as well."""
        # Every call from another address, or the wrong tokens among them would end in 429 for all.
        self.asked += 1
        address = f"10.0.{self.asked // 250 % 250}.{self.asked % 250 + 1}"
        headers = {"Origin": self.hub.origin, "X-Forwarded-For": address, **headers}
        if body is not None:
            headers["Content-Type"] = "application/json"
        request = urllib.request.Request(self.address + path, body, headers, method=method)
        try:
            with OPENER.open(request, timeout=30) as answer:
                content = answer.read()
                if answer.headers["Content-Type"] == "application/zip":     # searched unpacked
                    with zipfile.ZipFile(io.BytesIO(content)) as zf:
                        content = b"\0".join(n.encode() + b"\0" + zf.read(n) for n in zf.namelist())
                return answer.status, str(answer.headers).encode() + content
        except urllib.error.HTTPError as error:
            with error:
                return error.code, str(error.headers).encode() + error.read()

    def assertHoldsNone(self, needles, where, content: bytes):
        for needle in needles:
            if needle.encode() in content:
                self.fail(f"{needle!r} is in {where}")

    # --- the search --------------------------------------------------------------------

    def values(self) -> dict[str, list[str]]:
        """What to put into the paths: what is there, what stays at home, and nonsense."""
        def published(table):
            return [r["id"] for r in self.get(f"/{table}?limit=200").json()["items"]]
        people = self.get("/people").json()
        documents = {d["id"] for p in people if not p["is_placeholder"]
                     for d in self.get(f"/people/{p['id']}").json()["documents"]}
        self.assertGreater(len(people), 5)
        self.assertGreater(len(documents), 1)
        waiting = [s["id"] for status in ("new", "accepted", "rejected") for s in
                   self.hub(f"/api/publisher/submissions?status={status}", key=self.key).json()["items"]]
        # An answer may repeat what was asked for, so the ids that stay at home are asked for elsewhere.
        return {"branch_id": [self.branch, self.other_branch, "nothing"],
                "person_id": [p["id"] for p in people] + ["nothing"],
                "photo_id": published("photos") + ["nothing"],
                "document_id": sorted(documents) + ["nothing"], "number": ["0", "1", "2", "3"],
                "submission_id": waiting + ["nothing"], "member_id": ["nothing"], "link_id": ["nothing"], "code_id": ["nothing"],
                "token": ["nothing"],
                # The live tree's own numbers. It is empty here; test_hub_live.py searches a full one.
                **{name: ["1"] for _, path in roles.TABLE for name in re.findall(r"{(\w+:int)}", path)},
                "change_id": ["nothing"], "proposal_id": ["nothing"], "contribution_id": waiting + ["nothing"],
                "entry_id": ["nothing"]}

    def search_everything(self, waiting=()):
        """`waiting`: texts that relatives sent and nobody has accepted."""
        values = self.values()
        opened = dict.fromkeys(self.callers, 0)
        strangers = [*FAMILY, "Oak family", *(v for k in ("person_id", "photo_id", "document_id")
                                              for v in values[k] if v != "nothing")]
        for method, template in hub_routes(self.data):
            names = re.findall(r"{([\w:]+)}", template)
            for chosen in itertools.product(*(values[n] for n in names)):
                path = re.sub(r"{[\w:]+}", "{}", template).format(*chosen)
                for caller, headers in self.callers.items():
                    if (method, caller) == ("POST", "publisher") and path.endswith("/rollback"):
                        continue    # it would work; the test asks for it at the end
                    status, content = self.ask(method, path, headers, None if method == "GET" else b"{}")
                    where = f"{method} {path} for {caller}: {status}"
                    self.assertLess(status, 500, where)
                    self.assertHoldsNone([*self.held, *self.secrets], where, content)
                    if (method, path, status) == ("DELETE", "/api/session", 204):
                        # Signed out, and the link still opens: the search goes on as the same person.
                        cookie = self.enter(self.links[caller])
                        self.secrets.append(cookie.split("=", 1)[1])
                        headers["Cookie"] = cookie
                        if caller == "member":
                            self.cookie = cookie
                    opened[caller] += method == "GET" and status == 200 and path.startswith("/api/")
                    if caller != "publisher":
                        self.assertHoldsNone(waiting, where, content)
                        if caller not in ("member", "other app"):
                            asked = [s for s in strangers if s not in path]
                            self.assertHoldsNone(asked, where, content)
        # /api/event is all a guest can read, and nothing opens without a credential.
        self.assertEqual((opened["guest"], opened["nobody"]), (1, 0))
        self.assertGreater(opened["member"], 30)
        self.assertGreater(opened["publisher"], 4)
        self.assertEqual(opened["other app"], 2, "the package, and what is known about it")
        self.assertEqual(opened["other member"], 2, "the list of their own branches, and their own name")

        searches = [f"/people?q={MARKER}", f"/people?q={MARKER.lower()}first3"]
        self.assertEqual([self.get(s).json() for s in searches], [[], []])
        for table, route in (("persons", "/people/{}"), ("images", "/photos/{}"), ("images", "/photos/{}/image"),
                             ("images", "/photos/{}/thumbnail"), ("images", "/photos?person={}"),
                             ("persons", "/photos?person={}"), ("documents", "/documents/{}/files/1")):
            for held in self.held_ids[table]:
                self.assertEqual(self.get(route.format(held)).status, 404, (table, route))
        self.search_disk_and_log()

    def search_disk_and_log(self):
        stored = {str(f.relative_to(self.data)): f.read_bytes() for f in self.data.rglob("*") if f.is_file()}
        self.assertIn("hub.db", stored)
        for kind in ("project.db", "images/", "thumbs/", "documents/"):
            self.assertTrue(any(kind in name for name in stored), kind)
        for name, content in stored.items():
            self.assertHoldsNone([*self.held, *self.secrets, str(self.app)], name, name.encode() + content)
        log = self.hub.log_path.read_text()
        self.assertIn("/people ", log, "the access log must be on, or this proves nothing")
        self.assertNotIn("Traceback", log)
        # Ids may stand in it, since this test asked for them. Names, texts and tokens may not.
        self.assertHoldsNone([MARKER, MARKER.lower(), *self.secrets, *FAMILY, "Test Guest"], "the log", log.encode())

    # --- the way -----------------------------------------------------------------------

    def test_from_the_first_publication_to_the_second(self):
        def publish(rules):
            self.local(f"/api/share-profiles/{self.profile['id']}", {"rules": rules}, "PATCH")
            self.publish_all()

        exclude = [{"rule": "documents", "ids": [HOUSE_PLAN]}, {"rule": "images", "ids": [sample.OTTO]}]
        everyone = {"rule": "everyone"}
        # The duplicate of a private photo is even asked for: being held back has to win.
        publish({"include": [everyone, {"rule": "images", "ids": [LARGE, sample.ITS_DUPLICATE]}], "exclude": exclude})
        self.search_everything()

        clara, large = self.stable("persons", CLARA), self.stable("images", LARGE)
        face = self.get("/unnamed-faces").json()["items"][0]
        self.guest_photo(picture(51), note="Waiting at the well")
        self.say("identify", photo=face["photo_id"], box=face["box"], person=clara)
        self.say("story", person=clara, text="Waiting for the ferry.")
        self.say("correction", person=clara, field="occupation", value="Waiting-room painter")
        self.say("relative", person=clara, relation="sibling", first_name="Waitingberta")
        self.upload(f"/api/member/branches/{self.branch}/contributions/recording", webm(b"A_OPUS"), self.cookie,
                    client_id="rehearsal-recording-1", person=clara)
        said = ("Waiting", "Test Guest")
        self.search_everything(waiting=said)

        self.assertEqual(self.collect()["added"], 6)
        self.search_everything(waiting=said)
        accepted = {c["kind"] + (" sound" if c["payload"].get("text") is None and c["kind"] == "story" else ""):
                    self.accept(c, **({"title": "A story"} if c["kind"] == "story" else {})) for c in self.inbox()}
        self.assertEqual({c["status"] for c in accepted.values()}, {"accepted"})
        self.assertEqual(len(accepted), 6)
        self.collect()

        photo = accepted["photo"]["result"]["image_id"]
        again = {"include": [everyone, {"rule": "images", "ids": [LARGE, sample.ITS_DUPLICATE, photo]}], "exclude": exclude}
        publish(again)
        seen = self.person_as_member(CLARA)
        self.assertEqual(seen["life"]["occupation"], "Waiting-room painter")
        self.assertIn("Waiting for the ferry.", [n["content"] for n in seen["notes"]])
        self.assertIn("Waitingberta", [s["first_name"] for s in seen["family"]["siblings"]])
        self.assertIn(large, [p["id"] for p in self.get(f"/photos?person={clara}").json()["items"]])
        self.assertIn("audio/webm", [f["mime_type"] for d in seen["documents"] for f in d["files"]])
        headers, _ = self.raw(f"/photos/{self.stable('images', photo)}/image")
        self.assertEqual(headers["Content-Type"], "image/jpeg")
        self.search_everything()

        # Somebody who was published is taken back: gone for relatives at once, and gone from
        # the hub's disk when the kept earlier version goes too.
        karla = self.stable("persons", KARLA)
        self.assertEqual(self.get(f"/people/{karla}").status, 200)
        self.local(f"/api/persons/{KARLA}", {"is_private": True}, "PATCH")

        def on_disk():
            return [f for f in (self.data / "packages").rglob("*") if f.is_file() and karla.encode() in f.read_bytes()]
        publish(again)
        self.assertEqual(self.get(f"/people/{karla}").status, 404)
        self.assertNotIn("Karla", self.get("/people").text)
        self.assertEqual(len(on_disk()), 1, "the earlier version, which only the publisher can bring back")
        publish(again)
        self.assertEqual(on_disk(), [])
        self.held.append(karla)
        self.search_everything()
        status, content = self.ask("POST", "/api/publisher/package/rollback", self.callers["publisher"], b"{}")
        self.assertEqual(status, 200)
        self.assertHoldsNone([*self.held, *self.secrets], "the answer to a rollback", content)
        self.search_disk_and_log()


class Access(ExchangeCase):
    """docs/hub-access.md says who may call what. These tests keep it true and complete."""

    def test_the_table_names_every_route_and_an_existing_test(self):
        table = (ROOT / "docs" / "hub-access.md").read_text(encoding="utf-8")
        columns = (roles.ADMIN, roles.EDITOR, roles.VIEWER, roles.NEWCOMER, roles.GUEST, roles.PUBLISHER, roles.APP, roles.CODE, roles.ANYBODY)
        rows = re.findall(r"^\| ([A-Z]+) \| `([^`]+)` \|" + r" (yes|–) \|" * len(columns) + r" (\w+|–) \| ([^|]+) \| ([^|]+) \|$",
                          table, re.M)
        self.assertEqual(len(rows), len(re.findall(r"^\| [A-Z]+ \| `", table, re.M)), "a row is not as the others")
        self.assertEqual(sorted((r[0], r[1]) for r in rows), sorted(roles.TABLE))
        self.assertEqual(sorted(hub_routes(self.data)), sorted(roles.TABLE))
        for method, path, *marks, sees, what, proof in rows:
            may = {role for role, mark in zip(columns, marks) if mark == "yes"}
            wanted = set(columns) if roles.ANYBODY in roles.TABLE[method, path] else roles.TABLE[method, path]
            self.assertEqual(may, wanted, f"{method} {path}")
            limited = roles.TABLE[method, path] & {roles.VIEWER, roles.NEWCOMER}
            self.assertEqual(sees, roles.needed_sight((method, path)) if limited else "–", f"{method} {path}")
            named = re.findall(r"`(test_\w+)\.(\w+)\.(test_\w+)`", proof)
            self.assertTrue(what.strip() and named, f"{method} {path} has no test")
            for module, case, test in named:
                source = (ROOT / "tests" / f"{module}.py").read_text(encoding="utf-8")
                body = re.search(rf"^class {case}\(.*?(?=^class |\Z)", source, re.M | re.S)
                self.assertTrue(body and f"def {test}(" in body[0], f"{module}.{case}.{test} does not exist")

    def test_a_branch_answers_only_its_own_members(self):
        """Reads the routes from the app, so later ones are covered too."""
        self.publish_all()
        known = {"person_id": self.stable("persons", CLARA), "photo_id": self.stable("images", LARGE),
                 "document_id": self.stable("documents", 1), "number": "1"}
        stranger = self.enter(self.member("Other Member", key=self.other_key))
        tried = 0
        for method, template in hub_routes(self.data):
            if "/{branch_id}" not in template:
                continue
            tried += 1
            path = template.format(branch_id=self.branch, **known)
            if method == "GET":
                self.assertEqual(self.raw_status(path, self.cookie), 200, path)
            # A usable body, so that the refusal is about the branch.
            body = {"client_id": "access-0000000001", "kind": "story", "person": known["person_id"], "text": "x"}
            about = {"X_Contribution": json.dumps({} if path.endswith("/photo") else {
                "client_id": "access-0000000002", "person": known["person_id"]})}
            answer = self.hub(path, body if method == "POST" else None, method, cookie=stranger, **about)
            self.assertEqual((answer.status, answer.text), (404, '{"detail":"Not found"}'), f"{method} {path}")
        self.assertGreater(tried, 10)
        self.assertEqual(self.db("SELECT COUNT(*) FROM submissions WHERE repeat_key LIKE 'access-%'"), [(0,)])

    def raw_status(self, path, cookie):
        request = urllib.request.Request(self.address + path, headers={"Cookie": cookie})
        with urllib.request.urlopen(request, timeout=10) as answer:
            return answer.status

    def test_a_key_changes_only_its_own_package(self):
        self.publish_all()
        self.publish_all()
        before = self.hub("/api/publisher/package", key=self.key).json()
        self.assertIsNotNone(before["previous"])
        empty = {"current": None, "previous": None}
        self.assertEqual(self.hub("/api/publisher/package", key=self.other_key).json(), empty)
        self.assertEqual(self.hub("/api/publisher/package/rollback", method="POST", key=self.other_key).status, 409)
        self.assertEqual(self.hub("/api/publisher/package", key=self.key).json(), before)


if __name__ == "__main__":
    unittest.main()
