"""Who and what goes with a share profile: every row of the four tables in
docs/specs/2026-12-26-share-profiles.md, without a database. The family is invented."""

import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from backend import share_decide
from backend.privacy import HeldBack
from backend.share_decide import GO, STAY, WAIT, Data, LostStay

# Ada and Ben are married, Cleo is their child, Dan a friend. Eve lives, the others are long dead.
ADA, BEN, CLEO, DAN, EVE = range(1, 6)
FAMILY = {"include": [{"rule": "persons", "ids": [ADA, BEN, CLEO]}]}
OPEN = {"living_policy": "include"}
PERIOD = {"by": "period", "from": 1990, "to": None}


def data(**more) -> Data:
    def person(number, born):
        return {"id": number, "stable_id": f"p{number}", "last_name": "Sample", "birth_year": born, "death_year": None}
    out = Data(
        persons=[person(p, 1850) for p in (ADA, BEN, CLEO, DAN)] + [person(EVE, 2000)],
        relations=[{"id": 1, "person_a_id": ADA, "person_b_id": BEN, "type": "spouse"},
                   {"id": 2, "person_a_id": ADA, "person_b_id": CLEO, "type": "parent"}],
        images={}, documents={}, events={}, notes={}, roots={1: "root"}, faces=[],
        clusters={p: p for p in (ADA, BEN, CLEO, DAN, EVE)}, held=HeldBack(),
        document_persons=[], event_persons=[], event_images=[], document_images=[], source_documents={},
        citations=[], note_citations=[], event_citations=[])
    for name, value in more.items():
        setattr(out, name, value)
    return out


def image(number, **more):
    return {"id": number, "stable_id": f"i{number}", "content_hash": f"h{number}", "duplicate_of": None,
            "exif_date": "1900-05-01 10:00:00", "root_id": 1, "rel_path": f"trip/{number}.jpg", **more}


def document(number, **more):
    return {"id": number, "stable_id": f"d{number}", "person_id": ADA, "date": None, "year": 1900, **more}


def event(number, **more):
    return {"id": number, "stable_id": f"e{number}", "date": None, "year": 1900, "place": None, "description": None, **more}


def rows(make, *numbers, **more):
    return {n: make(n, **more) for n in numbers}


def said(kind, number, answer, source="hand", **more):
    return {"kind": kind, "stable_id": f"{kind[0]}{number}", "answer": answer, "source": source, **more}


class Case(unittest.TestCase):
    def decide(self, d, rules=None, options=None, decisions=(), pulled=None, **more):
        return share_decide.decide(d, {**FAMILY, **(rules or {})}, {**OPEN, **(options or {})}, decisions, pulled, **more)

    def check(self, kind, number, answer, reason, d, *args, **more):
        verdict = self.decide(d, *args, **more).verdicts[kind][number]
        self.assertEqual((verdict.answer, verdict.reason), (answer, reason))
        return verdict


