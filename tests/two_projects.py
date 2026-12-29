"""Two invented projects whose ids overlap, as they always do: every project counts from 1.

`build(app_dir)` makes `red_1` and `blue_1`. Whatever belongs to a project is a picture in its
colour or a text with its name, under the same id in both: photo 1 with face 1, document 1 with
one extra file, and text document 2.

    python tests/two_projects.py <empty folder>     for scripts/browser/project_files.mjs and group_names.mjs
"""

import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from PIL import Image as Pil
from sqlalchemy import create_engine
from sqlalchemy.orm import Session

COLOURS = {"red": (220, 20, 20), "blue": (20, 20, 220)}


def build(app_dir: Path) -> None:
    from backend import database as d
    for name, colour in COLOURS.items():
        project = Path(app_dir) / "projects" / f"{name}_1"
        photos, docs = project / "images", project / "documents"
        photos.mkdir(parents=True)
        docs.mkdir()
        (project / "project.json").write_text(
            json.dumps({"id": project.name, "name": name, "created": "2020-01-01"}), encoding="utf-8")
        picture = Pil.new("RGB", (320, 240), colour)
        photo = photos / f"{name}.jpg"
        picture.save(photo)
        picture.save(docs / "scan.png")
        picture.save(docs / "page2.png")
        (docs / "text.md").write_text(f"The {name} text.", encoding="utf-8")

        engine = create_engine(f"sqlite:///{project / 'photo_organizer.db'}")
        d.configure_engine(engine)
        d.init_db_schema(engine)
        with Session(engine) as s:
            for row in (
                d.Person(id=1, name="Example Anna", first_name="Anna", last_name="Example", birth_year=1900),
                d.Image(id=1, path=str(photo), source_path=str(photo), mtime=1.0, scan_status="done",
                        content_hash=name),
                d.Cluster(id=1, label=1, person_id=1),
                d.Face(id=1, image_id=1, bbox_json="[100,80,200,180]", embedding=bytes(2048),
                       det_score=0.9, cluster_id=1),
                d.Document(id=1, person_id=1, stored_name="scan.png", filename="scan.png",
                           mime_type="image/png", title="Scan"),
                d.DocumentFile(id=1, document_id=1, stored_name="page2.png", filename="page2.png",
                               mime_type="image/png"),
                d.Document(id=2, person_id=1, stored_name="text.md", filename="text.md",
                           mime_type="text/markdown", title="Text", is_text=True),
            ):
                s.add(row)
                s.flush()
            s.get(d.Person, 1).thumbnail_face_id = 1
            for document in (1, 2):
                s.add(d.DocumentPerson(document_id=document, person_id=1))
            s.commit()
        engine.dispose()


if __name__ == "__main__":
    build(Path(sys.argv[1]))
