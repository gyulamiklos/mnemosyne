"""What relatives and guests send, over HTTP: every kind, every limit, and the way home."""

import asyncio
import hashlib
import http.client
import io
import json
import struct
import sys
import tempfile
import time
import unittest
import urllib.error
import urllib.request
import zlib
from pathlib import Path
from types import SimpleNamespace
from unittest import mock
from urllib.parse import quote

import pillow_heif
from PIL import Image as Pil

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
sys.path.insert(0, str(Path(__file__).resolve().parent))

from test_hub_package import LARGE, PackageCase
from hub import database, submissions
from hub.app import MAX_JSON_BYTES

pillow_heif.register_heif_opener()


def picture(shade: int, kind="JPEG", size=(80, 60)) -> bytes:
    out = io.BytesIO()
    Pil.new("RGB", size, (shade, 90, 200)).save(out, kind)
    return out.getvalue()


def png_header(width: int, height: int, colours: int = 2) -> bytes:
    """A small file that says it is an enormous picture. `colours` 6 has transparency."""
    def chunk(name, data):
        return struct.pack(">I", len(data)) + name + data + struct.pack(">I", zlib.crc32(name + data))
    return (b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", width, height, 8, colours, 0, 0, 0))
            + chunk(b"IDAT", zlib.compress(b"\0" * 100)) + chunk(b"IEND", b""))


def webm(*codecs: bytes) -> bytes:
    return (b"\x1aE\xdf\xa3\x9f\x42\x82\x84webm" + b"".join(
        b"\x86" + bytes([0x80 + len(c)]) + c for c in codecs) + b"sound" * 40)


def mp4(*tracks: bytes) -> bytes:
    return b"\0\0\0\x18ftypiso5" + b"\0" * 12 + b"".join(b"hdlr" + b"\0" * 8 + t for t in tracks) + b"mdat"


