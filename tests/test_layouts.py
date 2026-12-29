"""The layouts of the family tree and of the kinship window, and the family lines, measured in Node."""
import re
import shutil
import subprocess
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent


def node_reads_typescript() -> bool:
    if not shutil.which("node"):
        return False
    version = subprocess.run(["node", "--version"], capture_output=True, text=True).stdout
    found = re.match(r"v(\d+)\.(\d+)", version)
    return bool(found) and (int(found[1]), int(found[2])) >= (22, 18)


class Layouts(unittest.TestCase):
    @unittest.skipUnless(node_reads_typescript(), "needs Node 22.18 or newer")
    def test_layouts(self):
        self.passes("layouts.mjs")

    @unittest.skipUnless(node_reads_typescript(), "needs Node 22.18 or newer")
    def test_lines(self):
        self.passes("lines.mjs")

    def passes(self, script: str):
        done = subprocess.run(["node", str(ROOT / "scripts" / "browser" / script)], capture_output=True, text=True, encoding="utf-8")
        self.assertEqual(done.returncode, 0, done.stdout[-3000:] + done.stderr[-3000:])


if __name__ == "__main__":
    unittest.main()
