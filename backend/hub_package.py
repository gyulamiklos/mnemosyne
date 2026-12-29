"""Build the package a hub shows to relatives, and send it.

The existing export filter decides what may leave (`build_export_db`). What it returns is
then projected through the allowlist in `hub/package_format.py`: a new database is made and
only named tables and columns are copied into it, so a column added to the project later
stays home until somebody adds it there.

Pictures are encoded again from their pixels. That is what takes the location, the camera
and everything else out of them. Text documents are cleaned of mentions of absent people
like the texts in the database. Other files travel byte for byte, see docs/development.md, *Family hub*.
"""

import hashlib
import json
import os
import re
import sqlite3
import tempfile
import zipfile
from dataclasses import dataclass, field
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Callable

import cv2
from PIL import Image as Pil

from hub import package_format as fmt
from . import export_utils, privacy
from .hub_client import HubError, an_object, api_of, open_request, read_answer  # noqa: F401  (callers catch hub_package.HubError)
from .image_utils import IMAGE_EXTENSIONS, load_image_bgr

WEB_QUALITY = 85
SCAN_QUALITY = 92      # a page somebody wants to read


@dataclass
class Built:
    path: Path | None      # None when only the contents were asked for
    manifest: dict
    # What the filter let through but could not be packed: {"kind", "id", "reason"}
    left_out: list[dict] = field(default_factory=list)
    inspected: Any = None  # what `inspect` made of the package's database


class NotAsReviewed(Exception):
    """The project or the profile changed since the user looked at the package."""


Progress = Callable[[str, int, int], None]


# ── pictures ──────────────────────────────────────────────────────────────────

def _sha256(path: Path) -> str:
    with open(path, "rb") as f:
        return hashlib.file_digest(f, "sha256").hexdigest()


def _write_jpeg(pixels, edge: int | None, quality: int, dest: Path) -> tuple[int, int]:
    """Written beside `dest` and moved, so the cache never holds half a file."""
    height, width = pixels.shape[:2]
    if edge and max(height, width) > edge:
        scale = edge / max(height, width)
        width, height = max(1, round(width * scale)), max(1, round(height * scale))
        pixels = cv2.resize(pixels, (width, height), interpolation=cv2.INTER_AREA)
    ok, data = cv2.imencode(".jpg", pixels, [cv2.IMWRITE_JPEG_QUALITY, quality])
    if not ok:
        raise ValueError("not encodable")
    part = dest.with_name(f"{dest.name}.{os.getpid()}.part")
    part.write_bytes(data.tobytes())
    os.replace(part, dest)
    return width, height


def _photo(source: Path, original_hash: str, cache: Path) -> dict | None:
    """The web image and the thumbnail of a photo, from the cache or made now."""
    note = cache / f"{original_hash}-{fmt.WEB_EDGE}-{fmt.THUMB_EDGE}.json"
    web = cache / f"{original_hash}-{fmt.WEB_EDGE}.jpg"
    thumb = cache / f"{original_hash}-{fmt.THUMB_EDGE}.jpg"
    if not (note.exists() and web.exists() and thumb.exists()):
        # The scanner's own loader: the face boxes are in the coordinates it produces.
        pixels = load_image_bgr(source)
        if pixels is None:
            return None
        web_size = _write_jpeg(pixels, fmt.WEB_EDGE, WEB_QUALITY, web)
        _write_jpeg(pixels, fmt.THUMB_EDGE, WEB_QUALITY, thumb)
        # Last: its presence says that the other two are complete.
        note.write_text(json.dumps({
            "original_size": [pixels.shape[1], pixels.shape[0]], "web_size": web_size,
            "web_hash": _sha256(web), "thumb_hash": _sha256(thumb)}))
    return {"web": web, "thumb": thumb, **json.loads(note.read_text())}


def _scan(source: Path, cache: Path) -> Path | None:
    """A picture that is a document: full size, so that it stays readable."""
    dest = cache / f"{_sha256(source)}-full.jpg"
    if not dest.exists():
        pixels = load_image_bgr(source)
        if pixels is None:
            return None
        _write_jpeg(pixels, None, SCAN_QUALITY, dest)
    return dest


