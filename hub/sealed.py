"""Encrypted backups: what leaves the server can be read only with a key it does not have.

    python3 -m hub.sealed plan <snapshot> <work> <public key> <names key>    what a backup consists of
    python3 -m hub.sealed next <work> <public key> <have>                    encrypt the next files to send
    python3 -m hub.sealed open <work> <gpg folder> <new folder>              decrypt what was fetched

deploy/backup.sh and deploy/restore.sh call these and do the sending. On the backup's target:

    objects/<id>.gpg         one file of the hub, sent once however many backups name it
    <time>/manifest.gpg      which file stands where, with its SHA-256
    <time>/COMPLETE          the ids the backup needs; sent last

The server cannot read an old manifest, so COMPLETE says in the open which objects are still
needed. An id says nothing about the file: it is an HMAC with a key that stays on the server.
"""

import argparse
import hashlib
import hmac
import json
import os
import secrets
import subprocess
import sys
import tempfile
from pathlib import Path, PurePosixPath

BATCH_BYTES = 512 * 2**20    # so that a first backup does not need the hub's space twice
NOTHING_LEFT = 3


class Unreadable(Exception):
    pass


def _gpg(home: Path | str, *args) -> None:
    result = subprocess.run(["gpg", "--homedir", str(home), "--batch", "--quiet", "--no-tty", *map(str, args)],
                            capture_output=True, text=True)
    if result.returncode:
        raise Unreadable(f"gpg: {result.stderr.strip()}")


def _seal(source: Path, dest: Path, public_key: Path) -> None:
    with tempfile.TemporaryDirectory(dir=dest.parent) as home:    # gpg wants one, though nothing is kept in it
        _gpg(home, "--no-autostart", "--trust-model", "always", "--compress-algo", "none",
             "--recipient-file", public_key, "--output", dest, "--encrypt", source)


def _sha256(path: Path) -> str:
    with open(path, "rb") as file:
        return hashlib.file_digest(file, "sha256").hexdigest()


def _names_key(path: Path) -> bytes:
    """A lost one is no harm: the next backup sends everything once more."""
    if not path.exists():
        with open(os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600), "w") as file:
            file.write(secrets.token_hex(32))
    key = bytes.fromhex(path.read_text())
    if len(key) != 32:
        raise ValueError(f"{path} is damaged; delete it")
    return key


def plan(snapshot: Path, work: Path, public_key: Path, names_key: Path) -> None:
    key = _names_key(names_key)
    files = []
    for path in sorted(p for p in snapshot.rglob("*") if p.is_file()):
        sha256 = _sha256(path)
        files.append({"path": path.relative_to(snapshot).as_posix(), "sha256": sha256,
                      "id": hmac.new(key, sha256.encode(), hashlib.sha256).hexdigest()})
    (work / "objects").mkdir(parents=True)
    (work / "last").mkdir()
    manifest = work / "manifest.json"
    manifest.write_text(json.dumps({"format": 1, "files": files}))
    _seal(manifest, work / "last" / "manifest.gpg", public_key)
    (work / "last" / "COMPLETE").write_text("".join(f"{i}\n" for i in sorted({f["id"] for f in files})))
    (work / "todo.json").write_text(json.dumps({f["id"]: str(snapshot / f["path"]) for f in files}))


def next_batch(work: Path, public_key: Path, have: Path, limit: int = BATCH_BYTES) -> int:
    """Encrypts what the target does not have yet, up to `limit`. The number of files written."""
    there = set(have.read_text().split())
    todo = {i: p for i, p in json.loads((work / "todo.json").read_text()).items() if i not in there}
    written = size = 0
    for name in list(todo):
        if size >= limit:
            break
        source = Path(todo.pop(name))
        _seal(source, work / "objects" / f"{name}.gpg", public_key)
        size += source.stat().st_size
        written += 1
    (work / "todo.json").write_text(json.dumps(todo))
    return written


def _place(folder: Path, name: str) -> Path:
    """The manifest was away from home, so it may not name a place outside the folder."""
    path = PurePosixPath(name)
    if path.is_absolute() or not path.parts or ".." in path.parts:
        raise Unreadable(f"not a path of a backup: {name}")
    return folder / path


def open_backup(work: Path, home: Path, dest: Path) -> None:
    """Each encrypted file goes as soon as it is open, so that the space is not needed twice."""
    manifest = work / "manifest.json"
    _gpg(home, "--output", manifest, "--decrypt", work / "manifest.gpg")
    files = json.loads(manifest.read_text())["files"]
    first: dict[str, Path] = {}
    for file in files:
        path, name = _place(dest, file["path"]), file["id"]
        path.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
        if name in first:
            path.write_bytes(first[name].read_bytes())
            continue
        if not (len(name) == 64 and name.isalnum()):
            raise Unreadable(f"not an id of a backup: {name}")
        sealed = work / "objects" / f"{name}.gpg"
        _gpg(home, "--output", path, "--decrypt", sealed)
        if _sha256(path) != file["sha256"]:
            raise Unreadable(f"{file['path']} is not what was backed up")
        sealed.unlink()
        first[name] = path


def main() -> int:
    parser = argparse.ArgumentParser(prog="python3 -m hub.sealed", description="Encrypt or decrypt a backup.")
    commands = parser.add_subparsers(dest="command", required=True)
    for name, paths in (("plan", ("snapshot", "work", "public_key", "names_key")),
                        ("next", ("work", "public_key", "have")), ("open", ("work", "home", "dest"))):
        command = commands.add_parser(name)
        for path in paths:
            command.add_argument(path, type=Path)
    args = parser.parse_args()
    try:
        if args.command == "plan":
            plan(args.snapshot, args.work, args.public_key, args.names_key)
        elif args.command == "next":
            return 0 if next_batch(args.work, args.public_key, args.have) else NOTHING_LEFT
        else:
            open_backup(args.work, args.home, args.dest)
        return 0
    except (OSError, ValueError, KeyError, TypeError, Unreadable) as error:
        print(f"hub: {type(error).__name__}: {error}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    sys.exit(main())
