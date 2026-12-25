"""A second invented family tree, kept by somebody else, that overlaps with `sample_family`.

`build(app_dir, clara)` makes a project of its own. `clara` is the stable id Clara has in the first
tree, as if she had come from there; everybody else was typed in anew. Each person is there for one
question of the hub:

    1 Clara     the same id, another year of birth, and an occupation the first tree does not have
    2 Otto      the same man as Otto over there, without the id
    3 Emil      only the name of Emil over there: born thirty years later. Otto's son here
    4 Jónás     nearly the name and nearly the year of Jonas, Clara's son like him
    5 Nora      connected with nobody
    6 Victor    dead before he was born
    7 Peter ⇄ 8 Paula   each other's parents, and Peter is Clara's son
    9 private   has to stay at home
"""

import json
import uuid
from pathlib import Path

from PIL import Image as Pil
from sqlalchemy import create_engine
from sqlalchemy.orm import Session

from backend import database as d
from sample_family import MARKER, _embedding

PROJECT_ID = "other_1"
CLARA, OTTO, EMIL, JONAS, NORA, VICTOR, PETER, PAULA, PRIVATE = range(1, 10)


def stable(what: str, number: int) -> str:
    return str(uuid.uuid5(uuid.NAMESPACE_URL, f"other-family/{what}/{number}"))


def build(app_dir: Path, clara: str) -> Path:
    project = Path(app_dir) / "projects" / PROJECT_ID
    photos = project / "images"
    photos.mkdir(parents=True)
    (project / "documents").mkdir()
    (project / "project.json").write_text(
        json.dumps({"id": PROJECT_ID, "name": "Other", "created": "2020-01-01"}), encoding="utf-8")
    engine = create_engine(f"sqlite:///{project / 'photo_organizer.db'}")
    d.configure_engine(engine)
    d.init_db_schema(engine)
    with Session(engine) as s:
        def add(row):
            s.add(row)
            s.flush()

        def person(pid, first, last, birth, death=None, sex=None, **more):
            add(d.Person(id=pid, stable_id=clara if pid == CLARA else stable("person", pid), first_name=first, last_name=last,
                         name=f"{last} {first}", birth_year=birth, death_year=death, sex=sex, **more))

        person(CLARA, "Clara", "Sample", 1911, 1990, "F", occupation="beekeeper")
        person(OTTO, "Ottó", "Sample", 1850, 1920, "M", occupation="miller")
        person(EMIL, "Emil", "Sample", 1912, 1970, "M")
        person(JONAS, "Jónás", "Sample", 1941, None, "M")
        person(NORA, "Nora", "Lonely", 1933, None, "F")
        person(VICTOR, "Victor", "Sample", 1950, 1932, "M")
        person(PETER, "Peter", "Round", 1935, None, "M")
        person(PAULA, "Paula", "Round", 1960, None, "F")
        person(PRIVATE, f"{MARKER}first", f"{MARKER}last", 1938, None, "F", is_private=True)
        for number, (parent, child) in enumerate(((OTTO, EMIL), (CLARA, JONAS), (CLARA, VICTOR), (CLARA, PETER),
                                                  (PETER, PAULA), (PAULA, PETER), (CLARA, PRIVATE)), 1):
            add(d.Relation(id=number, stable_id=stable("relation", number), type="parent", person_a_id=parent, person_b_id=child))
        for number, name in ((1, "hives.jpg"), (2, f"{MARKER}.jpg")):
            Pil.new("RGB", (320, 240), (200, 160 - 40 * number, 40)).save(photos / name)
            add(d.Image(id=number, stable_id=stable("image", number), path=str(photos / name), source_path=str(photos / name),
                        mtime=1.0, scan_status="done", is_private=number == 2))
        add(d.Cluster(id=1, label=1, person_id=CLARA))
        add(d.Face(id=1, image_id=1, bbox_json="[100,60,180,150]", embedding=_embedding(7), det_score=0.9, cluster_id=1))
        add(d.Event(id=1, stable_id=stable("event", 1), event_type="custom", title="Honey fair", year=1948))
        add(d.EventPerson(event_id=1, person_id=CLARA))
        add(d.EventImage(event_id=1, image_id=1))
        add(d.PersonNote(id=1, stable_id=stable("note", 1), person_id=CLARA, title="Bees", content="She taught [Peter](#pid-7)."))
        s.commit()
    d.init_db_schema(engine)
    engine.dispose()
    return project
