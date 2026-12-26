"""Receiving a package: checked completely, then swapped in, with one version kept.

    <data>/packages/incoming/<id>/    being received; emptied at every start
    <data>/packages/<branch>/<id>/    project.db, images/, thumbs/, documents/

Which folder is shown is one column in hub.db, so the switch is one transaction.
"""

import io
import json
import shutil
import sqlite3
import threading
import zipfile
from contextlib import closing
from pathlib import Path
from typing import Iterator

from PIL import Image

from . import access, package_format as fmt
from .package_format import PackageError

RESERVE_BYTES = 512 * 2**20      # left free for contributions and the rest of the server


# A folder that is in place but not yet in hub.db must not look unused to another upload.
_switching = threading.Lock()


class NoSpace(Exception):
    pass


def incoming_folder(data_dir: Path) -> Path:
    folder = data_dir / "packages" / "incoming" / access.new_id()
    folder.mkdir(parents=True)
    return folder


def package_folder(data_dir: Path, branch_id: str, package_id: str) -> Path:
    return data_dir / "packages" / branch_id / package_id


def need_space(data_dir: Path, size: int) -> None:
    if shutil.disk_usage(data_dir).free < size + RESERVE_BYTES:
        raise NoSpace


# --- checking --------------------------------------------------------------------------

def unpack(archive: Path, dest: Path, branch_id: str, max_bytes: int) -> dict:
    """Check everything about the package and write its content to `dest`.

    Returns the manifest. Raises `PackageError` for anything unexpected.
    """
    manifest = fmt.unpack(archive, dest, branch_id, max_bytes, lambda size: need_space(dest.parent, size))
    _check_pictures(dest)
    return manifest


def _check_pictures(folder: Path) -> None:
    conn = sqlite3.connect(folder / fmt.DATABASE)
    try:
        sizes = {r[0]: (r[1], r[2]) for r in conn.execute("SELECT stable_id, width, height FROM images")}
    finally:
        conn.close()
    for name, size in sizes.items():
        for kind, edge in (("images", fmt.WEB_EDGE), ("thumbs", fmt.THUMB_EDGE)):
            try:
                with Image.open(folder / kind / f"{name}.jpg", formats=["JPEG"]) as picture:
                    # Beyond the JFIF header a picture of ours says nothing about itself.
                    described = [k for k, _ in picture.applist if k != "APP0"] or "comment" in picture.info
                    if max(picture.size) > edge or described or (kind == "images" and picture.size != size):
                        raise PackageError("a picture is not in the expected form")
            except (OSError, Image.DecompressionBombError) as error:
                raise PackageError("a picture is not readable") from error


# --- handing it out again --------------------------------------------------------------

def _files(folder: Path) -> list[Path]:
    return sorted(p for p in folder.rglob("*") if p.is_file())


def size_of(folder: Path) -> int:
    return sum(p.stat().st_size for p in _files(folder))


class _Outbox(io.RawIOBase):
    """What zipfile writes waits here until it is sent. It cannot seek, so sizes follow the data."""

    def __init__(self) -> None:
        self.waiting: list[bytes] = []

    def writable(self) -> bool:
        return True

    def write(self, data) -> int:
        self.waiting.append(bytes(data))
        return len(data)

    def take(self) -> bytes:
        data, self.waiting = b"".join(self.waiting), []
        return data


def archive(folder: Path, version: sqlite3.Row) -> Iterator[bytes]:
    """The package as a ZIP, a piece at a time. If a new publication removes the folder
    meanwhile, the answer breaks off and the app asks again."""
    with closing(sqlite3.connect(f"{(folder / fmt.DATABASE).resolve().as_uri()}?mode=ro&immutable=1", uri=True)) as conn:
        number = fmt.stored_format(conn)
    manifest = {"format": number, "branch_id": version["branch_id"], "title": version["title"],
                "counts": json.loads(version["counts"]), "digest": version["digest"],
                "published_at": version["published_at"]}
    out = _Outbox()
    with zipfile.ZipFile(out, "w", zipfile.ZIP_STORED, allowZip64=True) as zf:
        zf.writestr(fmt.MANIFEST, json.dumps(manifest, ensure_ascii=False))
        for path in _files(folder):
            entry = zipfile.ZipInfo(path.relative_to(folder).as_posix())
            with open(path, "rb") as source, zf.open(entry, "w", force_zip64=path.stat().st_size >= 2**31) as dest:
                while chunk := source.read(2**20):
                    dest.write(chunk)
                    yield out.take()
    yield out.take()


