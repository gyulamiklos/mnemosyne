"""The scripts in deploy/, run for real, with a folder as the backup's target.

Three programs are stand-ins, because a test may not touch the system or the network:
`systemctl` starts and stops a real hub process, `python3 -m venv` makes a folder that uses
this Python, and its `pip` does nothing. setup.sh is only checked for syntax.
"""

import json
import os
import re
import shutil
import signal
import sqlite3
import subprocess
import sys
import tempfile
import time
import unittest
import urllib.parse
import urllib.request
from datetime import datetime, timedelta, timezone
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
sys.path.insert(0, str(Path(__file__).resolve().parent))

import sample_family as sample
from test_hub import ROOT, Hub, admin, stand_in_page
from test_hub_package import PackageCase
from hub import backup, sealed

SYSTEMCTL = """#!/bin/bash
exec 9>&-
echo "$1" >> "$STUB/calls"
case $1 in
  stop) [ -f "$STUB/pid" ] || exit 0
        pid=$(cat "$STUB/pid"); kill "$pid" 2>/dev/null
        while kill -0 "$pid" 2>/dev/null; do sleep 0.05; done; rm "$STUB/pid" ;;
  start) cd "$HUB_APP/current" || exit 1
        set -a; . "$HUB_ETC/hub.env"; set +a
        nohup venv/bin/python -m hub >> "$STUB/log" 2>&1 < /dev/null &
        echo $! > "$STUB/pid" ;;
esac
"""
PYTHON3 = """#!/bin/bash
mkdir -p "$3/bin"
printf '#!/bin/bash\\n[ "$1 $2" = "-m pip" ] && { echo "$*" >> "$STUB/pip"; exit 0; }\\nexec "%s" "$@"\\n' "$REAL_PYTHON" > "$3/bin/python"
chmod +x "$3/bin/python"
"""


class Server:
    """What setup.sh would have made, in a folder."""

    def __init__(self, root: Path, target: Path):
        self.root, self.target = root, target
        self.state, self.data = root / "state", root / "state" / "data"
        for folder in ("app/releases", "state/data", "state/staging", "etc", "stub/bin"):
            (root / folder).mkdir(parents=True)
        self.hub = Hub(self.data, {})
        (root / "etc" / "hub.env").write_text(f"HUB_DATA_DIR={self.data}\nHUB_PORT={self.hub.port}\n")
        (root / "etc" / "backup.conf").write_text(f'BACKUP_TARGET="{target}"\n')
        for name, text in (("systemctl", SYSTEMCTL), ("python3", PYTHON3)):
            (root / "stub" / "bin" / name).write_text(text)
            (root / "stub" / "bin" / name).chmod(0o755)
        self.env = {**os.environ, "HUB_APP": str(root / "app"), "HUB_STATE": str(self.state),
                    "HUB_ETC": str(root / "etc"), "STUB": str(root / "stub"), "REAL_PYTHON": sys.executable,
                    "PATH": f"{root / 'stub' / 'bin'}:{os.environ['PATH']}"}
        self.env.pop("HUB_DEV_INSECURE", None)

    def run(self, script: Path, *args, **env) -> subprocess.CompletedProcess:
        return subprocess.run(["bash", str(script), *args], env={**self.env, **env}, text=True,
                              capture_output=True, timeout=120)

    def calls(self) -> list[str]:
        path = self.root / "stub" / "calls"
        return path.read_text().split() if path.exists() else []

    def current(self) -> Path:
        return (self.root / "app" / "current").resolve()

    def stop(self):
        pid = self.root / "stub" / "pid"
        if pid.exists():
            try:
                os.kill(int(pid.read_text()), signal.SIGTERM)
            except ProcessLookupError:
                pass


def new_version(folder: Path, change=None) -> Path:
    """An unpacked archive, as deploy/pack.sh makes it. The page is a stand-in, because
    check.sh builds the real one while the tests run."""
    shutil.copytree(ROOT / "hub", folder / "hub", ignore=shutil.ignore_patterns("dist", "__pycache__"))
    shutil.copytree(ROOT / "backend", folder / "backend", ignore=shutil.ignore_patterns("__pycache__"))
    shutil.copytree(ROOT / "deploy", folder / "deploy")
    shutil.copy(ROOT / "requirements-hub.lock", folder)
    stand_in_page(folder / "hub" / "dist")
    if change:
        change(folder / "hub")
    return folder / "deploy"


