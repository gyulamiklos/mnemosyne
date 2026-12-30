"""scripts/run_tests.py: which tests belong to a changed file, and that nothing is left out or counted as passed unseen."""

import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "scripts"))

import run_tests

HUB_SLOW = {"test_hub_attack", "test_hub_drafts", "test_hub_family", "test_hub_review", "test_hub_take_home",
            "test_hub_upload", "test_hub_whole", "test_hub_local", "test_deploy"}


NEW = "never_seen"      # put together from parts below: a name written out in full would make this file one that uses it


class OfThisRepository(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.files, cls.every = run_tests.repository_files(), set(run_tests.test_modules())

    def chosen(self, *changed) -> set:
        return set(run_tests.belonging(changed, files=self.files))

    def test_a_source_of_the_page_leaves_the_slow_ones_of_the_hub(self):
        chosen = self.chosen("frontend/src/treePeople.ts")
        self.assertIn("test_layouts", chosen)
        self.assertEqual(chosen & HUB_SLOW, set())

    def test_a_module_of_the_hub(self):
        self.assertLessEqual({"test_hub_accounts", "test_hub_attack", "test_hub_family"}, self.chosen("hub/accounts.py"))

    def test_what_a_test_starts_reads_or_reaches_through_others(self):
        for file, module in (("hub/__main__.py", "test_hub"),                   # python -m hub
                             ("hub/static/hub.css", "test_hub"),                # a folder the hub serves
                             ("backend/main.py", "test_backend"),               # uvicorn backend.main:app
                             ("backend/doc_preview.py", "test_doc_preview"),    # imported in `python -c`
                             ("scripts/hub_sample.py", "test_hub_local"),       # hub-local.sh starts it
                             ("scripts/browser/lines.mjs", "test_layouts"),
                             ("deploy/common.sh", "test_deploy"),
                             ("hub/sealed.py", "test_deploy"),
                             ("docs/hub-access.md", "test_rehearsal"),
                             ("frontend/src/hub/api.ts", "test_hub_live"),
                             ("frontend/src/components/PhotoViewer.tsx", "test_share_sorting"),
                             ("tests/test_hub_review.py", "test_hub_family"),
                             ("tests/test_share_decide.py", "test_rehearsal")):
            with self.subTest(file=file):
                self.assertIn(module, self.chosen(file))

    def test_notes_need_no_test_and_do_not_hide_what_does(self):
        self.assertEqual(self.chosen(f"{NEW}.md", f"docs/{NEW}.webp", f"unattended/{NEW}.png"), set())
        self.assertIn("test_layouts", self.chosen(f"{NEW}.md", "frontend/src/treePeople.ts"))

    def test_unclaimed_files_and_helpers_mean_all(self):
        for file in (f"some/{NEW}.py", "requirements.txt", "tests/sample_family.py", "tests/other_family.py",
                     "tests/load_gathering.py", f"tests/{NEW}.py", "scripts/run_tests.py"):
            with self.subTest(file=file):
                self.assertEqual(self.chosen(file), self.every)


class Reading(unittest.TestCase):
    """The ways one file names another, in an invented repository."""

    def chosen(self, changed: str, test: str, **used) -> list:
        """`used`: the text of hub/<name>.py."""
        files = {"tests/test_one.py": test, "tests/test_two.py": "import json\n", "deep/one.txt": "", "deep/other.txt": "",
                 "hub/a.py": "", "hub/b.py": "", "hub/look.css": "", **{f"hub/{name}.py": text for name, text in used.items()}}
        with tempfile.TemporaryDirectory() as folder:
            for name, text in files.items():
                place = Path(folder) / name
                place.parent.mkdir(parents=True, exist_ok=True)
                place.write_text(text, encoding="utf-8")
            return list(run_tests.belonging([changed], Path(folder), files))

    def test_imports(self):
        for line in ("import hub.a", "from hub import a", "from hub.a import thing",
                     "def f():\n    from hub import (\n        b, a)",
                     "X = 'import sys; from hub import b, a; print(1)'", "X = ['-m', 'uvicorn', 'hub.a:app']"):
            with self.subTest(line=line):
                self.assertEqual(self.chosen("hub/a.py", line), ["test_one"])

    def test_a_relative_import_on_the_way(self):
        self.assertEqual(self.chosen("hub/c.py", "import hub.a", a="from .b import x", b="from . import c", c=""), ["test_one"])

    def test_files_by_path(self):
        for line in ("X = ROOT / 'hub' / 'look.css'", "X = 'hub/look.css'", "X = ROOT / 'hub' / name", "X = (ROOT / 'hub').glob('*')"):
            with self.subTest(line=line):
                self.assertEqual(self.chosen("hub/look.css", line), ["test_one"])

    def test_a_file_in_a_folder_does_not_stand_for_the_folder(self):
        line = "X = ROOT / 'deep' / 'one.txt'"
        self.assertEqual(self.chosen("deep/one.txt", line), ["test_one"])
        self.assertEqual(self.chosen("deep/other.txt", line), ["test_one", "test_two"], "nobody claims it, so it means all")

    def test_a_deleted_module_still_chooses_who_used_it(self):
        self.assertEqual(self.chosen("hub/gone.py", "import hub.a", a="from hub import gone"), ["test_one"])


class SharesAndResults(unittest.TestCase):
    def test_the_shares_together_are_everything_once_and_even(self):
        times = {f"test_{i}": i * 7 % 40 + 1 for i in range(50)}
        units = [*times, "test_never_measured"]
        shares = [run_tests.share(units, times, part, 4) for part in range(1, 5)]
        self.assertEqual(sorted(u for s in shares for u in s), sorted(units))
        sums = [sum(times.get(u, run_tests.UNKNOWN_SECONDS) for u in s) for s in shares]
        self.assertLessEqual(max(sums) - min(sums), max(times.values()))
        self.assertEqual(times[run_tests.share(units, times, 1, 1)[0]], max(times.values()), "the slowest first")

    def test_a_unit_that_ran_nothing_has_failed(self):
        self.assertEqual(run_tests.judge(0, "Ran 3 tests in 0.1s\n\nOK (skipped=1)\n"), (True, 3, 1))
        self.assertEqual(run_tests.judge(0, "Ran 0 tests in 0.0s\n\nOK (skipped=1)\n"), (True, 0, 1))
        self.assertEqual(run_tests.judge(1, "Ran 3 tests in 0.1s\n\nFAILED (failures=1, skipped=2)\n"), (False, 3, 2))
        self.assertFalse(run_tests.judge(0, "Ran 0 tests in 0.0s\n\nOK\n")[0])
        self.assertFalse(run_tests.judge(0, "")[0])

    def test_a_split_module_keeps_every_test(self):
        """Also those of the classes it takes over from another module, which run in it without this program too."""
        with tempfile.TemporaryDirectory() as folder:
            units = run_tests.units_of(["test_hub_take_home", "test_hub_whole", "test_share_decide"], Path(folder))
            loaded = run_tests.units_of(["test_share_decide"], Path(folder))
        self.assertGreater(len([u for u in units if u.startswith("test_hub_take_home.")]), 5)
        self.assertNotIn("test_hub_take_home", units)
        self.assertNotIn("test_hub_take_home.Between", units, "it has no test")
        self.assertTrue(all(units.values()))
        self.assertEqual(units["test_share_decide"], loaded["test_share_decide"])


if __name__ == "__main__":
    unittest.main()
