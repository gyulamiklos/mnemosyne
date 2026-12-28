import hashlib
import json
import threading
import traceback
import uuid
from datetime import datetime
from pathlib import Path

import numpy as np

from .image_utils import load_image_bgr, IMAGE_EXTENSIONS

DHASH_NEAR_DUP_THRESHOLD = 5  # Hamming distance ≤ 5 → near-duplicate


def _sha256_file(path: Path) -> str | None:
    try:
        h = hashlib.sha256()
        with open(path, 'rb') as f:
            for chunk in iter(lambda: f.read(65536), b''):
                h.update(chunk)
        return h.hexdigest()
    except Exception:
        return None


def _compute_dhash(pil_image, size: int = 8) -> int:
    """64-bit difference hash stored as signed int64 (SQLite compatible)."""
    from PIL import Image
    gray = pil_image.convert('L').resize((size + 1, size), Image.Resampling.LANCZOS)
    pixels = list(gray.getdata())
    val = 0
    for row in range(size):
        for col in range(size):
            if pixels[row * (size + 1) + col] < pixels[row * (size + 1) + col + 1]:
                val |= 1 << (row * size + col)
    # Convert unsigned 64-bit to signed so SQLite INTEGER doesn't overflow
    return val if val < (1 << 63) else val - (1 << 64)


def _hamming(a: int, b: int) -> int:
    # Mask to 64 bits before XOR — handles signed values read back from SQLite
    return bin((a & 0xFFFFFFFFFFFFFFFF) ^ (b & 0xFFFFFFFFFFFFFFFF)).count('1')

_face_app = None
_face_app_lock = threading.Lock()


class _State:
    def __init__(self):
        self.lock = threading.Lock()
        self.running = False
        self.stop_requested = False
        self.processed = 0
        self.total = 0
        self.errors = 0
        self.dupes_skipped = 0
        self.not_found = 0
        self.current_path: str | None = None
        self.error: str | None = None       # what ended the scan before its end


_state = _State()
_thread: threading.Thread | None = None


def _get_face_app(det_size: int = 640):
    global _face_app
    with _face_app_lock:
        if _face_app is None:
            from insightface.app import FaceAnalysis
            app = FaceAnalysis(name="buffalo_l", providers=["CPUExecutionProvider"])
            app.prepare(ctx_id=0, det_size=(det_size, det_size))
            _face_app = app
    return _face_app


def _extract_exif_date(path: Path) -> datetime | None:
    try:
        from PIL import Image
        pil = Image.open(path)
        exif = pil._getexif()
        if exif:
            date_str = exif.get(36867) or exif.get(36868)  # DateTimeOriginal / DateTimeDigitized
            if date_str:
                return datetime.strptime(str(date_str), "%Y:%m:%d %H:%M:%S")
    except Exception:
        pass
    return None


def _extract_meta_json(path: Path) -> str | None:
    """Return a JSON string with width, height, make, model from EXIF."""
    import json as _json
    try:
        from PIL import Image
        pil = Image.open(path)
        w, h = pil.size
        meta: dict = {"width": w, "height": h}
        try:
            exif = pil._getexif()
            if exif:
                if exif.get(271): meta["make"]  = str(exif[271]).strip()
                if exif.get(272): meta["model"] = str(exif[272]).strip()
        except Exception:
            pass
        return _json.dumps(meta)
    except Exception:
        return None


def new_image(path: Path, content_hash: str | None, root_id: int | None, root_location: str,
              original_id: int | None = None):
    """The row of a photo that has just been found, waiting for its faces to be looked for
    unless it is an exact copy of `original_id`."""
    from . import library_roots
    from .database import Image as DBImage
    return DBImage(
        path=str(path), mtime=path.stat().st_mtime,
        root_id=root_id,
        rel_path=library_roots.relative_to(str(path), root_location),
        scan_status="exact_duplicate" if original_id else "pending",
        stable_id=str(uuid.uuid4()),
        content_hash=content_hash,
        source_path=str(path),
        duplicate_of=original_id,
    )