class Photos(Case):
    """Photo 1 shows Ada and 2 is a copy of it; event 1 has photo 1."""

    def setUp(self):
        self.d = data(images=rows(image, 1, 2, 3), faces=[(1, ADA, False)])
        self.d.images[2]["content_hash"] = "h1"
        self.always, self.group = said("images", 1, "always"), said("images", 1, "always", "group")

    def in_event(self, number=1):
        self.d.events, self.d.event_images = rows(event, 1), [(1, number)]
        return said("events", 1, "never")

    def test_row_1_private(self):
        self.d.held.images = {1}
        self.check("images", 1, STAY, "private", self.d, decisions=[self.always])

    def test_row_2_pulled(self):
        self.check("images", 1, STAY, "pulled", self.d, decisions=[self.always], pulled={"images": [1]})

    def test_row_3_kind_is_off(self):
        self.check("images", 1, STAY, "off", self.d, None, {"include_images": False}, [self.always])

    def test_row_4_never(self):
        self.check("images", 1, STAY, "never", self.d, decisions=[said("images", 1, "never")])
        # On a copy, and by the file alone when the row it was said of is gone.
        self.check("images", 1, STAY, "never", self.d, decisions=[said("images", 2, "never"), self.always])
        self.check("images", 1, STAY, "never", self.d, decisions=[said("images", 9, "never", content_hash="h1")])
        # Said in the rules as before, which still count by hand.
        self.check("images", 1, STAY, "never", self.d, {"exclude": [{"rule": "images", "ids": [1]}]})

    def test_row_5_always_by_hand(self):
        never = self.in_event()
        self.check("images", 1, GO, "always", self.d, {"stay": [{"by": "photos_with", "person": "p1"}]}, None, [never, self.always])
        self.check("images", 3, GO, "always", self.d, decisions=[said("images", 3, "always")])
        self.check("images", 3, GO, "always", self.d, {"include": [{"rule": "images", "ids": [3]}]})

    def test_row_6_its_event_stays(self):
        verdict = self.check("images", 1, STAY, "event", self.d, decisions=[self.in_event(), self.group])
        self.assertEqual(verdict.ref, {"kind": "events", "id": 1})

    def test_row_6_one_of_two_events_stays(self):
        never = self.in_event()
        self.d.events |= rows(event, 2)
        self.d.event_images.append((2, 1))
        self.d.event_persons = [(2, ADA)]
        self.check("images", 1, STAY, "event", self.d, decisions=[never])

    def test_row_6_a_copy_in_the_event(self):
        never = self.in_event(2)
        self.check("images", 1, STAY, "event", self.d, decisions=[never])
        self.d.images[2] |= {"content_hash": "other", "duplicate_of": 1}
        self.check("images", 1, STAY, "event", self.d, decisions=[never])
        # A word on one copy lifts it for that copy alone.
        found = self.decide(self.d, decisions=[never, self.always]).verdicts["images"]
        self.assertEqual((found[1].answer, found[2].answer), (GO, STAY))

    def test_row_6_its_document_stays(self):
        self.d.documents, self.d.document_images = rows(document, 1), [(1, 1)]
        self.check("images", 1, STAY, "document", self.d, decisions=[said("documents", 1, "never")])
        self.check("images", 1, GO, "person", self.d)

    def test_row_6_an_event_nobody_of_the_profile_is_in(self):
        self.in_event()
        self.d.event_persons = [(1, DAN)]
        self.check("images", 1, GO, "person", self.d)

    def test_row_6_a_left_out_event_that_is_private_or_off(self):
        never = self.in_event()
        self.check("images", 1, STAY, "event", self.d, None, {"include_events": False}, [never])
        self.d.held.events = {1}
        self.check("images", 1, STAY, "event", self.d, decisions=[never])
        self.check("images", 1, GO, "person", self.d)

    def test_row_7_folder(self):
        stay = {"by": "folder", "root": "root", "path": "Trip"}
        self.check("images", 1, STAY, "folder", self.d, {"stay": [stay]}, None, [self.group])
        self.d.images[4] = image(4, rel_path="trip2/4.jpg")
        self.d.images[5] = image(5, rel_path="trip/day/5.jpg")
        self.d.faces += [(4, ADA, False), (5, ADA, False)]
        found = self.decide(self.d, {"stay": [stay]}).verdicts["images"]
        self.assertEqual((found[4].answer, found[5].answer), (GO, STAY), "whole parts of the path, and what is below")

    def test_row_7_period(self):
        for years, answer in (((1890, 1900), STAY), ((None, 1899), GO), ((1900, None), STAY), ((1901, 1950), GO)):
            stay = {"by": "period", "from": years[0], "to": years[1]}
            self.assertEqual(self.decide(self.d, {"stay": [stay]}).verdicts["images"][1].answer, answer, years)
        self.check("images", 1, GO, "person", self.d, {"stay": [{"by": "period", "from": 1900, "to": 1900, "kinds": ["events"]}]})

    def test_row_7_photos_with_somebody(self):
        self.d.faces.append((1, DAN, True))
        self.check("images", 1, STAY, "photos_with", self.d, {"stay": [{"by": "photos_with", "person": "p4"}]})

    def test_row_8_sent_with_the_group(self):
        self.d.faces.append((1, DAN, False))
        self.check("images", 1, GO, "group", self.d, {"ask": {}}, None, [self.group])
        self.check("images", 3, GO, "group", self.d, decisions=[said("images", 3, "always", "group")])

    def test_row_9_nobody_on_it(self):
        self.check("images", 3, STAY, "nobody", self.d)
        self.check("images", 1, STAY, "nobody", self.d, None, {"photo_kinship": {"person_id": DAN, "max_degree": 1}})
        self.check("images", 1, STAY, "nobody", self.d, {"exclude": [{"rule": "only_person", "person_id": ADA, "content": ["images"]}]})

    def test_row_10_an_outsider(self):
        self.d.faces.append((1, DAN, False))
        self.assertEqual(self.check("images", 1, WAIT, "outsider", self.d, {"ask": {}}).ref, [DAN])
        self.check("images", 1, STAY, "outsider", self.d, {"ask": {"outsider": "stay"}})
        self.check("images", 1, GO, "person", self.d, {"ask": {"outsider": "send"}})
        self.check("images", 1, WAIT, "outsider", self.d, {"ask": "nonsense"})
        self.check("images", 1, GO, "person", self.d)      # an old profile asks nothing

    def test_row_10_who_is_no_outsider(self):
        self.d.faces += [(1, DAN, True), (1, EVE, False)]
        rules = {"include": [{"rule": "persons", "ids": [ADA, EVE]}], "ask": {}}
        self.check("images", 1, GO, "person", self.d, rules, {"living_policy": "redact"})

    def test_row_10_undated(self):
        self.d.images[1]["exif_date"] = None
        self.check("images", 1, WAIT, "undated", self.d, {"stay": [PERIOD], "ask": {"undated": "send"}})
        self.check("images", 1, GO, "person", self.d, {"ask": {}})

    def test_row_11_goes(self):
        self.assertEqual(self.check("images", 1, GO, "person", self.d).ref, {"kind": "persons", "id": ADA})


