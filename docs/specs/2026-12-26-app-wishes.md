# Wishes for the app, collected for an unattended run

Status: planned as the unattended run of 2026-12-26.

"Found" is what the code does today, read and not tried. "Proposed" is the agent's, open to change.

## 1. Say what "Pending" means
- **Wish:** the user met the *Pending* filter among the photos and could not tell what it means.
- **Found:** `scan_status = "pending"`: the photo is in the library, but the face scan has not looked at it yet. It gets there when a scan is stopped half way, when a file has changed, or when a duplicate is kept as a photo of its own. The next scan clears it.
- **Proposed:** call it *Not scanned yet* (*Még nincs átvizsgálva*), with a line that says so and a button that starts the scan.
- **Touches:** `translations.ts` (`images.filterPending`, `images.statusPending`, `scan.pending`), `ImagesTab.tsx`.
- **Done when:** with such a photo in the project, the filter explains itself and the button leads to none being left.

## 2. A date given by hand to a photo
- **Wish:** a year for a scanned old photo, so that it does not spoil the timeline.
- **Found:** only `images.exif_date` exists, a full date and time. For a scanned print it may be the day of scanning. The scanner overwrites it at every new scan of the photo. The hub can already correct it, but to a whole day only.
- **Proposed:** a column of its own for the date given by hand, `YYYY`, `YYYY-MM` or `YYYY-MM-DD` as for persons. It wins over the EXIF date everywhere, the scanner never touches it, and removing it brings the EXIF date back. It can be set for one photo and for many selected at once. A year alone is shown as a year, never as 1 January.
- **Touches:** migration in `database.py`; `_image_dict`, both sorts and the face lists in `main.py`; `scanner.py`, `clusterer.py` (years of sub-clusters), `ai/tools.py`; export, merge-import and the sync with the hub (`hub_*.py`, `hub/`), where one date is assumed today; the viewer and the gallery.
- **Done when:** a photo dated by hand keeps its date after a new scan, an export and import, and a round trip through the hub, and sorts by it.

## 3. Choose which browser opens the window
- **Wish:** the app's window should not have to be Google Chrome.
- **Found:** `find_browser` in `backend/app_window.py` takes the first of Chrome, Edge and Chromium. Brave and Vivaldi are not looked for. The only setting is the environment variable `MNEMOSYNE_BROWSER=tab`, which opens a tab in the system's default browser.
- **Proposed:** a setting that lists the browsers found on the computer, with *a tab in my default browser* as one choice. Look for Brave and Vivaldi too, and prefer the system's default when it can open an app window. Firefox has no such window, so it is offered as a tab. The choice belongs to the computer, not to the project, and applies from the next start.
- **Touches:** `backend/app_window.py`, `launcher.py`, the settings, README → *Auto-update* and the window's section.
- **Done when:** each browser found opens the window, closing it still quits the app, and a removed browser falls back to another.

## 4. A new event editor
- **Wish:** *Edit event* opens a panel that looks old; it should be modern and easier to take in.
- **Found:** `EventEditor` in `EventTimeline.tsx` is one narrow box of `text-xs` fields without labels, not made of the app's own `Button` and `Input`. It is used in three places: the Events tab, a person's timeline and *attach to event* in Images. Adding a participant lists bare names, which breaks a rule in `CLAUDE.md`. Photos and participants cannot be added before the first save, and an existing event has no *Cancel*.
- **Proposed:** labelled fields in groups (what, when and where, who, photos, story), larger photos, the shared person picker with years and relatives, a bar with *Save* and *Cancel* that stays in view, and a warning before unsaved changes are lost. Photos and people can be chosen for a new event too, and are saved with it.
- **Done when:** the three places work with it, in the three styles, dark and light, and on a narrow window.

## 5. A new way to edit a person
- **Wish:** one clearly visible *Edit* button, then every detail edited at once, larger fields, a clearly visible *Save*.
- **Found:** `PersonPanel.tsx` has separate edit modes for the name, the details, the relations and the notes, each with its own small link. The fields are `text-xs`.
- **Proposed:** one *Edit* button in the header opens one form over the whole width available: name, birth and death, christening and burial, work, religion and the rest. One *Save* and one *Cancel* stay in view; leaving with unsaved changes asks first. Sources stay next to the fact they prove. Relations and notes keep editors of their own.
- **Done when:** everything editable today is still editable, one *Save* stores all of it, and an empty field is not turned into a change.

## 6. Several occupations and positions
- **Wish:** more than one for a person, with or without years, as on LinkedIn.
- **Found:** `persons.occupation` is one text, read by about twenty modules in `backend/` and `hub/` (GEDCOM, merge, share, hub, assistant, statistics). There is also an *occupation* event type.
- **Proposed:** a table of its own: what, where or for whom, from, to, order. `persons.occupation` stays as the main one, so that nothing that reads it breaks. The existing value becomes the first entry in the migration.
- **Touches:** migration, `_person_dict`, delete and merge of persons, privacy filters, ZIP export, merge-import, GEDCOM both ways (several `OCCU` with `DATE`), the hub's package and comparison, the assistant's primer.
- **Done when:** three entries, one without years, survive an export and import, a GEDCOM round trip and the hub; a private person's entries never leave.
- **Risk:** the largest item, because a forgotten filter leaks data. It needs an independent review.

