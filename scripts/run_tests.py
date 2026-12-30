#!/usr/bin/env python3
"""Runs the tests side by side, all of them or those that belong to the changed files.

    python3 scripts/run_tests.py --all              every test
    python3 scripts/run_tests.py --changed          what belongs to the files changed since HEAD, untracked ones included
    python3 scripts/run_tests.py --all --part 2/4   the second of four even shares, for four machines
    python3 scripts/run_tests.py --all --list       only says what would run
    python3 scripts/run_tests.py --all --save-times measures anew what the shares are made by

A unit is a test module, or one class of a slow one. Each runs in a process and a scratch app folder of its own,
at most five at once, the slowest first. Standard library only; Linux, macOS and Windows.
"""

import argparse
import ast
import fnmatch
import functools
import json
import os
import posixpath
import re
import shutil
import signal
import subprocess
import sys
import tempfile
import threading
import time
from concurrent.futures import ThreadPoolExecutor, as_completed
from pathlib import Path, PurePosixPath

ROOT = Path(__file__).resolve().parent.parent
TIMES = ROOT / "scripts" / "test_times.json"    # unit: seconds, measured side by side
AT_ONCE = 5
UNKNOWN_SECONDS = 10    # for a unit that was never measured
LIMIT_SECONDS = 20 * 60
SPLIT = {"test_deploy", "test_hub_accounts", "test_hub_attack", "test_hub_drafts", "test_hub_family", "test_hub_living",
         "test_hub_local", "test_hub_review", "test_hub_take_home", "test_hub_upload", "test_hub_whole"}

# What the tests cannot be seen to use. A file may be in here and be seen as well: both count.
EVERYTHING = ("requirements.txt", "scripts/run_tests.py", "scripts/check.sh")
TABLE = (
    ("frontend/*", ("test_layouts", "test_share_sorting")),     # the second follows the imports of the hub's page
    ("scripts/browser/*", ("test_layouts",)),
    ("deploy/*", ("test_deploy",)),
    # Notes and guides. The one a test reads, docs/hub-access.md, is seen.
    ("*.md", ()),
    ("docs/*", ()),
    ("unattended/*", ()),
)


# ── Which tests belong to a file ──────────────────────────────────────────────

def test_modules(root=ROOT) -> list[str]:
    return sorted(p.stem for p in (root / "tests").glob("test_*.py"))


