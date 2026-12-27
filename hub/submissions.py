"""What relatives and guests send, kept until somebody has decided about it.

    <data>/submissions/incoming/<id>          being received; emptied at every start
    <data>/submissions/<branch>/<id>.<ext>    the original, deleted once the app has saved it

What waits is decided in the review of the hub (contributed.py) or by the publisher's app.
Nothing here is ever shown to a member or a guest, not even whether a photo was known already.
On arrival a photo is recognised from its header and not decoded; that happens only when the
administrator looks at it (media.py).
"""

import hashlib
import json
import os
import re
import shutil
import sqlite3
from contextlib import asynccontextmanager
from dataclasses import dataclass
from datetime import datetime
from pathlib import Path
from typing import Annotated, AsyncIterator, Literal

import pillow_heif
from anyio import CapacityLimiter, to_thread
from fastapi import Request
from PIL import Image
from pydantic import BaseModel, ConfigDict, Field, StringConstraints, model_validator
from starlette.requests import ClientDisconnect

from . import access

MAX_PHOTO_BYTES = 30 * 2**20
MAX_RECORDING_BYTES = 25 * 2**20
MAX_PIXELS = 120_000_000    # above the 108 megapixels some phones make
MAX_TRANSPARENT_PIXELS = 40_000_000    # drawn on white in a second copy, so it takes more memory for each pixel
MAX_WAITING = 5000          # undecided contributions per link
WRITERS = 8                 # uploads that write to the disk at the same moment
WRITE_BYTES = 2**20         # collected in memory before each write

pillow_heif.register_heif_opener()

PHOTO_TYPES = {"JPEG": ("image/jpeg", "jpg"), "MPO": ("image/jpeg", "jpg"), "PNG": ("image/png", "png"),
               "WEBP": ("image/webp", "webp"), "HEIF": ("image/heic", "heic")}


class Refused(Exception):
    def __init__(self, status: int, detail: str):
        super().__init__(detail)
        self.status = status
        self.detail = detail


@dataclass(frozen=True)
class Sender:
    branch_id: str
    member_id: str | None
    event_link_id: str | None
    name: str
    quota_bytes: int


# --- what may be said ------------------------------------------------------------------

def _text(longest: int):
    return Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=longest)]


Id = Annotated[str, StringConstraints(pattern=r"^[A-Za-z0-9-]{1,64}$")]
ClientId = Annotated[str, StringConstraints(pattern=r"^[A-Za-z0-9-]{16,64}$")]
Short = _text(300)
Long = _text(5000)

PERSON_FIELDS = ("last_name", "first_name", "nickname", "birth_date", "birth_place",
                 "death_date", "death_place", "occupation", "other")
PHOTO_FIELDS = ("date", "people", "other")


class Strict(BaseModel):
    model_config = ConfigDict(extra="forbid")


class Said(Strict):
    """`client_id` is made once per contribution by the page, so sending it again after a
    lost answer changes nothing."""
    client_id: ClientId

    def payload(self) -> dict:
        return self.model_dump(exclude={"kind", "client_id"}, exclude_none=True)


class About(Said):
    person: Id | None = None
    photo: Id | None = None

    @model_validator(mode="after")
    def one_subject(self):
        if (self.person is None) == (self.photo is None):
            raise ValueError("either a person or a photo")
        return self


class Identify(Said):
    kind: Literal["identify"]
    photo: Id
    box: tuple[float, float, float, float]
    person: Id | None = None
    name: Short | None = None

    @model_validator(mode="after")
    def one_answer(self):
        if (self.person is None) == (self.name is None):
            raise ValueError("either a person or a name")
        return self


class Story(About):
    kind: Literal["story"]
    text: _text(20_000)


class Correction(About):
    """`seen` is what the sender was shown, so the app can tell when it has changed since."""
    kind: Literal["correction"]
    field: str
    seen: Annotated[str, StringConstraints(max_length=5000)] | None = None
    value: Long
    reason: Long | None = None

    @model_validator(mode="after")
    def known_field(self):
        if self.field not in (PERSON_FIELDS if self.person else PHOTO_FIELDS):
            raise ValueError("unknown field")
        return self


class Relative(Said):
    """The new person is the `relation` of `person`."""
    kind: Literal["relative"]
    person: Id
    relation: Literal["parent", "child", "spouse", "sibling"]
    last_name: Short | None = None
    first_name: Short | None = None
    birth_date: Short | None = None
    birth_place: Short | None = None
    death_date: Short | None = None
    note: Long | None = None

    @model_validator(mode="after")
    def has_a_name(self):
        if not (self.last_name or self.first_name):
            raise ValueError("a name is needed")
        return self