def _several_pages(path: Path) -> bool:
    try:
        with Pil.open(path) as img:
            return getattr(img, "n_frames", 1) > 1 and img.format == "TIFF"
    except Exception:
        return False


# ── the projection ────────────────────────────────────────────────────────────

# Columns the package has and a project does not.
_ADDED = {"images": {"original_hash", "width", "height"}}


def _project(conn: sqlite3.Connection) -> dict[str, list[dict]]:
    tables = {}
    for table, columns in fmt.TABLES.items():
        taken = [c for c in columns if c not in _ADDED.get(table, ())]
        tables[table] = [dict.fromkeys(columns) | dict(zip(taken, r)) for r in conn.execute(
            f"SELECT {', '.join(taken)} FROM {table}")]
    return tables


def _unnamed_faces(source: sqlite3.Connection) -> set[int]:
    """Faces nobody has named, which is something only the project itself can tell.

    The filter moves the faces of people who stay home to the unknown ones, and asking the
    family "Who is this?" about those would give away exactly what was held back.
    """
    return {r[0] for r in source.execute(
        """SELECT f.id FROM faces f LEFT JOIN clusters c ON c.id = f.cluster_id
           WHERE f.dismissed = 0
             AND (f.cluster_id IS NULL OR c.label = -1
                  OR (c.id IS NOT NULL AND c.person_id IS NULL AND c.is_private = 0))""")}


def web_box(box: list[float], original_size: list[int], web_size: list[int]) -> list[int]:
    """A face box of the project, in the picture the hub shows."""
    (width, height), (web_width, web_height) = original_size, web_size
    x1, y1, x2, y2 = box
    return [round(min(max(v, 0), size) * web / size) for v, size, web in
            ((x1, width, web_width), (y1, height, web_height),
             (x2, width, web_width), (y2, height, web_height))]


def photo_sizes(source: Path, original_hash: str, cache_dir: Path) -> tuple[list[int], list[int]] | None:
    """The original and the web size of a photo. Quick for one that was published, even when
    the folder it lives in is not there at the moment."""
    cache_dir.mkdir(parents=True, exist_ok=True)
    made = _photo(source, original_hash, cache_dir)
    return (made["original_size"], made["web_size"]) if made else None


def _place_faces(tables: dict[str, list[dict]], unnamed: set[int], photos: dict[int, dict]) -> None:
    placeholders = {p["id"] for p in tables["persons"] if p["is_placeholder"]}
    tables["clusters"] = [c for c in tables["clusters"] if c["label"] != -1
                          and c["person_id"] is not None and c["person_id"] not in placeholders]
    named = {c["id"] for c in tables["clusters"]}
    faces = []
    for face in tables["faces"]:
        photo = photos[face["image_id"]]
        if face["cluster_id"] not in named:
            if face["id"] not in unnamed:
                continue
            face["cluster_id"] = None
        face["bbox_json"] = json.dumps(web_box(
            json.loads(face["bbox_json"]), photo["original_size"], photo["web_size"]))
        faces.append(face)
    tables["faces"] = faces


def _file_name(name: str | None) -> str | None:
    """Without the folders an import may have left in it."""
    return re.split(r"[\\/]", name)[-1] if name else name


def web_address(url: str | None) -> str | None:
    """None for anything else: it may be a path on this machine."""
    return url if re.match(r"https?://|www\.", url or "", re.I) else None


