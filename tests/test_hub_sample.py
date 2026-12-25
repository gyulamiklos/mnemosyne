"""scripts/hub_sample.py waits for a hub that is slow to answer. The first start after an installation is:
`scripts/hub-local.sh --demo` died of it."""

import os
import subprocess
import sys
import tempfile
import time
import unittest
import urllib.request
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "scripts"))

import hub_sample

# Takes the first connection and says nothing on it, for as long as the one who asks has patience.
SLOW = """
import os, socket
with socket.create_server(("127.0.0.1", int(os.environ["HUB_PORT"]))) as server:
    first, _ = server.accept()
    while True:
        asked, _ = server.accept()
        with asked:
            asked.recv(4096)
            asked.sendall(b"HTTP/1.1 200 OK\\r\\nContent-Length: 2\\r\\nConnection: close\\r\\n\\r\\nok")
"""


class Waiting(unittest.TestCase):
    def start(self, code: str):
        """`start`, with a stand-in for the hub that runs this code."""
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        popen = subprocess.Popen

        def stand_in(_, **more):
            self.server = popen([sys.executable, "-c", code], **more)
            self.addCleanup(self.server.wait, 10)
            self.addCleanup(self.server.kill)
            return self.server
        with mock.patch.object(hub_sample.subprocess, "Popen", stand_in):
            return hub_sample.start(Path(folder.name) / "data")

    def test_a_slow_first_answer(self):
        hub, address = self.start(SLOW)
        self.assertIsNone(hub.poll())
        with urllib.request.urlopen(address + "/healthz", timeout=10) as answer:
            self.assertEqual(answer.read(), b"ok")

    def test_a_hub_that_stops_is_not_waited_for(self):
        began = time.monotonic()
        with self.assertRaises(SystemExit):
            self.start("raise SystemExit(1)")
        self.assertLess(time.monotonic() - began, 30)

    def test_one_that_never_answers_is_given_up(self):
        with subprocess.Popen([sys.executable, "-c", SLOW.split("    while")[0] + "    first.recv(1); first.recv(1 << 20); import time; time.sleep(60)"],
                              env={**os.environ, "HUB_PORT": str(self.free_port())}) as server:
            self.addCleanup(server.kill)
            self.assertFalse(hub_sample.wait_for(f"http://127.0.0.1:{self.port}/healthz", server, 3))
            server.kill()

    def free_port(self) -> int:
        import socket
        with socket.socket() as s:
            s.bind(("127.0.0.1", 0))
            self.port = s.getsockname()[1]
        return self.port


if __name__ == "__main__":
    unittest.main()
