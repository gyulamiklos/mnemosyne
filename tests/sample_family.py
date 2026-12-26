"""An invented family for the tests. Nobody in it exists.

`build(app_dir)` makes a complete project: database, photos with GPS data and
document files. Every text and file that belongs to something held back contains
`MARKER`, so one search through an archive proves that nothing leaked.

The people, with the ids the tests rely on:

    1 Otto ── 2 Hilda
    ├── 3 PRIVATE ── 5 Rosa            a private parent between 1 and 4
    │   └── 4 Clara
    │       ├── 10 PRIVATE             a private leaf
    │       └── 13 Jonas ── 14 Karla
    │           └── 15 Leo
    └── 6 Emil
        ├── 7 PRIVATE ── 8 PRIVATE     a chain of two (7 is 8's parent)
        │                └── 9 Frida
        └── (private relation) 11 Gustav ── (private marriage) 12 Ida
"""

import hashlib
import io
import json
import random
import struct
from pathlib import Path

from PIL import Image as Pil
from sqlalchemy import create_engine
from sqlalchemy.orm import Session

from backend import database as d

MARKER = "HELDBACK"
PROJECT_ID = "sample_1"

PRIVATE_PERSONS = {3, 7, 8, 10}
PLACEHOLDERS = {3, 7, 8}

# image ids
GROUP, ONLY_PRIVATE, PRIVATE_PHOTO, ITS_DUPLICATE, LANDSCAPE, CLARA, PRIVATE_COPY, OTTO = range(1, 9)


def _jpeg(path: Path, seed: int) -> str:
    img = Pil.new("RGB", (64, 48), (seed * 29 % 256, seed * 53 % 256, seed * 97 % 256))
    exif = Pil.Exif()
    gps = exif.get_ifd(0x8825)
    gps[1], gps[2] = "N", (10.0, 20.0, 30.0)
    gps[3], gps[4] = "E", (40.0, 50.0, 0.0)
    exif[0x8825] = gps
    buf = io.BytesIO()
    img.save(buf, "JPEG", exif=exif)
    path.write_bytes(buf.getvalue())
    return hashlib.sha256(buf.getvalue()).hexdigest()


def _embedding(seed: int) -> bytes:
    rnd = random.Random(seed)
    return struct.pack("512f", *(rnd.uniform(-1, 1) for _ in range(512)))