Contribution = Annotated[Identify | Story | Correction | Relative, Field(discriminator="kind")]


class PhotoNote(Strict):
    filename: Annotated[str, StringConstraints(max_length=300)] = ""
    note: _text(500) | None = None


class GuestPhotoNote(PhotoNote):
    author: _text(100)


# --- receiving a file ------------------------------------------------------------------

@dataclass(frozen=True)
class Received:
    path: Path
    size: int
    sha256: str


_limiter: CapacityLimiter | None = None


async def on_disk(work, *args):
    """Writing waits for the disk, so it must not happen on the event loop: with a gathering
    sending at once, nobody else would get an answer. It gets a few threads of its own, or slow
    writing would take every thread, and every turn at hub.db, that other requests need."""
    global _limiter
    if _limiter is None:
        _limiter = CapacityLimiter(WRITERS)
    return await to_thread.run_sync(work, *args, limiter=_limiter)


def _low_space(data_dir: Path, coming: int, min_free: int) -> bool:
    return shutil.disk_usage(data_dir).free < coming + min_free


@asynccontextmanager
async def received(request: Request, data_dir: Path, limit: int, min_free: int) -> AsyncIterator[Received]:
    """The request's body as a file, gone again at the end unless `store` moved it."""
    announced = request.headers.get("content-length", "0")
    if not announced.isdigit() or int(announced) > limit:
        raise Refused(413, "The file is too large")
    folder = data_dir / "submissions" / "incoming"
    folder.mkdir(parents=True, exist_ok=True)
    path = folder / access.new_id()
    sha, size, chunks = hashlib.sha256(), 0, []
    full = _low_space(data_dir, int(announced), min_free)

    def write(out, last=False) -> bool:
        """Whether the disk is still not full."""
        data = b"".join(chunks)
        chunks.clear()
        if _low_space(data_dir, len(data), min_free):
            return False
        sha.update(data)
        out.write(data)
        if last:
            out.flush()
            os.fsync(out.fileno())
        return True

    try:
        with open(path, "wb") as out:
            async for chunk in request.stream():
                size += len(chunk)
                if size > limit:
                    raise Refused(413, "The file is too large")
                # Read to the end even then: a browser that is answered before it has sent
                # everything reports a lost connection, and the page would try for ever.
                if not full:
                    chunks.append(chunk)
                    if sum(map(len, chunks)) >= WRITE_BYTES:
                        full = not await on_disk(write, out)
            if not full:
                full = not await on_disk(write, out, True)
        if full:
            raise Refused(507, "Not enough space on the hub")
        yield Received(path, size, sha.hexdigest())
    except ClientDisconnect:
        raise Refused(400, "The upload was cut off")
    finally:
        path.unlink(missing_ok=True)


def transparent(picture: Image.Image) -> bool:
    return picture.mode in ("RGBA", "LA", "PA") or "transparency" in picture.info


def photo_type(path: Path) -> tuple[str, str]:
    """(media type, extension), from the content alone."""
    try:
        with Image.open(path, formats=["JPEG", "PNG", "WEBP", "HEIF"]) as picture:
            width, height = picture.size
            known = PHOTO_TYPES.get(picture.format or "")
            most = MAX_TRANSPARENT_PIXELS if transparent(picture) else MAX_PIXELS
    except Image.DecompressionBombError:
        raise Refused(413, "The picture has too many pixels")
    except (OSError, ValueError, RuntimeError, EOFError, SyntaxError):
        known = None
        width = height = most = 0
    if known is None:
        raise Refused(415, "Not a photo in a known format")
    if width * height > most:
        raise Refused(413, "The picture has too many pixels")
    return known


def recording_type(path: Path) -> tuple[str, str]:
    """(media type, extension) of what a browser's recorder makes. The same containers can
    hold video, which is refused."""
    data = path.read_bytes()
    if data.startswith(b"\x1aE\xdf\xa3") and b"webm" in data[:64]:
        # A CodecID element: 0x86, one byte of size, then V_… or A_…
        codecs = set(re.findall(rb"\x86[\x81-\xff]([AV])_", data[:2**16]))
        found = ("audio/webm", "webm") if codecs == {b"A"} else None
    elif data[4:8] == b"ftyp":
        tracks = set(re.findall(rb"hdlr.{8}(vide|soun)", data, re.DOTALL))
        found = ("audio/mp4", "m4a") if tracks == {b"soun"} else None
    elif data.startswith(b"OggS"):
        start = data[:4096]
        sound = b"OpusHead" in start or b"\x01vorbis" in start
        found = ("audio/ogg", "ogg") if sound and b"\x80theora" not in start else None
    else:
        found = None
    if found is None:
        raise Refused(415, "Not a recording in a known format")
    return found


