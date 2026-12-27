"""What a document looks like, small: a picture of an image or of the first page of a PDF, or the
first lines of a text.

A document can come from anybody and may be damaged, locked or enormous. Whatever is wrong with it,
the answer is that there is no preview, never an error.
"""

import hashlib
import io
import os
import threading
from contextlib import closing
from pathlib import Path

from PIL import Image, ImageOps

from . import image_utils  # noqa: F401  (teaches Pillow to read HEIC)

FOLDER = "previews"             # in the project's folder, beside `documents`; no export reads it
SMALL, LARGE = 320, 1600        # longest edge. Two sizes only, so that nobody fills the disk with others
MOST_PIXELS = 150_000_000       # an A3 page scanned at 600 dpi has 140 million
TEXT_LENGTH = 4000
FORMATS = ["JPEG", "PNG", "WEBP", "HEIF", "TIFF", "BMP", "GIF"]

# PDFium is not thread-safe, and a large photo takes some hundred megabytes while it is open.
_one_at_a_time = threading.Lock()


def describe(path: Path, written_here: bool = False) -> dict:
    """`look` is `picture`, `text` or `none`. `written_here`: the text of a text document."""
    out = {"look": "none", "text": None, "cut": False, "pages": None, "version": None}
    try:
        out["version"] = _version(path)
        if written_here:
            return out | _text(path)
        if _is_pdf(path):
            pages = _pages(path)
            return out | {"look": "picture", "pages": pages} if pages else out
        if _is_picture(path):
            return out | {"look": "picture"}
        return out | _text(path)
    except Exception:           # see above
        return out


def picture(path: Path, large: bool = False) -> bytes | None:
    """A JPEG, kept beside the documents under a name that changes when the file does."""
    try:
        with _one_at_a_time:
            kept = _folder(path) / f"{_name(path)}-{'large' if large else 'small'}.jpg"
            if kept.is_file():
                return kept.read_bytes()
            size = LARGE if large else SMALL
            made = _of_pdf(path, size) if _is_pdf(path) else _of_picture(path, size)
            _keep(kept, made, path.parent)
            return made
    except Exception:               # see above
        return None


def forget(path: Path) -> None:
    """The document is gone, so its pictures go too."""
    for old in _folder(path).glob(f"{_prefix(path)}*"):
        old.unlink(missing_ok=True)


def _keep(kept: Path, made: bytes, documents: Path) -> None:
    try:
        kept.parent.mkdir(exist_ok=True)
        # Undoing an import, for one, takes documents away without a word to `forget`.
        there = {_name(p) for p in documents.iterdir() if p.is_file()}
        for old in kept.parent.iterdir():
            if old.name.rpartition("-")[0] not in there:
                old.unlink(missing_ok=True)
        part = kept.with_name(f"part-{kept.name}")
        part.write_bytes(made)
        os.replace(part, kept)
    except OSError:                 # a full disk does not take the picture away
        pass


def _folder(path: Path) -> Path:
    return path.parent.parent / FOLDER


def _prefix(path: Path) -> str:
    return hashlib.sha256(path.name.encode()).hexdigest()[:24] + "-"


def _name(path: Path) -> str:
    return _prefix(path) + _version(path)


def _version(path: Path) -> str:
    stat = path.stat()
    return f"{stat.st_mtime_ns:x}.{stat.st_size:x}"


def _is_pdf(path: Path) -> bool:
    with open(path, "rb") as file:
        return b"%PDF-" in file.read(1024)


def _is_picture(path: Path) -> bool:
    try:
        with Image.open(path, formats=FORMATS) as image:
            return image.width * image.height <= MOST_PIXELS
    except Exception:
        return False


def _jpeg(image: Image.Image) -> bytes:
    """On white where it is transparent."""
    if image.mode.startswith("I;16"):
        image = image.point(lambda v: v / 256).convert("L")
    if image.mode in ("RGBA", "LA", "PA") or "transparency" in image.info:
        image = image.convert("RGBA")
        white = Image.new("RGB", image.size, "white")
        white.paste(image, mask=image.getchannel("A"))
        image = white
    out = io.BytesIO()
    image = image.convert("RGB")
    image.info = {}
    image.save(out, "JPEG", quality=85)
    return out.getvalue()


def _of_picture(path: Path, longest: int) -> bytes:
    with Image.open(path, formats=FORMATS) as image:
        if image.width * image.height > MOST_PIXELS:
            raise ValueError("too large")
        image.draft("RGB", (longest, longest))      # a large JPEG is read smaller at once
        if image.mode in ("P", "1"):                # these two are not smoothed when made smaller
            image = image.convert("RGBA" if "transparency" in image.info else "RGB" if image.mode == "P" else "L")
        image.thumbnail((longest, longest))
        return _jpeg(ImageOps.exif_transpose(image))


def _pdf(file):
    import pypdfium2        # here, because the hub imports the app's handlers and does not have it
    return closing(pypdfium2.PdfDocument(file))


def _pages(path: Path) -> int:
    # From an open file and not by name: Windows reads a name in its own encoding.
    with _one_at_a_time, open(path, "rb") as file, _pdf(file) as pdf:
        return len(pdf)


def _of_pdf(path: Path, longest: int) -> bytes:
    """The caller holds the lock. What is drawn has the asked size, however large the page says it is."""
    with open(path, "rb") as file, _pdf(file) as pdf, closing(pdf[0]) as page:
        width, height = page.get_size()
        if not (width > 0 and height > 0):
            raise ValueError("a page without a size")
        with closing(page.render(scale=longest / max(width, height))) as bitmap:
            return _jpeg(bitmap.to_pil())


def _text(path: Path) -> dict:
    with open(path, "rb") as file:
        start = file.read(TEXT_LENGTH * 4 + 1)
    whole = len(start) <= TEXT_LENGTH * 4
    if b"\0" in start:
        return {}
    try:
        text = start.decode("utf-8-sig")
    except UnicodeDecodeError as error:
        # The end may be cut in the middle of a letter. Else it is a Hungarian text of an old Windows.
        if not whole and error.start > len(start) - 4:
            text = start[:error.start].decode("utf-8-sig")
        elif path.suffix.lower() in (".txt", ".md", ".csv"):
            text = start.decode("cp1250", "replace")
        else:
            return {}
    text = text.strip()
    if not text or text.startswith(("<", "{\\rtf")):      # markup is no text to read
        return {}
    return {"look": "text", "text": text[:TEXT_LENGTH], "cut": not whole or len(text) > TEXT_LENGTH}