class Signals(Case):
    """Photo 1 shows Ada."""

    def setUp(self):
        self.d = data(images=rows(image, 1, 2), faces=[(1, ADA, False)])
        self.d.portraits = [(1, ADA, 100.0, 0.9)]

    def waits(self, signal, rules=None, number=1, decisions=(), **more):
        return self.check("images", number, WAIT, signal, self.d, {"ask": {}, **(rules or {})}, None, decisions, **more)

    def goes(self, **more):
        return self.check("images", 1, GO, "person", self.d, {"ask": {}}, **more)

    def test_unknown_faces(self):
        self.d.portraits += [(1, None, 90.0, 0.9), (1, None, 80.0, 0.9)]
        self.goes()                                         # one named, two not
        self.d.portraits += [(1, 77, 60.0, 0.9)]            # in a cluster without a name
        self.waits("unknown")
        self.d.portraits[-1] = (1, None, 49.0, 0.9)         # somebody in the background
        self.goes()
        self.d.portraits += [(1, None, 60.0, 0.9)]
        self.check("images", 1, GO, "person", self.d)       # an old profile asks nothing
        self.check("images", 1, STAY, "unknown", self.d, {"ask": {"unknown": "stay"}})
        self.check("images", 1, GO, "group", self.d, {"ask": {"unknown": "stay"}}, None, [said("images", 1, "always", "group")])

    def household(self):
        self.d.relations = [{"id": 1, "person_a_id": ADA, "person_b_id": BEN, "type": "spouse"},
                            {"id": 2, "person_a_id": BEN, "person_b_id": CLEO, "type": "parent"}]
        self.d.faces += [(1, BEN, False), (1, CLEO, False)]
        return {"include": [{"rule": "persons", "ids": [ADA, BEN, CLEO, DAN]}]}

    def test_only_the_closest_family(self):
        rules = self.household()
        self.waits("household", rules, proband=ADA)
        self.check("images", 1, GO, "person", self.d, {**rules, "ask": {}})                 # nobody is the sender
        self.check("images", 1, GO, "person", self.d, {"ask": {}}, proband=ADA)             # the profile is all household
        self.d.faces.append((1, DAN, False))
        self.check("images", 1, GO, "person", self.d, {**rules, "ask": {}}, proband=ADA)    # somebody else is on it

    def test_the_closest_family_at_an_event_with_others(self):
        rules = self.household()
        self.d.events, self.d.event_images, self.d.event_persons = rows(event, 1), [(1, 1)], [(1, ADA), (1, DAN)]
        self.check("images", 1, GO, "person", self.d, {**rules, "ask": {}}, proband=ADA)
        self.d.event_persons = [(1, ADA)]
        self.waits("household", rules, proband=ADA)

    def test_a_private_event(self):
        self.d.events, self.d.event_images = rows(event, 1), [(1, 1)]
        self.goes()
        self.d.held.events = {1}
        self.assertEqual(self.waits("private_event").ref, {"kind": "events", "id": 1})

    def burst(self, seconds=30, look=0b111, named=False):
        self.d.images[1]["phash"] = 0
        self.d.images[2] |= {"phash": look, "exif_date": f"1900-05-01 10:00:{seconds:02d}"}
        self.d.portraits += [(2, ADA, 100.0, 0.5)]
        self.d.faces += [(2, ADA, False)] + ([(2, BEN, False)] if named else [])

    def test_the_weaker_one_of_a_burst(self):
        self.burst()
        self.waits("burst", number=2)
        self.goes()

    def test_the_better_one_of_a_burst_has_more_people(self):
        self.burst(named=True)
        self.waits("burst")

    def test_no_burst(self):
        self.burst(look=2 ** 13 - 1)            # they do not look alike
        self.check("images", 2, GO, "person", self.d, {"ask": {}})
        self.d.images[2] |= {"phash": 0, "exif_date": "1900-05-01 10:01:01"}
        self.check("images", 2, GO, "person", self.d, {"ask": {}})
        for i in (1, 2):                        # a day without a time
            self.d.images[i]["exif_date"] = "1900-05-01 00:00:00"
        self.check("images", 2, GO, "person", self.d, {"ask": {}})

    def test_screenshots(self):
        for name, meta, found in (("a.png", None, True), ("a.PNG", '{"model": "Cam"}', False), ("Screenshot_1.jpg", "{}", True),
                                  ("Képernyőkép 1.jpg", None, True), ("a.jpg", None, False), ("a.png", "nonsense", True)):
            with self.subTest(name, meta=meta):
                self.d.images[1] |= {"rel_path": f"trip/{name}", "meta_json": meta}
                self.waits("screenshot") if found else self.goes()

    def test_stay_wins_over_ask_and_ask_over_send(self):
        self.d.faces.append((1, DAN, False))
        self.d.images[1]["rel_path"] = "a.png"
        found = self.decide(self.d, {"ask": {}})
        self.assertEqual(found.verdicts["images"][1].reason, "outsider")
        self.assertEqual(list(found.spoken["images"][1]), ["outsider", "screenshot"])
        self.check("images", 1, WAIT, "screenshot", self.d, {"ask": {"outsider": "send"}})
        self.check("images", 1, STAY, "screenshot", self.d, {"ask": {"screenshot": "stay"}})
        self.check("images", 1, GO, "person", self.d, {"ask": {"screenshot": "send", "outsider": "send"}})


