"""When a photo was taken: the one place that knows which of its two dates counts.

`images.exif_date` is what the file says, and every scan reads it again. `images.given_date` is what
somebody has written: `1950s`, `1950`, `1950-03` or `1950-03-04`. It wins, the scanner never touches
it, and without it the date of the file is back. A year stays a year, never 1 January.

As texts the two sort together: `1950` < `1950-03` < `1950-03-04 10:20:30` < `1950s` < `1951`.
Rows of a table (dicts) and `Image` objects are both understood. Imports nothing of the app, so the
hub and scripts can use it.
"""

import re
import sqlite3
from datetime import datetime
from typing import Any

# The date that counts, for a query on `images`. The model has it as `Image.date`.
SQL = "COALESCE(given_date, exif_date)"
FIRST_YEAR, LAST_YEAR = 1800, 2100

_PARTIAL = re.compile(r"(\d{4})(?:[\s./-]+(\d{1,2})(?:[\s./-]+(\d{1,2}))?)?[\s.]*")
_WITH_TIME = re.compile(r"(\d{4}-\d{2}-\d{2})[T ]\d{2}:[\d:.]+")
_DECADE = re.compile(r"(\d{3}0)s")


def partial_date(text: str | None) -> str | None:
    """`1911. 5. 3.` → `1911-05-03`; None for what is not a year, a month or a day."""
    m = _PARTIAL.fullmatch((text or "").strip())
    if not m:
        return None
    year, month, day = (int(x) if x else None for x in m.groups())
    try:
        datetime(year, month or 1, day or 1)
    except ValueError:
        return None
    return f"{year:04}" + (f"-{month:02}" if month else "") + (f"-{day:02}" if day else "")


def read(text: str | None) -> str | None:
    """What somebody wrote, as it is stored; None for nothing. ValueError if it is no date of a photo.
    Of a day with a time of day only the day is kept."""
    text = _WITH_TIME.sub(r"\1", (text or "").strip())
    if not text:
        return None
    date = text if _DECADE.fullmatch(text) else partial_date(text)
    if date is None or not FIRST_YEAR <= int(date[:4]) <= LAST_YEAR:
        raise ValueError("Write the date as 1950, 1950-03, 1950-03-04 or 1950s")
    return date


def sql(conn: sqlite3.Connection) -> str:
    """`SQL` for a database that may be from before `given_date`: a package or an archive."""
    known = any(r[1] == "given_date" for r in conn.execute("PRAGMA table_info(images)"))
    return SQL if known else "exif_date"


def _of(photo: Any, column: str) -> Any:
    return photo.get(column) if isinstance(photo, dict) else getattr(photo, column)


def text(photo: Any) -> str | None:
    """The date that counts, with the time of day if the file has one."""
    taken = _of(photo, "given_date") or _of(photo, "exif_date")
    return taken.isoformat() if isinstance(taken, datetime) else str(taken) if taken else None


def day(photo: Any) -> str | None:
    """The same without the time of day."""
    date = text(photo)
    return date and date[:10]


def years(date: str | None) -> range:
    """The years a date can mean: ten for a decade, none for no date."""
    if not date or not date[:4].isdigit():
        return range(0)
    first = int(date[:4])
    return range(first, first + (10 if date.endswith("s") else 1))


def order(photo: Any) -> tuple:
    """Sorts photos by date, those without one last."""
    date = text(photo)
    return date is None, date or "", _of(photo, "id")