def _pack_documents(tables: dict[str, list[dict]], docs_dir: Path, work: Path, cache: Path,
                    clean_text, left_out: list[dict]) -> dict[str, Path]:
    """Give every document file its name in the package, and return {entry: file}."""
    files: dict[str, Path] = {}
    of_document = {d["id"]: d for d in tables["documents"]}
    extras: dict[int, int] = {}
    jobs = [(d, d, d["stable_id"]) for d in tables["documents"]]
    for extra in sorted(tables["document_files"], key=lambda f: (f["sort_order"] or 0, f["id"])):
        document = of_document.get(extra["document_id"])
        if document is not None:
            number = extras[document["id"]] = extras.get(document["id"], 1) + 1
            jobs.append((extra, document, f"{document['stable_id']}-{number}"))

    for row, document, name in jobs:
        source = docs_dir / _file_name(row["stored_name"])
        suffix = source.suffix.lower()
        row["filename"] = _file_name(row["filename"])
        row["stored_name"] = ""
        is_picture = suffix in IMAGE_EXTENSIONS or (row["mime_type"] or "").startswith("image/")
        reason = None
        if not source.is_file():
            reason = "file not found"
        elif is_picture and _several_pages(source):
            reason = "several pages in one image file"
        elif is_picture:
            packed = _scan(source, cache)
            if packed is None:
                reason = "picture not readable"
            else:
                suffix, row["mime_type"] = ".jpg", "image/jpeg"
                row["filename"] = str(Path(row["filename"] or name).with_suffix(".jpg"))
        elif document["is_text"] and row is document:
            packed = work / f"text-{name}"
            text = source.read_text(encoding="utf-8", errors="replace")
            packed.write_text(clean_text(text), encoding="utf-8")
        else:
            packed = source
        if reason:
            left_out.append({"kind": "documents", "id": document["id"], "reason": reason})
            continue
        if not re.fullmatch(r"\.[a-z0-9]{1,10}", suffix):
            suffix = ""
        row["stored_name"] = name + suffix
        files[f"documents/{row['stored_name']}"] = packed
    return files