class Documents(Case):
    """Document 1 is Ada's; event 1 cites it."""

    def setUp(self):
        self.d = data(documents=rows(document, 1, 2), events=rows(event, 1, 2), source_documents={7: 1},
                      event_citations=[(7, 1)], notes={1: {"id": 1, "stable_id": "n1", "person_id": ADA}})
        self.d.documents[2]["person_id"] = None
        self.never = said("events", 1, "never")
        self.group = said("documents", 1, "always", "group")

    def test_rows_1_to_5(self):
        always = said("documents", 1, "always")
        self.check("documents", 1, GO, "always", self.d, decisions=[always, self.never])
        self.check("documents", 1, STAY, "never", self.d, decisions=[said("documents", 1, "never")])
        self.check("documents", 1, STAY, "off", self.d, None, {"include_documents": False}, [always])
        self.check("documents", 1, STAY, "pulled", self.d, decisions=[always], pulled={"documents": [1]})
        self.d.held.documents = {1}
        self.check("documents", 1, STAY, "private", self.d, decisions=[always])

    def test_row_6_its_event_stays(self):
        self.check("documents", 1, STAY, "event", self.d, decisions=[self.never, self.group])

    def test_row_6_linked_in_the_text_of_the_event(self):
        self.d.event_citations = []
        self.d.events[1]["description"] = "See [the letter](#doc-1)."
        self.check("documents", 1, STAY, "event", self.d, decisions=[self.never])

    def test_row_6_cited_by_something_that_goes(self):
        for name, value in (("citations", [(7, ADA, None)]), ("note_citations", [(7, 1)])):
            with self.subTest(name):
                setattr(self.d, name, value)
                self.check("documents", 1, GO, "person", self.d, decisions=[self.never])
                setattr(self.d, name, [])
        self.d.event_citations.append((7, 2))
        self.d.event_persons = [(2, ADA)]
        self.check("documents", 1, GO, "person", self.d, decisions=[self.never])
        self.d.event_persons = [(2, DAN)]       # that event does not go
        self.check("documents", 1, STAY, "event", self.d, decisions=[self.never])

    def test_row_6_private_or_pulled_relation_citation_does_not_spare_document(self):
        self.d.relations.append({"id": 9, "type": "spouse", "person_a_id": ADA, "person_b_id": BEN})
        self.d.citations = [(7, ADA, 9)]
        # With an ordinary relation the citation spares the document; when private, pulled, or sources are off, it does not.
        self.check("documents", 1, GO, "person", self.d, decisions=[self.never])
        self.check("documents", 1, STAY, "event", self.d, None, {"include_sources": False}, [self.never])
        self.check("documents", 1, STAY, "event", self.d, decisions=[self.never], pulled={"relations": [9]})
        self.d.held.relations = {9}
        self.check("documents", 1, STAY, "event", self.d, decisions=[self.never])

    def test_row_7_period(self):
        stay = {"by": "period", "from": 1900, "to": 1900, "kinds": ["documents"]}
        self.check("documents", 1, STAY, "period", self.d, {"stay": [stay]}, None, [self.group])

    def test_row_8_sent_with_the_group(self):
        self.check("documents", 2, GO, "group", self.d, decisions=[said("documents", 2, "always", "group")])

    def test_row_9_nobody(self):
        self.check("documents", 2, STAY, "nobody", self.d)

    def test_row_10_waits(self):
        self.d.document_persons = [(1, DAN)]
        self.check("documents", 1, WAIT, "outsider", self.d, {"ask": {}})
        self.d.documents[1]["year"] = None
        self.check("documents", 1, WAIT, "undated", self.d, {"stay": [PERIOD]})

    def test_row_11_goes(self):
        self.check("documents", 1, GO, "person", self.d)