class Sending(PackageCase):
    clients = 0

    def setUp(self):
        self.publish(self.built.path)
        self.cookie = self.enter(self.member("Test Member"))
        self.guest = self.enter(self.event())
        self.db("DELETE FROM submissions")
        for path in self.stored():
            path.unlink()
        self.here = f"/api/member/branches/{self.branch}/contributions"

    def new_client(self) -> str:
        Sending.clients += 1
        return f"client-{Sending.clients:012}"

    def raw_post(self, path, data, about, cookie):
        headers = {"Origin": self.hub.origin, "Cookie": cookie, "Content-Type": "application/octet-stream",
                   "X-Contribution": quote(json.dumps(about))}
        request = urllib.request.Request(f"http://127.0.0.1:{self.hub.port}{path}", data, headers, method="POST")
        try:
            with urllib.request.urlopen(request, timeout=30) as answer:
                return answer.status, json.load(answer)
        except urllib.error.HTTPError as error:
            with error:
                return error.code, json.load(error)

    def guest_photo(self, data, author="Test Guest", cookie=None, **about):
        return self.raw_post("/api/event/photos", data, {"author": author, **about}, cookie or self.guest)

    def say(self, kind, **what):
        return self.hub(self.here, {"client_id": self.new_client(), "kind": kind, **what}, cookie=self.cookie)

    def waiting(self, key=None, status="new"):
        return self.hub(f"/api/publisher/submissions?status={status}", key=key or self.key).json()["items"]

    def fetch(self, submission_id) -> bytes:
        request = urllib.request.Request(
            f"http://127.0.0.1:{self.hub.port}/api/publisher/submissions/{submission_id}/file",
            headers={"Authorization": f"Bearer {self.key}"})
        with urllib.request.urlopen(request, timeout=10) as answer:
            return answer.read()

    def stored(self) -> list[Path]:
        return [p for p in (self.data / "submissions").rglob("*") if p.is_file()]

    def restart(self, **settings):
        """The same hub with other limits, and back again after the test."""
        usual = self.hub.settings

        def start(chosen):
            self.hub.stop()
            self.hub.settings = chosen
            self.hub.start()
        self.addCleanup(start, usual)
        start({**usual, **settings})

    # --- one of each kind --------------------------------------------------------------

    def test_every_kind_arrives(self):
        clara, large = self.stable("persons", 4), self.stable("images", LARGE)
        face = self.get("/unnamed-faces").json()["items"][0]
        box = {"photo": face["photo_id"], "box": face["box"]}
        story = webm(b"A_OPUS")
        said = [
            ("identify", {**box, "person": clara}), ("identify", {**box, "name": "Berta Example"}),
            ("story", {"person": clara, "text": "She sold honey.\nEvery Sunday."}),
            ("story", {"photo": large, "text": "At the lake."}),
            ("correction", {"person": clara, "field": "birth_date", "seen": "1910", "value": "1911",
                            "reason": "Her gravestone"}),
            ("correction", {"photo": large, "field": "date", "value": "1950"}),
            ("relative", {"person": clara, "relation": "sibling", "first_name": "Olga", "birth_date": "1912"}),
        ]
        for kind, what in said:
            answer = self.say(kind, **what)
            self.assertEqual((answer.status, answer.json()), (201, {"received": True}), kind)
        self.assertEqual(self.guest_photo(picture(1), note="Őszi séta", filename="C:\\pics\\walk.jpg")[0], 201)
        self.assertEqual(self.raw_post(f"{self.here}/photo", picture(2), {}, self.cookie)[0], 201)
        self.assertEqual(self.raw_post(f"{self.here}/recording", story, {
            "client_id": self.new_client(), "person": clara}, self.cookie)[0], 201)

        got = self.waiting()
        self.assertEqual([(g["kind"], g["payload"]) for g in got[:7]], said)
        self.assertTrue(all(g["author"] == "Test Member" and g["member_id"] and g["file"] is None for g in got[:7]))
        guest, member, spoken = got[7:]
        self.assertEqual((guest["kind"], guest["author"], guest["payload"], guest["member_id"]),
                         ("photo", "Test Guest", {"note": "Őszi séta"}, None))
        self.assertEqual((guest["file"]["name"], guest["file"]["type"]), ("walk.jpg", "image/jpeg"))
        self.assertEqual((member["kind"], member["author"], member["payload"]), ("photo", "Test Member", {}))
        self.assertEqual((spoken["kind"], spoken["payload"], spoken["file"]["type"]),
                         ("story", {"person": clara}, "audio/webm"))
        self.assertEqual([self.fetch(g["id"]) for g in got[7:]], [picture(1), picture(2), story])

    def test_photo_types_come_from_the_content(self):
        for shade, (kind, expected) in enumerate({"HEIF": "image/heic", "PNG": "image/png",
                                                  "WEBP": "image/webp"}.items()):
            self.assertEqual(self.guest_photo(picture(shade, kind), filename="x.jpg")[0], 201, kind)
            self.assertEqual(self.waiting()[-1]["file"]["type"], expected)

    def test_recordings_in_the_formats_of_the_browsers(self):
        clara = self.stable("persons", 4)

        def send(data):
            return self.raw_post(f"{self.here}/recording", data,
                                 {"client_id": self.new_client(), "person": clara}, self.cookie)[0]
        for good in (webm(b"A_OPUS"), mp4(b"soun"), b"OggS" + b"\0" * 24 + b"OpusHead"):
            self.assertEqual(send(good), 201, good[:20])
        for bad in (webm(b"A_OPUS", b"V_VP8"), webm(), mp4(b"soun", b"vide"), picture(1), picture(1, "HEIF"),
                    b"OggS" + b"\0" * 24 + b"\x80theora", b"<html>", b""):
            self.assertEqual(send(bad), 415, bad[:20])
        self.assertEqual(len(self.stored()), 3)

    # --- what is refused ---------------------------------------------------------------

    def test_wrong_files_are_refused(self):
        page = b"<html><script>alert(1)</script></html>"
        for data in (page, b"", b"%PDF-1.7", mp4(b"vide"), picture(1, "GIF")):
            self.assertEqual(self.guest_photo(data, filename="holiday.jpg")[0], 415, data[:10])
        for size in ((60_000, 60_000), (13_000, 10_000)):
            self.assertEqual(self.guest_photo(png_header(*size), filename="holiday.png")[0], 413, size)
        self.assertEqual(self.guest_photo(png_header(12_000, 9_000))[0], 201, "a 108 megapixel phone")
        self.assertEqual((len(self.waiting()), len(self.stored())), (1, 1))

    def test_a_transparent_picture_may_have_fewer_pixels(self):
        self.assertEqual(self.guest_photo(png_header(8_000, 5_001, 6), filename="logo.png")[0], 413)
        self.assertEqual(self.guest_photo(png_header(8_000, 5_000, 6), filename="logo.png")[0], 201)

    def test_oversized_files_are_refused(self):
        limit = submissions.MAX_PHOTO_BYTES
        exact = picture(1) + b"\0" * (limit - len(picture(1)))
        self.assertEqual(self.guest_photo(exact)[0], 201)

        def ask(path, length, cookie, chunks=()):
            """Without sending what the header announces, or without announcing it."""
            conn = http.client.HTTPConnection("127.0.0.1", self.hub.port, timeout=30)
            self.addCleanup(conn.close)
            conn.putrequest("POST", path)
            conn.putheader("Origin", self.hub.origin)
            conn.putheader("Cookie", cookie)
            conn.putheader("X-Contribution", quote(json.dumps(
                {"author": "A"} if "event" in path else {"client_id": self.new_client(), "person": self.stable("persons", 4)})))
            conn.putheader(*(("Content-Length", str(length)) if length else ("Transfer-Encoding", "chunked")))
            conn.endheaders()
            try:
                for chunk in chunks:
                    conn.send(f"{len(chunk):x}\r\n".encode() + chunk + b"\r\n")
            except (BrokenPipeError, ConnectionResetError):
                pass
            return conn.getresponse().status
        self.assertEqual(ask("/api/event/photos", limit + 1, self.guest), 413)
        self.assertEqual(ask(f"{self.here}/recording", submissions.MAX_RECORDING_BYTES + 1, self.cookie), 413)
        self.assertEqual(ask(self.here, MAX_JSON_BYTES + 1, self.cookie), 413)
        self.assertEqual(ask("/api/event/photos", None, self.guest, [exact[:2**20]] * 30 + [b"x"]), 413)
        self.assertEqual((len(self.waiting()), len(self.stored())), (1, 1))

    def test_a_cut_off_upload_leaves_nothing(self):
        conn = http.client.HTTPConnection("127.0.0.1", self.hub.port, timeout=10)
        conn.request("POST", "/api/event/photos", picture(1), {
            "Origin": self.hub.origin, "Cookie": self.guest, "Content-Length": "100000",
            "X-Contribution": quote('{"author": "A"}')})
        conn.close()
        self.assertEqual(self.guest_photo(picture(2))[0], 201)
        self.assertEqual((len(self.waiting()), len(self.stored())), (1, 1))

    def test_a_full_quota_is_refused_for_that_link_only(self):
        self.restart(HUB_EVENT_QUOTA_MB="1")
        half = [picture(i) + b"\0" * 600_000 for i in range(3)]
        self.assertEqual(self.guest_photo(half[0])[0], 201)
        self.assertEqual(self.guest_photo(half[1])[0], 507)
        self.assertEqual(self.guest_photo(half[0])[0], 201, "a repetition needs no room")
        self.assertEqual(len(self.stored()), 1)
        self.assertEqual(self.guest_photo(half[1], cookie=self.enter(self.event()))[0], 201)
        first = self.waiting()[0]
        self.hub(f"/api/publisher/submissions/{first['id']}/saved", {"sha256": first["file"]["sha256"]}, key=self.key)
        self.assertEqual(self.guest_photo(half[2])[0], 201, "collecting makes room")

    def test_low_disk_space_is_refused(self):
        self.restart(HUB_MIN_FREE_MB=str(10**9))
        clara = self.stable("persons", 4)
        self.assertEqual(self.guest_photo(picture(1))[0], 507)
        self.assertEqual(self.raw_post(f"{self.here}/recording", webm(b"A_OPUS"), {
            "client_id": self.new_client(), "person": clara}, self.cookie)[0], 507)
        self.assertEqual((self.waiting(), self.stored()), ([], []))

    def test_nonsense_is_refused(self):
        clara, large = self.stable("persons", 4), self.stable("images", LARGE)
        face = self.get("/unnamed-faces").json()["items"][0]
        box = {"photo": face["photo_id"], "box": face["box"]}
        for kind, what in (
                ("photo", {}), ("identify", box), ("identify", {**box, "person": clara, "name": "Both"}),
                ("story", {"text": "About nobody"}), ("story", {"person": clara, "text": "  "}),
                ("story", {"person": clara, "photo": large, "text": "Both"}),
                ("correction", {"person": clara, "field": "is_private", "value": "0"}),
                ("correction", {"photo": large, "field": "birth_date", "value": "1900"}),
                ("relative", {"person": clara, "relation": "friend", "first_name": "Olga"}),
                ("relative", {"person": clara, "relation": "child"}),
                ("story", {"person": clara, "text": "Good", "status": "accepted"})):
            self.assertEqual(self.say(kind, **what).status, 422, (kind, what))
        placeholder = next(p["id"] for p in self.get("/people").json() if p["is_placeholder"])
        for kind, what in (
                ("story", {"person": "nobody", "text": "x"}), ("story", {"person": placeholder, "text": "x"}),
                ("story", {"photo": "nothing", "text": "x"}),
                ("identify", {**box, "box": [1, 2, 3, 4], "name": "Olga"}),
                ("identify", {**box, "person": "nobody"}),
                ("relative", {"person": "nobody", "relation": "child", "first_name": "Olga"})):
            self.assertEqual(self.say(kind, **what).status, 404, (kind, what))
        self.assertEqual(self.guest_photo(picture(1), author=" ")[0], 422)
        self.assertEqual(self.waiting(), [])

    # --- repetition and privacy --------------------------------------------------------

    def test_a_repetition_is_stored_once(self):
        first, again = self.guest_photo(picture(1)), self.guest_photo(picture(1), author="Somebody Else")
        self.assertEqual(first, again, "nobody learns that it was there already")
        clara, client = self.stable("persons", 4), self.new_client()
        for _ in range(2):
            answer = self.hub(self.here, {"client_id": client, "kind": "story", "person": clara, "text": "Once"},
                              cookie=self.cookie)
            self.assertEqual(answer.status, 201)
        spoken = {"client_id": self.new_client(), "person": clara}
        for _ in range(2):
            self.assertEqual(self.raw_post(f"{self.here}/recording", webm(b"A_OPUS"), spoken, self.cookie)[0], 201)
        self.assertEqual([(w["kind"], w["author"]) for w in self.waiting()],
                         [("photo", "Test Guest"), ("story", "Test Member"), ("story", "Test Member")])
        self.assertEqual(len(self.stored()), 2)

        photo = self.waiting()[0]
        self.hub(f"/api/publisher/submissions/{photo['id']}/saved", {"sha256": photo["file"]["sha256"]}, key=self.key)
        self.assertEqual(self.guest_photo(picture(1))[0], 201)
        self.assertEqual((len(self.waiting()), len(self.stored())), (3, 1), "also after it was collected")

    def test_nobody_but_the_publisher_reads_contributions(self):
        self.guest_photo(picture(1), author="Secret Guest")
        self.say("story", person=self.stable("persons", 4), text="Secret story")
        ids = [w["id"] for w in self.waiting()]
        paths = ["/api/publisher/submissions", *(f"/api/publisher/submissions/{i}/file" for i in ids)]
        for cookie in (self.cookie, self.guest, None):
            for path in paths:
                self.assertEqual(self.hub(path, cookie=cookie).status, 401)
        for path in (self.here, f"{self.here}/photo", f"{self.here}/recording", f"{self.here}/{ids[0]}"):
            self.assertIn(self.hub(path, cookie=self.cookie).status, (404, 405), path)
        self.assertIn(self.hub("/api/event/photos", cookie=self.guest).status, (404, 405))
        for path in ("", "/people", "/photos", "/unnamed-faces"):
            self.assertNotIn("Secret", self.get(path).text)
        self.assertNotIn("Secret", self.hub("/api/event", cookie=self.guest).text)

        self.assertEqual(self.waiting(self.other_key), [])
        for method, path, body in (("GET", "file", None), ("POST", "saved", {"sha256": "0"}),
                                   ("PUT", "status", {"status": "rejected"})):
            self.assertEqual(self.hub(f"/api/publisher/submissions/{ids[0]}/{path}", body, method,
                                      key=self.other_key).status, 404, path)

    def test_a_member_cannot_send_to_another_branch(self):
        foreign = f"/api/member/branches/{self.other_branch}/contributions"
        self.assertEqual(self.raw_post(f"{foreign}/photo", picture(1), {}, self.cookie)[0], 404)
        self.assertEqual(self.waiting(self.other_key), [])

    # --- the way home ------------------------------------------------------------------

    def test_the_original_goes_only_after_the_right_confirmation(self):
        self.guest_photo(picture(7))
        photo, saved = self.waiting()[0], hashlib.sha256(picture(7)).hexdigest()
        place = f"/api/publisher/submissions/{photo['id']}"
        self.assertEqual(self.fetch(photo["id"]), picture(7))
        self.assertEqual(self.hub(f"{place}/saved", {"sha256": "0" * 64}, key=self.key).status, 409)
        self.assertEqual(self.hub(f"{place}/status", {"status": "accepted"}, "PUT", key=self.key).status, 200)
        self.restart()
        self.assertEqual(self.fetch(photo["id"]), picture(7), "a decision or a restart does not delete it")
        for _ in range(2):
            answer = self.hub(f"{place}/saved", {"sha256": saved}, key=self.key)
            self.assertEqual((answer.status, answer.json()["file"]["on_hub"]), (200, False))
            self.assertEqual(self.stored(), [])
        self.assertEqual(self.hub(f"{place}/file", key=self.key).status, 404)
        self.assertEqual(self.waiting(status="accepted")[0]["id"], photo["id"])
        self.assertEqual(self.waiting(), [])

    def test_a_start_clears_what_an_interruption_left(self):
        self.guest_photo(picture(1))
        folder = self.data / "submissions"
        (folder / "incoming" / "half").write_bytes(b"x")
        (folder / self.branch / "0123456789abcdef.jpg").write_bytes(b"x")
        self.restart()
        self.assertEqual([p.stem for p in self.stored()], [self.waiting()[0]["id"]])