def build(source_db: Path, dest: Path | None, branch_id: str, title: str, cache_dir: Path, *,
          published_at: str | None = None, reviewed: str | None = None,
          inspect: Callable[[Path], Any] | None = None, choose: Callable[[dict], None] | None = None, progress: Progress | None = None,
          **selection) -> Built:
    """Write the package for one branch to `dest`.

    Without `dest` everything is made except the ZIP. `inspect` is called with the finished
    database of the package: that is what the user reviews. The digest covers the database
    and every file, so with `reviewed` the package is written only if it is exactly the one
    the user saw; otherwise `NotAsReviewed` is raised. `progress(stage, done, total)` is
    called along the way and may raise to stop the work. `choose` may take rows out of the tables,
    or empty them, before anything is read from a file: then only that much is packed.

    `selection` is what `build_export_db` takes: the resolved share profile, see
    `_share_export_options` in `main.py`. Raises, and leaves no file, if anything in the
    filter or in the check of the result fails.
    """
    progress = progress or (lambda stage, done, total: None)
    cache_dir.mkdir(parents=True, exist_ok=True)
    selection["include_scans"] = False
    left_out: list[dict] = []
    with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as tmp:
        work = Path(tmp)
        # Filter and faces must describe the same moment, so both read one copy.
        export_utils.ensure_stable_ids(source_db)
        frozen, filtered = work / "frozen.db", work / "filtered.db"
        export_utils._vacuum_copy(source_db, frozen)
        originals = export_utils.build_export_db(
            frozen, filtered, selection.pop("cluster_ids", None), hash_missing=False, **selection)

        snapshot, conn = sqlite3.connect(frozen), sqlite3.connect(filtered)
        try:
            unnamed = _unnamed_faces(snapshot)
            recorded = {r[0]: r[1:] for r in conn.execute("SELECT id, content_hash, mtime FROM images")}
            tables = _project(conn)
            absent = export_utils._absence_tests(conn)
        finally:
            snapshot.close()
            conn.close()

        if choose:
            choose(tables)
            wanted = {i["id"] for i in tables["images"]}
            originals = {i: original for i, original in originals.items() if i in wanted}
            people = {p["id"] for p in tables["persons"] if not p["is_placeholder"]}
            documents = {d["id"] for d in tables["documents"]}
            # Of photos only what the filter held back is absent: another one may be on the hub already.
            absent = (lambda i: i not in people), (lambda i: i not in documents), absent[2]
            for row in (r for rows in tables.values() for r in rows):
                row |= {c: privacy.neutralise_mentions(v, *absent)
                        for c, v in row.items() if isinstance(v, str) and "](#" in v}

        photos: dict[int, dict] = {}
        for number, (image_id, (path, _)) in enumerate(originals.items()):
            progress("photos", number, len(originals))
            source, made = Path(path), None
            if source.is_file():
                # The project's hash describes the file it saw. A file touched since is read again.
                known, seen = recorded[image_id]
                original_hash = known if known and source.stat().st_mtime == seen else _sha256(source)
                made = _photo(source, original_hash, cache_dir)
            if made:
                photos[image_id] = {**made, "original_hash": original_hash}
            else:
                left_out.append({"kind": "images", "id": image_id, "reason": "file not found or not readable"})

        tables["images"] = [i for i in tables["images"] if i["id"] in photos]
        fmt.drop_loose_rows(tables)
        _place_faces(tables, unnamed, photos)
        files: dict[str, Path] = {}
        hashes: dict[str, str] = {}
        for image in tables["images"]:
            photo = photos[image["id"]]
            image["original_hash"] = photo["original_hash"]
            image["content_hash"] = photo["web_hash"]
            image["width"], image["height"] = photo["web_size"]
            for folder, kind in (("images", "web"), ("thumbs", "thumb")):
                entry = f"{folder}/{image['stable_id']}.jpg"
                files[entry], hashes[entry] = photo[kind], photo[f"{kind}_hash"]
        progress("documents", 0, 0)
        files |= _pack_documents(
            tables, source_db.parent / "documents", work, cache_dir,
            lambda text: privacy.neutralise_mentions(text, *absent), left_out)
        for source in tables["sources"]:
            source["url"] = web_address(source["url"])
        used = {d["doc_type"] for d in tables["documents"]}
        tables["document_types"] = [t for t in tables["document_types"] if t["key"] in used]
        fmt.drop_loose_rows(tables)

        packed = work / fmt.DATABASE
        conn = sqlite3.connect(packed)
        try:
            number = fmt.format_of(tables)
            fmt.create_tables(conn, number)
            fmt.insert_rows(conn, {t: [tuple(r[c] for c in fmt.TABLES[t]) for r in rows]
                                   for t, rows in tables.items()}, number)
            conn.commit()
            if fmt.check_rows(conn) != set(files):
                raise fmt.PackageError("the files do not match the tables")
            rows = fmt.read_rows(conn)
        finally:
            conn.close()

        manifest = {"format": number, "branch_id": branch_id, "title": title,
                    "counts": fmt.counts(rows)}
        manifest["digest"] = fmt.digest(manifest, rows, {
            name: hashes.get(name) or _sha256(path) for name, path in files.items()})
        if reviewed is not None and manifest["digest"] != reviewed:
            raise NotAsReviewed
        manifest["published_at"] = published_at or datetime.now(timezone.utc).isoformat(timespec="seconds")
        inspected = inspect(packed) if inspect else None
        if dest is None:
            return Built(None, manifest, left_out, inspected)

        progress("packing", 0, 0)
        part = dest.with_name(dest.name + ".part")
        try:
            with zipfile.ZipFile(part, "w", zipfile.ZIP_DEFLATED, allowZip64=True) as zf:
                zf.writestr(fmt.MANIFEST, json.dumps(manifest, ensure_ascii=False, indent=2))
                zf.write(packed, fmt.DATABASE)
                for name, path in sorted(files.items()):
                    zf.write(path, name, zipfile.ZIP_STORED if name.endswith(".jpg") else None)
            os.replace(part, dest)
        finally:
            part.unlink(missing_ok=True)
    return Built(dest, manifest, left_out, inspected)


# ── sending ───────────────────────────────────────────────────────────────────

class _Counted:
    """A file that reports how much of it has been read."""

    def __init__(self, file, size: int, progress: Progress):
        self._file, self._size, self._progress, self._sent = file, size, progress, 0

    def read(self, amount: int = -1) -> bytes:
        data = self._file.read(amount)
        self._sent += len(data)
        self._progress("sending", self._sent, self._size)
        return data


def send(package: Path, hub_url: str, key: str, timeout: float = 600, progress: Progress | None = None,
         to: str = "package") -> dict:
    """Upload the package from disk and return what the hub now shows. `to="live"` makes it the
    tree an empty hub keeps itself, `to="package?first=true"` both that and a published branch.
    With the key of one person it goes to them, to be settled on the hub (`open` questions)."""
    size = package.stat().st_size
    with open(package, "rb") as body:
        with open_request(
                hub_url, key, f"{api_of(key)}/{to}", method="PUT", timeout=timeout,
                body=_Counted(body, size, progress) if progress else body,
                headers={"Content-Type": "application/zip", "Content-Length": str(size)}) as answer:
            return an_object(read_answer(answer))
