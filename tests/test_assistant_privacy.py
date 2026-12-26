"""The assistant never sees a private person unless `allow_private` is on."""

import json
import shutil
import sqlite3
import sys
import tempfile
import unittest
from contextlib import closing
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
sys.path.insert(0, str(Path(__file__).resolve().parent))

from sqlalchemy import create_engine
from sqlalchemy.orm import Session

import sample_family as sample
from sample_family import MARKER
from backend import database as d
from backend.ai import primer
from backend.ai.tools import REGISTRY, ToolContext


class AssistantPrivacy(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.root = Path(tempfile.mkdtemp())
        cls.addClassCleanup(shutil.rmtree, cls.root, True)
        cls.project = sample.build(cls.root)

    def setUp(self):
        engine = create_engine(f"sqlite:///{self.project / 'photo_organizer.db'}")
        d.configure_readonly_engine(engine)
        self.db = Session(engine)
        self.addCleanup(engine.dispose)
        self.addCleanup(self.db.close)

    def run_tool(self, name, allow_private=False, **args):
        ctx = ToolContext(db=self.db, allow_private=allow_private, docs_dir=self.project / "documents")
        return REGISTRY.execute(name, args, ctx)

    def every_call(self):
        """Every registered tool, with every person and document where it takes one."""
        for tool in REGISTRY.definitions():
            schema = tool["input_schema"]
            props = schema.get("properties", {})
            needed = schema.get("required", [])
            for i in range(1, 16):
                args = {}
                for key in set(needed) | ({"person_id", "person_ids", "query"} & set(props)):
                    kind = props[key].get("type")
                    if kind == "array":
                        args[key] = [1, i]
                    elif key == "person_b_id":
                        args[key] = 9
                    elif kind == "integer":
                        args[key] = i
                    else:
                        args[key] = "a"
                yield tool["name"], args

    def test_no_tool_says_anything(self):
        seen = set()
        for name, args in self.every_call():
            result = json.dumps(self.run_tool(name, **args), ensure_ascii=False, default=str)
            self.assertNotIn(MARKER, result, (name, args))
            seen.add(name)
        self.assertEqual(seen, {t["name"] for t in REGISTRY.definitions()})

    def test_what_was_written_on_a_document_only_they_have(self):
        root = Path(tempfile.mkdtemp())
        self.addCleanup(shutil.rmtree, root, True)
        project = sample.build(root)
        with closing(sqlite3.connect(project / "photo_organizer.db")) as db, db:
            for number, words in ((3, f"wellspring {MARKER}"), (4, "wellspring of the contract")):
                db.execute("INSERT INTO document_notes (document_id, title, content, sort_order) VALUES (?, 'Margin', ?, 0)", (number, words))
        engine = create_engine(f"sqlite:///{project / 'photo_organizer.db'}")
        d.configure_readonly_engine(engine)
        self.addCleanup(engine.dispose)
        with Session(engine) as db:
            ctx = ToolContext(db=db, allow_private=False, docs_dir=project / "documents")
            for args in ({"query": "wellspring"}, {"query": "", "limit": 120}):
                said = json.dumps(REGISTRY.execute("search_text", args, ctx), default=str)
                self.assertIn("of the contract", said)
                self.assertNotIn(MARKER, said, args)

    def test_the_category_of_a_private_document(self):
        self.addCleanup(shutil.rmtree, root := Path(tempfile.mkdtemp()), True)
        project = sample.build(root)
        with closing(sqlite3.connect(project / "photo_organizer.db")) as db, db:
            db.execute("UPDATE documents SET doc_type = ? WHERE id = 2", (f"{MARKER}-type",))
            db.execute("UPDATE documents SET doc_type = 'contract' WHERE id = 4")
        engine = create_engine(f"sqlite:///{project / 'photo_organizer.db'}")
        d.configure_readonly_engine(engine)
        self.addCleanup(engine.dispose)
        with Session(engine) as db:
            said = primer.build_inventory(db)
            self.assertIn("contract", said)
            self.assertNotIn(MARKER, said)
            self.assertIn(MARKER, primer.build_inventory(db, allow_private=True))

    def test_searching_for_them_finds_nobody(self):
        self.assertEqual(self.run_tool("search_persons", query=MARKER)["persons"], [])

    def test_a_mention_that_is_cut_in_the_middle(self):
        """What is left of it matches no pattern, and the name before the cut would stay."""
        root = Path(tempfile.mkdtemp())
        self.addCleanup(shutil.rmtree, root, True)
        project = sample.build(root)
        with closing(sqlite3.connect(project / "photo_organizer.db")) as db:
            for n in range(100, 230, 3):
                text = f"wellspring {'x' * (n - 12)} @[{MARKER} Person](#pid-3) and so on"
                db.execute("INSERT INTO person_notes (stable_id, person_id, content, sort_order, is_private) VALUES (?, 4, ?, 1, 0)",
                           (f"cut-{n}", text))
                (project / "documents" / f"cut{n}.txt").write_text(text, encoding="utf-8")
                db.execute("INSERT INTO documents (stable_id, person_id, stored_name, filename, title, description, is_text, is_private) "
                           "VALUES (?, 4, ?, 'cut.txt', 'Cut', ?, 1, 0)", (f"cut-{n}", f"cut{n}.txt", text))
            db.commit()
        engine = create_engine(f"sqlite:///{project / 'photo_organizer.db'}")
        d.configure_readonly_engine(engine)
        self.addCleanup(engine.dispose)
        with Session(engine) as db:
            ctx = ToolContext(db=db, allow_private=False, docs_dir=project / "documents")
            for args in ({"query": "wellspring", "limit": 100}, {"query": "", "limit": 120}):
                said = json.dumps(REGISTRY.execute("search_text", args, ctx), default=str)
                self.assertIn("wellspring", said)
                self.assertNotIn(MARKER, said, args)

    def test_primer(self):
        text = "\n".join(b["text"] for b in primer.build_system_blocks(self.db, proband_id=3))
        self.assertNotIn(MARKER, text)
        self.assertIn("\n3|?||", text)
        self.assertNotIn("\n10|", text)
        self.assertIn("\n4|Sample/Clara|F|1910-1990|3,5|", text)
        self.assertIn(MARKER, primer.build_tree_primer(self.db, allow_private=True))

    def test_the_path_goes_through_the_placeholder(self):
        steps = self.run_tool("get_relationship_path", person_a_id=1, person_b_id=4)["steps"]
        self.assertEqual(len(steps), 2)
        self.assertEqual((steps[0]["to"]["id"], steps[0]["to"]["name"]), (3, "?"))

    def test_private_photo_link_is_scrubbed(self):
        root = Path(tempfile.mkdtemp())
        self.addCleanup(shutil.rmtree, root, True)
        project = sample.build(root)
        with closing(sqlite3.connect(project / "photo_organizer.db")) as db:
            db.execute(
                "INSERT INTO person_notes (stable_id, person_id, content, sort_order, is_private) VALUES (?, 4, ?, 2, 0)",
                ("img-link-note", f"See [{MARKER} photo](#img-{sample.PRIVATE_PHOTO}) and [Clara](#img-{sample.CLARA})."),
            )
            db.commit()
        engine = create_engine(f"sqlite:///{project / 'photo_organizer.db'}")
        d.configure_readonly_engine(engine)
        self.addCleanup(engine.dispose)
        with Session(engine) as db:
            ctx = ToolContext(db=db, allow_private=False, docs_dir=project / "documents")
            said = json.dumps(REGISTRY.execute("get_person", {"person_id": 4}, ctx), default=str)
            self.assertNotIn(MARKER, said)
            self.assertIn(f"[Clara](#img-{sample.CLARA})", said)

    def test_allow_private_shows_them_and_leaves_no_trace(self):
        for _ in range(2):
            self.assertIn("error", self.run_tool("get_person", person_id=10))
            opened = self.run_tool("get_person", allow_private=True, person_id=3)
            self.assertIn(MARKER, opened["person"]["first_name"])
        self.assertFalse(self.db.dirty)


if __name__ == "__main__":
    unittest.main()
