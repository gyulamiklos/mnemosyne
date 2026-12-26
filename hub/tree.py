"""One published branch, read for members.

Answers are built from named fields, never from whole rows. Everything is addressed by its
`stable_id`; `pid` is only for `#pid-12` links in texts. Pointers inside the package are
its own row numbers and do not appear.
"""

import json
import sqlite3
import unicodedata
from pathlib import Path

from backend import photo_date, positions

from .package_format import DATABASE

NAME_FIELDS = ("name", "title", "last_name", "first_name", "middle_name", "nickname")
LIFE_FIELDS = (
    "birth_year", "birth_date", "birth_place", "christening_year", "christening_date",
    "christening_place", "death_year", "death_date", "death_place", "burial_year", "burial_date",
    "burial_place", "occupation", "religion", "nationality", "cause_of_death", "education", "notes",
)
SOURCE_FIELDS = ("title", "source_type", "author", "year", "publisher", "location", "url", "description")

# What a browser may show itself. The rest is only ever downloaded: a page or a drawing
# with a script in it must not open under the hub's own address.
SHOWN_TYPES = {
    ".jpg": "image/jpeg", ".pdf": "application/pdf", ".txt": "text/plain", ".md": "text/plain",
    ".mp3": "audio/mpeg", ".m4a": "audio/mp4", ".ogg": "audio/ogg", ".wav": "audio/wav", ".webm": "audio/webm",
}


def fold(text) -> str:
    parts = unicodedata.normalize("NFD", str(text or ""))
    return "".join(c for c in parts if unicodedata.category(c) != "Mn").casefold()


def pick(row: sqlite3.Row, fields: tuple[str, ...]) -> dict:
    return {f: row[f] for f in fields}