class Uses:
    """What a file of the repository uses, read from its text: imports, programs it starts, files it names.
    Rather too much than too little: a name that fits a file counts, whatever it was meant for."""

    PACKAGES = ("backend", "hub")

    def __init__(self, root: Path, files):
        self.root, self.files = root, set(files)
        self.folders = {}
        for file in self.files:
            for folder in list(PurePosixPath(file).parents)[:-1]:
                self.folders.setdefault(str(folder), set()).add(file)
        self.lists_tests = set()
        self.direct = functools.lru_cache(None)(self._direct)

    def everything(self, start: str) -> set[str]:
        """All that the file reaches, itself included."""
        seen, read, todo = set(), set(), [start]
        while todo:
            file = todo.pop()
            if file not in seen:
                seen.add(file)
                for used in self.direct(file):
                    # Only Node runs a source of the page. For Python and the shell it is text, whatever it imports itself.
                    if file.endswith((".py", ".sh")) and used.startswith("frontend/"):
                        read.add(used)
                    else:
                        todo.append(used)
        # The same goes for a test that looks through the folder of the tests.
        return seen | read | {f for file in seen for f in self.listed(file)}

    def listed(self, file: str) -> set[str]:
        return self.folders.get("tests", set()) if file in self.lists_tests else set()

    def _direct(self, file: str) -> set[str]:
        kind = posixpath.splitext(file)[1]
        if kind not in (".py", ".sh", ".mjs", ".js", ".ts", ".tsx", ".css", ".html") or not (self.root / file).is_file():
            return set()
        text = (self.root / file).read_text(encoding="utf-8", errors="replace")
        if kind == ".py":
            return self._python(file, text)
        if kind == ".sh":
            return self._words(file, re.sub(r"(?m)^\s*#.*$", "", text))
        found = set()
        for name in re.findall(r"""["'`]([^"'`\n]+)["'`]""", re.sub(r"(?m)(^|\s)//.*$", "", text)):
            for base in (posixpath.dirname(file), "", "frontend/src"):
                for end in ("", ".ts", ".tsx", "/index.ts", "/index.tsx"):
                    found |= self._file(base, name + end)
        return found

    def _python(self, file: str, text: str) -> set[str]:
        nodes, found = list(ast.walk(ast.parse(text))), set()
        docs = {id(n.value) for n in nodes if isinstance(n, ast.Expr)}
        strings = [n.value for n in nodes if isinstance(n, ast.Constant) and isinstance(n.value, str) and id(n) not in docs]
        joins = [n for n in nodes if isinstance(n, ast.BinOp) and isinstance(n.op, ast.Div)]
        skipped = {id(n.left) for n in joins}       # the inner part of a longer one
        for node in nodes:
            target = node.func if isinstance(node, ast.Call) else node.targets[0] if isinstance(node, ast.Assign) else None
            if target is not None and ast.unparse(target).startswith("sys.path"):
                skipped |= {id(n) for n in ast.walk(node)}      # where to import from; the imports say what
        for node in nodes:
            if isinstance(node, (ast.Import, ast.ImportFrom)):
                found |= self._import(file, node)
        for name in [self._joined(n) for n in joins if id(n) not in skipped] + [s for s in strings if "/" in s.strip("/")]:
            for base in ("", posixpath.dirname(file)):
                if self._place(base, name) == "tests":
                    self.lists_tests.add(file)
                else:
                    found |= self._file(base, name) | self.folders.get(self._place(base, name), set())
        for string in strings:
            # The app and the hub name scripts in what they say to people; the tests and the scripts start them.
            found |= self._words(file, string, files=file.startswith(("tests/", "scripts/")))
            for statement in re.findall(r"(?:from\s+[\w.]+\s+)?import\s+(?:\([^)]*\)|[^\n;()]+)", string):   # for `python -c`
                try:
                    for node in ast.parse(statement.strip()).body:
                        found |= self._import(file, node)
                except SyntaxError:
                    pass
        if "-m" in strings:
            for package in set(self.PACKAGES) & set(strings):
                found |= self._module("", package + ".__main__")
        return found

    @staticmethod
    def _joined(node) -> str:
        """`folder / "b" / "c" / name` is b/c: what is known, up to the first part that is not."""
        chain = []
        while isinstance(node, ast.BinOp) and isinstance(node.op, ast.Div):
            chain.insert(0, node.right)
            node = node.left
        parts = []
        for piece in [node, *chain]:
            if isinstance(piece, ast.Constant) and isinstance(piece.value, str):
                parts.append(piece.value)
            elif parts:
                break
        return "/".join(parts)

    def _import(self, file: str, node) -> set[str]:
        bases = ["", "tests", "scripts", posixpath.dirname(file)]
        if isinstance(node, ast.Import):
            names = [a.name for a in node.names]
        else:
            names = [f"{node.module or ''}.{a.name}".strip(".") for a in node.names]
            if node.level:
                bases = [str(PurePosixPath(file).parents[node.level - 1])]
        return {found for name in names for base in bases for found in self._module(base, name)}

    def _module(self, base: str, name: str) -> set[str]:
        """backend.ai.primer: the module and every package on the way to it. What is no file is a name in one."""
        found, parts = set(), name.split(".")
        for i in range(1, len(parts) + 1):
            place = "/".join(parts[:i])
            found |= self._file(base, place + ".py") | self._file(base, place + "/__init__.py")
        return found

    def _words(self, file: str, text: str, files=True) -> set[str]:
        """In a command or a script: files by their path or beside it, and modules by their dotted name."""
        found = set()
        for word in set(re.findall(r"[\w.\-/]+", text)):
            if files and "." in word:
                found |= self._file("", word.lstrip("/")) | self._file(posixpath.dirname(file), word.lstrip("/"))
            if word.split(".")[0] in self.PACKAGES and "." in word:
                found |= self._module("", word)
        for package in re.findall(r"-m\s+(\w+)", text):
            found |= self._module("", package + ".__main__")
        return found

    @staticmethod
    def _place(base: str, name: str) -> str:
        return posixpath.normpath(posixpath.join(base, name.strip("/"))) if name.strip("./") else ""

    def _file(self, base: str, name: str) -> set[str]:
        return {self._place(base, name)} & self.files


@functools.lru_cache(4)
def reaches(root: Path, files: frozenset) -> dict[str, set[str]]:
    uses = Uses(root, files)
    return {module: uses.everything(f"tests/{module}.py") for module in test_modules(root)}


def belonging(changed, root=ROOT, files=None) -> dict[str, list[str]]:
    """The test modules to run, each with the changed files that chose it."""
    files = frozenset(repository_files() if files is None else files) | set(changed)    # one that was deleted is still named
    reach = reaches(root, files)
    modules = sorted(reach)
    chosen = {}
    for file in changed:
        listed = [names for pattern, names in TABLE if fnmatch.fnmatchcase(file, pattern)]
        found = {m for m in modules if file in reach[m]} | {n for names in listed for n in names}
        helper = file.startswith("tests/") and not re.fullmatch(r"tests/test_\w+\.py", file)
        if helper or file in EVERYTHING or not (found or listed):
            found = modules
        for module in found:
            chosen.setdefault(module, []).append(file)
    return dict(sorted(chosen.items()))