class Events(Case):
    def setUp(self):
        self.d = data(events={1: event(1, place="Main street 4, Exampleville, Sampleshire")}, event_persons=[(1, ADA)],
                      images=rows(image, 1), faces=[(1, ADA, False)], event_images=[(1, 1)])
        self.always = said("events", 1, "always")

    def test_rows_1_to_5(self):
        self.check("events", 1, STAY, "never", self.d, decisions=[said("events", 1, "never")])
        self.check("events", 1, STAY, "off", self.d, None, {"include_events": False}, [self.always])
        self.check("events", 1, STAY, "pulled", self.d, decisions=[self.always], pulled={"events": [1]})
        self.d.event_persons = []
        self.check("events", 1, GO, "always", self.d, decisions=[self.always])
        self.d.held.events = {1}
        self.check("events", 1, STAY, "private", self.d, decisions=[self.always])

    def test_row_6_place(self):
        for place, stays in (("Exampleville", True), ("exampleville, sampleshire", True), ("Sampleshire", True),
                             ("Exampleville, Sampleshire, Hungary", True),
                             ("Exampleville, Othershire", False), ("Main street 5, Exampleville", False), ("Example", False)):
            with self.subTest(place):
                # Another event is there, so that no answer is refused.
                self.d.events[2] = event(2, place=place)
                found = self.decide(self.d, {"stay": [{"by": "place", "value": place}]}).verdicts
                self.assertEqual(found["events"][1].answer, STAY if stays else GO)
                self.assertEqual(found["images"][1].reason, "event" if stays else "person")

    def test_row_6_period(self):
        stay = {"by": "period", "from": 1900, "to": 1900, "kinds": ["events"]}
        self.check("events", 1, STAY, "period", self.d, {"stay": [stay]})
        self.d.events[1]["year"] = None
        self.check("events", 1, STAY, "period", self.d, {"stay": [stay]})
        self.check("images", 1, STAY, "event", self.d, {"stay": [stay]})

    def test_row_7_nobody_of_the_profile(self):
        self.d.event_persons = [(1, DAN)]
        self.check("events", 1, STAY, "nobody", self.d)
        self.check("images", 1, GO, "person", self.d)

    def test_row_8_no_photo_of_it_goes(self):
        kept = said("images", 1, "never")
        self.check("events", 1, STAY, "no_photo", self.d, decisions=[kept])
        self.check("events", 1, GO, "always", self.d, decisions=[kept, self.always])
        self.check("events", 1, GO, "person", self.d, None, {"include_images": False})
        # One that goes is enough, and an event that never had a photo is no matter of photos.
        self.d.images[2], self.d.event_images = image(2), [(1, 1), (1, 2)]
        self.d.faces.append((2, ADA, False))
        self.check("events", 1, GO, "person", self.d, decisions=[kept])
        self.d.event_images = []
        self.check("events", 1, GO, "person", self.d, decisions=[kept])

    def test_row_8_what_waits_does_not_go_yet(self):
        self.d.faces.append((1, DAN, False))
        self.check("images", 1, WAIT, "outsider", self.d, {"ask": {}})
        self.check("events", 1, STAY, "no_photo", self.d, {"ask": {}})
        self.check("events", 1, GO, "person", self.d, {"ask": {}}, None, [said("images", 1, "always")])

    def test_row_8_frees_no_document_of_an_event_left_out(self):
        # Event 2 is left out, and only event 1, which goes without a photo, held its document against it.
        self.d.events[2], self.d.documents = event(2), {1: document(1)}
        self.d.source_documents, self.d.event_citations = {1: 1}, [(1, 1), (1, 2)]
        gone, kept = said("events", 2, "never"), said("images", 1, "never")
        self.check("documents", 1, GO, "person", self.d, decisions=[gone])
        self.check("documents", 1, STAY, "event", self.d, decisions=[gone, kept])

    def test_row_9_goes(self):
        self.check("events", 1, GO, "person", self.d)