def append(name: str, text: str):
    def change(hub: Path) -> None:
        with open(hub / name, "a", encoding="utf-8") as file:
            file.write(text)
    return change


class DeployCase(PackageCase):
    """A server whose hub holds a published family and a guest's photo."""

    def setUp(self):
        self.box = Path(tempfile.mkdtemp())
        self.addCleanup(shutil.rmtree, self.box, True)
        self.target = self.box / "storage" / "hub"
        self.target.parent.mkdir()
        self.server = self.new_server("one")
        self.install(self.server, "v1")
        self.fill(self.server)

    def new_server(self, name) -> Server:
        server = Server(self.box / name, self.target)
        shutil.copy(self.keys() / "public.asc", server.root / "etc" / "backup-public.asc")
        self.addCleanup(server.stop)
        return server

    def keys(self) -> Path:
        folder = self.box / "keys"
        if not folder.exists():
            self.done(subprocess.run(["bash", str(ROOT / "deploy" / "backup-key.sh"), str(folder)],
                                     capture_output=True, text=True, timeout=60))
        return folder

    def restore(self, server, name="latest", secret=None, **env):
        """As `ssh server restore.sh latest < secret.asc` does it."""
        with open(secret or self.keys() / "secret.asc") as key:
            return subprocess.run(["bash", str(server.current() / "deploy" / "restore.sh"), name], stdin=key,
                                  env={**server.env, **env}, text=True, capture_output=True, timeout=120)

    def install(self, server, name, change=None, **env):
        return self.done(server.run(new_version(self.box / f"{server.root.name}-{name}", change) / "update.sh", **env))

    def done(self, result):
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        return result

    def fill(self, server):
        out = admin(server.data, "create", "Oak branch").stdout.split()
        self.branch, self.key = out[out.index("Branch:") + 1], out[out.index("key:") + 1]
        built = self.build(f"{self.box.name}.zip", self.branch)
        self.hub = server.hub
        self.publish(built.path)
        self.cookie = self.enter(self.member())
        self.photo = (self.cache_photo()).read_bytes()
        guest = self.enter(self.event())
        request = urllib.request.Request(
            f"http://127.0.0.1:{server.hub.port}/api/event/photos", self.photo,
            {"Cookie": guest, "Origin": server.hub.origin,
             "X-Contribution": urllib.parse.quote(json.dumps({"author": "Test Guest"}))})
        with urllib.request.urlopen(request, timeout=10) as answer:
            self.assertEqual(answer.status, 201)

    def cache_photo(self) -> Path:
        path = self.box / "guest.jpg"
        sample._jpeg(path, 77)
        return path

    def clara(self) -> dict:
        found = self.get("/people?q=clara").json()
        return self.get(f"/people/{found[0]['id']}").json()

    def backups(self) -> list[str]:
        return sorted(p.name for p in self.target.iterdir() if p.name != "objects")

    def objects(self) -> set[str]:
        return {p.name for p in (self.target / "objects").iterdir()}


