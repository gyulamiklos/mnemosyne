# Share profiles: choosing what goes, without sorting by hand

Written 2026-12-26 for tasks 03 (rules and storage), 04 (chooser and editor) and 05 (sorting in bulk, and on the object). It answers item 10 of `2026-12-26-app-wishes.md`. The drawing made for it is not in the repository. The user approved the defaults of the questions at the end on 2026-12-26.

## The user's words, and what answers each

| The user said | What is built |
|---|---|
| "I chose events not to send, but the photos that belong to them were not taken out" | Leaving out an event leaves out its photos, its documents and the sources made from it ([Leaving out an event](#leaving-out-an-event)) |
| "as simply as possible the objects I want to share" | One page with five short parts, and what goes beside it, live ([Screens](#screens)) |
| "some are too personal to share" | The signal *only our closest family*: such photos wait until the user has answered |
| "taken with friends the others do not know" | The signals *somebody who is not in this profile* and *mostly unknown faces* |
| "they should somehow not be sorted by hand" | Whole groups are answered with one key; the rules decide everything no signal speaks against |
| "perhaps the assistant could help" | Described, not built ([The assistant](#the-assistant-later-optional)) |
| "every object could be edited by hand as to which share profile it belongs to" | *Always / By the rules / Never* on photo, document, event and person, and on many at once |
| "very ugly and has to be redesigned" | The old editor goes away in task 04 |

## What is there today, and its faults

Read in the code; the first two and the last were also run on the invented family of `tests/`.

1. **An event left out keeps its photos in.** `_delete_events` removes the event and its links, nothing else.
2. **A source made from a left-out event or document still goes, with its title**, which usually repeats the event's (`sources.event_id` only becomes empty). `privacy.held_back` already handles this for private records; profiles do not.
3. **`share.json` carries the profile's rules**, so the recipient's file holds the surname or the row numbers of whatever was left out. Nothing reads them.
4. An exact copy of a photo kept at home can go under its other row.
5. The preview works out its counts beside the export, so there are two answers to one question.
6. Decisions about single records are row numbers in the profile's JSON. SQLite gives the number of a deleted row out again, so a decision can land on another record.
7. **The table of photo folders (`library_roots`) goes whole**, with the name and path of a folder none of whose photos go.
8. Links to a photo in a text (`#img-`) keep their words when the photo stays; those to people and documents become "?".
9. *Photos without faces* (`include_faceless`) does nothing in a profile: a photo goes only when somebody of the profile is named on it, or when it is named itself.

## Three approaches

| | A. Richer rules | B. Albums | C. Rules, questions, and a word on the object (chosen) |
|---|---|---|---|
| Idea | More kinds of rule in the present list: folder, period, "no strangers" | Each profile is a box; only what was put in goes | Rules decide the clear cases, signals pick out the doubtful ones, the user answers those in groups |
| 20,000 photos | Few steps, but the user has to think of every exception in advance | Every photo handled at least once per profile | Only the doubtful ones, in groups |
| New photos | Go silently | Never go until put in | Clear ones go, doubtful ones wait |
| Leaks | An exception nobody thought of | Safest | Doubt means "stays at home" |
| "Why is this going?" | Several rules at once, hard to say | "You put it there" | One answer, by the table below |

C keeps what works in A (people are chosen by rules, which stays) and takes from B the word on the single object. B alone fails the wish not to sort by hand; A alone is what the user has now.

## The model

A profile has five parts, in the order the user meets them:

1. **Who**: the rules over the family tree, unchanged (`include`, `exclude`, `closure`).
2. **The living**: everything, name only, or left out. Unchanged.
3. **What kinds**: photos, documents, events, notes, sources; and whose photos (`photo_kinship`). Unchanged.
4. **What stays at home**: standing answers. An event, a folder, a period, a place, or every photo with a certain person on it. New.
5. **What waits**: photos and documents the rules would send but a signal speaks against. New.

Beside these stands the user's word on a single object: *always* or *never*.

Two principles settle the hard cases:

- **Staying is decided for things to come as well, sending only for things seen.** "This folder stays at home" also holds for a photo added next year. "Send these 34" means those 34.
- **Doubt stays at home.** Whatever waits does not go. It never blocks sending the rest.

A word on the object belongs to one profile, with one exception: *Never, in any profile* holds for all, also for those made later. Without it, what was found too personal for the cousins would go to everybody. It differs from *private*, which also leaves the user's own exports and the assistant without the object.

### Which rule wins

For each object the first row that applies decides. "By hand" is a choice made on the object itself or on ticked objects; "as a group" is *Send all* on a group nobody ticked one by one.

| # | Photo | Answer | Reason shown (en / hu) |
|---|---|---|---|
| 1 | private, or a copy of a private photo, or only private people are named on it | stays | Private / Privát |
| 2 | *(until 2026-12-28: taken over from somebody else's tree and not ticked. Photos taken over now follow the rows below like any other; documents, events and people still stay)* | | |
| 3 | photos are switched off in the profile | stays | No photos in this profile / Ebben a profilban nincsenek fotók |
| 4 | *never*, in this or in any profile | stays | You kept it at home / Te tartottad itthon |
| 5 | *always*, by hand | goes | You chose it / Te választottad be |
| 6 | belongs to an event that is left out, or is attached to a document that is | stays | Its event stays at home: Lake trip / Itthon marad az eseménye: … |
| 7 | in a folder or a period that stays, or shows a person whose photos stay | stays | This folder stays at home: … / Ez a mappa itthon marad: … |
| 8 | *always*, as a group | goes | You sent the whole group / Az egész csoportot küldted |
| 9 | nobody on it brings photos into this profile | stays | Nobody from the profile is on it / Senki nincs rajta a profilból |
| 10 | a signal speaks against it, not answered | **waits** | Not decided: 3 people who are not in the profile / Még nem döntöttél: … |
| 11 | otherwise | goes | Clara Sample is on it / Rajta van: … |

A signal answered with `stay` makes row 10 *stays* instead of *waits*; row 8 still comes before it.

Rows 1, 4, 6, 7 and 10 look at all copies of the photo together (`duplicate_of`, or the same `content_hash`, followed as `privacy.held_back` does). If one copy stays, all stay; only *always* by hand on a copy lifts rows 6, 7 and 10 for that copy. Row 9 looks at the single photo, because the scanner looks for no faces on a copy.

| # | Document | Answer |
|---|---|---|
| 1 to 5 | as for photos | |
| 6 | belongs to an event that is left out, and no fact of a person, note or other event that goes cites it | stays |
| 7 | its date is in a period that stays | stays |
| 8 | *always*, as a group | goes |
| 9 | nobody linked to it brings documents into this profile | stays |
| 10 | a signal, not answered | waits |
| 11 | otherwise | goes |

| # | Event | Answer |
|---|---|---|
| 1 to 3 | as for photos | |
| 4 | *never* | stays, and its photos, documents and sources with it (rows 6 above) |
| 5 | *always* | goes |
| 6 | its place or its date stays, or it has no date and a period stays | stays, with its photos, documents and sources |
| 7 | none of its people brings events into this profile | stays; its photos are judged on their own |
| 8 | it has photos, the profile sends photos, and none of its photos goes | stays |
| 9 | otherwise | goes |

| # | Person | Answer |
|---|---|---|
| 1 | private | "?" if the tree hangs on them, otherwise stays |
| 2 | taken over and not ticked | stays |
| 3 | *never* | stays |
| 4 | living, and the living are left out | stays |
| 5 | *always* | goes |
| 6 | a rule leaves them out | stays |
| 7 | a rule names them, or they are the spouse or parent the profile brings along | goes |
| 8 | otherwise | stays |

Whoever goes and is living under *name only* goes as a name; *always* does not lift that. **Notes** follow their person, and know only *never*. **Sources** go when something that goes cites them, never when made from an event or document that stays or waits. **Relations** follow their two people.

**An event is left out** when it is *never*, or its place or period stays (rows 4 and 6), *whichever row decides about the event itself*. Marking it private as well, or switching events off, must not set its photos free. The same holds for a document that is *never*. A place reaches photos only through their event: a photo has no place of its own.

An entry in the list of what stays that is unknown, or whose folder, person or place no longer exists, refuses the export and says which one, with *Remove it*. Ignoring it would send what somebody wanted to keep.

### Leaving out an event

- **Its photos** are those in `event_images`. **Its documents** are those a citation or a `#doc-` link in its description points to; the schema has no other link between the two.
- **A photo in two events, one of them left out:** it stays. The list of what stays says so and offers *Send it anyway*.
- **A photo the user added by hand** (*always*): it goes, row 5 before row 6. When an event is left out, the message says *41 photos stay with it. 3 you chose yourself still go.* with *Keep those too* as a button beside it, because somebody may once have ticked hundreds in the gallery.
- **A photo sent as a group, whose event is left out later:** it stays, row 6 before row 8. This is the user's complaint, and why a group answer is weaker than one by hand.
- **Keeping some:** the event's row in *Stays at home* says *41 photos stay with it* and opens them; there one ticks some and presses *Send these 3*, which makes them *always*.
- **An event that merely is not in the profile** (nobody in it is) holds nothing back. A photo of the grandmother at a neighbour's wedding is still a photo of the grandmother.
- **An event none of whose photos goes** (row 8) stays by itself, whether they were kept at home, wait for an answer or show nobody of the profile. It holds nothing back, and goes as soon as one of its photos does. *Always* sends it without them. An event that never had a photo is not touched by this.
- **A private event that was not left out** stays, and its photos are judged on their own, as today. New profiles treat *its event is private* as a signal, so they wait.

## Sorting thousands

### Signals

All from what the database holds. Only faces that were not dismissed count.

| Signal (stored name) | Speaks against a photo when | From |
|---|---|---|
| `outsider` | somebody named on it is not in the profile | `faces`, `clusters.person_id` |
| `unknown` | at least two more unnamed faces than named ones, counting only faces at least half as high as the largest. One unnamed face means little: the recognition leaves many relatives unnamed | `faces.bbox_json` |
| `household` | everybody named on it is of the sender's household (the project's default person, their spouses and children) and it is in no event that goes with somebody else in it | relations, `event_images` |
| `private_event` | an event it is in is private | `events.is_private` |
| `burst` | taken within 60 seconds of a better one and alike (dHash distance up to 12) | `exif_date`, `phash` |
| `screenshot` | no camera in `meta_json`, and a PNG or a name like *Screenshot*, *Képernyőkép* | `meta_json`, path |
| `undated` | it has no date, and the profile keeps a period at home. This one always asks, whatever `rules.ask` says | `exif_date` |

- *Better* in a burst: more named people, then the higher sum of `det_score`, then the lower id.
- `household` is off when no default person is set, or when the profile's people all belong to the household.
- Documents know `outsider` (a linked person is not in the profile) and `undated`.
- A living person who goes as a name only is not an outsider. Their face goes unnamed, as today; the review says on how many photos.
- Not used: *nobody linked*, because such a photo does not go anyway. It is an offer instead, see below.
- The scanner's near-duplicates never go, because they have no faces; only a kept one can be in a burst.

A profile stores per signal `ask`, `send` or `stay` in `rules.ask`. New profiles ask about all. **A profile without `rules.ask` is an old one and sends, as before; `null` says the same on purpose.** The server writes `rules.ask` into every profile it creates, so *Everybody* of the hub asks as well. A signal added later that a profile with `rules.ask` does not mention counts as `ask`. Where several speak, `stay` wins over `ask`, `ask` over `send`.

### Groups

What waits is put in groups, so that one glance and one key decide many:

1. By event, if it is in one (the first by date). An event is never split.
2. Otherwise by folder and month; more than 200 are split by day.
3. Groups under 8 are joined by month, then by year and by decade, and what is left goes into one, so that no long tail of single photos is left. An event stands alone, however small, while there are at most 60 groups. If there are more, the 8 grows by a quarter until there are not.
4. Largest first.
5. Documents stand after the photos, grouped by the first person linked to them, then by decade; the first page and the title are shown. Keys and answers are the same.

Each group shows its name, dates, number, up to 12 photos (faces first, spread over its time) with *Show all*, and the reason in words. The answers:

| Key | Answer | Stored as |
|---|---|---|
| ← | These stay | *never* on what is in the group, nothing more |
| → | Send all | *always*, as a group |
| ↓ | One by one | the same keys on single photos; by hand |
| Space | Later | nothing |
| Z | Undo | the state before |

A second, quieter button names what is larger, with its number: *The whole event stays (131 photos, 4 documents)* or *The whole folder stays (90), later ones too*. It is a standing answer. ← never does more than what is on the screen.

Above the groups the signals stand as filters with their numbers. With one chosen, two buttons answer all of it: *These stay, later ones too* (`stay`) and *Send these 142*, which asks once and means those 142, as a group. Who does not want to be asked at all sets it in the profile's details, which stores `send`.

**Changing one's mind:** *Answered* lists what was answered, by group, newest first, with *Ask again*. For this every answer keeps the group it was given in.

**The way through 20,000 photos** (an assumed library, not a measured one): the rules drop those with nobody of the profile on them; events and folders left out drop whole blocks; *only our closest family* is one filter that can stay as a whole; what is left comes in groups. Task 05 measures the number of groups on its generated project. **Target: at most 60 groups for 10,000 photos.** If there are more, the limits of steps 2 and 3 are raised, not the target.

**An offer, never sent by itself:** photos on which nobody is named (the house, the cake), of events that go or that stay only because none of their photos goes. They stand last as *You could send these too*.

### Remembering

- An answered object is not asked again. A standing answer covers later arrivals.
- **Things that arrive later:** clear ones go, doubtful ones wait. The profile says at the top what is new and how much of it goes, waits and stays; each number opens its list. *New* means a row number above the highest at the last sending, kept in `options.last_sent` as `{images, documents, events}`; the ZIP and the hub's publication both write it. A number needs no clock and does not change when a photo is scanned again. The review marks the new ones.
- A photo that already has *always* and gets a new face or event is not asked again. Rows 1 to 4 still apply to it, and rows 6 and 7 if it was sent as a group.

## On the object itself

In the photo viewer, the document window, the event and the person panel: a *Who gets it?* button. It opens one line for each profile: its name, *Always · By the rules · Never*, and what follows from it now with the reason. Under them stands *Never, in any profile*. On ticked objects the same opens from the selection bar; where they differ, no choice is lit and the line says *12 go, 30 stay*.

It is one component, `ShareMembership.tsx`, and it must not appear in the hub: the hub's pages reuse the app's gallery, documents, events and people. It hangs on a new ability `share` in `abilities.tsx`: the component itself in the app, `null` in `hub/desk/Desk.tsx`.

Privacy stays a separate button. *Private* means nobody ever gets it; *Never* means not in this profile. On a private object the panel says so and offers nothing.

## Storage

**A new table**, `share_decisions`; the next free schema version (v25 if nobody took it):

| Column | |
|---|---|
| `id` | |
| `profile_id` | foreign key to `share_profiles`, on delete cascade; deleted by hand as well. Empty means any profile, and then `answer` is `never` |
| `kind` | `persons`, `images`, `documents`, `events`, `notes` |
| `stable_id` | of the object |
| `content_hash` | of a photo, so that *never* finds its copies and the same file scanned in again |
| `answer` | `always` or `never`; no row means by the rules |
| `source` | `hand` or `group` |
| `batch`, `batch_label` | which answer it came from (a uuid), and the group's name for *Answered* |
| `decided_at` | |

Unique over `profile_id`, `kind`, `stable_id`, and over `kind`, `stable_id` where `profile_id` is empty (SQLite does not count two empty values as equal, so this needs an index of its own).

- **By `stable_id`, not by row number**, so a decision survives a merge-import, a rename, a moved file, and an object deleted and imported again. A deleted object leaves an idle row, which is harmless: a uuid and a word.
- **Merging two people:** the source's rows move to the target; where both have one, *never* wins. In `merge_persons`, next to `replace_person`.
- **A project ZIP, imported as a new project:** no profiles and no decisions, as today.
- **It never leaves.** `build_export_db` deletes it unconditionally next to `share_profiles`, on every path; there is no option for it.

**In `rules_json`**, small lists that are read as a whole:

```json
{
  "include": [], "exclude": [], "closure": {},
  "stay": [
    {"by": "folder", "root": "<stable id of the library root>", "path": "2019/Lake"},
    {"by": "period", "from": 1990, "to": null, "kinds": ["images", "documents", "events"]},
    {"by": "place", "value": "Exampleville"},
    {"by": "photos_with", "person": "<stable id of the person>"}
  ],
  "ask": {"outsider": "ask", "household": "stay"}
}
```

An event that stays is not here: it is *never* on the event. A folder covers its subfolders and compares whole path parts. A place covers the smaller places in it, through `places.py`. `photos_with` differs from the old *without the photos of X*: the old one only stops X from bringing photos, this one keeps every photo home that shows X. It names the person by `stable_id`, so that a deleted person's number cannot point at somebody else; `merge_persons` turns it into the other one's. A standing answer given while sorting also has a `batch`.

## One place that decides

`backend/share_decide.py`, pure like `share_filter.py` (plain rows in, no FastAPI, no ORM), holds the tables above:

```python
decide(data, rules, options, decisions, pulled, proband) -> {kind: {id: Verdict(answer, reason, ref)}}
```

`answer` is `go`, `stay` or `wait`; `ref` names the event, person or folder of the reason. Who is selected still comes from `share_filter.py`, what is private from `privacy.held_back`.

- `_share_resolve` calls it, and everything reads that one answer: the counts, the piles, the panel on the object, and the export. `_share_counts` goes away.
- **The export gets a list of what may go.** `build_export_db` takes a new `only={"images": …, "documents": …, "events": …}` and deletes whatever is not on it. The present filters stay: the list can only take away. An object the new code does not know stays at home.
- **Its place matters.** The list applies after *Records named outright* and **before** *Privacy, second half*, so that the sweep of sources, the mentions and `verify_private_gone` see the final state. Which source was made from which document or event has to be read **before** the first delete, because those columns become empty when their target goes; the sources of what is gone are deleted with their citations first.
- Afterwards `library_roots` loses the folders no remaining photo is in, and `neutralise_absent_mentions` learns `#img-` links. Both on every export.
- *Always* goes in as `records["include"]`, as today.
- The lists go through a temporary table, not an SQL text: 100,000 ids come near SQLite's limit for one statement.
- `only=None` means no list, an empty list means nothing goes. Test with `is not None`.
- Load faces without their embeddings.

**GEDCOM and the plain ZIP** know no profiles, today and afterwards. Nothing changes there except that the new table never leaves.

**The hub's Sync page** (`hub_home.both_ways`) compares the whole project and offers what is only here for sending, with no profile involved. So a photo kept at home could be offered there. Whatever stays or waits in the profile of the last publication is marked `kept_home` in that list: not ticked, folded under *Stays at home in "…"*. It can still be opened and ticked on purpose. Photos also ride along with others there: kept ones are taken out of `photo_ids`, `photos_along` and `photos_here` unless ticked themselves. If that profile was deleted, nothing is ticked and the page says why. *Never, in any profile* counts always.

### Endpoints

| | |
|---|---|
| `POST /api/share-profiles/preview`, `/contents`, `/api/hub/review` | as today, plus an optional `profile_id`, so that decisions count for rules not saved yet; the answer gains `waiting` and `stay_reasons` with numbers |
| `POST /api/share-profiles/{id}/decide` | `{kind, ids, answer: always/never/rules, source, batch_label, stay, ask}`, where `stay` and `ask` change the standing answers in the same step → numbers, `still_home` by reason, and `before` for undoing |
| `POST /api/share-profiles/{id}/restore` | `{before}`, standing answers included |
| `GET /api/share-profiles/{id}/answered` | batches with name, answer and number; *Ask again* is `decide` with `rules` on one |
| `POST /api/share-profiles/membership` | `{kind, ids}` → for each profile what is set, what follows, and for one object the reason |
| `GET /api/share-profiles/{id}/items` | `kind`, `answer`, `reason`, `q`, `offset`, `limit` → a page of objects with their reason. `q` searches people on it, event, place, folder, year, title and file name, without accents |
| `GET /api/share-profiles/{id}/sorting` | signals with numbers, groups, offers |

## Existing profiles

Once, at startup, in the version block, and guarded on the data:

1. Record rules with ids (`images`, `documents`, `events`, `notes`) become rows of `share_decisions`: from `exclude` *never*, from `include` *always*, by hand. People named one by one in `exclude` with nothing but *persons* ticked become *never*. The converted rules are taken out of the JSON in the same transaction. Numbers of deleted rows are dropped. Where both lists name a record, *never* wins, as leaving out does today.
2. `include` rules, `strip`, exclusions by branch and all options stay as they are.
3. No `rules.ask` is written, so an old profile asks nothing. The editor offers *Ask me about doubtful photos* once.
4. A profile that leaves out events gets `options.events_take_photos = "new"`. As long as it stands there, editor and review say: *37 photos now stay at home with their events. Until now they went.* with *Look at them* and *All right*, which removes it.

What an old profile sends can only shrink: rows 4 (copies) and 6 are new for it, documents and sources of left-out events among them, and nothing new sends. The code keeps reading the old shapes, as it does `strip`, because rules may arrive unsaved, and the old editor still writes them until task 04. They rank as *by hand*. `POST` and `PATCH` of a profile turn them into decisions when they store it.

Going back to an older version of the app would lose sight of the converted decisions, and an older app would send those objects. The app updates forwards only; this is written down in `docs/decisions.md`, not prevented.

## Screens

Words: *profile / profil* stays, because the user uses it. No explanation where a number says it. Built from `ui/`; text at least 13 px.

**1. The chooser** (*Sharing / Megosztás*). One row for each profile: name, *312 people · 2,140 photos*, when it was last sent, and *418 are waiting* if so. The row opens the profile. *New profile* is the main button. In the hub, *Everybody* and *A part of the family* stay above it.

**2. The profile.** Name on top, changed in place, with the hint that the recipient sees it. Left, the five parts, each one line that opens in place:

| Part | Closed it says | Open |
|---|---|---|
| Who / Kik | *Ours together with Clara Sample, with spouses* · 312 | the rules of today: who, and whom to leave out; spouses and parents; *show on the tree* |
| The living / Élők | *Everything* / *Name only* / *Left out* · 96 | three choices, and the lifespan |
| What / Mi menjen | photos 2,140 · documents 86 · events 112 · notes 40 | switches; whose photos (degree of kinship); holding back one kind for a branch |
| Stays at home / Itthon marad | *Lake trip and 2 more* · 131 photos | the list, each with what stays along and *Look at them*; *Keep something at home*: event, folder, period, place, photos with somebody |
| Waiting / Eldöntendő | 418 photos | opens the sorting |

Right, what goes: *Goes · Waits · Stays*, by kind, with a search over people, events, places, folders, years and file names. This is how one object is found. Several can be ticked and answered together (*Send these 3*, *These stay*). A click shows it large with the reason in one line and *Always · By the rules · Never*.

At the foot the one main button: *Look through / Átnézem*, which opens the review of today. Everything saves at once, as the review already does; there is no Save. A new profile begins with *Who* open and is stored with the first person chosen; one without people cannot be sent.

On a narrow window the right side is a second page behind *What goes (2,140)*.

**3. Sorting.** One group on the screen, large: name, reason, photos, three buttons with their keys, *12 / 47* on top, *Undo* and *Answered* beside it. In narrow windows the buttons stand at the foot, 44 px high.

**4. The review** stays the last step with its warnings. It gains the line about waiting photos (*418 are waiting and do not go*), the notice for old profiles, and *new since the last sending*.

**Nothing that could be set before is lost.** Name, note, include, exclude, spouses, parents, living, lifespan, five kinds, kinship of photos, showing on the tree and the counts are all in the table above. Only the switch *photos without faces* goes, because it does nothing in a profile (fault 9). `ProfileEditor`'s callers are `ShareModal` (family tree, project switcher) and `HubTab`; both get the new one.

## What could leak, and which test catches it

Tests in `tests/test_share_decide.py` (rules, no database) and `tests/test_share_archive.py` (archives opened). In `tests/sample_family.py` a `MARKER` text goes into every new place.

| # | Leak | Caught by |
|---|---|---|
| 1 | Photos of a left-out event, as file or as row | `test_event_left_out_takes_its_photos`: ZIP and hub package; searches the bytes and file names |
| 2 | The title of a left-out event or document in a source made from it | `test_source_of_a_left_out_event`; also with the source cited from a note that goes |
| 3 | A document of a left-out event | `test_event_left_out_takes_its_documents`, and that one cited elsewhere stays in |
| 4 | An exact copy under another row or name | `test_copy_of_a_photo_kept_home` |
| 5 | Decisions, answers' names or other profiles' names in an archive (its own profile's name is in `share.json` on purpose) | `test_decisions_never_travel`: ZIP plain, shared, full copy, GEDCOM, hub package |
| 6 | The rules in `share.json` | `test_share_json_says_nothing_about_what_stayed`; `rules` is no longer written, `photo_kinship` without `person_id` |
| 7 | *Always* bringing back something private or name-only | `test_always_never_beats_private`, `test_always_does_not_lift_name_only` |
| 8 | Waiting photos that go | `test_waiting_stays_home`: numbers of the preview equal the archive |
| 9 | An empty list read as "no list" | `test_empty_only_sends_nothing` |
| 10 | An unknown entry in `stay` ignored | `test_unknown_stay_refuses` |
| 11 | A decision landing on another record after a delete | `test_reused_row_number` |
| 12 | A person merged away who was *never* | `test_never_survives_a_merge` |
| 13 | An old profile sending more than before | `test_old_profile_only_shrinks`: archives before and after, compared as sets |
| 14 | A photo kept home offered by the Sync page | `test_sync_marks_what_stays_home` |
| 15 | Private or switched-off events setting their photos free | `test_left_out_event_made_private` |
| 16 | A copy of a photo from a left-out event or folder | `test_copy_in_another_folder` |
| 17 | Photos attached to a left-out document | `test_photos_of_a_left_out_document` |
| 18 | Names and paths of folders, words of links to photos | `test_no_trace_of_a_folder_that_stays`, `test_photo_links` |
| 19 | A standing answer whose person or folder is gone | `test_lost_stay_refuses` |
| 20 | *Never, in any profile* forgotten by a new profile | `test_never_anywhere` |
| 21 | The panel or a profile's name in the hub's pages | `test_hub_page_has_no_sharing`: the ability is `null`, and no `Share…` component is reached from the hub's page. The words themselves are in it, because both pages have one dictionary |

**Not caught by a test, and said to the user:** a photo of the same moment that was never marked as a copy; the title of a left-out event in running text (a note, a letter); the face of somebody left out on a photo that goes, of which the review counts the photos; the name of a file or folder, which goes with the photo in a ZIP (`images.source_path`) as it does today; a copy that was edited or saved in another size and so has another hash.

## Slices

Each has its tests written first and is one or more commits of its own.

### Slice 03: rules and storage
1. `share_decide.py`: the four tables, standing answers, copies, reasons. Of the signals only `outsider` and `undated`, enough to build and test row 10; the others are not known yet and so not asked.
2. The table, the migration, conversion on `POST` and `PATCH`, merging people, deleting a profile.
3. `only` in `build_export_db`, sources of what stays, folders, photo links, `share.json`, `options.last_sent`; `_share_resolve` and the hub's selection on top of it.
4. `profile_id` in preview, contents and hub review; `decide` and `restore`.
5. The present screens keep working: `ShareReview` calls `decide` instead of writing into the rules, and shows the notice for old profiles.
6. `kept_home` on the Sync page.

New profiles do not get `rules.ask` yet: nobody could answer. Task 05 switches it on together with the sorting.

**Done when:** each row of the four tables is a test by its number; tests 1 to 20 pass (8 with a hand-written `rules.ask`); the migration runs twice on a project made by the code of `e083da7` and the second run changes nothing; the existing tests pass unchanged, except where one asserted that `share.json` has rules.

`preview` on a generated project of 10,000 photos and 30,000 faces takes under two seconds, measured here already, because the design is settled here.

This is the largest slice. If it does not fit, the order above is the order of worth: 1 to 5 make it done, and 6 is then written as open in the note, with test 14 left out and said so.

### Slice 04: chooser and editor
1. `ShareProfiles.tsx` (chooser), `ShareProfile.tsx` (the five parts and what goes), in a wide `Dialog` in the app and as the page itself in `HubTab`. The rule rows are rebuilt with `ui/` pieces.
2. *Keep something at home*, with event, folder, period, place and person.
3. The large view with the reason and the three choices; `ShareMembership.tsx` starts here, for one profile.
4. `GET …/items` with its search, and ticking several.
5. `ProfileEditor`, `RecordPicker` and strings no longer used go away.

**Done when:** in the browser, with the invented family: a profile is made, an event is left out, its photos are seen to go to *Stays*, three are ticked and brought back, one photo is found by a person's name, the profile is closed and opened, the ZIP is downloaded and holds those three and none of the others; the same profile is chosen in the hub's page; every row of the table under *Screens* can be set; screenshots in the three styles, dark and light, one narrow; `npm run build` passes.

*Waiting* and *Waits* appear only when something waits, which before 05 no new profile has.

### Slice 05: sorting and the object
1. The signals `unknown`, `household`, `private_event`, `burst`, `screenshot`; groups and offers; `GET …/sorting`.
2. The sorting screen with keys, undo, filters by signal and *Answered*. Then `rules.ask` for every new profile, *Everybody* included.
3. `membership`, and `ShareMembership.tsx` in the photo viewer, document, event and person, and on the selection bars of photos and documents.

**Done when:** with a generated project of 10,000 photos and 30,000 faces `sorting` and `preview` each answer in under two seconds, measured and written down; there are at most 60 groups; an answered group is not asked again, and a photo added to a folder that stays is not asked at all; undo restores what was there before, also a former *never*; a group answered earlier is asked again from *Answered*; a photo set to *never* in the gallery is missing from an archive that is opened; test 21 passes; screenshots of sorting and panel. If it does not fit, documents in groups are left open first, then *Answered*; without the sorting screen `rules.ask` stays off.

## The assistant (later, optional)

It proposes answers for groups that wait. It never writes a decision: its proposals stand on the groups as *Suggested: stays*, and the user presses the key. It needs its own switch, apart from the assistant's, off by default, and shows before each run what is sent and what it costs.

| Step | What would be sent to the provider | What it could tell |
|---|---|---|
| 1. Words only | For each group: its number, month, event type, how many people by relation to the sender ("2 children, 1 cousin, 3 unknown"), the signal. No names, titles, places, folder names or photos | little more than the signals already do |
| 2. Pictures | Step 1, and up to 3 photos a group at 512 px, without file name or EXIF. **Faces of living people, children among them, go to the provider.** | swimwear, hospital, documents, what an occasion is |

- Private objects, and everything that already has an answer, are never sent.
- **Cost of step 2**, reckoned, not tried: a 512 × 384 picture is 19 × 14 patches, 266 tokens. 100 groups with 3 photos are about 80,000 tokens in and 5,000 out. At the list prices of 2026-12-26 that is about 0.21 USD with Sonnet 5.6 (2 and 10 USD a million) and about 0.01 USD with Haiku 5.5 (0.10 and 0.50 USD). Check the [prices](https://platform.claude.com/docs/en/about-claude/pricing) and the [picture formula](https://platform.claude.com/docs/en/build-with-claude/vision) again before building.
- **Recommended:** not now. See first how many groups are left after the signals. Money is not the obstacle; the faces are.

## Questions for the user

| # | Question | Built unless you say otherwise |
|---|---|---|
| 1 | A photo in two events, one left out: does it stay? | It stays |
| 2 | Should doubtful photos wait, or go with a warning? | They wait |
| 3 | Clear new photos: go by themselves at the next sending, or be asked about first? | They go; the review marks them |
| 4 | Who is "our closest family"? | The project's default person, their spouses and children |
| 5 | Should old profiles ask about doubtful photos too? | Only when switched on |
| 6 | Should the photos of a *private* event stay at home, in every export? | They wait in new profiles; other exports are unchanged |
| 7 | Should the faces of living people who go as a name only be asked about? | No; the review counts the photos |
| 8 | *Never, in any profile* beside *Private*: useful, or one choice too many? | It is there |
| 9 | The assistant: words only, pictures, or not at all? | Not at all |

## Not in these three tasks
- A few of each event instead of all (*the best three of every day*): a good next step for the closest family's photos.
- Titles of left-out events found in running text, as names of people are today.
- Copying the answers of one profile into another.