# --- keeping ---------------------------------------------------------------------------

def store(conn: sqlite3.Connection, data_dir: Path, sender: Sender, kind: str, payload: dict, key: str,
          file: Received | None = None, media: tuple[str, str] | None = None, filename: str = "",
          taken: datetime | None = None) -> None:
    """Keep one contribution. `key` recognises a repetition from the same link; the sender
    is not told, or a guest could ask which photos others have sent."""
    link = sender.member_id or sender.event_link_id
    submission_id, target, files = access.new_id(), None, []
    if file and media:
        folder = data_dir / "submissions" / sender.branch_id
        folder.mkdir(parents=True, exist_ok=True)
        target = folder / f"{submission_id}.{media[1]}"
        files = [{"name": re.split(r"[\\/]", filename)[-1], "type": media[0], "extension": media[1],
                  "bytes": file.size, "sha256": file.sha256}]
    size = file.size if file else 0
    conn.execute("BEGIN IMMEDIATE")
    try:
        known = conn.execute("SELECT 1 FROM submissions WHERE COALESCE(member_id, event_link_id) = ? "
                             "AND repeat_key = ?", (link, key)).fetchone()
        if not known:
            waiting, used = conn.execute(
                """SELECT COUNT(*) FILTER (WHERE status = 'new'), COALESCE(SUM(waiting_bytes), 0)
                   FROM submissions WHERE COALESCE(member_id, event_link_id) = ?""", (link,)).fetchone()
            if waiting >= MAX_WAITING or used + size > sender.quota_bytes:
                raise Refused(507, "This link has sent as much as it may for now")
            if file and target:
                file.path.rename(target)
            conn.execute(
                """INSERT INTO submissions (id, branch_id, member_id, event_link_id, author_name, kind,
                                            payload, files, created_at, repeat_key, waiting_bytes, taken)
                   VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
                (submission_id, sender.branch_id, sender.member_id, sender.event_link_id, sender.name, kind,
                 json.dumps(payload, ensure_ascii=False), json.dumps(files, ensure_ascii=False),
                 access.now(), key, size, taken and taken.isoformat()))
        conn.execute("COMMIT")
    except BaseException:
        conn.execute("ROLLBACK")
        if target:
            target.unlink(missing_ok=True)
        raise


# --- the publisher's side --------------------------------------------------------------

def find(conn: sqlite3.Connection, branch_id: str, submission_id: str) -> sqlite3.Row | None:
    return conn.execute("SELECT * FROM submissions WHERE id = ? AND branch_id = ?",
                        (submission_id, branch_id)).fetchone()


def original(data_dir: Path, row: sqlite3.Row) -> tuple[Path, dict] | None:
    """The file and what is known about it, while the hub still has it."""
    files = json.loads(row["files"])
    if not files or not row["waiting_bytes"]:
        return None
    return data_dir / "submissions" / row["branch_id"] / f"{row['id']}.{files[0]['extension']}", files[0]


def confirm_saved(conn: sqlite3.Connection, data_dir: Path, row: sqlite3.Row, sha256: str) -> None:
    """The app says which bytes it has. Only the right ones let the original go; saying it
    twice is fine."""
    files = json.loads(row["files"])
    if not files or files[0]["sha256"] != sha256.lower():
        raise Refused(409, "That is not the file the hub has")
    kept = original(data_dir, row)
    conn.execute("UPDATE submissions SET waiting_bytes = 0 WHERE id = ?", (row["id"],))
    if kept:
        kept[0].unlink(missing_ok=True)


def tidy(conn: sqlite3.Connection, data_dir: Path) -> None:
    """At start: what an interrupted upload or confirmation left behind."""
    base = data_dir / "submissions"
    shutil.rmtree(base / "incoming", ignore_errors=True)
    kept = {r[0] for r in conn.execute("SELECT id FROM submissions WHERE waiting_bytes > 0")}
    for path in base.glob("*/*"):
        if path.stem not in kept:
            path.unlink()