class Backup(DeployCase):
    def script(self, name) -> Path:
        return self.server.current() / "deploy" / name

    def test_a_restored_hub_serves_the_same_person(self):
        clara = self.clara()
        self.assertEqual(clara["life"]["birth_year"], 1910)
        photo = self.get(f"/photos?person={clara['id']}").json()["items"][0]["id"]
        picture = self.raw(f"/photos/{photo}/image")[1]
        self.done(self.server.run(self.script("backup.sh")))
        self.assertEqual(list((self.server.state / "staging").iterdir()), [])

        other = self.new_server("two")      # a new machine, with an empty hub
        self.install(other, "v1")
        self.assertEqual(other.hub("/api/member/branches", cookie=self.cookie).status, 401)
        restored = self.done(self.restore(other))
        self.assertIn("BACK", restored.stdout)
        self.server.stop()

        self.hub = other.hub
        self.assertEqual(self.clara(), clara)
        self.assertEqual(self.raw(f"/photos/{photo}/image")[1], picture)
        waiting = self.hub("/api/publisher/submissions", key=self.key).json()["items"]
        self.assertEqual(len(waiting), 1)
        request = urllib.request.Request(
            f"http://127.0.0.1:{self.hub.port}/api/publisher/submissions/{waiting[0]['id']}/file",
            headers={"Authorization": f"Bearer {self.key}"})
        with urllib.request.urlopen(request, timeout=10) as answer:
            self.assertEqual(answer.read(), self.photo)
        self.assertEqual(len(list(other.state.glob("data.before-*"))), 1)

    def test_fourteen_days_are_kept_and_unchanged_files_take_no_space(self):
        def day(ago):
            return f"{datetime.now(timezone.utc) - timedelta(days=ago):%Y-%m-%d}_010000"
        for ago, complete in ((40, True), (14, True), (13, True), (20, False), (2, False)):
            (self.target / day(ago)).mkdir(parents=True)
            (self.target / day(ago) / "hub.db").write_text("old")
            if complete:
                (self.target / day(ago) / "COMPLETE").write_text(f"{'a' * 64 if ago > 13 else 'b' * 64}\n")
        (self.target / "something-else").mkdir()
        (self.target / "objects").mkdir()
        old_only, still = "a" * 64 + ".gpg", "b" * 64 + ".gpg"
        for name in (old_only, still):
            (self.target / "objects" / name).write_text("old")
        self.done(self.server.run(self.script("backup.sh")))
        first = self.backups()[-2]
        self.assertEqual(self.backups(), [day(13), day(2), first, "something-else"])
        sent = {p.name: p.stat().st_mtime_ns for p in (self.target / "objects").iterdir()}
        self.assertNotIn(old_only, sent, "only a backup that is gone needed it")
        self.assertIn(still, sent)

        time.sleep(1.1)     # the name is the time in seconds
        self.done(self.server.run(self.script("backup.sh")))
        second = self.backups()[-2]
        self.assertNotEqual(first, second)
        named = [set((self.target / name / "COMPLETE").read_text().split()) for name in (first, second)]
        self.assertGreater(len(named[0] & named[1]), 3)
        for name in named[0]:
            self.assertEqual((self.target / "objects" / f"{name}.gpg").stat().st_mtime_ns, sent[f"{name}.gpg"], "sent once")

        listed = self.done(self.server.run(self.script("restore.sh"))).stdout.splitlines()
        self.assertEqual(listed[:-1], [day(13), first, second], "the unfinished one is not offered")

    def test_without_a_target_the_night_is_no_failure_but_a_backup_by_hand_is(self):
        conf = self.server.root / "etc" / "backup.conf"
        conf.write_text('BACKUP_TARGET=""\n')
        self.assertIn("No backup is set up", self.done(self.server.run(self.script("backup.sh"), "nightly")).stdout)
        by_hand = self.server.run(self.script("backup.sh"))
        self.assertNotEqual(by_hand.returncode, 0)
        self.assertIn("BACKUP_TARGET is empty", by_hand.stderr)
        self.assertFalse(self.target.exists())
        conf.write_text(f'BACKUP_TARGET="{self.target}"\n')
        self.done(self.server.run(self.script("backup.sh"), "nightly"))
        self.assertEqual(len(self.backups()), 1)
        conf.unlink()
        self.assertNotEqual(self.server.run(self.script("backup.sh"), "nightly").returncode, 0)

    def test_a_failed_backup_deletes_nothing(self):
        old = self.target / "2020-01-01_010000"
        old.mkdir(parents=True)
        (old / "COMPLETE").touch()
        next((self.server.data / "packages").glob("*/*/images/*.jpg")).unlink()
        self.assertNotEqual(self.server.run(self.script("backup.sh")).returncode, 0)
        self.assertEqual(self.backups(), [old.name])

    def test_what_leaves_the_server_cannot_be_read_there(self):
        self.done(self.server.run(self.script("backup.sh")))
        for path in (p for p in self.target.rglob("*") if p.is_file() and p.name != "COMPLETE"):
            content = path.read_bytes()
            for known in (b"Clara", b"SQLite format", self.photo[:64], b"hub.db"):
                self.assertNotIn(known, content, path)
        hashes = {backup._sha256(p) for p in self.server.data.rglob("*") if p.is_file()}
        self.assertFalse(hashes & {name[:64] for name in self.objects()}, "a name would tell who has a photo that it is here")
        self.assertEqual(list(self.server.root.rglob("*secret*")), [])

    def test_no_backup_without_the_key_and_no_restore_with_another(self):
        self.done(self.server.run(self.script("backup.sh")))
        other = self.box / "other-keys"
        self.done(subprocess.run(["bash", str(ROOT / "deploy" / "backup-key.sh"), str(other)], capture_output=True, text=True))
        calls, left = self.server.calls(), set(Path("/dev/shm").iterdir())
        for secret in (other / "secret.asc", other / "public.asc", self.box / "one" / "etc" / "hub.env"):
            result = self.restore(self.server, secret=secret)
            self.assertNotEqual(result.returncode, 0, secret)
            self.assertIn("nothing was changed", result.stderr)
        self.done(self.restore(self.server))
        self.assertEqual(self.server.calls()[:len(calls)], calls)
        self.assertEqual(set(Path("/dev/shm").iterdir()) - left, set(), "the secret key is gone from the memory")
        public, before = self.server.root / "etc" / "backup-public.asc", self.backups()
        shutil.copy(self.keys() / "secret.asc", public)
        result = self.server.run(self.script("backup.sh"))
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("never be on the server", result.stderr)
        public.unlink()
        result = self.server.run(self.script("backup.sh"))
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("backup-key.sh", result.stderr)
        self.assertEqual(self.backups(), before)

    def test_a_damaged_backup_is_not_restored(self):
        self.done(self.server.run(self.script("backup.sh")))
        folder = self.box / "snapshot"
        backup.snapshot(self.server.data, folder)
        self.assertEqual(backup.problems(folder), [])
        for pattern in ("packages/*/*/images/*.jpg", "submissions/*/*.jpg"):
            path = next(folder.glob(pattern))
            whole = path.read_bytes()
            path.unlink()               # a hard link to the hub's own file
            path.write_bytes(whole[:-1] + b"x")
            self.assertEqual(len(backup.problems(folder)), 1, pattern)
            path.write_bytes(whole)
        before, sealed = self.server.calls(), max((self.target / "objects").iterdir(), key=lambda p: p.stat().st_size)
        whole = sealed.read_bytes()
        mark = self.target / self.backups()[0] / "COMPLETE"
        listed = mark.read_text()
        for damage in (lambda: mark.write_text("../../outside\n"), lambda: (mark.write_text(listed), sealed.write_bytes(whole[:-1] + b"x")),
                       sealed.unlink):
            damage()
            result = self.restore(self.server)
            self.assertNotEqual(result.returncode, 0)
            self.assertIn("damaged", result.stderr)
            self.assertEqual(self.server.calls(), before, "the hub was not stopped")
            self.assertEqual(list((self.server.state / "staging").iterdir()), [])

    def test_the_data_comes_back_if_the_restored_hub_does_not_answer(self):
        self.done(self.server.run(self.script("backup.sh")))
        later = self.enter(self.member("Later Member"))
        # Answers only with the present data, which has a member the backup does not have.
        with open(self.server.current() / "hub" / "__main__.py", "r+") as file:
            text = file.read().replace("    uvicorn.run(", """    import sqlite3
    if sqlite3.connect(settings.data_dir / "hub.db").execute("SELECT COUNT(*) FROM members").fetchone()[0] < 2:
        sys.exit("refused")
    uvicorn.run(""")
            file.seek(0)
            file.write(text)
        result = self.restore(self.server, HEALTH_SECONDS="8")
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("answers again", result.stdout)
        self.assertEqual(self.hub("/api/member/branches", cookie=later).status, 200)
        self.assertEqual(list(self.server.state.glob("data.before-*")), [])