class PersonsAndNotes(Case):
    def test_row_1_private(self):
        d = data(held=HeldBack(persons={ADA}))
        self.check("persons", ADA, GO, "placeholder", d)        # Ben and Cleo hang together by them
        d.relations.pop()
        self.check("persons", ADA, STAY, "private", d, decisions=[said("persons", ADA, "always")])

    def test_row_2_pulled(self):
        self.check("persons", ADA, STAY, "pulled", data(), decisions=[said("persons", ADA, "always")], pulled={"persons": [ADA]})

    def test_row_3_never(self):
        never = said("persons", BEN, "never")
        self.check("persons", BEN, STAY, "never", data(), decisions=[never])
        # Nor as somebody's spouse.
        rules = {"include": [{"rule": "only_person", "person_id": ADA}], "closure": {"spouses": True}}
        found = self.decide(data(), rules, decisions=[never])
        self.assertEqual(found.people.selected, {ADA})

    def test_row_4_living(self):
        always = said("persons", EVE, "always")
        self.check("persons", EVE, STAY, "living", data(), None, {"living_policy": "exclude"}, [always])
        found = self.decide(data(), None, {"living_policy": "redact"}, [always])
        self.assertEqual(found.people.redacted, {EVE}, "always does not lift the name only")

    def test_rows_5_and_6_always_beats_a_rule(self):
        rules = {"exclude": [{"rule": "surname", "value": "Sample"}]}
        self.check("persons", ADA, STAY, "rule", data(), rules)
        self.check("persons", ADA, GO, "always", data(), rules, None, [said("persons", ADA, "always")])

    def test_rows_7_and_8(self):
        self.check("persons", ADA, GO, "rule", data())
        self.check("persons", DAN, STAY, "nobody", data())

    def test_notes_follow_their_person(self):
        d = data(notes={n: {"id": n, "stable_id": f"n{n}", "person_id": p} for n, p in ((1, ADA), (2, DAN))})
        self.check("notes", 1, GO, "person", d)
        self.check("notes", 2, STAY, "nobody", d, decisions=[said("notes", 2, "always")])
        self.check("notes", 1, STAY, "never", d, decisions=[said("notes", 1, "never")])


