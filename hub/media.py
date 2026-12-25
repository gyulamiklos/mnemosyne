"""A file somebody adds to the tree: what it is by its content, and a photo without its metadata."""

import io
from dataclasses import dataclass
from datetime import datetime
from pathlib import Path

from anyio import CapacityLimiter, to_thread
from PIL import Image, ImageCms, ImageOps

from . import access
from .submissions import MAX_RECORDING_BYTES, Refused, photo_type, recording_type

QUALITY = 92
EXIF_PART, TAKEN, DIGITIZED = 0x8769, 0x9003, 0x9004
_limiter: CapacityLimiter | None = None


@dataclass(frozen=True)
class Media:
    path: Path              # what is stored, beside the file that was received
    mime: str
    taken: datetime | None = None

    def filename(self, given: str) -> str:
        """The sender's name for it, with the ending of what it is now."""
        name = given.replace("\\", "/").rpartition("/")[2]
        stem = "".join(c for c in Path(name).stem if c.isprintable()).strip(" .")
        return f"{stem or 'file'}{self.path.suffix}"


async def one_at_a_time(work, *args):
    """A large photo takes some hundred megabytes while it is open."""
    global _limiter
    if _limiter is None:
        _limiter = CapacityLimiter(1)
    return await to_thread.run_sync(work, *args, limiter=_limiter)


def photo(received: Path) -> Media:
    """Drawn anew from its pixels, upright, so nothing else of the file is left: no place, no
    camera, nothing appended. Only the time it was taken is read before that."""
    photo_type(received)
    try:
        with Image.open(received, formats=["JPEG", "PNG", "WEBP", "HEIF"]) as picture:
            taken = _taken(picture)
            picture.load()      # it is saved after the file is closed
            ImageOps.exif_transpose(picture, in_place=True)
            pixels = _plain(picture)
    except (OSError, ValueError, RuntimeError, EOFError, SyntaxError, Image.DecompressionBombError):
        raise Refused(422, "The picture is damaged")
    path = received.with_name(f"{access.new_id()}.jpg")
    pixels.save(path, "JPEG", quality=QUALITY)
    return Media(path, "image/jpeg", taken)


def taken(path: Path) -> datetime | None:
    """From the header alone, without decoding the picture."""
    try:
        with Image.open(path, formats=["JPEG", "PNG", "WEBP", "HEIF"]) as picture:
            return _taken(picture)
    except Exception:       # whatever is wrong with it shows when somebody looks at it
        return None


def _taken(picture: Image.Image) -> datetime | None:
    try:
        said = picture.getexif().get_ifd(EXIF_PART)
        return datetime.strptime(str(said.get(TAKEN) or said.get(DIGITIZED)), "%Y:%m:%d %H:%M:%S")
    except Exception:       # whatever a camera wrote there, the photo is worth having
        return None


def _plain(picture: Image.Image) -> Image.Image:
    """RGB in the colours every browser means, on white where it was transparent."""
    profile = picture.info.get("icc_profile")
    if profile and picture.mode in ("RGB", "CMYK", "L"):
        try:
            picture = ImageCms.profileToProfile(picture, ImageCms.ImageCmsProfile(io.BytesIO(profile)),
                                                ImageCms.createProfile("sRGB"), outputMode="RGB")
        except (ImageCms.PyCMSError, OSError, ValueError):
            pass
    if picture.mode in ("RGBA", "LA", "PA") or "transparency" in picture.info:
        picture = picture.convert("RGBA")
        out = Image.new("RGB", picture.size, "white")
        out.paste(picture, mask=picture.getchannel("A"))
        return out
    # Not a second one of the same size: the largest allowed takes 480 MB. `convert` hands on the
    # comment and the rest of `info`, so what comes out says nothing about itself.
    out = picture if picture.mode == "RGB" else picture.convert("RGB")
    out.info = {}
    return out


def preview(received: Path, longest: int) -> bytes:
    """A photo that waits for a decision, as the page can show it: a browser may not know HEIC."""
    photo_type(received)
    out = io.BytesIO()
    try:
        with Image.open(received, formats=["JPEG", "PNG", "WEBP", "HEIF"]) as picture:
            picture.draft("RGB", (longest, longest))      # a large JPEG is read smaller at once
            picture.thumbnail((longest, longest))
            ImageOps.exif_transpose(picture, in_place=True)
            _plain(picture).save(out, "JPEG", quality=85)
    except (OSError, ValueError, RuntimeError, EOFError, SyntaxError, Image.DecompressionBombError):
        raise Refused(422, "The picture is damaged")
    return out.getvalue()


def document(received: Path) -> Media:
    """A photo or scan, a PDF, a sound or a plain text. Everything else is refused."""
    with open(received, "rb") as file:
        start = file.read(4096)
    if start.startswith(b"%PDF-"):
        return _named(received, "pdf", "application/pdf")
    if start.startswith(b"ID3") or start[:2] in (b"\xff\xfb", b"\xff\xf3", b"\xff\xf2"):
        return _sound(received, "mp3", "audio/mpeg")
    if start.startswith(b"RIFF") and start[8:12] == b"WAVE":
        return _sound(received, "wav", "audio/wav")
    try:
        return photo(received)
    except Refused as error:
        if error.status != 415:
            raise
    if received.stat().st_size <= MAX_RECORDING_BYTES:
        try:
            mime, ending = recording_type(received)
            return _named(received, ending, mime)
        except Refused:
            pass
    if start and _is_text(received):
        return _named(received, "txt", "text/plain")
    raise Refused(415, "Not a photo, PDF, recording or plain text")


def _sound(received: Path, ending: str, mime: str) -> Media:
    if received.stat().st_size > MAX_RECORDING_BYTES:
        raise Refused(413, "The file is too large")
    return _named(received, ending, mime)


def _named(received: Path, ending: str, mime: str) -> Media:
    path = received.with_name(f"{access.new_id()}.{ending}")
    received.rename(path)
    return Media(path, mime)


def _is_text(path: Path) -> bool:
    try:
        text = path.read_bytes().decode("utf-8")
    except UnicodeDecodeError:
        return False
    return all(c.isprintable() or c in "\t\r\n\f\ufeff" for c in text)