class Tree:
    def __init__(self, folder: Path, package: sqlite3.Row):
        self.folder = folder
        self.package = package
        # Never written after it was received, hence immutable.
        self.conn = sqlite3.connect(f"{(folder / DATABASE).absolute().as_uri()}?mode=ro&immutable=1",
                                    uri=True, check_same_thread=False)
        self.conn.row_factory = sqlite3.Row
        # A package from before the dates given by hand, or without one, has no such column.
        self.taken = photo_date.sql(self.conn)
        self._listed: dict[int, dict[str, positions.Value]] | None = None
        self._persons: dict[int, sqlite3.Row] | None = None
        self._family: dict[int, dict] = {}

    def close(self) -> None:
        self.conn.close()

    def rows(self, sql: str, *args) -> list[sqlite3.Row]:
        return self.conn.execute(sql, args).fetchall()

    def one(self, sql: str, *args) -> sqlite3.Row | None:
        return self.conn.execute(sql, args).fetchone()

    def info(self) -> dict:
        return {"title": self.package["title"], "published_at": self.package["published_at"],
                "counts": json.loads(self.package["counts"])}

    # --- people ------------------------------------------------------------------------

    @property
    def persons(self) -> dict[int, sqlite3.Row]:
        if self._persons is None:
            self._persons = {r["id"]: r for r in self.rows("SELECT * FROM persons")}
        return self._persons

    def positions_of(self, person_id: int) -> dict[str, list[dict]]:
        """The lists of occupations and schools, where one text does not say it all."""
        if self._listed is None:
            self._listed = positions.read(self.conn)
        return {positions.LISTS[k]: v for k, v in self._listed[person_id].items() if isinstance(v, list)}

    def brief(self, person_id: int) -> dict:
        """Enough to show somebody in a list and tell them from a namesake."""
        p = self.persons[person_id]
        if p["is_placeholder"]:
            return {"id": p["stable_id"], "is_placeholder": True}
        return {"id": p["stable_id"], "pid": p["id"], "is_placeholder": False,
                **pick(p, NAME_FIELDS), "sex": p["sex"],
                **pick(p, ("birth_year", "birth_date", "birth_place", "death_year", "death_date", "occupation"))}

    def family(self, person_id: int) -> dict[str, list[dict]]:
        if not self._family:
            self._read_relations()
        near = self._family.get(person_id, {})
        out = {kind: [self.brief(i) for i in near.get(kind, ())] for kind in ("parents", "children", "siblings")}
        out["spouses"] = [
            {**self.brief(i), **pick(r, ("marriage_year", "marriage_place", "divorce_year", "divorce_place"))}
            if not (self.persons[i]["is_placeholder"] or self.persons[person_id]["is_placeholder"])
            else self.brief(i) for i, r in near.get("spouses", {}).items()]
        return out

    def _read_relations(self) -> None:
        def age(i: int):
            return (self.persons[i]["birth_year"] is None, self.persons[i]["birth_year"], i)

        near = {i: {"parents": set(), "children": set(), "siblings": set(), "spouses": {}} for i in self.persons}
        for r in self.rows("SELECT * FROM relations ORDER BY marriage_year IS NULL, marriage_year, id"):
            a, b = r["person_a_id"], r["person_b_id"]
            if r["type"] == "parent":
                near[a]["children"].add(b)
                near[b]["parents"].add(a)
            elif r["type"] == "spouse":
                near[a]["spouses"][b] = near[b]["spouses"][a] = r
            elif r["type"] == "sibling":
                near[a]["siblings"].add(b)
                near[b]["siblings"].add(a)
        for i, mine in near.items():
            for parent in mine["parents"]:
                mine["siblings"] |= near[parent]["children"] - {i}
        for mine in near.values():
            for kind in ("parents", "children", "siblings"):
                mine[kind] = sorted(mine[kind], key=age)
        self._family = near

    def people(self, query: str) -> list[dict]:
        """Everybody, or those whose name has every word of the query. There is no name to
        find a placeholder by."""
        words = fold(query).split()
        chosen = []
        for p in self.persons.values():
            if words:
                name = " ".join(fold(p[f]) for f in NAME_FIELDS)
                if p["is_placeholder"] or not all(w in name for w in words):
                    continue
            chosen.append(p)
        chosen.sort(key=lambda p: (fold(p["last_name"] or p["name"]), fold(p["first_name"]), p["id"]))
        portraits = self._portraits()
        return [{**self.brief(p["id"]), "family": self.family(p["id"]),
                 **({} if p["is_placeholder"] else {"portrait": portraits.get(p["id"])})} for p in chosen]

    def _portraits(self) -> dict[int, dict]:
        """The chosen face of each person, or their clearest one."""
        best: dict[int, sqlite3.Row] = {}
        for face in self.rows(
                """SELECT f.id, f.bbox_json, c.person_id, i.stable_id AS photo, i.width, i.height
                   FROM faces f JOIN clusters c ON c.id = f.cluster_id JOIN images i ON i.id = f.image_id
                   ORDER BY f.det_score DESC, f.id"""):
            person = self.persons[face["person_id"]] if face["person_id"] is not None else None
            if person and (person["id"] not in best or person["thumbnail_face_id"] == face["id"]):
                best[person["id"]] = face
        return {i: {"photo_id": f["photo"], "width": f["width"], "height": f["height"],
                    "box": json.loads(f["bbox_json"])} for i, f in best.items()}

    def _person_row(self, stable_id: str) -> sqlite3.Row | None:
        return next((p for p in self.persons.values() if p["stable_id"] == stable_id), None)

    def person(self, stable_id: str) -> dict | None:
        p = self._person_row(stable_id)
        if p is None:
            return None
        out = {**self.brief(p["id"]), "family": self.family(p["id"])}
        if p["is_placeholder"]:
            return out
        events = self.rows("""SELECT e.*, ep.role FROM events e JOIN event_persons ep ON ep.event_id = e.id
                              WHERE ep.person_id = ? ORDER BY e.year IS NULL, e.year, e.date, e.id""", p["id"])
        documents = self.rows(
            """SELECT * FROM documents WHERE person_id = ?1
               OR id IN (SELECT document_id FROM document_persons WHERE person_id = ?1)
               ORDER BY year IS NULL, year, id""", p["id"])
        notes = self.rows("SELECT * FROM person_notes WHERE person_id = ? ORDER BY sort_order, id", p["id"])
        return {
            **out,
            "portrait": self._portraits().get(p["id"]),
            "life": {**pick(p, LIFE_FIELDS), **self.positions_of(p["id"]), "hidden_auto_events": self._hidden_events(p)},
            "events": [self._event(e) for e in events],
            "notes": [{"id": n["stable_id"], "title": n["title"], "content": n["content"],
                       "citations": self._cited("note_citations", "note_id", n["id"])} for n in notes],
            "documents": [self._document(d) for d in documents],
            "sources": [{"fact": c["fact"], "detail": c["detail"], "notes": c["notes"],
                         "source": self._source(c["source_id"])} for c in self.rows(
                "SELECT * FROM citations WHERE person_id = ? ORDER BY fact, id", p["id"])],
            "photo_count": self.one(
                """SELECT COUNT(DISTINCT f.image_id) FROM faces f JOIN clusters c ON c.id = f.cluster_id
                   WHERE c.person_id = ?""", p["id"])[0],
        }

    @staticmethod
    def _hidden_events(person: sqlite3.Row) -> list[str]:
        try:
            hidden = json.loads(person["hidden_auto_events"] or "[]")
        except (TypeError, ValueError):
            return []
        return [h for h in hidden if isinstance(h, str)] if isinstance(hidden, list) else []

    # --- events, documents, sources ----------------------------------------------------

    def _source(self, source_id: int | None) -> dict | None:
        row = self.one("SELECT * FROM sources WHERE id = ?", source_id) if source_id is not None else None
        return row and {"id": row["stable_id"], **pick(row, SOURCE_FIELDS)}

    def _cited(self, table: str, column: str, row_id: int) -> list[dict]:
        """What the `[1]`, `[2]` … in a text stand for."""
        return [{"marker": c["marker"], "detail": c["detail"], "label": c["custom_label"],
                 "source": self._source(c["source_id"])}
                for c in self.rows(f"SELECT * FROM {table} WHERE {column} = ? ORDER BY marker, id", row_id)]

    def _event(self, e: sqlite3.Row) -> dict:
        return {
            "id": e["stable_id"], "role": e["role"],
            **pick(e, ("event_type", "title", "date", "year", "place", "description")),
            "people": [self.brief(r[0]) for r in self.rows(
                "SELECT person_id FROM event_persons WHERE event_id = ? ORDER BY person_id", e["id"])],
            "photos": [r[0] for r in self.rows(
                """SELECT i.stable_id FROM event_images ei JOIN images i ON i.id = ei.image_id
                   WHERE ei.event_id = ? ORDER BY i.id""", e["id"])],
            "citations": self._cited("event_description_citations", "event_id", e["id"]),
        }

    def _document(self, d: sqlite3.Row) -> dict:
        label = self.one("SELECT label FROM document_types WHERE key = ?", d["doc_type"])
        return {
            "id": d["stable_id"],
            **pick(d, ("title", "doc_type", "year", "date", "description")),
            "type_label": label and label[0], "is_text": bool(d["is_text"]),
            "files": [{"number": n, "filename": f["filename"], "mime_type": f["mime_type"]}
                      for n, f in self._files(d).items() if f["stored_name"]],
            "people": [self.brief(r[0]) for r in self.rows(
                """SELECT person_id FROM document_persons WHERE document_id = ?1
                   UNION SELECT person_id FROM documents WHERE id = ?1 AND person_id IS NOT NULL
                   ORDER BY 1""", d["id"])],
            "photos": [{"id": r["stable_id"], "caption": r["caption"]} for r in self.rows(
                """SELECT i.stable_id, di.caption FROM document_images di JOIN images i ON i.id = di.image_id
                   WHERE di.document_id = ? ORDER BY di.sort_order, i.id""", d["id"])],
            "notes": [{"title": n["title"], "content": n["content"],
                       "citations": self._cited("document_note_citations", "note_id", n["id"])}
                      for n in self.rows("SELECT * FROM document_notes WHERE document_id = ? "
                                         "ORDER BY sort_order, id", d["id"])],
            "citations": self._cited("document_citations", "document_id", d["id"]),
            "description_citations": self._cited("document_description_citations", "document_id", d["id"]),
        }

    def _files(self, d: sqlite3.Row) -> dict[int, sqlite3.Row]:
        return dict(enumerate([d, *self.rows(
            "SELECT * FROM document_files WHERE document_id = ? ORDER BY sort_order, id", d["id"])], 1))

    def document_file(self, stable_id: str, number: int) -> tuple[Path, str, str | None] | None:
        """Path, type, and the name to download it under, or None for that if it is shown."""
        d = self.one("SELECT * FROM documents WHERE stable_id = ?", stable_id)
        row = self._files(d).get(number) if d else None
        if row is None or not row["stored_name"]:
            return None
        path = self.folder / "documents" / row["stored_name"]
        shown = SHOWN_TYPES.get(path.suffix)
        return path, shown or "application/octet-stream", None if shown else str(row["filename"] or path.name)

    # --- photos ------------------------------------------------------------------------

    def _photo(self, i: sqlite3.Row) -> dict:
        faces = self.rows("""SELECT f.bbox_json, c.person_id FROM faces f
                             LEFT JOIN clusters c ON c.id = f.cluster_id WHERE f.image_id = ? ORDER BY f.id""", i["id"])
        return {"id": i["stable_id"], "date": i["taken"], "width": i["width"], "height": i["height"],
                "faces": [{"box": json.loads(f["bbox_json"]),
                           "person": None if f["person_id"] is None else self.brief(f["person_id"])} for f in faces]}

    def photos(self, person: str | None, offset: int, limit: int) -> dict | None:
        where, args = "1 = 1", []
        if person is not None:
            row = self._person_row(person)
            if row is None:
                return None
            where, args = """id IN (SELECT f.image_id FROM faces f JOIN clusters c ON c.id = f.cluster_id
                                    WHERE c.person_id = ?)""", [row["id"]]
        return {"total": self.one(f"SELECT COUNT(*) FROM images WHERE {where}", *args)[0],
                "items": [self._photo(i) for i in self.rows(
                    f"""SELECT *, {self.taken} AS taken FROM images WHERE {where}
                        ORDER BY taken IS NULL, taken DESC, id DESC LIMIT ? OFFSET ?""", *args, limit, offset)]}

    def _photo_row(self, stable_id: str) -> sqlite3.Row | None:
        return self.one(f"SELECT *, {self.taken} AS taken FROM images WHERE stable_id = ?", stable_id)

    def photo(self, stable_id: str) -> dict | None:
        row = self._photo_row(stable_id)
        return row and self._photo(row)

    def photo_file(self, stable_id: str, folder: str) -> Path | None:
        row = self._photo_row(stable_id)
        return row and self.folder / folder / f"{row['stable_id']}.jpg"

    def names_person(self, stable_id: str) -> bool:
        """Somebody a member can say something about: here, and not a placeholder."""
        row = self._person_row(stable_id)
        return row is not None and not row["is_placeholder"]

    def has_unnamed_face(self, photo: str, box: list[float]) -> bool:
        return any(json.loads(r["bbox_json"]) == box for r in self.rows(
            """SELECT f.bbox_json FROM faces f JOIN images i ON i.id = f.image_id
               WHERE i.stable_id = ? AND f.cluster_id IS NULL""", photo))

    def unnamed_faces(self, offset: int, limit: int) -> dict:
        rows = self.rows(
            f"""SELECT f.bbox_json, i.stable_id, i.width, i.height, {self.taken} AS taken
               FROM faces f JOIN images i ON i.id = f.image_id WHERE f.cluster_id IS NULL
               ORDER BY f.det_score DESC, f.id LIMIT ? OFFSET ?""", limit, offset)
        return {"total": self.one("SELECT COUNT(*) FROM faces WHERE cluster_id IS NULL")[0],
                "items": [{"photo_id": r["stable_id"], "date": r["taken"], "width": r["width"],
                           "height": r["height"], "box": json.loads(r["bbox_json"])} for r in rows]}
