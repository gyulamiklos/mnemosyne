"""The list of occupations on the hub's phone page, when the same list has changed elsewhere meanwhile:
nothing is lost, and nobody gets another main occupation, which is the first of the list, unasked."""

import json
import subprocess
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(Path(__file__).resolve().parent))

from test_layouts import node_reads_typescript

MODULE = ROOT / "frontend" / "src" / "positionDrafts.ts"
# `edit` says what is done to the draft: [index, entry] writes over one, [index, null] takes one off, [null, entry] adds one.
RUN = """
const { beginPositions, rebasePositions, saidPositions, blankPosition } = await import(process.argv[1])
const { before, edit, now } = JSON.parse(process.argv[2])
const work = beginPositions(before)
let draft = work.draft.map((p, i) => { const e = edit.find(([at]) => at === i); return !e ? p : e[1] && { ...p, ...e[1] } }).filter(Boolean)
draft = [...draft, ...edit.filter(([at]) => at === null).map(([, e]) => ({ ...blankPosition(), ...e }))]
const next = rebasePositions({ base: work.base, draft }, now)
console.log(JSON.stringify([saidPositions(next.draft), saidPositions(next.base)]))
"""
BAKER, MILLER, SMITH = {"what": "baker"}, {"what": "miller"}, {"what": "smith"}
BAKER_AT, MILLER_AT = {**BAKER, "place": "Exampleville"}, {**MILLER, "place": "Newtown"}


@unittest.skipUnless(node_reads_typescript(), "needs Node 22.18 or newer")
class Rebase(unittest.TestCase):
    def rebased(self, before, edit, now):
        done = subprocess.run(["node", "--input-type=module", "-e", RUN,
                               MODULE.as_uri(), json.dumps({"before": before, "edit": edit, "now": now})], capture_output=True, text=True, encoding="utf-8")
        self.assertEqual(done.returncode, 0, done.stderr)
        draft, base = json.loads(done.stdout)
        self.assertEqual(base, now)
        return draft

    def test_the_first_one_completed_elsewhere_stays_first(self):
        self.assertEqual(self.rebased([BAKER, MILLER], [[1, MILLER_AT]], [BAKER_AT, MILLER]), [BAKER_AT, MILLER_AT])

    def test_an_untouched_list_is_what_the_tree_says(self):
        for now in ([BAKER_AT, MILLER], [MILLER, BAKER], [SMITH, BAKER, MILLER], [MILLER], []):
            with self.subTest(now=now):
                self.assertEqual(self.rebased([BAKER, MILLER], [], now), now)

    def test_an_order_changed_elsewhere_stays(self):
        self.assertEqual(self.rebased([BAKER, MILLER], [[1, MILLER_AT]], [MILLER, BAKER]), [MILLER_AT, BAKER])

    def test_what_is_new_here_comes_last_and_what_was_taken_off_stays_off(self):
        self.assertEqual(self.rebased([BAKER, MILLER], [[1, None], [None, SMITH]], [BAKER_AT, MILLER]), [BAKER_AT, SMITH])

    def test_one_changed_here_and_there_is_kept_twice_in_its_place(self):
        self.assertEqual(self.rebased([BAKER, MILLER], [[0, {"date_from": "1931"}]], [BAKER_AT, MILLER]),
                         [{**BAKER, "date_from": "1931"}, BAKER_AT, MILLER])

    def test_the_same_one_added_on_both_sides_is_there_once(self):
        self.assertEqual(self.rebased([BAKER], [[None, SMITH]], [BAKER, SMITH]), [BAKER, SMITH])

    def test_two_alike_stay_two(self):
        self.assertEqual(self.rebased([BAKER, BAKER], [], [BAKER, BAKER, SMITH]), [BAKER, BAKER, SMITH])


if __name__ == "__main__":
    unittest.main()