class Update(DeployCase):
    def schema(self) -> int:
        conn = sqlite3.connect(self.server.data / "hub.db")
        try:
            return conn.execute("PRAGMA user_version").fetchone()[0]
        finally:
            conn.close()

    def update(self, name, change=None, **env):
        return self.server.run(new_version(self.box / name, change) / "update.sh", **env)

    def test_a_new_version_replaces_the_old_one(self):
        old, clara = self.server.current(), self.clara()
        self.done(self.update("v2", append("static/hub.css", "/* v2 */")))
        self.assertNotEqual(self.server.current(), old)
        self.assertIn("v2", (self.server.current() / "hub" / "static" / "hub.css").read_text())
        self.assertEqual(self.clara(), clara)
        time.sleep(1.1)
        self.done(self.update("v3"))
        self.assertEqual(len(list((self.server.root / "app" / "releases").iterdir())), 2, "one to go back to")

    def test_a_version_that_does_not_load_changes_nothing(self):
        old, calls = self.server.current(), self.server.calls()
        self.assertNotEqual(self.update("v2", append("app.py", "\nimport no_such_module\n")).returncode, 0)
        self.assertEqual((self.server.current(), self.server.calls()), (old, calls))
        self.assertEqual(list((self.server.root / "app" / "releases").iterdir()), [old])

    def test_a_version_that_does_not_answer_goes_back(self):
        old, clara, schema = self.server.current(), self.clara(), self.schema()

        def broken(hub: Path) -> None:      # raises the schema, then fails its health check
            append("database.py", '\nMIGRATIONS.append("CREATE TABLE later (id TEXT)")\n')(hub)
            text = (hub / "app.py").read_text()
            (hub / "app.py").write_text(text.replace("SELECT 1 FROM branches", "SELECT 1 FROM nowhere"))

        result = self.update("v2", broken, HEALTH_SECONDS="8")
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("The version before answers again", result.stdout)
        self.assertEqual((self.server.current(), self.schema()), (old, schema))
        self.assertEqual(self.clara(), clara)

    def test_an_interrupted_update_starts_the_hub_again(self):
        clara, old = self.clara(), self.server.current()
        script, copying = old / "hub" / "backup.py", self.box / "copying"
        script.write_text(script.read_text().replace("    live.copy_sqlite(source, dest)\n", f"""    Path({str(copying)!r}).touch()
    __import__("time").sleep(60)
""", 1))
        for name, number in (("v2", signal.SIGINT), ("v3", signal.SIGHUP), ("v4", signal.SIGTERM)):
            with self.subTest(name):
                # In a group of its own, which a terminal would stop as a whole.
                update = subprocess.Popen(["bash", str(new_version(self.box / name) / "update.sh")], env=self.server.env,
                                          stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, start_new_session=True)
                end = time.monotonic() + 60
                while not copying.exists() and time.monotonic() < end:
                    time.sleep(0.05)
                self.assertTrue(copying.exists())
                os.killpg(update.pid, number)
                said = update.communicate(timeout=60)[0]
                self.assertNotEqual(update.returncode, 0, said)
                self.assertIn("The version before answers again", said)
                self.assertEqual(list((self.server.root / "app" / "releases").iterdir()), [old], "the running one is still there")
                self.assertEqual(self.server.current(), old)
                self.assertEqual(self.clara(), clara)
                self.assertEqual(list((self.server.state / "staging").iterdir()), [])
                copying.unlink()

    def test_only_the_tested_packages_are_installed(self):
        said = (self.server.root / "stub" / "pip").read_text()
        self.assertIn("--require-hashes -r", said)
        self.assertIn("requirements-hub.lock", said)
        self.assertEqual((self.server.current() / "venv" / "requirements-hub.lock").read_bytes(),
                         (ROOT / "requirements-hub.lock").read_bytes())

    def test_a_copy_that_fails_never_takes_the_place_of_the_data(self):
        clara, schema, old = self.clara(), self.schema(), self.server.current()
        script = old / "hub" / "backup.py"
        text = script.read_text()
        script.write_text(text.replace("    live.copy_sqlite(source, dest)\n", """    with open(dest, "wb") as file:
        file.write(source.read_bytes()[:50])
    raise OSError("no space left")
""", 1))
        self.assertNotEqual(script.read_text(), text)
        result = self.update("v2")
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("The version before answers again", result.stdout)
        self.assertEqual((self.server.current(), self.schema()), (old, schema))
        self.assertEqual(self.clara(), clara)
        self.assertEqual(list((self.server.state / "staging").iterdir()), [])