def _register(db, root: Path, skip_duplicates: bool) -> None:
    """Phase 1: walk the folder, and register new and changed images as pending."""
    from .database import Image as DBImage, Face as DBFace

    all_paths = []
    for p in root.rglob("*"):
        if _state.stop_requested:
            return
        try:
            if p.suffix.lower() in IMAGE_EXTENSIONS and p.is_file():
                all_paths.append(p)
        except OSError:
            continue        # one entry that cannot be read must not end the scan of the others
    all_paths.sort()

    # The library root new images attach to: the reachable root that holds
    # this folder, or a new root at the folder itself.
    from . import library_roots
    _pid, _pdir, _roots_cfg = library_roots.active_context()
    scan_root_id, scan_root_loc = library_roots.root_for_folder(db, str(root), _pdir, _roots_cfg)
    db.commit()

    # Build a map of content_hash → id for already-completed images (exact dup detection)
    done_hashes: dict[str, int] = {
        row.content_hash: row.id
        for row in db.query(DBImage).filter(
            DBImage.content_hash.isnot(None),
            DBImage.scan_status.in_(["done", "no_face"]),
        ).all()
        if row.content_hash
    }

    for p in all_paths:
        if _state.stop_requested:
            db.commit()
            return
        try:
            mtime = p.stat().st_mtime
        except OSError:
            continue
        existing = db.query(DBImage).filter(DBImage.path == str(p)).first()
        if existing is None:
            chash = _sha256_file(p)
            orig_id = done_hashes.get(chash) if chash else None
            if orig_id and skip_duplicates:
                with _state.lock:
                    _state.dupes_skipped += 1
                continue  # don't even record it
            db.add(new_image(p, chash, scan_root_id, scan_root_loc, orig_id))
            if orig_id:
                with _state.lock:
                    _state.dupes_skipped += 1
        elif existing.mtime != mtime and existing.content_hash \
                and _sha256_file(p) == existing.content_hash:
            # Same bytes, new timestamp: the file was copied or moved to
            # another drive or machine, which rarely preserves mtime. The
            # faces found on it are still right — keep them.
            existing.mtime = mtime
        elif existing.mtime != mtime:
            db.query(DBFace).filter(DBFace.image_id == existing.id).delete()
            existing.mtime = mtime
            existing.scan_status = "pending"
            existing.scanned_at = None
            existing.exif_date = None       # of the file that was there before
            existing.error_msg = None
            existing.phash = None
            existing.duplicate_of = None
            existing.content_hash = _sha256_file(p)
        elif existing.stable_id is None:
            existing.stable_id = str(uuid.uuid4())
            existing.content_hash = _sha256_file(p)
            existing.source_path = existing.source_path or str(p)

    # Mark images under this root whose file is gone (and clear the mark on
    # those that are back). Never delete: see maintenance.py. The separator
    # check keeps a sibling folder that merely shares the prefix
    # ("/photos/2020" vs "/photos/2020-old") out of it.
    root_prefix = str(root).rstrip("/\\")
    under_root = [
        img for img in db.query(DBImage).all()
        if img.path.startswith(root_prefix)
        and img.path[len(root_prefix):len(root_prefix) + 1] in ("/", "\\")
    ]
    from .maintenance import mark_missing
    mark_missing(db, under_root)


def _add_faces(db, image_id: int, faces) -> None:
    """The faces found on a photo. One that came from the hub has a name but no embedding:
    it gets the embedding and keeps its name, instead of standing there twice."""
    from .database import Face as DBFace
    from .merge_import import _overlap

    named = [f for f in db.query(DBFace).filter(DBFace.image_id == image_id).all() if not f.embedding]
    for face in faces:
        if face.embedding is None:
            continue
        box, embedding = face.bbox.tolist(), face.embedding.astype(np.float32).tobytes()
        same = max(named, key=lambda f: _overlap(json.loads(f.bbox_json), box), default=None)
        if same is not None and _overlap(json.loads(same.bbox_json), box) >= 0.5:
            same.embedding, same.det_score = embedding, float(face.det_score)
            named.remove(same)
        else:
            db.add(DBFace(image_id=image_id, bbox_json=json.dumps(box), embedding=embedding,
                          det_score=float(face.det_score)))


def _run(root_path: str | None, session_factory, det_size: int, skip_duplicates: bool = False):
    db = session_factory()
    try:
        # What waits already comes first: looking through a large folder takes minutes,
        # and whatever goes wrong there must not keep these from being scanned.
        _scan_waiting(db, det_size)
        if root_path is not None and not _state.stop_requested:
            with _state.lock:
                _state.current_path = root_path
            _register(db, Path(root_path), skip_duplicates)
            if not _state.stop_requested:
                _scan_waiting(db, det_size)
    except Exception as e:
        traceback.print_exc()
        with _state.lock:
            _state.error = (str(e) or type(e).__name__)[:500]
    finally:
        db.close()
        with _state.lock:
            _state.running = False
            _state.stop_requested = False