class StandingAnswers(Case):
    def test_unknown_stay_refuses(self):
        d = data(images=rows(image, 1), events=rows(event, 1))
        for entry in ({"by": "colour", "value": "red"}, "folder", {}, {"by": "period"}, {"by": "period", "from": "old"},
                      {"by": "period", "from": 1990, "to": 1980}, {"by": "period", "from": 1990, "kinds": ["persons"]},
                      {"by": "place", "value": ""}):
            with self.subTest(entry=entry), self.assertRaises(LostStay) as refused:
                self.decide(d, {"stay": [{"by": "period", "from": 1990}, entry]})
            self.assertEqual((refused.exception.index, refused.exception.entry), (1, entry))
        with self.assertRaises(LostStay):
            self.decide(d, {"stay": {"by": "period"}})

    def test_lost_stay_refuses(self):
        d = data(images=rows(image, 1), events=rows(event, 1))
        for entry in ({"by": "folder", "root": "gone", "path": ""}, {"by": "folder", "root": "root", "path": "moved"},
                      {"by": "photos_with", "person": "gone"}, {"by": "place", "value": "Nowhere"}):
            with self.subTest(entry=entry), self.assertRaises(LostStay):
                self.decide(d, {"stay": [entry]})

    def test_a_photo_without_a_known_folder_stays(self):
        d = data(images=rows(image, 1), faces=[(1, ADA, False)])
        d.images[1] |= {"root_id": None, "rel_path": None}
        self.check("images", 1, STAY, "folder", d, {"stay": [{"by": "folder", "root": "root", "path": ""}]})

    def test_a_merged_person_is_still_named(self):
        rules = {"stay": [{"by": "photos_with", "person": "p4"}, PERIOD]}
        self.assertEqual(share_decide.replace_person(rules, "p4", "p1")["stay"], [{"by": "photos_with", "person": "p1"}, PERIOD])


class OldRules(Case):
    def test_records_are_split_from_the_rules_and_joined_again(self):
        branch = {"rule": "descendants_of", "person_id": 1, "content": ["images"]}
        rules = {"include": [{"rule": "everyone"}, {"rule": "documents", "ids": [3]}],
                 "exclude": [branch, {"rule": "persons", "ids": [2, 1]}, {"rule": "events", "ids": [4]},
                             {"rule": "persons", "ids": [5], "content": ["persons", "notes"]}]}
        rest, always, never = share_decide.split_records(rules)
        self.assertEqual(rest, {"include": [{"rule": "everyone"}], "exclude": [branch, rules["exclude"][3]]})
        self.assertEqual((always, never), ({"documents": [3]}, {"persons": [2, 1], "events": [4]}))
        self.assertEqual(share_decide.split_records(share_decide.join_records(rest, always, never)), (rest, always, never))


if __name__ == "__main__":
    unittest.main()