class SlowDisk(unittest.TestCase):
    """What a gathering showed (tests/load_gathering.py): while photos were written, nobody else
    got an answer, and a guest who opened the link got an error."""

    def test_the_hub_answers_others_while_a_photo_is_written(self):
        sent = [picture(n) for n in range(3)]
        pauses = []

        async def stream():
            for chunk in sent:
                yield chunk

        async def receive(folder):
            async with submissions.received(SimpleNamespace(headers={}, stream=stream), folder, 2**20, 0) as file:
                return file.path.read_bytes(), file.size, file.sha256

        async def others():
            last = time.monotonic()
            while True:
                await asyncio.sleep(0.01)
                pauses.append(time.monotonic() - last)
                last = time.monotonic()

        async def both(folder):
            watching = asyncio.create_task(others())
            result = await receive(folder)
            watching.cancel()
            return result

        with tempfile.TemporaryDirectory() as folder, \
                mock.patch.object(submissions.os, "fsync", lambda _: time.sleep(1)), \
                mock.patch.object(submissions, "WRITE_BYTES", 1):
            whole = b"".join(sent)
            self.assertEqual(asyncio.run(both(Path(folder))),
                             (whole, len(whole), hashlib.sha256(whole).hexdigest()))
        self.assertGreater(len(pauses), 10)
        self.assertLess(max(pauses), 0.5)

    def test_a_busy_database_is_waited_for(self):
        with tempfile.TemporaryDirectory() as folder:
            conn = database.connect(Path(folder))
            self.addCleanup(conn.close)
            self.assertGreaterEqual(conn.execute("PRAGMA busy_timeout").fetchone()[0], 60_000)


if __name__ == "__main__":
    unittest.main()