class Sealed(unittest.TestCase):
    def test_a_manifest_names_no_place_outside(self):
        for name in ("../x", "/etc/x", "a/../../x", "", "."):
            with self.assertRaises(sealed.Unreadable):
                sealed._place(Path("/data"), name)
        self.assertEqual(sealed._place(Path("/data"), "a/b.jpg"), Path("/data/a/b.jpg"))


class Packages(unittest.TestCase):
    def test_every_package_has_one_version_and_hashes(self):
        first, *lines = (ROOT / "requirements-hub.lock").read_text().splitlines()
        self.assertRegex(first, r"^# Renewed \d{4}-\d\d-\d\d$")
        entries = [e.strip() for e in re.sub(r"\\\n", "", "\n".join(lines)).splitlines() if e.strip() and e[0] != "#"]
        for entry in entries:
            self.assertRegex(entry, r"^[a-z0-9-]+==\S+( ;.*?)?(\s+--hash=sha256:[0-9a-f]{64})+$")
        locked = {entry.split("==")[0] for entry in entries}
        wanted = {name.strip().lower() for name in (ROOT / "requirements-hub.txt").read_text().split()}
        self.assertEqual(wanted - locked, set(), "run deploy/renew-packages.sh")


@unittest.skipUnless(shutil.which("cryptsetup"), "cryptsetup is not installed")
class DiskHeader(unittest.TestCase):
    """On a small file. Reading and changing a header needs no root, opening the disk does."""

    def test_the_copy_opens_a_disk_whose_header_is_damaged(self):
        with tempfile.TemporaryDirectory() as folder:
            image, header = Path(folder) / "disk", Path(folder) / "header"
            with open(image, "wb") as file:
                file.truncate(32 * 2**20)

            def cryptsetup(*args, said: str) -> int:
                return subprocess.run(["cryptsetup", *args], input=said, text=True, capture_output=True, timeout=60).returncode

            def opens(said: str) -> bool:
                return cryptsetup("open", "--test-passphrase", "--key-file", "-", str(image), said=said) == 0

            def disk(command: str, said="") -> subprocess.CompletedProcess:
                env = {**os.environ, "HUB_APP": folder, "HUB_IMAGE": str(image), "HUB_HEADER": str(header)}
                return subprocess.run(["bash", str(ROOT / "deploy" / "disk.sh"), command], input=said, env=env, text=True,
                                      capture_output=True, timeout=60)

            old, new = "an invented passphrase", "another invented one"
            self.assertEqual(cryptsetup("luksFormat", "--type", "luks2", "--batch-mode", "--pbkdf", "pbkdf2",
                                        "--pbkdf-force-iterations", "1000", "--key-file", "-", str(image), said=old), 0)
            for _ in range(2):      # the second takes the place of the first
                result = disk("header")
                self.assertEqual(result.returncode, 0, result.stderr)
            self.assertEqual(header.stat().st_mode & 0o077, 0, "root alone may read it")
            first = header.read_bytes()
            result = disk("passphrase", f"{old}\n{new}\n")
            self.assertEqual(result.returncode, 0, result.stderr)
            self.assertNotEqual(header.read_bytes(), first, "the one with the old passphrase is gone")
            with open(image, "r+b") as file:
                file.write(bytes(16 * 2**20))
            self.assertFalse(opens(new))
            self.assertEqual(cryptsetup("luksHeaderRestore", "--batch-mode", str(image), "--header-backup-file", str(header), said=""), 0)
            self.assertEqual((opens(new), opens(old)), (True, False))


class Scripts(unittest.TestCase):
    def test_the_record_of_visits_has_a_journal_of_its_own_and_an_end(self):
        def unit(name: str) -> str:
            return (ROOT / "deploy" / name).read_text()
        self.assertIn("\nLogNamespace=mnemosyne-hub\n", unit("mnemosyne-hub.service"))
        commands = [line for line in unit("mnemosyne-hub-visits.service").splitlines() if line.startswith("ExecStart=")]
        self.assertEqual(len(commands), 2)
        for command in commands:
            self.assertIn("--namespace=mnemosyne-hub ", command, "the system's own log stays as it is")
        for name in ("mnemosyne-hub-visits.service", "mnemosyne-hub-visits.timer", "journald@mnemosyne-hub.conf"):
            self.assertIn(name, unit("setup.sh"))

    def test_syntax(self):
        scripts = sorted((ROOT / "deploy").glob("*.sh"))
        self.assertEqual(len(scripts), 9)
        for script in scripts:
            result = subprocess.run(["bash", "-n", str(script)], capture_output=True, text=True)
            self.assertEqual((result.returncode, result.stderr), (0, ""), script.name)


if __name__ == "__main__":
    unittest.main()
