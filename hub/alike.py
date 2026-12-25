"""Which of the photos that wait look like one another, or like one that is in the tree already.

At a gathering several people send the same moment, or the same photo once more after a messenger
has made it smaller. Only the administrator sees them beside each other; nothing is decided here.

A photo is compared by a fingerprint of 56 bytes: where it gets brighter from left to right (as the
desktop app's scan does it), and its colours in 4 x 4 fields. To make one the photo has to be
decoded, so that is done for a few of them with each request, and the page asks again.
"""

import sqlite3
from dataclasses import dataclass
from pathlib import Path

import numpy as np
from PIL import Image, ImageOps

from .database import transaction
from .submissions import Refused, photo_type

NEAR = 8            # of 64 comparisons of brightness may differ
SAME_COLOURS = 22   # so far, of 255, may the colours be from each other on average
MOST_OF_TREE = 3    # photos of the tree shown beside one group
BITS, COLOURS = 8, 48


@dataclass(frozen=True)
class Photo:
    key: str        # a contribution's id, or the number of a photo in the tree
    content: str    # the hash of the original
    file: str       # by which its fingerprint is known
    path: Path


def look_of(path: Path) -> bytes | None:
    """None for a picture that cannot be opened."""
    try:
        photo_type(path)
        with Image.open(path, formats=["JPEG", "PNG", "WEBP", "HEIF"]) as picture:
            picture.draft("RGB", (256, 256))        # a large JPEG is read smaller at once
            picture.thumbnail((256, 256))       # before turning it, which makes a copy
            ImageOps.exif_transpose(picture, in_place=True)
            small = picture.convert("RGB")
        grey = np.asarray(small.convert("L").resize((9, 8), Image.Resampling.LANCZOS))
        fields = np.asarray(small.resize((4, 4), Image.Resampling.BOX))
    except (Refused, OSError, ValueError, RuntimeError, EOFError, SyntaxError, Image.DecompressionBombError):
        return None
    return np.packbits(grey[:, :-1] < grey[:, 1:]).tobytes() + fields.tobytes()


def without_look(conn: sqlite3.Connection, photos: list[Photo]) -> list[Photo]:
    known = {r[0] for r in conn.execute("SELECT file FROM looks")}
    return list({p.file: p for p in photos if p.file not in known}.values())


def keep(conn: sqlite3.Connection, looks: dict[str, bytes | None]) -> None:
    with transaction(conn):
        conn.executemany("INSERT OR REPLACE INTO looks (file, look) VALUES (?, ?)", looks.items())


def forget_others(conn: sqlite3.Connection, photos: list[Photo]) -> None:
    """Nothing stays of a photo that is gone."""
    gone = {r[0] for r in conn.execute("SELECT file FROM looks")} - {p.file for p in photos}
    if gone:
        with transaction(conn):
            conn.executemany("DELETE FROM looks WHERE file = ?", [(f,) for f in gone])


def groups(conn: sqlite3.Connection, waiting: list[Photo], in_tree: list[Photo]) -> list[dict]:
    """`sent` in the order of `waiting`, each with whether it is the very same file as one before it;
    `tree` the photos of the tree that are like one of them. Alike means like the first of a group:
    from one to the next, a whole evening would become one group."""
    everything = waiting + in_tree
    if not waiting:
        return []
    looks = dict(conn.execute("SELECT file, look FROM looks WHERE look IS NOT NULL"))
    raw = np.frombuffer(b"".join(looks.get(p.file) or bytes(BITS + COLOURS) for p in everything), np.uint8).reshape(-1, BITS + COLOURS)
    seen = np.array([p.file in looks for p in everything])
    bits, colours = raw[:, :BITS].copy().view(np.uint64)[:, 0], raw[:, BITS:].astype(np.int16)
    contents: dict[str, list[int]] = {}
    for i, photo in enumerate(everything):
        contents.setdefault(photo.content, []).append(i)

    def like(i: int) -> set[int]:
        found = set(contents[everything[i].content])
        if seen[i]:
            near = np.flatnonzero(seen & (np.bitwise_count(bits ^ bits[i]) <= NEAR))
            found |= set(near[np.abs(colours[near] - colours[i]).mean(axis=1) <= SAME_COLOURS].tolist())
        return found - {i}

    out, placed = [], set()
    for i in range(len(waiting)):
        if i in placed:
            continue
        mates = like(i) - placed
        if not mates:
            continue
        sent = [i, *sorted(m for m in mates if m < len(waiting))]
        placed.update(sent)
        tree = sorted(m for m in mates if m >= len(waiting))
        before: set[str] = set()
        told = []
        for m in sent:
            told.append({"id": waiting[m].key, "same": waiting[m].content in before})
            before.add(waiting[m].content)
        out.append({"sent": told, "tree": [int(everything[m].key) for m in tree[:MOST_OF_TREE]]})
    return out
