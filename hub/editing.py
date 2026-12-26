"""Changes the desktop app has no handler for, or one that needs its own disk and face scan.

Each function gets `backend.main`, whose helpers it uses, and the session on the tree, and
answers like the handlers of the desktop app do.
"""

import json
import uuid
from pathlib import Path

from PIL import Image as Picture
from sqlalchemy import func

from backend.database import Document, DocumentFile, Face, Image, Person
from backend.open_project import image_file

from .media import Media
from .submissions import Refused


def _there(db, kind, number: int):
    row = db.get(kind, number)
    if row is None:
        raise Refused(404, "Not found")
    return row


# --- photos ----------------------------------------------------------------------------

def date_photo(main, db, image_id: int, date: str | None) -> dict:
    """Without a date that of the file is back."""
    _there(db, Image, image_id).given_date = date
    db.commit()
    return main.get_image(image_id, db)


def add_photo(main, db, sha256: str, media: Media, stored_name: str) -> dict:
    """One that is there already is not added again, so sending it twice is no harm."""
    known = db.query(Image).filter(Image.content_hash == sha256).first()
    if known is None:
        stable_id = str(uuid.uuid4())
        known = Image(stable_id=stable_id, path=f"{stable_id}/{stored_name}", content_hash=sha256, mtime=0.0,
                      scan_status="done", exif_date=media.taken)
        db.add(known)
        db.commit()
    return main.get_image(known.id, db)


def add_face(main, db, image_id: int, box: tuple[float, ...], person_id: int) -> dict:
    image = _there(db, Image, image_id)
    _there(db, Person, person_id)
    left, top, right, bottom = (round(v) for v in box)
    file: Path = image_file(image.path)
    if not file.is_file():
        raise Refused(404, "Not found")
    with Picture.open(file) as picture:
        width, height = picture.size
    if not (0 <= left < right <= width and 0 <= top < bottom <= height):
        raise Refused(422, "The box is not on the photo")
    where = json.dumps([left, top, right, bottom])
    if db.query(Face).filter(Face.image_id == image_id, Face.bbox_json == where).first():
        raise Refused(409, "There is a face in this place already")
    face = Face(image_id=image_id, bbox_json=where, embedding=b"", det_score=1.0)
    db.add(face)
    db.flush()
    main._name_face(db, face.id, person_id)
    db.commit()
    return {"id": face.id, "image_id": image_id, "person_id": person_id}


def name_face(main, db, face_id: int, person_id: int | None) -> dict:
    face = _there(db, Face, face_id)
    if person_id is None:
        face.cluster_id, face.manually_assigned = None, False
        db.flush()
    else:
        _there(db, Person, person_id)
        if face.cluster is None or face.cluster.person_id != person_id:
            main._name_face(db, face_id, person_id)
    db.commit()
    main._purge_empty_named_clusters(db)
    return {"id": face_id, "image_id": face.image_id, "person_id": person_id}


def delete_face(main, db, face_id: int) -> dict:
    db.delete(_there(db, Face, face_id))
    # Or the next face, which gets this number, would be somebody's portrait.
    db.query(Person).filter(Person.thumbnail_face_id == face_id).update({"thumbnail_face_id": None})
    db.commit()
    main._purge_empty_named_clusters(db)
    return {"ok": True}


# --- documents -------------------------------------------------------------------------

def add_document(main, db, _sha256: str, media: Media, stored_name: str, about) -> dict:
    people = list(dict.fromkeys(about.person_ids))
    if db.query(Person).filter(Person.id.in_(people)).count() != len(people):
        raise Refused(404, "Not found")
    document = main._new_document(db, stored_name, media.filename(about.filename), media.mime, people,
                                  title=about.title, doc_type=about.doc_type, date=about.date,
                                  year=main._year_from_date(about.date))
    db.commit()
    db.refresh(document)
    return main._doc_dict(document)


def add_page(main, db, _sha256: str, media: Media, stored_name: str, doc_id: int, filename: str) -> dict:
    """The same page twice is the page once."""
    document = _there(db, Document, doc_id)
    if document.is_text:
        raise Refused(400, "A text document has no pages")
    if stored_name not in {document.stored_name, *(f.stored_name for f in document.extra_files)}:
        last = db.query(func.max(DocumentFile.sort_order)).filter(DocumentFile.document_id == doc_id).scalar()
        db.add(DocumentFile(document_id=doc_id, stored_name=stored_name, filename=media.filename(filename),
                            mime_type=media.mime, sort_order=0 if last is None else last + 1))
        db.commit()
        db.refresh(document)
    return main._doc_dict(document)