def git(*args) -> set[str]:
    said = subprocess.run(["git", *args, "-z"], cwd=ROOT, capture_output=True, check=True).stdout
    return set(said.decode("utf-8", "surrogateescape").split("\0")) - {""}


def repository_files() -> set[str]:
    return git("ls-files", "--cached", "--others", "--exclude-standard")


def changed_files() -> list[str]:
    """Staged, unstaged and untracked. A renamed file counts under both names."""
    return sorted(git("diff", "--name-only", "--no-renames", "HEAD") | git("diff", "--cached", "--name-only", "--no-renames") | git("ls-files", "--others", "--exclude-standard"))


# ── Units and shares ──────────────────────────────────────────────────────────

def in_child(*args, scratch: Path, **kwargs) -> subprocess.Popen:
    app = Path(tempfile.mkdtemp(dir=scratch))
    env = {**os.environ, "MNEMOSYNE_APP_DIR": str(app)}
    return subprocess.Popen([sys.executable, str(Path(__file__).resolve()), *args], cwd=ROOT, env=env,
                            stdin=subprocess.DEVNULL, start_new_session=True, **kwargs)


def units_of(modules, scratch: Path) -> dict[str, int]:
    """Every unit of these modules and how many tests it has. Loads them, which also leaves out the base classes
    without tests; in a child, because it opens the project of the app folder."""
    if not modules:
        return {}
    with open(scratch / "loading", "w+", encoding="utf-8") as said:
        child = in_child("--count", str(scratch / "counts"), *modules, scratch=scratch, stdout=said, stderr=said)
        if child.wait():
            said.seek(0)
            sys.exit(f"The tests cannot be loaded:\n{said.read()}")
    return json.loads((scratch / "counts").read_text(encoding="utf-8"))


def count(target: str, modules):
    import unittest
    units = {}

    def add(suite, module):
        for test in suite:
            if isinstance(test, unittest.TestSuite):
                add(test, module)
            else:       # a module that cannot be loaded comes as a test that fails; it runs whole and says why
                # A class imported from another module runs here as well, as it does without this program.
                name = type(test).__name__
                split = module in SPLIT and getattr(sys.modules.get(module), name, None) is type(test)
                unit = f"{module}.{name}" if split else module
                units[unit] = units.get(unit, 0) + 1
    for module in modules:
        if module not in SPLIT:
            units[module] = 0
        add(unittest.defaultTestLoader.loadTestsFromName(module), module)
    Path(target).write_text(json.dumps(units), encoding="utf-8")


def share(units, times, part: int, of: int) -> list[str]:
    """One of the even shares, the slowest first. All shares together are all units, each once."""
    shares = [[0.0, []] for _ in range(of)]
    for unit in sorted(units, key=lambda u: (-times.get(u, UNKNOWN_SECONDS), u)):
        least = min(shares, key=lambda s: s[0])
        least[0] += times.get(unit, UNKNOWN_SECONDS)
        least[1].append(unit)
    return shares[part - 1][1]


# ── Running ───────────────────────────────────────────────────────────────────

def judge(code: int, log: str) -> tuple[bool, int, int]:
    """(passed, tests run, tests skipped). Nothing run and nothing skipped is a failure: the unit was misnamed or is empty."""
    ran = re.findall(r"^Ran (\d+) tests? in", log, re.M)
    skipped = re.findall(r"^OK \(.*?skipped=(\d+)|^FAILED \(.*?skipped=(\d+)", log, re.M)
    ran, skipped = int(ran[-1]) if ran else 0, int("".join(skipped[-1])) if skipped else 0
    return code == 0 and ran + skipped > 0, ran, skipped


def stop(child, sign):
    try:
        os.killpg(child.pid, sign) if hasattr(os, "killpg") else child.terminate()
    except (ProcessLookupError, PermissionError):
        pass


