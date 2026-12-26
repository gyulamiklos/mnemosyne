"""The hub's tree as a package, for a desktop app that takes changes home.

The opposite of `live.receive`: the same format that an app sends, made by the same module, so an
app checks it as it checks any other. A photo travels as the hub has it; `original_hash` is what
its sender knows it by.
"""

import hashlib
import json
import sqlite3
import zipfile
from contextlib import closing
from datetime import datetime, timezone
from pathlib import Path

from PIL import Image

from . import live, package_format as fmt

QUALITY = 85


def write(project: live.HubProject, branch_id: str, title: str, folder: Path) -> Path:
    """The ZIP, in `folder`. While it is made nobody may remove files (`live.changing`)."""
    with closing(live.read_only(project.folder / live.DB_NAME)) as db:
        tables = _rows(db)
    files: dict[str, Path] = {}
    scale: dict[int, float] = {}       # a photo somebody added on the hub can be larger than one in a package
    for image in tables["images"]:
        source, name = project.image_file(image.pop("path")), image["stable_id"]
        files[f"images/{name}.jpg"], (image["width"], image["height"]), scale[image["id"]] = _within(source, fmt.WEB_EDGE, folder, name)
        files[f"thumbs/{name}.jpg"], _, _ = _within(source, fmt.THUMB_EDGE, folder, name)
        image["original_hash"], image["content_hash"] = image["content_hash"], _sha256(files[f"images/{name}.jpg"])
    for face in tables["faces"]:
        if (factor := scale[face["image_id"]]) != 1:
            face["bbox_json"] = json.dumps([round(v * factor) for v in json.loads(face["bbox_json"])])
    pages: dict[int, int] = {}
    owner = {d["id"]: d["stable_id"] for d in tables["documents"]}
    for row, name in [(d, d["stable_id"]) for d in tables["documents"]] + [
            (f, None) for f in sorted(tables["document_files"], key=lambda f: (f["sort_order"] or 0, f["id"]))]:
        if name is None:
            pages[row["document_id"]] = pages.get(row["document_id"], 1) + 1
            name = f"{owner[row['document_id']]}-{pages[row['document_id']]}"
        source = project.documents / row["stored_name"]
        row["stored_name"] = name + source.suffix if source.is_file() else ""
        if row["stored_name"]:
            files[f"documents/{row['stored_name']}"] = source
    used = {d["doc_type"] for d in tables["documents"]}
    tables["document_types"] = [t for t in tables["document_types"] if t["key"] in used]
    fmt.drop_loose_rows(tables)

    packed = folder / fmt.DATABASE
    with closing(sqlite3.connect(packed)) as db:
        number = fmt.format_of(tables)
        fmt.create_tables(db, number)
        fmt.insert_rows(db, {t: [tuple(r[c] for c in fmt.TABLES[t]) for r in rows] for t, rows in tables.items()}, number)
        db.commit()
        if fmt.check_rows(db) != set(files):
            raise fmt.PackageError("the files do not match the tables")
        rows = fmt.read_rows(db)
    manifest = {"format": number, "branch_id": branch_id, "title": title, "counts": fmt.counts(rows)}
    manifest["digest"] = fmt.digest(manifest, rows, {name: _sha256(path) for name, path in files.items()})
    manifest["published_at"] = datetime.now(timezone.utc).isoformat(timespec="seconds")
    archive = folder / "package.zip"
    with zipfile.ZipFile(archive, "w", zipfile.ZIP_STORED, allowZip64=True) as zf:
        zf.writestr(fmt.MANIFEST, json.dumps(manifest, ensure_ascii=False))
        zf.write(packed, fmt.DATABASE)
        for name, path in sorted(files.items()):
            zf.write(path, name)
    return archive


def _rows(db: sqlite3.Connection) -> dict[str, list[dict]]:
    live.refuse_private(db)
    out = {}
    for table, columns in fmt.TABLES.items():
        taken = ["path" if c == "original_hash" else c for c in columns if c not in ("width", "height")] \
            if table == "images" else list(columns)
        out[table] = [dict.fromkeys(columns) | dict(zip(taken, r)) for r in db.execute(f"SELECT {', '.join(taken)} FROM {table}")]
    # A cluster nobody is named on says nothing, and the faces in it are the unnamed ones.
    out["clusters"] = [c for c in out["clusters"] if c["person_id"] is not None]
    named = {c["id"] for c in out["clusters"]}
    dismissed = {n for (n,) in db.execute("SELECT id FROM faces WHERE dismissed")}
    out["faces"] = [f | {"cluster_id": f["cluster_id"] if f["cluster_id"] in named else None}
                    for f in out["faces"] if f["id"] not in dismissed]
    return out


def _within(source: Path, edge: int, folder: Path, name: str) -> tuple[Path, tuple[int, int], float]:
    with Image.open(source) as picture:
        width = picture.width
        if max(picture.size) <= edge:
            return source, picture.size, 1
        picture.thumbnail((edge, edge), Image.Resampling.LANCZOS)
        smaller = folder / f"{name}-{edge}.jpg"
        picture.save(smaller, "JPEG", quality=QUALITY)
        return smaller, picture.size, picture.width / width


def _sha256(path: Path) -> str:
    with open(path, "rb") as file:
        return hashlib.file_digest(file, "sha256").hexdigest()
