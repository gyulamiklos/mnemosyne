"""A gathering's worth of photos at once, against a real hub, and then collected by the real app.

Not part of the check, because it writes about 4 GB and takes a minute or more. Run it by hand,
with a TMPDIR on a real disk (a /tmp in memory would hide the writing):

    MNEMOSYNE_APP_DIR=<scratch> TMPDIR=<folder on a disk> python3 tests/load_gathering.py

Every guest is a phone of its own: opens the link, then sends one photo after the other. Every
seventh upload is cut off half way and sent again, as the page does.
"""

import hashlib
import http.client
import io
import json
import os
import random
import shutil
import sys
import threading
import time
import unittest
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from urllib.parse import quote

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
sys.path.insert(0, str(Path(__file__).resolve().parent))

from PIL import Image as Pil
from test_hub_exchange import ExchangeCase

GUESTS, PHOTOS, MEGABYTES = 40, 10, 3
HUB_CORES = 2       # like a small server


def photo(seed: int) -> bytes:
    """A real JPEG of noise, with a harmless tail that makes it the size of a phone's photo."""
    out = io.BytesIO()
    noise = random.Random(seed).randbytes(640 * 480 * 3)
    Pil.frombytes("RGB", (640, 480), noise).save(out, "JPEG", quality=90)
    size = int(MEGABYTES * 2**20 * random.Random(-seed).uniform(0.7, 1.3))
    return out.getvalue() + random.Random(seed).randbytes(size - out.tell())


def size_of(folder: Path) -> int:
    total = 0
    for path in folder.rglob("*"):
        try:
            total += path.stat().st_size if path.is_file() else 0
        except FileNotFoundError:
            pass
    return total


class Gathering(ExchangeCase):
    def memory(self, field: str) -> float:
        status = Path(f"/proc/{self.hub.process.pid}/status").read_text()
        return int(next(l for l in status.splitlines() if l.startswith(field)).split()[1]) / 1024

    def send(self, data: bytes, cookie: str, author: str, name: str, cut=False) -> int | None:
        conn = http.client.HTTPConnection("127.0.0.1", self.hub.port, timeout=120)
        try:
            conn.putrequest("POST", "/api/event/photos")
            for key, value in {"Origin": self.hub.origin, "Cookie": cookie, "Content-Length": str(len(data)),
                               "X-Contribution": quote(json.dumps({"author": author, "filename": name}))}.items():
                conn.putheader(key, value)
            conn.endheaders()
            conn.send(data[:len(data) // 2] if cut else data)
            return None if cut else conn.getresponse().status
        finally:
            conn.close()

    def open_link(self, link: dict) -> tuple[str, float]:
        """The session, and how long the guest looked at an empty page."""
        start = time.monotonic()
        conn = http.client.HTTPConnection("127.0.0.1", self.hub.port, timeout=120)
        try:
            conn.request("POST", link["path"], headers={"Origin": self.hub.origin})
            answer = conn.getresponse()
            self.assertEqual(answer.status, 303)
            return answer.headers["Set-Cookie"].split(";")[0], time.monotonic() - start
        finally:
            conn.close()

    def test_nobody_loses_a_photo(self):
        os.sched_setaffinity(self.hub.process.pid, set(range(HUB_CORES)))
        sent, answers, slowest, waits, opening = {}, [], [], [], []
        lock, done = threading.Lock(), threading.Event()
        link = self.event()
        folder = self.root / "phones"
        folder.mkdir()
        for n in range(GUESTS * PHOTOS):
            (folder / str(n)).write_bytes(data := photo(n))
            sent[hashlib.sha256(data).hexdigest()] = f"Guest {n // PHOTOS}"
        self.assertEqual(len(sent), GUESTS * PHOTOS)
        megabytes = size_of(folder) / 2**20

        def guest(number: int):
            cookie, waited = self.open_link(link)
            with lock:
                opening.append(waited)
            for n in range(number * PHOTOS, (number + 1) * PHOTOS):
                data = (folder / str(n)).read_bytes()
                if n % 7 == 0:
                    self.send(data, cookie, f"Guest {number}", f"{n}.jpg", cut=True)
                start = time.monotonic()
                status = self.send(data, cookie, f"Guest {number}", f"{n}.jpg")
                with lock:
                    answers.append(status)
                    slowest.append(time.monotonic() - start)

        def onlooker():
            """How long somebody else waits for an answer meanwhile."""
            while not done.is_set():
                start = time.monotonic()
                conn = http.client.HTTPConnection("127.0.0.1", self.hub.port, timeout=120)
                conn.request("GET", "/healthz")
                self.assertEqual(conn.getresponse().status, 200)
                conn.close()
                waits.append(time.monotonic() - start)
                time.sleep(0.05)

        before = self.memory("VmRSS")
        disk_before = size_of(self.data)
        with ThreadPoolExecutor(GUESTS + 1) as pool:
            watching = pool.submit(onlooker)
            start = time.monotonic()
            try:
                for result in [pool.submit(guest, n) for n in range(GUESTS)]:
                    result.result()
            finally:
                done.set()
            took = time.monotonic() - start
            watching.result()
        self.assertEqual(answers, [201] * len(sent))
        shutil.rmtree(folder)

        peak, disk = self.memory("VmHWM"), size_of(self.data) - disk_before
        stored = [p for p in (self.data / "submissions" / self.branch).iterdir()]
        self.assertEqual(sorted(hashlib.sha256(p.read_bytes()).hexdigest() for p in stored), sorted(sent))
        self.assertEqual(list((self.data / "submissions" / "incoming").iterdir()), [])

        start = time.monotonic()
        self.local("/api/hub/inbox/fetch", method="POST")
        while (state := self.local("/api/hub/inbox/status"))["running"]:
            self.assertLess(time.monotonic() - start, 900)
            time.sleep(0.5)
        self.assertIsNone(state["error"])
        collecting = time.monotonic() - start
        rows = [(json.loads(r[0])["sha256"], *r[1:]) for r in self.rows(
            "SELECT file_json, author, file_saved, hub_has_file FROM hub_submissions")]
        saved = [hashlib.sha256(p.read_bytes()).hexdigest() for p in (self.project / "hub-inbox").glob("*.jpg")]
        self.assertEqual(sorted(saved), sorted(sent))
        self.assertEqual({r[0]: r[1] for r in rows}, sent)
        self.assertEqual({r[2:] for r in rows}, {(1, 0)})
        left = size_of(self.data) - disk_before

        slowest.sort()
        waits.sort()
        print(f"\n{len(sent)} photos, {megabytes:.0f} MB, {GUESTS} guests at once, hub on {HUB_CORES} cores"
              f"\nsending   {took:.1f} s ({megabytes / took:.0f} MB/s); one photo: median "
              f"{slowest[len(slowest) // 2]:.2f} s, slowest {slowest[-1]:.2f} s"
              f"\nopening   the link took {max(opening):.2f} s at worst"
              f"\nothers    waited {waits[len(waits) // 2] * 1000:.0f} ms (median), {waits[-1] * 1000:.0f} ms at worst"
              f"\nmemory    {before:.0f} MB before, {peak:.0f} MB at most"
              f"\ndisk      {disk / 2**20:.0f} MB waiting on the hub, {left / 2**20:.1f} MB after collecting"
              f"\ncollect   {collecting:.1f} s")


if __name__ == "__main__":
    if not os.environ.get("MNEMOSYNE_APP_DIR"):
        sys.exit("MNEMOSYNE_APP_DIR is not set; it has to name a scratch folder")
    unittest.main()