def run(units, scratch: Path) -> tuple[dict[str, float], int]:
    """Seconds of each unit, and how many failed."""
    children, lock, over = set(), threading.Lock(), threading.Event()

    def one(unit):
        log, start = scratch / f"{unit}.log", time.monotonic()
        with open(log, "wb") as said:
            with lock:
                if over.is_set():
                    return None
                child = in_child("--unit", unit, scratch=scratch, stdout=said, stderr=said)
                children.add(child)
            try:
                code, late = child.wait(LIMIT_SECONDS), ""
            except subprocess.TimeoutExpired:
                stop(child, getattr(signal, "SIGKILL", signal.SIGTERM))
                code, late = child.wait() or 1, f"\nstopped after {LIMIT_SECONDS} seconds"
            with lock:
                children.discard(child)
        text = log.read_text(encoding="utf-8", errors="replace") + late
        return *judge(code, text), time.monotonic() - start, text

    times, failed, tests, left_out = {}, [], 0, 0
    pool = ThreadPoolExecutor(AT_ONCE)
    try:
        waiting = {pool.submit(one, unit): unit for unit in units}
        for done in as_completed(waiting):
            unit = waiting[done]
            passed, ran, skipped, times[unit], text = done.result()
            tests, left_out = tests + ran, left_out + skipped
            if skipped:
                print(f"skipped {skipped} in {unit}", flush=True)
            if not passed:
                failed.append(unit)
                print(f"FAILED {unit}" + ("" if ran + skipped else ": no test ran"), flush=True)
                print("    " + "\n    ".join(text.rstrip().splitlines()[-30:]), flush=True)
    except BaseException:       # Ctrl+C: they are in sessions of their own, so it does not reach them by itself
        with lock:
            over.set()
        for child in list(children):
            stop(child, signal.SIGINT)
        end = time.monotonic() + 10
        for child in list(children):
            try:
                child.wait(max(0.1, end - time.monotonic()))
            except subprocess.TimeoutExpired:
                pass
            stop(child, getattr(signal, "SIGKILL", signal.SIGTERM))     # and the servers it left behind
        raise
    finally:
        pool.shutdown()
    print(f"{tests} tests in {len(units)} units, {left_out} skipped, {len(failed)} units failed"
          + (": " + ", ".join(sorted(failed)) if failed else ""))
    return times, len(failed)


def read_times() -> dict[str, float]:
    return json.loads(TIMES.read_text(encoding="utf-8")) if TIMES.exists() else {}


def part_of(text: str) -> tuple[int, int]:
    found = re.fullmatch(r"(\d+)/(\d+)", text)
    if not found or not 1 <= int(found[1]) <= int(found[2]):
        raise argparse.ArgumentTypeError("for example 2/4")
    return int(found[1]), int(found[2])


def main() -> int:
    # A background job of a shell has Ctrl+C switched off, and what it starts inherits that. Tests stop programs with it.
    signal.signal(signal.SIGINT, signal.default_int_handler)
    if sys.argv[1:2] in (["--unit"], ["--count"]):
        sys.path[0:1] = [str(ROOT / "tests"), str(ROOT)]       # as `python -m unittest discover -s tests` has it
        if sys.argv[1] == "--count":
            count(sys.argv[2], sys.argv[3:])
            return 0
        import unittest
        unittest.main(module=None, argv=["unittest", sys.argv[2]])

    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    what = parser.add_mutually_exclusive_group(required=True)
    what.add_argument("--all", action="store_true")
    what.add_argument("--changed", action="store_true")
    parser.add_argument("--part", type=part_of, default=(1, 1), metavar="2/4")
    parser.add_argument("--list", action="store_true")
    parser.add_argument("--save-times", action="store_true")
    asked = parser.parse_args()

    if asked.all:
        modules = test_modules()
    else:
        files = changed_files()
        modules = list(belonging(files))
        print(f"{len(files)} changed files: {len(modules)} of {len(test_modules())} test modules belong to them")
    scratch, times = Path(tempfile.mkdtemp(prefix="mnemosyne-tests-")), read_times()
    try:
        counts = units_of(modules, scratch)
        units = share(counts, times, *asked.part)
        if asked.list:
            for unit in units:
                print(f"{times.get(unit, UNKNOWN_SECONDS):5.0f} s {counts[unit]:4}  {unit}")
            print(f"{sum(counts[u] for u in units)} tests in {len(units)} units")
            return 0
        if not units:
            return 0
        start = time.monotonic()
        took, failed = run(units, scratch)
        print(f"{time.monotonic() - start:.0f} seconds")
        if asked.save_times and not failed:
            known = {**times, **took} if asked.part != (1, 1) or asked.changed else took
            TIMES.write_text(json.dumps({u: round(s, 1) for u, s in sorted(known.items())}, indent=1) + "\n", encoding="utf-8")
        return 1 if failed else 0
    except KeyboardInterrupt:
        print("stopped")
        return 130
    finally:
        shutil.rmtree(scratch, ignore_errors=True)


if __name__ == "__main__":
    sys.exit(main())