# --- switching -------------------------------------------------------------------------

def install(conn: sqlite3.Connection, data_dir: Path, branch_id: str, unpacked: Path, manifest: dict) -> None:
    package_id = access.new_id()
    folder = package_folder(data_dir, branch_id, package_id)
    folder.parent.mkdir(exist_ok=True)
    with _switching:
        unpacked.rename(folder)
        conn.execute("BEGIN IMMEDIATE")
        try:
            conn.execute("INSERT INTO packages VALUES (?, ?, ?, ?, ?, ?, ?)", (
                package_id, branch_id, manifest["title"], manifest["digest"], manifest["published_at"],
                json.dumps(manifest["counts"]), access.now()))
            conn.execute("""UPDATE branches SET previous_package_id = package_id, package_id = ?, title = ?
                            WHERE id = ?""", (package_id, manifest["title"], branch_id))
            _forget_unused(conn)
            conn.execute("COMMIT")
        except BaseException:
            conn.execute("ROLLBACK")
            shutil.rmtree(folder, ignore_errors=True)
            raise
        remove_unused_folders(conn, data_dir, branch_id)


def roll_back(conn: sqlite3.Connection, data_dir: Path, branch_id: str) -> bool:
    """Show the version before. The newer one is deleted: whoever goes back from a version
    may have seen something in it that should not be there."""
    with _switching:
        conn.execute("BEGIN IMMEDIATE")
        try:
            changed = conn.execute(
                """UPDATE branches SET package_id = previous_package_id, previous_package_id = NULL,
                          title = (SELECT p.title FROM packages p WHERE p.id = branches.previous_package_id)
                   WHERE id = ? AND previous_package_id IS NOT NULL""", (branch_id,)).rowcount
            _forget_unused(conn)
            conn.execute("COMMIT")
        except BaseException:
            conn.execute("ROLLBACK")
            raise
        remove_unused_folders(conn, data_dir, branch_id)
    return bool(changed)


def forget(conn: sqlite3.Connection, data_dir: Path, branch_id: str) -> None:
    """Both versions of a branch go, with their files."""
    with _switching:
        conn.execute("BEGIN IMMEDIATE")
        try:
            conn.execute("UPDATE branches SET package_id = NULL, previous_package_id = NULL WHERE id = ?", (branch_id,))
            _forget_unused(conn)
            conn.execute("COMMIT")
        except BaseException:
            conn.execute("ROLLBACK")
            raise
        remove_unused_folders(conn, data_dir, branch_id)


def _forget_unused(conn: sqlite3.Connection) -> None:
    conn.execute("""DELETE FROM packages WHERE id NOT IN (
        SELECT package_id FROM branches WHERE package_id IS NOT NULL
        UNION SELECT previous_package_id FROM branches WHERE previous_package_id IS NOT NULL)""")


def remove_unused_folders(conn: sqlite3.Connection, data_dir: Path, branch_id: str) -> None:
    known = {r[0] for r in conn.execute("SELECT id FROM packages WHERE branch_id = ?", (branch_id,))}
    base = data_dir / "packages" / branch_id
    for folder in base.iterdir() if base.is_dir() else ():
        if folder.name not in known:
            shutil.rmtree(folder, ignore_errors=True)


def tidy(conn: sqlite3.Connection, data_dir: Path) -> None:
    """At start: what an interrupted upload or switch left behind, and what an earlier version kept
    of the package the hub's own tree was made from."""
    shutil.rmtree(data_dir / "packages" / "incoming", ignore_errors=True)
    for (branch_id,) in conn.execute("SELECT branch_id FROM live_tree").fetchall():
        forget(conn, data_dir, branch_id)
    for (branch_id,) in conn.execute("SELECT id FROM branches").fetchall():
        remove_unused_folders(conn, data_dir, branch_id)


def versions(conn: sqlite3.Connection, branch_id: str) -> dict:
    """{"current": row or None, "previous": row or None}"""
    return {name: conn.execute(
        f"SELECT p.* FROM packages p JOIN branches b ON b.{column} = p.id WHERE b.id = ?",
        (branch_id,)).fetchone() for name, column in
        (("current", "package_id"), ("previous", "previous_package_id"))}