def _scan_waiting(db, det_size: int) -> None:
    """Phase 2: look for faces on the pending images, one by one."""
    from .database import Image as DBImage, Face as DBFace

    pending = db.query(DBImage.id, DBImage.path).filter(DBImage.scan_status == "pending").all()
    # One on a drive that is not plugged in keeps waiting: an error would stay on it,
    # because no later scan takes it up again.
    pending_ids = [row.id for row in pending if Path(row.path).is_file()]
    with _state.lock:
        _state.total += len(pending_ids)
        _state.not_found = len(pending) - len(pending_ids)
    if not pending_ids:
        return

    app = _get_face_app(det_size)

    # Load existing phashes from DB for near-duplicate detection
    known_phashes: dict[int, int] = {
        row.phash: row.id
        for row in db.query(DBImage).filter(
            DBImage.phash.isnot(None),
            DBImage.scan_status.in_(["done", "no_face"]),
        ).all()
        if row.phash is not None
    }

    for img_id in pending_ids:
        if _state.stop_requested:
            break

        img_rec = db.get(DBImage, img_id)
        if img_rec is None:
            continue

        with _state.lock:
            _state.current_path = img_rec.path

        try:
            bgr = load_image_bgr(Path(img_rec.path))
            if bgr is None or bgr.shape[0] < 32 or bgr.shape[1] < 32:
                img_rec.scan_status = "error"
                img_rec.error_msg = "Cannot load or image too small"
                db.commit()
                with _state.lock:
                    _state.processed += 1
                    _state.errors += 1
                continue

            # Compute perceptual hash for near-duplicate detection
            try:
                from PIL import Image as PILImage
                pil = PILImage.fromarray(bgr[..., ::-1])  # BGR → RGB
                phash_val = _compute_dhash(pil)
            except Exception:
                phash_val = None

            # Check for near-duplicate
            near_dup_id: int | None = None
            if phash_val is not None:
                for existing_phash, existing_id in known_phashes.items():
                    if _hamming(phash_val, existing_phash) <= DHASH_NEAR_DUP_THRESHOLD:
                        near_dup_id = existing_id
                        break

            img_rec.phash = phash_val

            if near_dup_id is not None:
                img_rec.scan_status = "near_duplicate"
                img_rec.duplicate_of = near_dup_id
                img_rec.scanned_at = datetime.utcnow()
                img_rec.exif_date = _extract_exif_date(Path(img_rec.path)) or img_rec.exif_date
                img_rec.meta_json = _extract_meta_json(Path(img_rec.path))
                db.commit()
                with _state.lock:
                    _state.dupes_skipped += 1
                    _state.processed += 1
                continue

            faces = app.get(bgr)

            img_rec.scanned_at = datetime.utcnow()
            # A photo from the hub has its date in the database only: the file came without metadata.
            img_rec.exif_date  = _extract_exif_date(Path(img_rec.path)) or img_rec.exif_date
            img_rec.meta_json  = _extract_meta_json(Path(img_rec.path))
            # One named on the hub stays a face, also if the model does not see it.
            if not faces and not db.query(DBFace.id).filter(DBFace.image_id == img_id, DBFace.embedding == b"").first():
                img_rec.scan_status = "no_face"
            else:
                img_rec.scan_status = "done"
                _add_faces(db, img_id, faces)

            db.commit()

            # Add to known phashes so subsequent images can match against it
            if phash_val is not None:
                known_phashes[phash_val] = img_id

        except Exception as e:
            try:
                db.rollback()
                img_rec = db.get(DBImage, img_id)
                if img_rec:
                    img_rec.scan_status = "error"
                    img_rec.error_msg = str(e)[:500]
                    db.commit()
            except Exception:
                db.rollback()
            with _state.lock:
                _state.errors += 1

        with _state.lock:
            _state.processed += 1


def start_scan(root_path: str | None, session_factory, det_size: int = 640, skip_duplicates: bool = False) -> tuple[bool, str]:
    """Scan a folder, or with None only the photos of the library that still wait for it."""
    global _thread
    with _state.lock:
        if _state.running:
            return False, "Scanner is already running"
        _state.running = True
        _state.stop_requested = False
        _state.processed = _state.total = _state.errors = 0
        _state.dupes_skipped = 0
        _state.not_found = 0
        _state.error = None
        _state.current_path = root_path

    _thread = threading.Thread(
        target=_run,
        args=(root_path, session_factory, det_size, skip_duplicates),
        daemon=True,
        name="face-scanner",
    )
    _thread.start()
    return True, "Started"


def stop_scan() -> tuple[bool, str]:
    with _state.lock:
        if not _state.running:
            return False, "Scanner is not running"
        _state.stop_requested = True
    return True, "Stop requested"


def get_status() -> dict:
    with _state.lock:
        return {
            "running": _state.running,
            "processed": _state.processed,
            "total": _state.total,
            "errors": _state.errors,
            "dupes_skipped": _state.dupes_skipped,
            "not_found": _state.not_found,
            "current_path": _state.current_path,
            "error": _state.error,
        }