## 8. The hub's Sync page, simpler and in the middle
- **Wish:** on a computer the page is lopsided, which disturbs the user much. Everything goes to the middle, and the needless text goes.
- **Found:** `Settle.tsx`. The page is `wide:max-w-4xl` without `mx-auto`, so it stands at the left; the empty state in it is centred, and the part with the code (`OwnKey`, `max-w-[62ch]`) is at the left again. The same thing is explained twice (`hub.appKey.noneHint` and `hub.appKey.about`), and four more sentences follow.
- **Proposed:** one centred column for the page, also while questions are open. With nothing to settle: one sentence, one button for the code, and where to paste it. What stays: that the code is shown once and is like a password, and that a new one ends the old one, said only when there is an old one.
- **Done when:** checked on a computer and a phone, in the three styles, dark and light, with a code and without, and with open questions.

## 9. The first tree on an empty hub
- **Wish:** ask for a connection code on the empty hub, paste it into the app, and begin sending what one has chosen. The user asked whether it does not work this way, and whether it would not be simpler to use this same connection.
- **Found:** this is how it is built, with the same code: the hub's *Sync* page, then the app's *Family hub* tab, *Connect*, then *Everybody* or *Only a part*. The first tree sent becomes the hub's tree, with nothing to settle. The user could not tell so from the screens: *Sync* begins with "no upload waits to be settled", which means nothing on a hub without a tree. And it does **not** work on a new server: the hub refuses the code with 409 (`branch_to_fill` in `hub/app.py`) until somebody has run `sudo hub-admin create "…"` there, step 11 of `docs/hub-server.md`. No screen says so: the app answers that an administrator sends the first tree with their own code, which is what the user had just done. `scripts/hub-local.sh` makes the branch itself, so at home it never showed.
- **To fix first:** with no branch at all, an administrator's code makes the first one by itself, so nobody needs the terminal. The refusal stays for several branches, and says that and nothing else. Step 11 of the guide shrinks to making the administrator.
- **Proposed:** on a hub without a tree, *Home* and *Sync* show the same three steps: get the code here (the button does it on the spot), paste it in the app, choose what to send. The page notices by itself that the app has connected, and then that the tree has come. Nothing else is offered until then. In the app, a hub without a tree is greeted with "send your tree" as the one next step.
- **Also:** pages that need a tree ask for it again and again on an empty hub and get 404 (`/api/review`, `/api/member/tree`); they should not ask.
- **Done when:** somebody gets from an empty hub to the family tree with one code, in a run over the real app and hub (`scripts/hub_two_apps.py` starts both). A check for the empty hub on a wide screen is part of it: an endless reload there was found only by looking at the server's log.

## 10. Choosing what to share, much more easily
- **Wish, in the user's words (translated):** "I chose events not to send, but the photos that belong to them were not taken out of the selection, although that is what I wanted by default." "I want to choose as simply as possible the objects I want to share with a part of the family." "There are many photos of our closest family too, but some are too personal to share, or were taken with friends the others do not know, so the photo would not interest them much." "The hardest is probably sorting the documents and photos, because there can be the most of them, and they should somehow not be sorted by hand." Perhaps the assistant could help to put a profile together. Perhaps every object in the app could also be edited by hand as to which share profile it belongs to. Open to further creative ideas. The present chooser and editor of profiles is very ugly and has to be redesigned.
- **Found:** a profile is a set of rules (`backend/share_filter.py`) with `include` and `exclude` lists. Leaving out an event does not leave out its photos. An object can be kept at home one by one in the review (`ShareReview.tsx`), and nowhere else in the app. The editor is `ProfileEditor` in `ShareModal.tsx`.
- **Agreed:** a whole session goes to thinking it through before anything is built.
- **Not in this run:** help from the assistant, because it would send the family's content to a provider. It is described, and the user decides.
- **Done when:** see `docs/specs/2026-12-26-share-profiles.md`, which that session writes.

## 7. A family quiz (later)
- **Wish:** questions from the family's history (years of birth and death, religion, whose child somebody is), to learn the family. Alone in the app first, perhaps in the hub afterwards.
- **Proposed:** questions made from the data by rules, without the assistant: four answers, the wrong ones from people of a similar age, so that they are not obvious. What was missed comes back sooner. Faces as questions too ("who is this?"). Branch and generations can be chosen. Results are working state: they stay out of exports.
- **Not decided:** needs a spec of its own.

## Also waiting: the server
- Done on 2026-12-26, apart from this run: the encrypted disk, `hub-unlock`, no restart by itself, encrypted backups.

## Order proposed for the run
1. Items 1 and 3: small, independent.
2. Item 2.
3. Item 4, then item 5. A design is shown to the user **before** the run, because taste cannot be checked unattended.
4. Item 6, after item 5, with a review.
5. Items 8 and 9 together, on the hub, independent of the others. They come first if the family is to be invited soon.

As planned: 8 and 9, then 10, then 1 and 3, 2, 4, 5, 6, and a last check of every import and export. The user left before a design could be shown, so each design is made in the run and judged afterwards from screenshots.

Item 7 is left out of this run.

## Answered by the user (2026-12-26)
1. **Photo dates:** a decade would be good to have too, but not if it complicates things; the year is enough. To be settled when item 2 is planned: a decade is one more form of the same text, so it is likely cheap.
2. **Editing a person:** in the panel at the side, made wider.
3. **Quiz:** it may ask about living relatives. It is not part of this run.

4. **Occupations:** what, where, from and to; no description. **Education works the same way**, with several entries, so item 6 covers `persons.education` too.
5. **Every import and export has to work after the changes.** This is a condition of the whole run, for items 2 and 6 above all: project ZIP out and in, merge-import, GEDCOM both ways, shared archives, and sending to and bringing home from the hub. Each is tried with a photo dated by hand and a person with several occupations and schools, and an archive made before the change still has to open.