def build(app_dir: Path) -> Path:
    """Create the project under `app_dir` and return its folder."""
    project = Path(app_dir) / "projects" / PROJECT_ID
    photos, docs = project / "images", project / "documents"
    photos.mkdir(parents=True)
    docs.mkdir()
    (project / "project.json").write_text(
        json.dumps({"id": PROJECT_ID, "name": "Sample", "created": "2020-01-01"}), encoding="utf-8")

    engine = create_engine(f"sqlite:///{project / 'photo_organizer.db'}")
    d.configure_engine(engine)
    d.init_db_schema(engine)

    with Session(engine) as s:
        def add(*rows):
            s.add_all(rows)
            s.flush()

        def person(pid, first, last, birth=None, death=None, sex=None, **more):
            add(d.Person(id=pid, first_name=first, last_name=last, name=f"{last} {first}",
                         birth_year=birth, death_year=death, sex=sex, **more))

        def hidden(pid, birth, sex):
            person(pid, f"{MARKER}first{pid}", f"{MARKER}last{pid}", birth, None, sex,
                   nickname=f"{MARKER}nick", birth_place=f"{MARKER}place",
                   occupation=f"{MARKER}work", notes=f"{MARKER} profile note", is_private=True)
            for number, (kind, what) in enumerate((("occupation", "work"), ("occupation", "work2"), ("education", None))):
                add(d.PersonPosition(person_id=pid, kind=kind, what=what and f"{MARKER}{what}", sort_order=number,
                                     place=f"{MARKER}{kind}", date_from="1900", date_to="1905"))
            s.get(d.Person, pid).education = f"{MARKER}education"

        person(1, "Otto", "Sample", 1850, 1920, "M", birth_place="Exampleville")
        person(2, "Hilda", "Sample", 1855, 1930, "F")
        hidden(3, 1880, "M")
        person(4, "Clara", "Sample", 1910, 1990, "F", notes="Clara kept bees.")
        person(5, "Rosa", "Example", 1885, 1960, "F")
        person(6, "Emil", "Sample", 1882, 1950, "M")
        hidden(7, 1905, "F")
        hidden(8, 1930, "M")
        person(9, "Frida", "Example", 1960, None, "F")
        hidden(10, 1935, "F")
        person(11, "Gustav", "Sample", 1908, 1980, "M")
        person(12, "Ida", "Example", 1909, 1985, "F")
        person(13, "Jonas", "Sample", 1940, None, "M")
        person(14, "Karla", "Example", 1942, None, "F")
        person(15, "Leo", "Sample", 1970, None, "M")

        def parent(rid, a, b, **more):
            add(d.Relation(id=rid, type="parent", person_a_id=a, person_b_id=b, **more))

        def spouse(rid, a, b, **more):
            add(d.Relation(id=rid, type="spouse", person_a_id=a, person_b_id=b, **more))

        spouse(1, 1, 2, marriage_year=1878, marriage_place="Exampleville")
        parent(2, 1, 3)
        parent(3, 2, 3)
        parent(4, 1, 6)
        spouse(5, 3, 5, marriage_year=1908, marriage_place=f"{MARKER} church")
        parent(6, 3, 4)
        parent(7, 5, 4)
        parent(8, 4, 10)
        parent(9, 4, 13)
        spouse(10, 13, 14, marriage_year=1965)
        parent(11, 13, 15)
        parent(12, 14, 15)
        parent(13, 6, 7)
        parent(14, 7, 8)
        parent(15, 8, 9)
        parent(16, 6, 11, is_private=True)
        spouse(17, 11, 12, marriage_place=f"{MARKER} registry", is_private=True)

        # ── photos ────────────────────────────────────────────────────────────
        def photo(iid, name, status="done", **more):
            path = photos / name
            sha = _jpeg(path, iid)
            add(d.Image(id=iid, path=str(path), mtime=float(iid), scan_status=status,
                        content_hash=sha, source_path=str(path), **more))

        photo(GROUP, "group.jpg")
        photo(ONLY_PRIVATE, f"{MARKER}-portrait.jpg")
        photo(PRIVATE_PHOTO, f"{MARKER}-photo.jpg", is_private=True)
        photo(ITS_DUPLICATE, "copy.jpg", "near_duplicate", duplicate_of=PRIVATE_PHOTO)
        photo(LANDSCAPE, "landscape.jpg", "no_face")
        photo(CLARA, "clara.jpg")
        photo(PRIVATE_COPY, f"{MARKER}-copy.jpg", "near_duplicate", duplicate_of=CLARA, is_private=True)
        photo(OTTO, "otto.jpg")

        add(d.Cluster(id=1, label=-1))
        for cid, pid in ((2, 1), (3, 2), (4, 3), (5, 4), (6, 13)):
            add(d.Cluster(id=cid, label=cid, person_id=pid))
        add(d.Cluster(id=7, label=7, person_id=14, is_private=True))
        faces = [(GROUP, 2), (GROUP, 3), (GROUP, 4), (ONLY_PRIVATE, 4), (PRIVATE_PHOTO, 5),
                 (CLARA, 5), (CLARA, 7), (OTTO, 2)]
        for fid, (img, cluster) in enumerate(faces, 1):
            add(d.Face(id=fid, image_id=img, bbox_json="[1,1,20,20]", embedding=_embedding(fid),
                       det_score=0.9, cluster_id=cluster))
        s.get(d.Person, 3).thumbnail_face_id = 4
        s.get(d.Person, 4).thumbnail_face_id = 6
        s.get(d.Person, 1).thumbnail_face_id = 8
        add(d.PersonSubcluster(person_id=3, centroid=_embedding(99), face_count=2))

        # ── documents ─────────────────────────────────────────────────────────
        def document(did, owner, title, linked=(), body="plain text", **more):
            stored = f"doc{did}.txt"
            (docs / stored).write_text(body, encoding="utf-8")
            add(d.Document(id=did, person_id=owner, stored_name=stored,
                           filename=more.pop("filename", f"file{did}.txt"),
                           mime_type="text/plain", title=title, is_text=True, **more))
            for pid in {owner, *linked} - {None}:
                add(d.DocumentPerson(document_id=did, person_id=pid))

        mention = f"@[{MARKER} Person](#pid-3)"
        document(1, 4, "Clara's letter", body=f"Dear {mention}, greetings from @[Sample Otto](#pid-1).", description=f"To {mention}, about @[Sample Otto](#pid-1).")
        document(2, 4, f"{MARKER} private letter", body=f"{MARKER} body", is_private=True,
                 filename=f"{MARKER}.txt")
        document(3, 3, f"{MARKER} own paper", body=f"{MARKER} body")
        document(4, 3, "Shared contract", linked=(4,))
        document(5, None, "House plan")
        (docs / "extra1.txt").write_text("page two", encoding="utf-8")
        (docs / "extra2.txt").write_text(f"{MARKER} page two", encoding="utf-8")
        add(d.DocumentFile(document_id=1, stored_name="extra1.txt", filename="page2.txt"),
            d.DocumentFile(document_id=2, stored_name="extra2.txt", filename=f"{MARKER}2.txt"),
            d.DocumentImage(document_id=1, image_id=PRIVATE_PHOTO, caption=f"{MARKER} caption"),
            d.DocumentImage(document_id=2, image_id=CLARA, caption=f"{MARKER} caption"),
            d.DocumentNote(id=1, document_id=1, content=f"Handwriting of {mention}."),
            d.DocumentNote(id=2, document_id=2, content=f"{MARKER} note"))

        # ── events ────────────────────────────────────────────────────────────
        add(d.Event(id=1, event_type="custom", title="Village fair", year=1890,
                    description=f"With {mention}."),
            d.Event(id=2, event_type="custom", title=f"{MARKER} meeting", year=1940, is_private=True),
            d.Event(id=3, event_type="custom", title=f"{MARKER} journey", year=1900))
        for ev, pid in ((1, 1), (1, 2), (1, 3), (2, 4), (3, 3)):
            add(d.EventPerson(event_id=ev, person_id=pid))
        add(d.EventImage(event_id=1, image_id=GROUP), d.EventImage(event_id=1, image_id=PRIVATE_PHOTO),
            d.EventImage(event_id=2, image_id=CLARA))

        # ── sources and citations ─────────────────────────────────────────────
        add(d.Source(id=1, title="Parish register"),
            d.Source(id=2, title=f"{MARKER} private letter", document_id=2),
            d.Source(id=3, title=f"{MARKER} interview"))
        add(d.Citation(source_id=1, person_id=1, fact="birth", detail="page 3"),
            d.Citation(source_id=2, person_id=4, fact="birth", detail=f"{MARKER} line 1"),
            d.Citation(source_id=1, person_id=3, fact="birth", detail=f"{MARKER} page 4"),
            d.Citation(source_id=1, person_id=5, relation_id=5, fact="marriage", detail=f"{MARKER} page 5"),
            d.Citation(source_id=1, person_id=11, relation_id=17, fact="marriage", detail=f"{MARKER} page 6"),
            d.DocumentCitation(document_id=2, source_id=1, marker=1, detail=f"{MARKER}"),
            d.DocumentDescriptionCitation(document_id=1, source_id=1, marker=1),
            d.DocumentDescriptionCitation(document_id=2, source_id=1, marker=1, detail=f"{MARKER}"),
            d.DocumentNoteCitation(note_id=2, source_id=1, marker=1, detail=f"{MARKER}"),
            d.EventDescriptionCitation(event_id=2, source_id=1, marker=1, detail=f"{MARKER}"))

        # ── notes ─────────────────────────────────────────────────────────────
        add(d.PersonNote(id=1, person_id=4, title="Childhood",
                         content=f"Raised by {mention}; see [{MARKER} letter](#doc-2)."),
            d.PersonNote(id=2, person_id=4, title=f"{MARKER}", content=f"{MARKER} secret", is_private=True),
            d.PersonNote(id=3, person_id=3, title="Life", content=f"{MARKER} life story"),
            d.NoteCitation(note_id=1, source_id=1, marker=1),
            d.NoteCitation(note_id=2, source_id=1, marker=1, detail=f"{MARKER}"),
            d.NoteCitation(note_id=3, source_id=3, marker=1, detail=f"{MARKER}"))

        # ── working state that never travels ──────────────────────────────────
        add(d.ShareProfile(id=1, name=f"{MARKER} profile"), d.ChatThread(id=1, title=f"{MARKER} chat"),
            d.TranscriptBatch(id=1, name="Scans"),
            d.TranscriptPage(id=1, batch_id=1, document_id=2, filename=f"{MARKER}.jpg", text=f"{MARKER} text"),
            d.TranscriptPage(id=2, batch_id=1, filename="page.jpg", text=f"Seen by {mention}"))
        add(d.ShareDecision(profile_id=1, kind="images", stable_id=f"{MARKER} photo", answer="never",
                            batch_label=f"{MARKER} group"))
        s.commit()
    # Startup derives dates from years; a second pass leaves nothing for it to do.
    d.init_db_schema(engine)
    engine.dispose()
    return project
