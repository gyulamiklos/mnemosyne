# Decisions

One entry per lasting decision, newest first. A changed decision is edited in place (with the date of the change), not duplicated. Older decisions live in `docs/development.md` and `CLAUDE.md`, next to the code they explain; this log starts in 2026-11.

## 2026-12-30 · Nobody private is on the saved picture of the tree (the user's decision)
- **Decision:** a private person is left out of the PNG of the tree. Where one of them links two others who would otherwise not hang together, a question mark stands in their place. The screen shows them as before.
- **Mine:** everybody else keeps their place, so there can be a gap; the export window says in one sentence that somebody was left out, only when that is so. The PNG of the kinship window is as before.
- **Undo:** `withoutPrivate` in `frontend/src/treePicture.ts`.
- **Affects:** `TreeView.tsx`, `TreeExportModal.tsx`, `treePicture.ts`, `scripts/browser/tree_controls.mjs`.

## 2026-12-29 · Sending photos comes first in the hub's menu, connecting the desktop app is in the settings
- **The user's decision:** *Send photos* is the first row under *Working together*. *Sync* leaves the menu, is called *Connect the desktop app* (*Asztali app összekötése*) and stands in the settings. It is in the menu only while something waits to be settled, and on a hub without a tree for the administrator.
- **Why:** a relative took *hub, code, sync* for something one has to understand before sending photos.
- **Decision (approved by the user, 2026-12-30):** the settings are called *Settings* (*Beállítások*) instead of *Look and language*.
- **Undo:** `hub.set.title`, and the desktop app's texts that name it.
- **Decision (approved by the user, 2026-12-30):** while an upload waits, the row in the menu is called *Settle the upload*, like its page.
- **Undo:** the last row of `work` in `frontend/src/hub/places.ts`.
- **Decision (approved by the user, 2026-12-30):** on a phone's first page the button to send photos stands second, under the button of the tree, which stays the main one.
- **Undo:** `send` in `frontend/src/hub/Home.tsx`.
- **Affects:** `places.ts`, `Menu.tsx`, `App.tsx`, `Settle.tsx` and `Home.tsx` in `frontend/src/hub/`, `hubTab.*` and `home.needsKey` in the dictionaries.

## 2026-12-29 · Editors and administrators say who they are in the tree
- **The user's decision:** they are asked too, and their choice counts at once, without approval. An administrator can change it on *Members*. A person who is somebody else's already is refused, and the page sends them to an administrator.
- **From the plan of the run:** the choice is made once; every later change is an administrator's, so neither a slip nor a stolen session makes somebody another person.
- **Added 2026-12-30:** *Settings → You in the tree* shows who one is and asks whoever has not said it. If a person was taken while an invitation for them was open, whoever accepts it is asked who they are.
- **Decision (approved by the user, 2026-12-30):** this holds also when the chosen person was deleted from the tree since.
- **Why:** an editor could otherwise delete their person to become somebody else.
- **Undo:** `choose_person` in `hub/accounts.py`.
- **Decision (approved by the user, 2026-12-30):** on a phone the title over the tree says only *Family tree* while the reader is nobody.
- **Why:** with a name there, the person in the middle looks like the reader.
- **Undo:** `const title` in `frontend/src/hub/Tree.tsx`.
- **Affects:** `hub/accounts.py`, `hub/app.py`, `hub/roles.py`, `docs/hub-access.md`, `Family.tsx`, `Join.tsx`, `Home.tsx` and `Tree.tsx` in `frontend/src/hub/`.

## 2026-12-29 · Side branches and the whole tree at a computer
- **The user's decision:** a stepper for side branches beside *Ancestors* and *Descendants*, and one button for the whole tree; the tree opens as before.
- **Decision (approved by the user, 2026-12-30):** the steppers are hidden while the whole tree is shown; the wheel zooms around the pointer and the buttons around the chosen person; the key of the lines is hidden where it does not fit beside the bar, as in a window of 1024 px.
- **Why:** the steppers count nothing in the whole tree; zooming around the middle of a large tree led into empty space; the longer bar pushed the key onto a row of its own over the tree.
- **Undo:** `!whole` in `TreeTools`, `zoomBy` and `zoomStep`, and `@min-[1170px]:flex`, all in `TreeView.tsx`.
- **Affects:** `TreeView.tsx`, `TreeExportModal.tsx`, `scripts/browser/tree_controls.mjs`.

## 2026-12-29 · Side branches of the tree go as far down as they go up
- **The user's decision:** the tree opens as before; the whole tree is every blood relative and their husbands and wives, not the parents of those who married in.
- **Decision (approved by the user, 2026-12-30):** level 1 is brothers and sisters only, 2 adds nephews, nieces, aunts, uncles and first cousins, 3 adds their children, great-aunts, great-uncles and second cousins.
- **Why:** nephews at level 1 would change the tree as it opens.
- **Undo:** the depth given to `follow` in `bloodRelatives`, and the sums in `layouts.mjs`.
- **Affects:** `treePeople.ts`, `branchLayout.ts`, `scripts/browser/layouts.mjs`.

## 2026-12-29 · A commit runs the tests of its files, GitHub runs all (the user's decision)
- **Decision:** the pre-commit hook runs the build and only the tests that belong to the changed files; every pull request and `main` run the whole set on four machines, and no release waits for it.
- **Why:** every commit waited over ten minutes.
- **How the tests are chosen:** from what the tests and all they reach import, start or read, in favour of too many. A change to `hub/` or `backend/` therefore still runs most of them.
- **The cost:** a wrong choice shows only on GitHub, so look at the *Tests* run before merging.
- **Affects:** `scripts/run_tests.py`, `scripts/test_times.json`, `scripts/check.sh`, `.github/workflows/tests.yml`.

## 2026-12-29 · A release does not wait for macOS (the user's decision)
- **Decision:** Windows and Linux are published when they are built, and the Mac bundle is added to the same release when GitHub has a runner for it.
- **Why:** without a macOS runner within 15 minutes nothing was published for anybody, which was most merges of two days.
- **Mine:** build numbers start above 100, because the repository began anew and installed apps would take a lower number of the same day for an older build.
- **The cost:** a release can be without a Mac file for a while, and a run without a runner still ends as failed.
- **Affects:** `.github/workflows/build.yml` and `bundle.yml`.

## 2026-12-29 · The README is a page for visitors (the user's decision)
- **Decision:** `README.md` stays one page with pictures. What a feature does for the user is in `docs/user-guide.md`, how it works and why in `docs/development.md`. The pictures show the invented family only, and `scripts/browser/readme_shots.mjs` takes them.
- **Why:** people who do not work on the code look at the repository too, and nearly all of the README was for developers.
- **Affects:** `README.md`, `docs/`, `CLAUDE.md` → *Where things are documented*.

## 2026-12-29 · One shared link that lets in editors (the wish: the user's; how: awaiting the user's approval)
- **Decision:** a family code can be for editors. Whoever opens it chooses a name and a password and is an editor at once, without a personal invitation.
- **Mine:** a new code is still for viewers unless one says otherwise; one for editors has no *After approval* and no choice of what they see; it lasts as long as any code, under a warning that whoever gets it edits without a review. A viewer may join with it, under another name. Sending away everybody who came with it leaves out one who was made an administrator.
- **The cost:** a forwarded link makes a stranger an editor. The history goes back to before their changes, but not to before they looked. So it should be withdrawn once everybody is in.
- **Affects:** `hub/family.py`, `hub/accounts.py`, `hub/app.py`, `hub/database.py` (schema 17), `Codes.tsx`, `docs/utmutato/`.

## 2026-12-28 · The relatives' guide is for editors, and a phone shows whole names (the user's wish)
- **The guide:** everybody in the family gets an editor's invitation, so it starts with that link and shows an editor's screens: draft, *Publish*, no approval. It has nothing on what administrators do, on codes for the family, or on collecting photos at a gathering, and it says that the family has one hub and that the app does not make another.
- **Names:** on a phone the cards of the tree, the names on a photo and the children in lists have the whole name and never a nickname alone. Only the greeting uses it.
- **Mine:** the cards on a phone are higher (152 instead of 128), and the tree goes down to 70% instead of 60%, so that a long name can still be read.
- **To undo:** `shortName` in `frontend/src/hub/people.tsx`, `PHONE` and `LIMITS` in `Tree.tsx`.

## 2026-12-28 · Photos taken over from others follow the share profile like one's own (the user's decision)
- **Decision:** a photo pulled from the hub is not held back any more. The rules, the signals and the word on it count as for any other photo. The profile also says what came after its last sending, and a word that changes nothing says why.
- **Why:** the newest photos of a profile's own people stood under *Stays*, and *Send these* had no effect on them. The row *taken over and not ticked* came before the choice by hand.
- **Mine:** people, relations, documents, events, notes and sources taken over still stay until they are ticked in the review. A choice by hand made before on such a photo counts from now on.
- **To undo:** `_pulled` in `backend/main.py`, and `images` in `PULLED_KINDS` of `ShareReview.tsx`.

## 2026-12-28 · Editors publish without a review, and administrators' own work is in the history (the user's wish; what is under *Mine* awaiting the user's approval)
- **Decision:** a new editor publishes their draft by themselves, and everybody sees it at once. An administrator can switch it off for one editor on *Members*. Where somebody else has changed the same thing meanwhile, the editor chooses which one stays. What an administrator writes straight into the tree is in the history, one line for a person and a day.
- **Why:** the user does not want relatives to need their approval. The way back from the history is the protection instead.
- **Mine:** editors from before go on being reviewed until somebody switches it. What waits when it is switched goes on waiting. An administrator who is made an editor is reviewed. What viewers and guests send still waits.
- **The price:** what an administrator deletes is gone from the tree at once, but stays in the kept earlier states for up to 20 entries. Before, it was gone for good at once if no earlier state had it.
- **To undo:** `publishes` in `_insert` (`hub/accounts.py`) makes new editors reviewed again; `begin_direct` in `hub/history.py` is the administrators' part.

## 2026-12-28 · Events still to come stand on the hub's first page (the wish: the user's; how: awaiting the user's approval)
- **Decision:** *Coming up* also shows events whose date is in the next 45 days, not only birthdays and anniversaries.
- **Mine:** there is no message outside the hub: it knows no e-mail address of anybody.
- **To undo:** the kind `event` in `days` in `hub/home.py`.

## 2026-12-28 · An event none of whose photos goes stays out of a share profile (the rule: the user's wish; the rest awaiting the user's approval)
- **Decision:** if an event has photos and none of them goes, the event stays too, with the reason *None of its photos go*. One chosen by hand goes all the same.
- **Mine:** it holds for profiles made earlier too. A photo that still waits for an answer does not count as going; the event comes back with the answer. An event that never had a photo goes with its people, and a profile that sends no photos keeps its events.
- **To undo:** the block *events whose photos all stay* in `backend/share_decide.py`.

## 2026-12-28 · People sign in to the hub with a username, and the guide shows a computer (approved by the user)
- **Decision:** the field says *Username* where somebody signs in or joins; the relatives' guide uses the invented `peldahazyzoltan`. It is still the only name an account has, so the others see it beside what somebody sends; names chosen earlier go on working.
- **The guide:** the whole one shows a computer after the sign-in, with one page on what differs on a phone; the short one stays for a phone, because the link arrives there. How the hub and the desktop app work together comes before *How do I*.
- **Administrators:** two or three for now, the other active relatives are editors, who publish without a review. A viewer cannot be made an editor without a new invitation.

## 2026-12-27 · An administrator chooses which pages the hub has in its menu (approved by the user)
- **Decision:** photos, events, documents and connections can each be switched off, under style and language. It counts for everybody, administrators too.
- **Mine:** home, the tree and the people always stay. What is on a hidden page still shows on the page of a person and in the search. It is not a lock: what somebody may see is chosen for each member and each code, as before.
- **To undo:** `PagesShown` in `frontend/src/hub/Menu.tsx`; an empty `hidden_pages` shows everything.

## 2026-12-27 · A bar says on every page that a change waits in the draft (approved by the user)
- **Decision:** while an editor's draft holds something that is not submitted, a bar at the top of every page says that only they see it, with the button to submit. After photos are sent the page says that they are in the draft, not that all is sent.
- **Why:** in a trial neither the user nor the relative noticed that a photo was not public yet.
- **Mine:** an editor who is made an administrator keeps the draft they had. The bar shows it to them, and they submit it and accept it themselves. It does not go into the tree by itself, because nobody has looked at it. The line about the draft on the first page is gone, because the bar says the same.
- **To undo:** `DraftBar` in `frontend/src/hub/DraftPage.tsx` and `bar` in `App.tsx`; `own` in `useWork`.

## 2026-12-27 · The hub's server gets tested packages and limits (unattended decision, awaiting the user's approval)
- **Decision:** the server installs only what `requirements-hub.lock` names, with hashes. The file, the 60 days, the memory limit, the copy of the disk's header and the 30 days for visits are the task; how is mine.
- **Mine:** the 60 days count from the day the file was renewed, not from the installation, because old packages installed today are old. The memory limit is 70 % of the server's memory. Visits are kept for 28 days, because whole days are deleted, once a day. The copy of the header lies in `/root` until the user takes it away.
- **The price:** renewing needs `uv` and some minutes, for the hub's tests run with the new packages.
- **To undo:** `LogNamespace` and `MemoryMax` in `deploy/mnemosyne-hub.service`, `packages_old` in `hub/app.py`, the `pip` line in `deploy/update.sh`.

## 2026-12-27 · What became private at home is deleted on the hub's own page (unattended decision, awaiting the user's approval)
- **Decision:** the comparison names what is private here and still on the hub, with a link to each. The app itself deletes nothing there.
- **Why:** the app key can fetch the tree and send a package, no more. Deleting with it would make a stolen key able to empty the tree. The hub's page has the deletion, the question before it and the history.
- **Mine:** the list has what the export holds back as private, not what only a share profile keeps at home. A photo opens ticked in the hub's gallery.
- **The price:** many records are deleted one by one.
- **To undo:** `_still_there` in `backend/hub_home.py`, `StillOnTheHub` in `HubBranches.tsx`.

## 2026-12-27 · A photo folder of an archive counts only after Locate (unattended decision, awaiting the user's approval)
- **Decision:** every photo folder that comes with a project ZIP waits for Locate, also when a folder of that name is here. The rule is the task; how it is kept is mine.
- **Mine:** a mark in the database (`library_roots.from_archive`, schema v28). A photo found here by its content is used at once, as before, but no longer brings its folder along: the project gets a new entry for it, and a name given to the folder by hand is lost then. A picture is told by its file name ending, not by looking inside. A page of a scan whose file did not come in the archive loses its path and keeps its transcript.
- **The price:** the user's own ZIP, opened on the computer where the folder is at the same place, asks for Locate too if the photos were not at hand when it was made.
- **To undo:** `_mark_archive_roots` in `backend/export_utils.py`; without the mark a folder counts as before.

## 2026-12-27 · With an administrator go the invitations they made (unattended decision, awaiting the user's approval)
- **Decision:** removing an administrator, or making them an editor, withdraws their open invitations, family codes and personal links. The withdrawal is the task; the rest is mine.
- **Mine:** relatives who are already in stay in. The page names those who came in with a link or a code of this administrator and asks to look through them. Making somebody an editor now asks first, also when nothing is withdrawn.
- **To undo:** `_HANDED_OUT` in `hub/accounts.py`, `Goes` in `frontend/src/hub/Members.tsx`. What was withdrawn does not come back.

## 2026-12-27 · Every package is checked value by value, with limits (unattended decision, awaiting the user's approval)
- **Decision:** a published branch and what the app pulls are now checked like the tree of the hub: one value that does not suit its column refuses the whole package, with the table and the column in the message.
- **Mine, the limits:** one value up to 16 MB, 2 million rows in all tables together, no computed columns or default values. No package the app makes comes near them.
- **The price:** a branch with a damaged value, which went through before, is refused until the value is corrected. A branch published earlier stays readable on the hub, but an app refuses to pull it if it holds such a value.
- **To undo:** `check_values`, `MAX_VALUE_BYTES` and `MAX_ROWS` in `hub/package_format.py`.

## 2026-12-27 · A text brings no control and no picture from another site (the pictures: decided by the user; the rest an unattended decision, awaiting the user's approval)
- **Decision:** in notes, stories, descriptions and answers of the assistant a picture from another site is shown nowhere; its address stands there as a link. The user decided this. Pictures of the app and the project still appear.
- **Mine:** the renderer has a list of what may pass, not of what may not: headings, lists, tables, emphasis, links, pictures. Of HTML typed by hand, colours, sound, video and drawings go too; the words inside a button or a field stay. The box of a task list is a sign (☐ ☑). On the hub only the page of a link may send a form.
- **Why:** a list of what is forbidden misses what nobody thought of.
- **To undo:** `TEXT_ONLY` and the two hooks in `frontend/src/markdown.ts`; `form-action` in `SECURITY_HEADERS` of `hub/app.py`.
## 2026-12-27 · Back waits for an open editor on the hub (unattended decision, awaiting the user's approval)
- **Decision:** on a computer, Back and Forward do not leave a page whose editor holds something unsaved; one line says to save or close it first. With nothing written nothing is held. On a phone Back closes the form, and the words are there when it is opened again.
- **Why:** the editors on a computer are those of the desktop app, a dozen of them with drafts of their own. Keeping each draft beyond its page would mean changing all of them, and an old draft could come back over a tree that has changed.
- **To undo:** the line `useHeldWhileWriting()` in `frontend/src/hub/desk/Desk.tsx`.

## 2026-12-27 · Sending photos to the hub has the width of what is read (unattended decision, awaiting the user's approval)
- **Decision:** on a computer sending photos, the page of a guest, Sync and the first page without a tree are 42 rem wide in the middle. Chosen photos stand four in a row there, not six across the screen; the buttons of the foot end where the page ends.
- **Why:** two chosen photos at the left edge of a wide screen, with the button below them, looked like a page that had not finished loading. The photos of the family still use the whole width.
- **To undo:** `SendPhotos.tsx`, `Send.tsx` and `event.tsx` in `frontend/src/hub/`.

## 2026-12-27 · The review pages of the hub share one width in the middle (unattended decision, awaiting the user's approval)
- **Decision:** Review, one proposal, what somebody has sent, History, Members and the draft are 64 rem wide in the middle; what is only read, like Sync, stays at 42 rem. The title and the buttons stand in line with the page.
- **Why:** going from the list to a proposal and back, nothing jumps sideways, and a change has its two buttons beside it.
- **Mine:** with nothing to review, the way to the history is a button under the message, not a row across the page. Photos that are alike stand in one row where there is room.
- **To undo:** `MIDDLE` in `frontend/src/hub/bits.tsx`; the button in `ReviewList`.

## 2026-12-27 · Previews of documents are kept in the project's folder (unattended decision, awaiting the user's approval)
- **Decision:** the small pictures of documents lie in `previews/` beside `documents/`, not in the cache of the system. They go when the document or the project is deleted. The Documents tab shows them too, so its rows are taller.
- **Why:** a picture of a private paper should not outlive it in a folder nobody thinks of.
- **The price:** some disk space, and a folder that is copied by hand has them in it. No export does.
- **To undo:** `_folder` in `backend/doc_preview.py`; for the tab, the cell with `DocumentThumb` in `DocumentsTab.tsx`.

## 2026-12-26 · What is ticked in a share profile survives a search (unattended decision, awaiting the user's approval)
- **Decision:** ticks stay when the search changes, and the bar says how many of them are not among the matches. Another kind, another pile (*Goes*, *Waits*, *Stays*) or another reason clears them, as before.
- **Why:** somebody who gathers photos searches several times, and losing the first ones is the loss they would notice. In another pile the same button would mean something else.
- **Mine:** *Select all* under a search adds the matches and takes away only the matches; *Cancel* in the bar clears everything.
- **To undo:** `show` in `ShareProfile.tsx`, and an effect on the search in `ShareItems.tsx` that calls `ticks.clear`.

## 2026-12-26 · What is deleted from the hub's tree is gone, and the living follow the profile everywhere
- **Decision (the user):** the first package is not kept beside the hub's tree, and the link of its branch gives the tree as it is now. The comparison with the hub does not offer what the share profile holds back of the living. With the living set to *Everything* all of it goes up, as before.
- **Why:** a deletion that leaves a readable copy is none; and a page that offers what the profile keeps back undoes the choice with one click.
- **Mine:**
  1. **A publisher key can no longer publish into the branch of the hub's own tree.** Nobody could read such a package, so it is refused with a word on what to use instead. Other branches work as before.
  2. **If the profile of the last sending was deleted, name only is assumed** for people who may be alive.
  3. **A name itself is not held back**, a nickname neither.
- **Undo:** `is_live_branch` and `package_of_live` in `hub/app.py`; `KeptHome.names` and `Parcel._leave_names` in `backend/hub_home.py`.

## 2026-12-26 · The name of a document category stays with its documents (unattended decision, awaiting the user's approval)
- **Decision:** an archive no longer holds a category the user made when all documents of it stay at home. A category of the app itself stays, under the app's own name. One that no document uses travels as before.
- **Why:** the name of a category says what kind of paper there is.
- **The price:** a project that is exported and imported again has lost the empty category. It has lost the private documents too, so this is no new kind of loss.
- **To undo:** `_forget_unused_types` in `backend/export_utils.py`.

## 2026-12-26 · Documents that are pages open without scripts (unattended decision, awaiting the user's approval)
- **Decision:** the desktop app shows an HTML, SVG or XML document, and one of an unknown type, without scripts and without anything it loads from elsewhere. Photos, PDFs, sound, video and plain text open as before.
- **Why:** a document can come from anybody, and says itself what it is.
- **To undo:** `may_act` in `backend/own_page.py`.

## 2026-12-26 · Several occupations and schools (unattended decision, awaiting the user's approval)
- **Decision:** one table, `person_positions`, for both: what, where, from, to. The first entry is the main one, and `persons.occupation` and `persons.education` follow it. See *Several occupations and schools* in `docs/development.md`.
- **Mine:**
  1. **The list of a person is one value, its entries have no ids of their own.** So one plain occupation compares as it did before. The price: if two people changed different entries of the same list, it is a conflict about the whole list.
  2. **An existing text becomes one entry as it is**, also when it names two trades with a comma: splitting it would be a guess.
  3. **An import adds, it does not replace.** A list from outside is taken over only if it holds everything that is here. Merging two persons keeps the entries of both.
  4. **A package with more than one plain text has format 3.** A hub from before this change refuses it, so the hub has to be updated before the app sends one. Without such a list nothing changes.
  5. **On a phone the hub edits the first entry only;** the whole list is edited on a wide screen.
  6. **In GEDCOM "where" is written as `PLAC`.** `AGNC` is read too.
- **Undo:** the columns still hold the first entry, so without the table the app is as it was, with the other entries lost.

## 2026-12-26 · One panel for editing a person (unattended decision, awaiting the user's approval)
- **Decision:** *Edit* in the header of a person opens every detail in one wide panel at the side, with one *Save*. See *Person profile* in `docs/development.md`.
- **Mine:**
  1. **The page beside the panel is covered while editing.** The tree stays visible but cannot be used; a click on it is *Cancel*, which asks if something changed. Otherwise choosing somebody else would lose the draft.
  2. **Sources wait for *Save* too.** They used to be written at once, so *Cancel* could not take them back. Where a person is only read they are still written at once.
  3. **A year alone stays a year.** Before, saving the details also stored it as a date.
  4. **The *Edit* links of the name and of the details are gone;** *Relations* keeps its own.
- **Affects:** `PersonEditor.tsx`, `Citations.tsx`, `PersonPanel.tsx`, `NameEditor.tsx` (also in the cluster dialogs, now with the shared fields).

## 2026-12-26 · One window for editing an event (unattended decision, awaiting the user's approval)
- **Decision:** `EventEditor` is a window with two columns, the same from the Events tab, a timeline and the photos: the fields at the left, photos and people at the right. Nothing is written before *Save*.
- **Mine:**
  1. **A window everywhere**, also on the Events tab, where the editor was a page. Only so are the three really the same.
  2. **Photos and people wait for *Save* on an existing event too.** They used to be written at once, so there was nothing to cancel.
  3. **After saving, the window closes.** A new event made on the Events tab opens; before, the editor stayed open so that photos could be added.
  4. **People on a photo just added are offered**, not ticked beforehand.
- **Affects:** `EventEditor.tsx`, `ui/Editing.tsx`, which the person editor uses as well.

## 2026-12-26 · A date given by hand to a photo (unattended decision, awaiting the user's approval)
- **Decision:** a column of its own, `images.given_date`, holds a day, a month, a year or a decade as text and wins over the date of the file. A decade is included, because it is one more form of the same text and sorts by itself. See *The date of a photo* in `docs/development.md`.
- **Mine:**
  1. **A year stands before the days in it, a decade after its first year.** The order of the gallery follows from the text.
  2. **For a share profile that keeps a period at home, a decade counts as all its years:** such a photo stays if one of them is in the period.
  3. **A merge writes the date on a photo that is here already** only if nobody has written one here and the file is the same. It does not ask; the undo of the import takes it back.
  4. **On the hub an editor writes the same date**, and what relatives send about the date of a photo is written on it even if it is only a year. It was a text beside the photo before.
  5. **On the hub, removing the date brings that of the file back;** before, the photo was left without one.
  6. **A package with such a date has format 2.** A hub from before this change refuses it, so the hub has to be updated before the app sends one. Without such a date nothing changes.
- **Undo:** without the column the app is as it was; the dates of the files were never touched.

## 2026-12-26 · Share profiles: rules, questions, and a word on the object (unattended decision, awaiting the user's approval)
- **Decision:** the rules decide the clear cases, doubtful photos wait and are answered in groups, and any object can be *always* or *never* in a profile. The whole of it, with the table of which rule wins and the questions, is in `docs/specs/2026-12-26-share-profiles.md`. The rules and the storage (task 03), the chooser with the editor (task 04), and the sorting in groups with the button on the object (task 05) are built.
- **Mine:**
  1. **An event left out takes its photos, documents and sources with it**, also in profiles made before. A photo in two events stays if one of them does. Only a photo chosen by hand goes in spite of it.
  2. **Doubt stays at home:** what waits does not go. Old profiles ask nothing until the user switches it on.
  3. **Staying also holds for what comes later, sending only for what was seen.**
  4. ***Never, in any profile*** exists beside *private*, which also shuts out the user's own exports and the assistant.
  5. **Decisions are kept by `stable_id`** in a table that never leaves. An older version of the app does not know the table and would send what was decided there.
  6. **No help from the assistant**: the faces of living people would go to a provider.
- **Added while building the rules:**
  7. **An event that is *always* is not left out** by its place or period, so its photos go too. The spec could also be read the other way.
  8. **A copy holds in both directions**: keeping a near-duplicate at home also keeps the original.
  9. **Somebody private on a photo is somebody who is not in the profile**, so such a photo waits once a profile asks.
  10. **A folder with no photo left in it, or a place without an event, refuses the export**, like one that is gone.
  11. **On the Sync page, if the last profile was deleted, no photo rides along** with an event or a document.
- **Added while building the editor (task 04):**
  12. **Leaving people out and holding back something of theirs are two places again**: *Who* and *What goes along*, as the drawing has it. An earlier editor had joined them, because a row could land in the wrong one; now each place offers only what belongs there.
  13. **A new profile is named after its first rule** until it gets a name of its own.
  14. **On the hub's screen an earlier profile opens first**, and *Look through* is inside it: one press more than before.
- **Added while building the sorting (task 05):**
  15. **Every new profile asks**, so it sends less until the doubtful photos are answered. *Ask me about doubtful photos* switches it off, and switches it on in an old profile.
  16. **A small event keeps its own group** while there are at most 60 groups; the spec joined it to others, and its name was lost.
  17. **The burst signal leaves out photos dated exactly at midnight**: such a date has no time in it, and scans of one day would count as a burst.
  18. **The button is called *Who gets it?*** and not *Sharing*, which is the name of the window with the profiles.
- **Undo:** the order of the rows is in `judge_image`, `judge_document` and `judge_event` in `backend/share_decide.py`. The conversion of old profiles is not undone by an older app; a copy of the project from before is.

## 2026-12-26 · An administrator's code makes the first branch (unattended decision, awaiting the user's approval)
- **Decision:** on a hub with no branch in use, the connection code of an administrator makes one, so nobody needs the terminal. A branch that was made there is used as it is.
- **Mine:**
  1. **It is called *Családfa* or *Family tree***, by the language of the page, and there is no way yet to rename it. Whoever wants another name makes the branch in the terminal first.
  2. **It has no publisher key.** Those who want links of a published branch make the branch in the terminal.
  3. **A hub whose branches were all revoked counts as one without a branch.** Nothing that was revoked opens again.
  4. **An empty hub offers an administrator only *Home* and *Sync***, not *Members*: invitations wait until there is a tree.
- **Undo:** `first_branch` in `hub/app.py`.

## 2026-12-26 · The server's disk and the backups are encrypted
- **Decision (the user, in the hub's spec):** an encrypted disk unlocked by hand, no restart by itself, backups encrypted with a key whose secret half is only at home. Built before any real data went on the server.
- **Mine:**
  1. **The disk is a file**, not a partition or a paid volume, because the server has one disk that is in use. It takes all free room but 8 GB.
  2. **Every file is encrypted on its own and sent once**, instead of one archive each night, which would need the room twice on the server.
  3. **The secret backup key has no passphrase**, because a restore reads it from standard input. Its place is a password manager.
  4. **A backup is not signed.** Whoever has the public key and can write to the storage box could put a forged one there. A restore checks that it is whole, not who made it.
- **No backup for now (the user, 2026-12-26):** neither a storage box nor the provider's own copies; the tree is in the app at home as well. What only the hub has (photos and texts of relatives, accounts, links, history) would be lost with the server.
- **The cost:** after every restart the hub is closed until somebody unlocks it. A lost passphrase or a lost secret key cannot be replaced.
- **Affects:** `deploy/`, `hub/sealed.py`, `docs/hub-server.md`.

## 2026-12-26 · One domain of the user's own, `gyulamiklos.com`
- **Decision (the user):** no separate domain for Mnemosyne for now. `gyulamiklos.com` is bought, for the user's own page and projects; the hub gets a subdomain of it.
- **The hub's name (the user, 2026-12-26):** chosen, and kept out of this public repository. It must not change once links are given out, because links, QR codes and connected apps hold the address.
- **Proposed, awaiting the user's approval:** `mnemosyne.` for a public page about the project.
- **Mine:** the DNS is at Cloudflare. The hub's A record is to be "DNS only", not proxied, so that family photos do not pass through Cloudflare and its upload limit does not apply.
- **Why:** the hub is for the family, not a product. Should it be sold later, the product can have a domain of its own and the family hub can stay where it is.
- **Affects:** step 4 of `docs/hub-server.md`; question 4 of `docs/specs/2026-12-25-several-hubs.md`.

## 2026-12-25 · The hub is for the user's own family first; selling it stays possible
- **Decision (the user):** no paywall, no billing and no sign-up for strangers now. The architecture must allow hosting it for other families later, if some ask.
- **What keeps it possible:** one process, data folder and host name for each family; no face recognition in `hub/`; no new dependency or model whose licence forbids commercial use.
- **To settle before anything is sold:** the InsightFace models are licensed for non-commercial research only, and the ready-made `pillow-heif` package contains GPLv2 code.
- **Affects:** `hub/`, `requirements*.txt`, `docs/specs/2026-12-25-several-hubs.md`.

## 2026-12-25 · The face models stay as they are (proposed, awaiting the user's approval)
- **Decision (the agent's proposal, after a trial the user asked for):** keep InsightFace `buffalo_l`. YuNet with AuraFace or SFace, whose licences allow commercial use, recognised clearly fewer faces.
- **If it comes up again:** YuNet finds upright faces only, so look in four directions; every face has to be embedded again and every threshold tuned again; of the AuraFace package only `glintr100.onnx` is free of the non-commercial InsightFace files.
- **Affects:** `scanner.py` and `clusterer.py` in the desktop app.

## 2026-12-25 · One language on paper, "Sync" and a shorter sign-in
- **Decision (the user's, after the third trial):** a printed QR code speaks one language, that of whoever prints it, on the hub and in the app. The place where the app connects is called *Sync* (*Szinkronizálás*), because it sends and brings home. The sign-in page has one line of help.
- **Mine:** the thing that is sent is still called an upload. Nothing syncs by itself: sending and bringing home stay two buttons in the app.
- **Affects:** `Gatherings.tsx`, `Codes.tsx`, `HubTab.tsx`, `places.ts`, `Settle.tsx`, `SignIn.tsx`.

## 2026-12-25 · Whoever comes with the family code has a name and a password
- **Decision (the user's, after the second trial):** no personal link to keep after the QR code, but a name and a password. A password has at least 8 characters, for everybody.
- **Mine:**
  1. **A name is given out once**, among accounts and members alike: this replaces "two people may still join with the same name". Whoever tries a name somebody has is told so, which counts as an attempt.
  2. **A forgotten password:** the administrator makes a link in the member's sheet; the old password and every session end at once, and the link ends when the new one is chosen.
  3. **A viewer invited one by one keeps the personal link**, for relatives who do not want a password.
  4. **They stay viewers in `members`.** Somebody who is to become an editor is removed and invited; what they sent stays.
- **The cost:** 8 characters are easier to guess than 12. The list of common passwords is longer for it, and the limit of 10 wrong attempts in five minutes for one name stays. These members have no "known browser" of their own, so somebody who guesses can make them wait up to five minutes when they sign in; an open session is not touched.
- **Undo:** `MIN_PASSWORD` in `hub/accounts.py` and `SHORTEST` in `NewPassword.tsx`.
- **Affects:** `hub/accounts.py`, `hub/family.py`, `hub/app.py`, `hub/database.py`, `frontend/src/hub/`.

## 2026-12-25 · The rail folds by its edge, and the page of a link speaks one language
- **Decision (the user's, after the second trial):** no "Fold the menu" among the places. The edge of the rail is clicked or pulled, in the app and on the hub, and a long word in the rail breaks instead of being cut off. The page that opens a personal or a guest's link shows only the reader's language: the one chosen on the hub, or else the browser's.
- **Changed the same day (the user's):** the small arrow on the edge shows only under the mouse or with the keyboard; on a touch screen, which has no mouse to find it with, it always shows.
- **Mine:** without a script the link pages still show both languages.
- **Affects:** `frontend/src/rail.tsx`, both `Shell.tsx`, `hub/pages.py`, `hub/static/`.

## 2026-12-25 · The screens of the family code, and one's own name (unattended decision, awaiting the user's approval)
- **Decision:** the task settles what the screens can do; these details are mine:
  1. **An earlier name stays reserved** while its owner is a member, so nobody can take the name others know somebody by. Not that of somebody who still waits for an approval: with the code alone they could take every name in the family.
  2. **The history keeps the name of that day**; it is not rewritten.
  3. **A new name ends the other sessions**, as a new password does, but not the connection of the desktop app.
  4. *(Replaced the same day: a name is given out once, see above.)*
  5. **No "Invite" for the dead** and for unknown people.
  6. **A new code starts with** *at once*, *photos* and 30 days, under a warning that living relatives are seen.
  7. **Withdrawing a code offers to send its people away as well**, not chosen beforehand.
  8. **The printed page says "Our family tree"**, not what the administrator calls the code.
- **Undo:** 1 is `_was_called` in `hub/accounts.py`; 3 is `rename` there; 5 is `Access` in `Members.tsx`; 6 to 8 are in `Codes.tsx`.
- **Affects:** `hub/accounts.py`, `hub/home.py`, `frontend/src/hub/`.

## 2026-12-25 · One code for the family: the details (unattended decision, awaiting the user's approval)
- **Decision:** the task settles the two choices, the approval and the ways to end it; these details are mine:
  1. **"The tree" holds** names, sex, birth, christening, death and burial with day and place, marriages, and one face of each person. **Occupation, religion, nationality, education and cause of death come only with "everything"**, because the task does not name them and some are sensitive.
  2. **With "photos and events"** the text of an event is shown, but a document it links to is a "?".
  3. **The news** tell whoever sees less than everything about new people, photos and events only. "Somebody was changed" is left out, because the change may be in what they do not see.
  4. **Whoever waits for an approval sees no name at all**, so they cannot choose themselves in the tree. The administrator has the name they wrote, and chooses.
  5. **Withdrawing a code and sending its people away are two steps.** Sending all away while the code still works lets them scan it again in another browser.
  6. **Somebody sent away cannot come back in the same browser**, except with a personal link.
  7. **A code lasts a year at most.** 30 people in five minutes from one address, 60 with one code, 100 waiting in all.
  8. **The name of a refused newcomer is deleted**; that of an approved one who is sent away stays with what they contributed.
  9. **The page of the code does not show its name** or who made it, and the name of the family tree only when one comes in at once.
- **Rejected:** taking things out of each answer. Every later field would have had to be thought of; now it is hidden until somebody lists it.
- **Undo:** 1 and 2 are `SHOWN` and `_INSTEAD` in `hub/sight.py`; 3 is the `if not everything` in `hub/home.py`; 4 is the row of `PUT /api/session/person` in `roles.SIGHT`; 6 to 8 are in `hub/family.py`; 9 is `look_at_code` in `hub/app.py`.
- **Affects:** `hub/`, `docs/hub-access.md`, `tests/test_hub_family.py`.

## 2026-12-25 · A photo is copied when it is chosen (unattended decision, awaiting the user's approval)
- **Decision:** the measurements on the phone settle the copy and `image/*`; these details are mine:
  1. **All chosen files are opened at once and read three at a time.** Reading them all at once would fill a phone's memory; opening them one after the other would come too late for the last ones.
  2. **A photo that cannot be read keeps its place**, with "choose again" on it. The second way of choosing, among the files, is offered only then.
  3. **A new choice takes the place of the lost one** by its size, or else because it was chosen for that place: a phone gives a photo a new time at every choice, and maybe another name.
  4. **A photo over 30 MB says so at once**, not only after "Send".
  5. **Documents are copied too**, in the hub and in the app, up to 100 MB; a larger file is read when it is sent, as before.
- **The cost:** on a computer the window for choosing photos may hide HEIC files, which `image/*` does not name everywhere. "All files" in that window shows them.
- **Undo:** 1 and 5 are `frontend/src/fileCopy.ts`; 2 is `unread` in `SendPhotos.tsx`; 3 and 4 are `add` in `sending.ts`.
- **Affects:** `frontend/src/fileCopy.ts`, `frontend/src/hub/`, `DocumentsTab.tsx`, `PersonPanel.tsx`.

## 2026-12-25 · One code and two buttons for the hub (unattended decision, awaiting the user's approval)
- **Decision:** the task settles the code, the home network and the two actions; these details are mine:
  1. **The word is "hub" in both languages.** "Kapu" is gone. "Connection code" means only what connects an app to its hub; what a relative gets for a published branch is now called "link of the branch".
  2. **The code holds the address its page was opened at**, not a configured one. Asked for on `127.0.0.1` it works on that computer only.
  3. **An administrator's own code may send the first tree of an empty hub**, when it has exactly one branch. Before, only the publisher key could, and a fresh hub would have needed two different secrets.
  4. **The yes to a network without encryption holds for the whole app**, for each address with its port, not for each project. It is asked again when the router gives the hub a new address.
  5. **The connection is kept only when the hub has answered**, so a wrong code never replaces a working one.
  6. **"Everybody" uses the same profile again**, with what was kept at home in the last review.
- **Left as it was, for the user to decide:** a photo or document nobody is linked to is not in "Everybody", as in every choice of people. The button says so. Sending them as well would change what leaves the computer.
- **Undo:** 1 is `translations.ts`; 2 is `make_key` in `hub/app.py`; 3 is `branch_to_fill` there; 4 is `allow_open_network` and 5 `set_up` in `backend/hub_client.py`; 6 is `everybody` in `HubTab.tsx`.
- **Affects:** `backend/hub_client.py`, `backend/main.py`, `hub/app.py`, `hub/package_format.py`, `frontend/src/components/HubTab.tsx`, `frontend/src/hub/Settle.tsx`.

## 2026-12-25 · One scale of text and the mark on the hub (unattended decision, awaiting the user's approval)
- **Decision:** the hub on a phone has four sizes (27, 20, 17 and 15 px) and two weights (400 and 600). Home begins with the mark, the name of the family tree and the greeting, and its one violet button opens the tree. The mark says "Mnemosyne Hub", as everywhere on the hub. On a computer home has the name of the tree as its title, and the greeting beside it. The name under an icon at the foot is bold only where one is.
- **Why:** seven sizes in three weights made every line look like another typeface, and nothing said whose tree it is. The name comes with `GET /api/home` to whoever may see the tree; at the door and on the guests' page there is only the mark, since nobody there may know the family's name.
- **Undo:** the tokens in `frontend/src/hub/hub.css`; the head of `Home.tsx`; `Mark.tsx`.
- **Affects:** `frontend/src/hub/`, `hub/home.py`, `hub/static/hub.css`, `scripts/browser/text_scale.mjs`, `DESIGN.md`.

## 2026-12-25 · Rows of buttons on a phone (unattended decision, awaiting the user's approval)
- **Decision:** buttons beside each other on the hub share the line; one that has no room goes to the next line, and only a button wider than a whole line breaks its words. The two buttons under a person ("I know something", "Photos of them") have no icon any more.
- **Why:** the shared buttons never break their words, so a longer text pushed the last button off the screen. Without the icons the two stand beside each other in both languages at 390 px and in Hungarian at 360 px; in English at 360 px they take two lines.
- **Undo:** `.buttons` in `frontend/src/hub/pieces.css`, and the foot of `Person.tsx`.
- **Affects:** `frontend/src/hub/`, `scripts/browser/hub_fits.mjs`.

## 2026-12-25 · What the final review settled (unattended decision, awaiting the user's approval)
- **Decision:**
  1. **A person has one face everywhere**: the one on their latest photo, as the desktop app has always chosen it. The hub used the clearest one, so a phone and a computer showed different pictures of the same person.
  2. **The first publication is refused while something waits in the app's inbox**, because from then on the hub decides what it is sent, and what was fetched before could never be settled.
  3. **Publishing, comparing and taking over run one after the other**, never two at once.
  4. **A photo that could not be taken home is named in the result** (`not_taken`), and the rest is taken.
  5. **Documents and connections say on a phone that they need a larger screen**, instead of promising to come soon.
- **Undo:** 1 is `faces_of` in `hub/home.py` and `_faces` in `hub/review.py`; 2 is `_nothing_waits` and 3 is `building`, both in `backend/hub_sync.py`; 4 is `not_taken` in `backend/merge_import.py`; 5 is `Later.tsx`.
- **Affects:** `hub/home.py`, `hub/review.py`, `backend/hub_sync.py`, `backend/hub_pull.py`, `backend/merge_import.py`, `frontend/src/hub/`.

## 2026-12-25 · What the hub refuses from somebody with bad intentions (unattended decision, awaiting the user's approval)
- **Decision:** found by attacking the hub on purpose; these are mine:
  1. **A package with a value that does not suit its column is refused whole**, with the table and the column in the message: a word as a year, an unknown kind of relation, a source link that is not `http(s)`, a text document that is not UTF-8.
  2. **Every request body is read as JSON where JSON is expected**, whatever content type it claims, so the check for private fields cannot be passed by. A broken body is 422.
  3. **A large picture is handled in one copy.** The limit of 120 megapixels stays; a transparent one may have 40 (decided by the user, 2026-12-27), because it needs a second copy.
- **Why:** 1: repairing a value would change somebody's tree without asking, and leaving it in breaks pages for everybody. The cost is that an honest but damaged project is refused until the named value is corrected.
- **Left as it was, for the user to decide:** the original file of a refused contribution stays on the hub, with the place a phone wrote into it; ending a member's sessions does not end the key of their desktop app.
- **Undo:** 1 is `unfit` and `check_values` in `hub/package_format.py`; 2 is `refuse_unwanted` in `hub/allowlist.py`; 3 is `hub/media.py` and `hub/alike.py`.
- **Affects:** `hub/live.py`, `hub/writing.py`, `hub/allowlist.py`, `hub/app.py`, `hub/media.py`, `hub/alike.py`.

## 2026-12-25 · One code for the whole family, with rights the administrator chooses
- **Decision (the user):** relatives can come in by scanning one shared QR code instead of one invitation each. Until they are approved they can look and change nothing. The administrator chooses, before giving the code out, what those who use it may see, and can take the right from single people.
- **Decision (proposed by the agent, accepted with the run):** entry *at once* is the default, or *only after approval*; what one sees is *the tree*, *the tree, photos and events* (the default) or *everything*. Everybody who scans it gets a record, a session and a link of their own (the link was replaced by a name and a password the same day, see above). An approved person can send proposals.
- **Why:** sending invitations one by one is too much work for a family. With one shared identity nobody could be sent away alone, and history would not say who did what.
- **Limit:** with entry at once, whoever gets the code forwarded sees living relatives too; the page says so.
- **Affects:** tasks 38 and 39 of the run, `docs/hub-access.md`.

## 2026-12-25 · Several hubs come after the first version, and nothing may stand in their way
- **Decision (the user):** being a member of several hubs, switching between them, making a new one and connecting one local app to several is wanted, after the first version. What is built until then must leave it possible.
- **Affects:** no new name, key or cookie that ties a person to one hub or a hub to one tree; the app's connection stays behind functions that name it. The plan is task 40 of the run.

## 2026-12-24 · Taking changes home (unattended decision, awaiting the user's approval)
- **Decision:** the spec settles the three choices and that private records stay out; these details are mine:
  1. **It is the *Branches* screen with a second direction**, for people, relations, photos, documents, events, notes and sources. Portraits, roles at events, further pages of a known document and names taken off a photo are not compared.
  2. **"Send mine" goes into one's upload on the hub** and is settled and submitted there, like a whole tree. While an earlier upload waits, a second one is refused.
  3. **It needs a key of one's own**; the publisher key is not enough, because the hub has to know who sends.
  4. **What touches a private record is left out and only counted**, also when it is new on the hub. Something a private record hangs on cannot be deleted from this screen.
  5. **Preselected is only what the hub alone changed or added.** In a conflict yours stays. If the hub's text would drop a private name from yours, it counts as a conflict.
  6. **A sent event or document takes its photos along**, shown before; a sent person their notes and relations, but not their photos.
  7. **The first publication is the starting point of the comparison**, so that whoever filled the hub is not asked about everything.
  8. **Five copies of the database are kept** in `hub-copies` in the project's folder. Undo is the usual one of 30 minutes; it does not take back what was sent.
  9. **What was brought home keeps the mark "taken over"** and is not in one's own publications unless ticked. Since 2026-12-28 this does not hold for photos.
  10. **On the hub, an upload that says something about a few fields only counts as seen for these fields** (`look` in `hub/uploads.py`), or a small one would hide what a whole one asks later.
- **Why:** 1 and 2 keep one merge, one undo and one place where something enters the shared tree. 4: a number says that something is missing without telling the hub anything.
- **Undo:** 1 to 7 are `backend/hub_home.py` (`both_ways`, `send`, `remember_first`) and the `home` parts of `HubBranches.tsx`; 8 is `COPIES`; 9 is `_pulled_left_out` in `main.py`; 10 is `look`.
- **Affects:** `backend/hub_home.py`, `hub_pull.py`, `hub_package.py` (`choose`), `gedcom_import.py` (undo of deletions), `HubBranches.tsx`.

## 2026-12-24 · Uploading a tree from a desktop app and matching it (unattended decision, awaiting the user's approval)
- **Decision:** the spec settles what is certain and what is asked; these details are mine:
  1. **Everybody makes their own key**, one for each person, on the page *Feltöltés*. An administrator cannot make one for somebody else. It ends with a new key, a new password or the removal of the account.
  2. **An upload waits as a tree of its own**, outside the draft, until it is settled. A new one replaces it and keeps the answers that still fit.
  3. **Every differing value is asked, not only dates.** Files and citations that differ keep the hub's, and the page says that small differences stay as they are there.
  4. **Names that are alike are not asked about when the births or the deaths are more than five years apart.** They stay two people.
  5. **While the draft is in the review nothing can be uploaded**, and a draft cannot be submitted while an upload waits.
  6. **An administrator's upload goes live when it is settled**, with an entry in the history, like their other changes.
  7. **Downloading live gives a package** of the same format an app sends. Nothing uses it yet; that is the next task.
  8. **With such a key the app shows no invitations and no inbox**, and the field is called *Kulcs* for both kinds of key.
- **Why:** 1. nobody else ever sees the key. 2. so a broken package or an open question cannot spoil a draft. 5. otherwise the review would look at something that is changing, or miss what waits.
- **Undo:** 1 is `/api/key` in `hub/app.py` and `OwnKey` in `Settle.tsx`; 2 and 5 are `hub/uploads.py` and `submit_draft`; 3 and 4 are `_UNASKED` and `YEARS_APART` in `hub/matching.py`; 6 is the end of `uploads.take`; 7 is `hub/outgoing.py`; 8 is `personal` in `HubTab.tsx`.
- **Affects:** `hub/uploads.py`, `hub/matching.py`, `hub/outgoing.py`, `frontend/src/hub/Settle.tsx`, `HubTab.tsx`; task 31.

## 2026-12-24 · Photos, events, documents and connections of the hub on a computer (unattended decision, awaiting the user's approval)
- **Decision:** the task settles what the pages do; these details are mine:
  1. **File names, scan status, the list view and the search by name are gone from the photos**, because on the hub a photo's name is a string of letters and digits.
  2. **The viewer shows faces, not groups of faces.** An editor marks, names and renames there; a viewer sends a name or a story, which waits for the review.
  3. **A named face loses its name first and its mark second**, with two presses. There is no question before either: an editor can undo it in the draft.
  4. **Connections have an address (`#/connections`) and a place in the rail.** A line between two people opens the photos of both (`#/photos/12,30`), a face opens the person.
  5. **Adding photos leads to the page for sending**, which already handles many files and a lost connection. A viewer has only the place in the rail for it.
  6. **On a phone documents and connections stay "being made".** The task is about the computer.
- **Why:** 2. the groups come from face recognition, which the hub does not have. 5. a second way to upload would drift from the first.
- **Undo:** 1, 2 and 5 are the `abilities` in `hub/desk/Desk.tsx`; 3 is `OnePhoto.tsx`; 4 is `places.ts`, `route.ts` and `Pictures` in `Desk.tsx`.
- **Affects:** `frontend/src/hub/desk/`, `frontend/src/abilities.tsx`, the four tabs and the viewers of the desktop app.

## 2026-12-24 · The tree and the people of the hub on a computer (unattended decision, awaiting the user's approval)
- **Decision:** the task settles what the page does; these details are mine:
  1. **The components of the desktop app are used as they are**, with a set of abilities given from outside (`abilities.tsx`). They call the same `api.ts`, whose way of sending the hub replaces.
  2. **All three styles have the arrangement of Default**, as on the rest of the hub: no spread of two pages in Album, no lines in Branches.
  3. **While an editor looks at the shared tree nothing can be edited.** A change there would go to the draft, which is not what is on the screen.
  4. **The bar stands also before the first change** and says that editing goes into a draft.
  5. **An administrator is told once per sign-in** that their changes are live at once, and until they press *Értem*.
  6. **"People" is a list with the chosen person beside it**, and `#/person/40` opens it with that person.
  7. **What can be done with documents and events in the panel works here too**, although their own pages come in the next task: it is the same panel.
- **Why:** 1. a second set of screens would drift from the first. 5. on a shared computer the next administrator has to read it too, and no name is kept in the browser for it.
- **Undo:** 1 and 3 are the `abilities` in `hub/desk/Desk.tsx`; 2 is `arrangement` there and the last rules of `hub.css`; 4 and 5 are `DeskBar.tsx` and `toldLive` in `data.ts`; 6 is `Everybody`; 7 is `edit` in `PersonPanel`.
- **Affects:** `frontend/src/hub/desk/`, `frontend/src/abilities.tsx`, `frontend/src/api.ts`, the tree and the panel of the desktop app; task 29.

## 2026-12-24 · Guests and viewers in the review of the hub (unattended decision, awaiting the user's approval)
- **Decision:** the task settles what goes where; these details are mine:
  1. **What is sent for the hub's own tree is decided only on the hub.** The app's inbox gets an empty list for that branch and says so. It stays for a branch that is published to a hub whose tree is another one, so nothing of it is certainly dead and nothing was taken out.
  2. **The link of a gathering can be made for an event of the tree.** Its photos are then offered for that event; the administrator can choose another one or none for the whole row.
  3. **A photo without a day gets the day of the event**, if that is a whole day. It is a tick that can be taken out. The camera's own day stays, and so does that of a photo the tree has already.
  4. **All guests of a gathering are one row**, with the sender under each photo. Viewers keep a row each.
  5. **Photos that look alike are never accepted with the rest.** Somebody has to choose, also where only one was sent and the tree has one like it.
  6. **A corrected date of a photo is written into the photo** (changed 2026-12-26: also a month, a year or a decade); what is no date becomes a text beside it.
  7. **An editor or an administrator can mark a face on a photo** by tapping it. The task does not name this, but without face recognition a new photo could not stand on a person in any other way.
- **Why:** 1. the app takes the original away when it collects, and what it accepts is only in the project at home, so two places would decide about one thing. 5. a second copy is easily let in and hard to find later.
- **Undo:** 1 is `is_reviewed_here` in `hub/app.py`; 2 is `event_links.event` and `NewGathering`; 3 is `useWhere` in `SentPhotos.tsx`; 4 is `togetherOf` in `Review.tsx`; 5 is `similar` in `Sent.tsx`; 6 is `days` in `Sent.tsx`; 7 is `Marker` in `Photo.tsx`.
- **Affects:** `hub/`, `backend/hub_sync.py`, `HubInbox.tsx`, `frontend/src/hub/`, `docs/hub-gathering-checklist.md`; tasks 28 to 30, 32 and 33.

## 2026-12-24 · The review screens (unattended decision, awaiting the user's approval)
- **Decision:** the task settles what the screens do; these details are mine:
  1. **Sending back and refusing the whole are in one sheet**, "Nem így kérem", because both start from the same thought and differ in what the editor can do afterwards.
  2. **Finishing asks once more**, with the counts and an optional message. Single choices do not ask: they are only kept in the page until then.
  3. **Everything one sender has sent is one row**, and is decided together or one by one.
  4. **A value an administrator wrote straight into the tree is told as "an administrator"**, without a name; after going back, and for a deletion, no one is named.
  5. **After a 409 the other choices are kept** and the page goes to the first change that is in the way.
  6. **In a conflict a third value can be written for texts only**, not for dates.
- **Why:** 2. the decision goes live at once for the whole family. 4. the history names who decided, not who typed. 6. a date is stored together with how exactly it is known, which one text field cannot hold.
- **Undo:** 1, 2 and 5 are `ProposalSheet` and `settle` in `Review.tsx`; 3 is `ReviewList`; 4 is `_who_changed` in `hub/review.py`; 6 is `Decide` in `change.tsx`.
- **Affects:** `hub/review.py`, `hub/app.py`, `hub/roles.py`, `frontend/src/hub/`; tasks 27, 29 and 30.

## 2026-12-24 · Photos, events and sending on a phone (unattended decision, awaiting the user's approval)
- **Decision:** the task settles the steps; these details are mine:
  1. **The scale of years stands at the right side**, as the task says, and not at the foot as in the mock-up. The events have the same one with decades.
  2. **All photos come as one list of sizes and days**, and the page draws only the rows near the screen.
  3. **Sending starts with a button** and no longer with the choice of photos, for guests too, so that one can be taken out and a note written first. It goes on while a member looks at other pages.
  4. **Photos of an editor and an administrator have no note**, because there is nowhere to keep it.
  5. **A viewer has "Tudok valamit" where an editor has the form**, and a pencil on a photo, with a story or a correction. Naming a face starts at the face.
  6. **Telling a story aloud and "a relative is missing" are not in the new page.** The task names neither; the hub still takes both. An event cannot be corrected, because the hub has no such contribution.
- **Why:** 2. a page that knows its length can jump to a year at once, and thousands of pictures in the document would fill a phone's memory. 3. a wrong tap in the phone's gallery sent a photo that could not be called back.
- **Undo:** 1 is `YearScale.tsx` and `.years` in `pieces.css`; 2 is `Rows` in `Photos.tsx`; 3 is `add` in `sending.ts`; 5 is `useGive`; for 6 the earlier forms are in the git history (`frontend/src/hub/earlier/Contribute.tsx`).
- **Affects:** `hub/gallery.py`, `frontend/src/hub/`, `frontend/event.html`; tasks 26, 28 and 29.

## 2026-12-24 · The tree and a person on a phone (unattended decision, awaiting the user's approval)
- **Decision:** the task settles the steps and the fields; these details are mine:
  1. **The whole tree is a strip and not a zoom.** The tree gets no smaller than 0.6, with large names and no years; the whole family stands in a strip at the foot, whose window is dragged. The mock-up's *Egészben* is gone on a phone.
  2. **The app sends whom it has pinned** with the first publication, as a stable id, so that the hub's tree opens there for readers who are nobody in the tree.
  3. **Search over the tree chooses in the tree**; everywhere else it opens the person's page.
  4. **Somebody who is not in this tree gets a tree of their own**, such as the parents of a wife. Back leads to the tree before.
  5. **A viewer sees no form and no button for it.** Their corrections belong to task 25.
  6. **The hub's tree undoes the squeeze of the face pictures.** The server always makes them square; lists and the desktop app still show them so.
- **Why:** 1. a family of 60 fitted to 358 px leaves some 7 px for a person, at 400 one. It is wide and not tall: seven generations nearly fit the height at 0.6, so all that is missing is where one is from left to right, and a strip shows that all the time. An overview to tap into would be a second place to learn and to come back from.
- **Undo:** 1 is `LIMITS` and `TreeStrip` in `Tree.tsx`; 2 is `start` in `hub/app.py`, `hub/live.py` and `hub_sync.py`; 3 and 4 are `TreeSearch`; 5 is `EditButton` in `Person.tsx`; 6 is `face_shape` in `hub/people.py`.
- **Affects:** `hub/`, `frontend/src/hub/`, `backend/hub_sync.py`; tasks 25 to 28.

## 2026-12-24 · The hub at home (unattended decision, awaiting the user's approval)
- **Decision:** the task settles the script, the switch and the guide; these details are mine:
  1. **The first publication from the app becomes the hub's tree and a published branch in one upload.** Changed on 2026-12-26: it becomes the hub's tree alone, see above.
  2. **`--wifi` listens on this computer and one private address**, not on every network, so a VPN is left out. Plain http on any other address stops the hub.
  3. **The desktop app sends its key over http to 127.0.0.1 only**, as before. So the app has to run on the hub's computer while there is no HTTPS.
  4. **Links always name the network address** while `--wifi` is on, wherever they were made.
  5. **A copy goes beside the hub's data unless a folder is given**, and is not encrypted. `restore` keeps the replaced data.
  6. **The script speaks English**, like the other scripts; the guide quotes it in Hungarian.
- **Why:** 1. without it "Published, relatives see it" was untrue: the app filled a branch that the hub's page no longer shows. 2. and 3. a key or a password should not travel further than it must.
- **Undo:** 1 is `first` in `receive_package` (`hub/app.py`), `hub_sync.py` and `HubTab.tsx`; 2 is `hub/settings.py` and `hub/__main__.py`; 4 is `home_link` in `hub/app.py`; 5 and 6 are `scripts/hub-local.sh`.
- **Affects:** `hub/`, `backend/hub_sync.py`, `HubTab.tsx`; tasks 27, 30 and 32.

## 2026-12-24 · The hub's frame (unattended decision, awaiting the user's approval)
- **Decision:** the task settles the style, the arrangement and the screens; these details are mine:
  1. **The page itself is served to anybody** at `/` and `/join`. It holds no data; before, a stranger got a 401.
  2. **Signing out ends both kinds of session** in this browser, the account's and the personal link's, and is asked first. A viewer is told that they come back with their link.
  3. **The news name who proposed something**, to every reader. Direct changes of an administrator are not news.
  4. **Whoever forgot a password asks the administrator for a new invitation.** Changing one's password has an endpoint and no screen.
  5. **The published branches are no longer shown to relatives.** The hub's own tree takes their place; a hub without one says so.
  6. **The earlier page stayed in `src/hub/earlier/`** until every screen had its successor; removed on 2026-12-25, it is in the git history.
  7. **The hub is called "Mnemosyne Hub" on the page**, as in the mock-up, and still "Családi album" on a home screen and on the link pages.
- **Why:** 1. somebody has to see where to sign in. 2. otherwise signing out of an account would show the page of the link.
- **Undo:** 1 is `hub/app.py`, `hub/roles.py` and two tests; 2 is `close_member_session` in `hub/access.py`; 3 is `hub/home.py`; 5 and 6 are the inputs in `frontend/hub.html` and `event.html`; 7 is `BRAND` in `Shell.tsx`, the manifest and `hub/pages.py`.
- **Affects:** `hub/`, `frontend/src/hub/`; tasks 23 to 28.

## 2026-12-24 · The review on the hub (unattended decision, awaiting the user's approval)
- **Decision:** the spec settles the states, conflicts, the 20 copies and the history; these details are mine:
  1. **One decision for the whole proposal.** The page collects the answers; nothing goes live one by one. Every change needs an answer, or "the rest".
  2. **"Accept all" does not cover conflicts**, and it is refused as a whole when one change cannot be taken. Nothing is dropped silently.
  3. **A third value makes the result "partly accepted"**, because it is not what was proposed.
  4. **A rejected draft is over and its content is deleted**; only the list of its changes stays. *Return* is the way to let somebody go on.
  5. **The history holds what was reviewed**, and since 2026-12-28 the administrators' own direct changes too (see the entry of that day).
  6. **Going back leaves proposals as they were decided.** An accepted one stays "accepted".
  7. **Contributions decided together are one step** and use up one of the 20 states.
  8. **A photo's note becomes a text document with the photo in it**, as in the app's inbox, because a photo has no field for a text.
  9. **The original of an accepted photo is deleted** (live has the JPEG without metadata); a refused one is kept and can be reopened.
  10. **The words in the history and in decided proposals stay in `hub.db`**, also about somebody who is deleted later, and after the 20 states are gone.
- **Why:** 1. the administrator sees the whole before it counts, and a family's evening of reviewing is one state to go back to instead of forty.
- **Undo:** 1 to 4 are `decide` and `_close` in `hub/review.py`; 5 and 6 are `hub/history.py`; 7 to 9 are `hub/contributed.py`; 10 is `drafts.decision` and `history.items`.
- **Affects:** `hub/`, `_Acceptance` in `backend/main.py`; tasks 22, 26, 27, 30 and 32.

## 2026-12-24 · Drafts on the hub (unattended decision, awaiting the user's approval)
- **Decision:** the spec settles drafts and their states; these details are mine:
  1. **Every change has to name its tree** (`project`), else 422, and 409 if it would go to another one.
  2. **One writer at a time on the whole hub**, also while a draft is made, updated or submitted.
  3. **Undoing a change undoes what depends on it**; the list says so before.
  4. **Bringing up to date is refused until every conflict is decided.** Changes that do not touch each other come together by themselves.
  5. **An editor cannot withdraw a submitted draft** or throw it away; only the review gives it back.
  6. **A photo is stored as a JPEG in full size, quality 92, without metadata.** The original file is not kept. Documents may be photos, PDF, MP3, WAV, WebM, M4A, Ogg or plain text.
  7. **What the review would refuse is refused at once:** a loop, a third parent, the same relation twice, anything private or about a "?".
  8. **A face can be named by drawing a box.** Whole groups of faces and dismissing faces are not on the hub.
  9. **Suggestions for places and fields are for editors and administrators only.**
  10. **The old `notes` text of a person becomes a note once**, when the hub's tree is filled, not at every start.
  11. **The hub may import `backend/tree_compare.py` and `tree_apply.py` directly**, beside the schema: they open no project. `tests/test_hub.py` names what is allowed.
- **Why:** 1. a new person in a draft and one in live can have the same number, so a page left open could change somebody else. 2. one family writes seldom, and it rules out half-copied drafts and files deleted too early. 7. a draft can then always be taken as a whole.
- **Undo:** 1, 2, 4 and 5 are `Access.writing`, `live.changing`, `bring_up_to_date` and `EDITABLE` in `hub/drafts.py` and `hub/live.py`; 3 is `undone_with`; 6 is `hub/media.py`; 7 is `_check` in `hub/writing.py`; 8 and 9 are rows in `hub/roles.py` and `hub/allowlist.py`; 10 is `_upgrade` in `hub/live.py`.
- **Affects:** `hub/`, `backend/open_project.py`, `backend/main.py`; tasks 21, 22, 28 and 29.

## 2026-12-24 · Comparing copies of a tree (unattended decision, awaiting the user's approval)
- **Decision:** the task settles what is compared; these details are mine:
  1. **The complete comparison is a module of its own**, `tree_compare.py`, with `tree_apply.py` for the database. *Branches* keeps its own matching, because it compares two different databases, and shares the rule for changes and conflicts.
  2. **A deletion is one item** and names what goes along, instead of one item for each relation, note and citation.
  3. **An impossible item is refused, the others are applied.** Not the whole choice.
  4. **A text and its [n] citations go together**, and so do a removed first page and the page that took its place.
  5. **A new person may come without their portrait** when the photo is refused; the result says so. Otherwise a refused photo would keep the person out.
  6. **A third parent is refused**, as the app does.
  7. **Not compared**, each with its reason in the code: which of a document's people is its owner, how unnamed faces are grouped, the picture file itself, times of creation and change.
- **Why:** 1. the two match records in different ways; one function for both would have to guess where the hub can be certain.
- **Undo:** 3, 5 and 6 are `merge`, `SOFT` and `_impossible` in `tree_compare.py`; 2 and 4 are `compare` and `_with_needs`; 7 is `TABLES` and `LEFT_OUT`.
- **Affects:** `backend/tree_compare.py`, `backend/tree_apply.py`, `backend/pull_compare.py`; tasks 20, 21, 26, 30 and 31.

## 2026-12-24 · Accounts on the hub (unattended decision, awaiting the user's approval)
- **Decision:** the spec settles roles, passwords and invitations; these details are mine:
  1. **A browser that has signed in before has its own count of wrong passwords.** After 10 wrong ones in five minutes a name waits, but its owner still gets in at home. It costs a cookie that lasts a year.
  2. **A password session lasts 30 days**, a viewer's link 180 as before.
  3. **An invitation is for an editor or a viewer.** An administrator is made on the server or by changing an editor's role. Only administrators and editors have an account; an editor becomes a viewer by being removed and getting a link.
  4. **A removed account keeps its row with the name**, without the password.
  5. **Accounts do not open the published branches** of the first version, only the live tree. The old page at `/` therefore shows an account nothing until task 22 replaces it.
  6. **Choosing a name that is taken says so**, but only to somebody with a valid invitation, and it counts as a failed attempt.
  7. **The administrator manages the viewers of the live tree only**, not the links of other branches.
- **Why:** 1. a limit per name alone would let a stranger keep the owner out for as long as they like.
- **Undo:** 1 is `attempts_key` and 2 and 4 are `SESSION_SECONDS` and `remove` in `hub/accounts.py`; 3 is `Invitation` in `hub/app.py`; 5 is `hub/roles.py`; 7 is `viewer_links`.
- **Affects:** `hub/`, `docs/hub-access.md`.

## 2026-12-24 · The hub's live tree (unattended decision, awaiting the user's approval)
- **Decision:** the spec settles the allowlist and the live tree; these details are mine:
  1. **The live tree is filled through an address of its own** (`PUT /api/publisher/live`), only while the hub is empty. Publishing a branch works as before and does not touch it: there, publishing again takes somebody back, and in the live tree an upload never deletes.
  2. **Only members of the branch the tree came from read it**, until there are accounts. Otherwise the relatives of one branch would see another one's.
  3. **Faces and smaller photos are made when first asked for** and kept, in four sizes each; a request for another size gets the next larger one.
  4. **HTML, SVG and unknown files are only downloaded**, whatever type the document claims.
  5. **A wrong method answers 404 on the whole hub**, not 405.
  6. **Places, suggestions for fields, statistics, ZIP downloads and groups of unnamed faces are not listed.** The page does not need them yet; editing (task 20) will need the first two.
  7. **The hub's server gets the packages the handlers import** (`requirements-hub.txt`); all of them are used by the desktop app already.
- **Why:** 1. and 2. nobody should see more, or lose the way to take something back, because two models stand side by side for a while.
- **Undo:** 1 and 2 are `fill_live_tree` and `open_live` in `hub/app.py`; 3, 4 and 6 are `hub/allowlist.py`; 5 is `no_such_method`.
- **Affects:** `hub/`, `backend/open_project.py`, the handlers of photos, faces and people in `backend/main.py`, `deploy/`.

## 2026-12-24 · One menu in every style, and a tree that keeps the chosen wife (unattended decision, awaiting the user's approval)
- **Decision:** the user asked for the menu of Default in every style, foldable, with the project across its full width, and for a whole tree with two wives; these details are mine:
  1. **The button that folds is the last row of the rail** and stays in its place, so a second click undoes the first.
  2. **The large title of Album stands in the bar**, not on a row of its own under an empty one.
  3. **Whoever is beside the page stands under the bar**, so the bar is equally wide in every style.
  4. **The list of the tree shows years, place and close relatives in every style**, and in Branches rings and letters. The list that was removed had this, and the project asks for it wherever a person is picked.
  5. **The arrows at a husband never take away a relative of the person in the middle.** If you chose the first wife and press the arrow, the second appears on his other side and the first stays.
- **Why:** 5. taking away the chosen person was the fault itself.
- **Undo:** 1 to 3 are `Shell.tsx` and *The shell* in `looks.css`; 4 is the list in `FamilyTreeTab.tsx`; 5 is `treePeople.ts`.
- **Affects:** those, `rail.tsx`, `ProjectSwitcher.tsx`, `AppMenus.tsx`, `App.tsx`, `lineMarks.tsx`, `DESIGN.md`.

## 2026-12-24 · The hub mock-up in dark and light (unattended decision, awaiting the user's approval)
- **Decision:** the mock-up has the style and mode of the app; these details are mine:
  1. **In Branches the lines start from whoever stands open on the screen**: the sheet in the tree, the page of a person, on a computer the person beside photos and events. With nobody open, from whoever is signed in. This replaces point 1 of "The hub mock-up in Branches".
  2. **The tree stays where it is and only the colours change**, unlike the app, which draws it again around the chosen person. On a phone a tree that jumps under the finger loses the reader; *Innen nézem a fát* still draws it anew.
  3. **A picked line belongs to one start.** It is let go when somebody is opened and is back when they are closed.
  4. **A reader changes dark and light** in the menu behind their portrait on a phone, with one press beside signing out on a computer. The sign-in page has no switch.
  5. **In Default the person the tree starts from has a print in the colour of the text**, so dark by daylight; the names in the phone's tree are 16 px instead of 14, and the portraits a little lower to make room.
- **Why:** 1. the user's remark; 5. older relatives, by daylight.
- **Open for the user:** the hub opens dark, as the app does. I would open the hub in light.
- **Undo:** 1 to 3 are `Around` in `looks/branches/lines.tsx`; 4 is `ModeChoice` and `useOtherMode` in `screens/bits.tsx`; 5 is `.print` in `looks/base/base.css` and `PHONE` in `looks/base/Tree.tsx`, all under `frontend/mockup/`.
- **Affects:** `frontend/mockup/`, `DESIGN.md`, `scripts/browser/mockup.mjs`; in the app two new icons.

## 2026-12-24 · Lines from the chosen person, and two dark versions (unattended decision, awaiting the user's approval)
- **Decision:** the user asked that the lines follow the chosen person; these details are mine:
  1. **The tree and the lines share one start**: the chosen person, with nobody chosen the pinned one. Closing the person leads back, and so does the button "Vissza: …", which also closes the panel and shows the whole tree again.
  2. **The button "Innen induljanak az ágak" is gone.** It only set the pin, which the tree has a button for. Choosing somebody no longer touches the pin, so it does not change who the assistant takes for "I".
  3. **"Ágak: name" stands beside the key over the tree, and over the list of people on the other tabs.**
  4. **Somebody without known parents has no lines**: the tree is grey and says why. A person with parents but no grandparents has one line for each parent, A and C.
  5. **Album, dark, uses the aubergine of the leaf as its page**, with white mounts and a pale main button; **Branches, dark, has a light main button** and dark letters on the discs of the lines.
- **Why:** 1. with two starts the colours and the tree could disagree; 4. a colour for all descendants alike would say nothing; 5. in greyscale both differ from Default, dark.
- **Undo:** 1 and 2 are `LinesProvider` in `lineMarks.tsx` and `probandId` in `TreeView.tsx`; 3 is `LineStart`; 5 is the block `[data-mode="dark"]` of each in `looks.css`.
- **Affects:** those files, `Shell.tsx`, `PersonPanel.tsx`, `AppMenus.tsx`, `look.ts`, `index.html`.

## 2026-12-24 · Style and mode are two settings (unattended decision, awaiting the user's approval)
- **Decision:** the user chose Darkroom as the default and dark or light apart from the style; these details are mine:
  1. **Album and Branches were drawn light until they had a dark version** (settled the same day, see the entry above).
  2. **Default, light, has white fields and white secondary buttons**, not the grey ones the dark version suggests: on a light page a grey field looks switched off.
  3. **An open photo lies on black in every style and mode**, also the one opened from a face group, which was light in the light looks.
  4. **What only `today` had is gone from the code**: its header, the row cards of the tree and of the PNG, the photo cards, the floating assistant button, film grain and faded text.
- **Why:** 3. one rule for all pictures.
- **Undo:** 2 is the last part of `looks.css`; 3 is `on-photo` in `ClustersTab.tsx`; 4 only from git.
- **Affects:** `index.css`, `looks.css`, `look.ts`, `Shell.tsx`, `AppMenus.tsx`, `DESIGN.md`. In older entries `darkroom` is now `base`, and what they say of `today` is history.

## 2026-12-24 · A project is known by its folder (unattended decision, awaiting the user's approval)
- **Decision:** the id of a project is the name of its folder, whatever `project.json` says; and the address of every file carries that id, so the server refuses it while another project is open.
- **Why:** ids start from 1 in every project, so the browser showed files of the last one after a switch. Opening a project already went by the folder; a folder copied by hand would otherwise have had two ids.
- **Undo:** the last line of `_read_project_json` in `project_manager.py`; the rest is one commit.
- **Affects:** `docs/development.md` → *Switching projects*.

## 2026-12-24 · Names and the chosen person in the trees of the new looks (unattended decision, awaiting the user's approval)
- **Decision:** 1. a name in the tree is as large as its place allows, so a short name is larger than a long one beside it; before, all were 8 to 11 px on the screen in `darkroom` and `branches`; 2. choosing a person keeps the zoom (at least 44%) and moves the tree only as far as it reaches, so the generations above stay in sight; before, the person always came to the middle; 3. in the mock-up of `darkroom` every couple stands over its child, as in the other two; 4. `scripts/try-looks.sh` makes the data of the mock-up when it is missing.
- **Why:** one must see at once who belongs to whom (the user's first remark), also with a person open beside the tree.
- **Undo:** 1 is `nameSize` and 2 the effect on `selectedId` in `TreeView.tsx`; 3 is `families` in the mock-up's `looks/base/Tree.tsx`.
- **Affects:** those files and `scripts/browser/mockup.mjs`. `today` is unchanged.

## 2026-12-24 · The hub mock-up in Branches (unattended decision, awaiting the user's approval)
- **Decision:** points the brief left open:
  1. **The four lines started from whoever is signed in**, on every page. Changed the same day, see "The hub mock-up in dark and light".
  2. **The key is the filter.** On a phone it stands above the bottom bar in the tree, the photos and the events; in the tree it fades the other lines, elsewhere it hides what is not on the line. The choice stays from page to page.
  3. **In the tree a marriage is a thin grey line**; the wide coloured ones only say descent. Father's and mother's lines join between them and fall to the children.
  4. **The timeline has a lane for each line**, which ends at its oldest event.
  5. **On a computer the chosen person goes along from tab to tab** and filters photos and events, as in the app.
  6. **Letters in the text are a darker blue and rust** than the lines, because at that size the colour of the lines is too pale to read on a tinted row.
- **Why:** the lines are what this look has and the others do not, so they are also the way through the pages.
- **Undo:** 1, 2 and 5 are `lines.tsx`, 3 is `tree/streams.ts` and `Tree.tsx`, 4 is `Timeline` in `Events.tsx`, 6 is `.line-letters` in `branches.css`, all under `frontend/mockup/`.
- **Affects:** `frontend/mockup/` and `scripts/browser/mockup.mjs`; in the app only exports and a class name in `lineMarks.tsx` and `lineStrands.ts`.

## 2026-12-24 · What is different in the Branches look (unattended decision, awaiting the user's approval)
- **Decision:** points the brief left open, only in `branches`:
  1. **The four lines started from the pinned person of the tree**, else from the chosen one. Turned round the same day after the user's remark, see the newest entry.
  2. **A line is a grandparent, their ancestors and every descendant of these.** Whoever married in has no colour.
  3. **The green is a dark pine** and not the green of the brief: a red-blind eye took that and the rust for the same olive. Every colour also has a letter.
  4. **The people and the chosen person stand beside every tab.** Choosing somebody filters the photos to them; the name in the toolbar takes the filter off.
  5. **Over the tree with nobody chosen there is no third column**, so the tree gets the width; the key stands in its toolbar.
  6. **A photo opens on a light ground**, with the people under it.
- **In every look:** the list of photos now carries `person_ids`, the people whose faces are on each photo.
- **Why:** colour says only one thing, so it can be read from across the room.
- **Undo:** 1 is `LinesProvider` in `lineMarks.tsx`; 2 is `familyLines.ts`; 3 is `--color-line-*` in `looks.css`; 4 and 5 are `PeopleColumn` and `PersonColumn` in `Shell.tsx`; 6 is `PhotoViewer.tsx`.
- **Affects:** those files, `lineStrands.ts`, `treeGeometry.ts`, `TreeView.tsx`, `TreeExportModal.tsx`, `PersonPanel.tsx`, `ImagesTab.tsx`, `FamilyTreeTab.tsx`, `App.tsx`, `_image_dict` in `backend/main.py`.

## 2026-12-24 · The hub mock-up in Album (unattended decision, awaiting the user's approval)
- **Decision:** points the brief left open:
  1. **The bar at the bottom of the phone has words, no icons**, like the bar on top on a computer. Five places, *Home* first; the work, sending photos and signing out are behind one's own portrait on the home page.
  2. **Photos are grouped by decade**, with the day under each. A row of decades (the register) jumps between them; Events have the same.
  3. **Events are pages one can turn**, with a finger or with the two links at the end of the page. Turning is not a step: Back leads to the timeline.
  4. **On a computer the list of proposals stays beside the open one**, and a person beside the tree is a spread of two pages, from 1240 px on.
  5. **In the tree a father and a mother stand as far apart as their own parents need**, so every couple of ancestors is over its child (the user's remark on the desktop tree).
  6. On a phone the faces of a photo have numbers and the full names stand below, as in Darkroom.
- **Why:** the album is leafed through and not operated; most years have a single photo, so a heading for each year would tear the page apart.
- **Undo:** 1 to 4 and 6 are the files in `frontend/mockup/looks/album/`; 5 is `families` in its `Tree.tsx`, read by `tree/layout.ts`.
- **Affects:** `frontend/mockup/` and `scripts/browser/mockup.mjs` only; nothing of it ships.

## 2026-12-24 · The tree follows the branches, the kinship window is a small tree (unattended decision, awaiting the user's approval)
- **Decision:** asked for by the user after trying Darkroom; these details are mine: 1. in `darkroom` and `album` the father's side is always on the left, by sex and not by who was entered first; 2. parents stand over the middle of all their children; an only spouse is on the right, a half-brother or half-sister on the side of the parent they share; 3. an ancestor and their spouse stand far apart when both have known parents, because each stands under their own; 4. in the kinship window the lines up and down have no arrow and no word any more, in every look; 5. the page title of the mock-up is "Mnemosyne Hub" too, without "Makett".
- **Why:** position says what the arrow said, and a tree fitted to a window has width to spare but no height, so spreading out costs no size.
- **Undo:** the gaps are `branches` in `treeGeometry.ts`; the older layout went with `today`.
- **Affects:** `branchLayout.ts`, `kinshipLayout.ts`, `treeGeometry.ts`, `TreeView.tsx`, `RelationPathModal.tsx`, `FamilyTreeTab.tsx`, `frontend/mockup/`.

## 2026-12-24 · What is different in the Album look (unattended decision, awaiting the user's approval)
- **Decision:** only in `album`: 1. a click on a photo opens it as a page beside the gallery, which stays usable; full size is one click further; 2. the chosen person is a spread beside the tree, with their actions written out on the dark leaf; 3. people in the tree are oval portraits without a card and a marriage is a double line, also in the exported PNG; 4. choosing a person zooms the tree to at least 50%; 5. the number of photos per page moved to the foot of the gallery.
- **In every look:** the "private" button of an open photo now shows its new state at once; before, it could show the old one for up to a minute.
- **Why:** the brief asks for details beside the list and for a page that reads like a family album; the genealogist's double line needs no legend to be told from a parent line.
- **Undo:** 1 and 5 are `beside` in `ImagesTab.tsx`; 2 is `spread` in `PersonPanel.tsx`; 3 is `OVAL` in `treeGeometry.ts`; 4 is the smallest scale in `TreeView.tsx`.
- **Affects:** those files, `PhotoViewer.tsx`, `ImagePreviewModal.tsx`, `TreeExportModal.tsx`, `Shell.tsx`, `looks.css`, `DESIGN.md`.

## 2026-12-24 · The hub mock-up in Darkroom (unattended decision, awaiting the user's approval)
- **Decision:** points the brief left open:
  1. **On a phone there is no bar on top.** The bar at the bottom has five places, with *Home* first; the work, sending photos and signing out are behind one's own portrait on the home page.
  2. **Photos are one sheet without a break**; the year is written on the first photo of each year. A scale at the bottom, one bar per year, is dragged with the thumb. Events have the same scale by decade.
  3. **On a phone the faces of a photo have numbers, and the names stand below.** The names of a group cover each other at 390 px.
  4. **The sign-in page shows no family photo**, only the bust: whoever sees it may be a stranger.
  5. **The person a tree starts from has a white caption**; violet stays for the chosen one.
  6. **For all looks:** a tree that fits from side to side is centred as a whole, and an enlarged photo stays enlarged when the controls hide.
- **Why:** the photo is the page and the thumb reaches everything; most years have a single photo, so a heading for each would leave the sheet half empty.
- **Undo:** 1 to 5 are the files in `frontend/mockup/looks/base/`; 6 is `home()` in `tree/camera.ts` and the two layout effects in `parts/PhotoStage.tsx`.
- **Affects:** `frontend/mockup/` only; nothing of it ships.

## 2026-12-24 · What is different in the Darkroom look (unattended decision, awaiting the user's approval)
- **Decision:** only in `darkroom`: the person's page stands beside the tree, not over it, and opens with the photos; people in the tree are portrait cards, also in the exported PNG; the tree refits itself until the user moves it; marriage lines are neutral instead of violet; the number of photos per page moved from the toolbar to the foot of the page.
- **Why:** faces and photographs are what this app has and others do not, so they get the space. Violet only means something if it is not on every line.
- **Cost:** the tree has two card sizes and two sets of tools until one look is chosen; the losing one goes with its look.
- **Affects:** `treeGeometry.ts`, `TreeView.tsx`, `TreeExportModal.tsx`, `PersonPanel.tsx`, `PhotoViewer.tsx`, `ImagesTab.tsx`, `looks.css`.

## 2026-12-24 · How the hub mock-up behaves (unattended decision, awaiting the user's approval)
- **Decision:** points the brief left open:
  1. **The tree has a layout of its own** (`frontend/mockup/tree/layout.ts`), not the one in `TreeView.tsx`. That one has a fixed card size, shows one of several marriages and hides only whole branches downwards; a phone needs a tree that opens where it is touched. `treeGeometry.ts` gives the default card.
  2. **The tree starts with parents, grandparents, brothers and sisters, and descendants**; brothers and sisters of ancestors open one branch at a time, and "Whole tree" opens all.
  3. **The wheel zooms**; Shift with the wheel, or two fingers sideways on a touch pad, move.
  4. **A click in the review is a decision only when "Finish" is pressed.** "Accept the rest" never decides a conflict, and a change that depends on a refused one cannot be accepted.
  5. **Sending back returns the changes to the editor's draft**, with the message on the home page.
  6. **The mock-up starts signed in as the administrator**; the bar leads to the sign-in page and shows the password.
- **Why:** the brief names the actions, not their details, and each of these keeps somebody from losing work or their place.
- **Undo:** 2 is `START_DEPTH` in `layout.ts`, 3 is `wheel` in `camera.ts`, 4 and 5 are `useReview()` in `model/store.tsx`, 6 is `role` in `main.tsx`.
- **Affects:** `frontend/mockup/` only; nothing of it ships.

## 2026-12-24 · The shared pieces and the frame of each look (unattended decision, awaiting the user's approval)
- **Decision:** points the brief left open:
  1. **The tabs in `today` changed a little too.** It keeps its header, but every tab now has a title line and the shared buttons, filters and dialogs. A copy of the old controls only for `today` would have been a second set to maintain.
  2. **The assistant's button sits in the bar in the new looks**; `today` keeps the floating one.
  3. **On the Genealogy tab the exports and the GEDCOM import moved into a "More" menu**, so that "New person" is the one main action.
  4. **Photos open as a gallery in the new looks and as a list in `today`.** Whoever has chosen a view once keeps it in every look.
  5. **Choosing a person in `branches` changes the Photos and Genealogy tabs only.** Below 1440 px the right column appears only when somebody is chosen.
  6. **Esc closes dialogs that ignored it before**, and English words that were fixed in the code are translated.
- **Why:** the brief asks for one set of pieces, one main action per view and looks that differ in structure.
- **Undo:** 2 and 5 are `Shell.tsx`, 3 is the `Menu` in `FamilyTreeTab.tsx`, 4 is the first value of `viewMode` in `ImagesTab.tsx`.
- **Affects:** `frontend/src/ui/`, `Shell.tsx`, `AppMenus.tsx`, the tabs, `DESIGN.md`.

## 2026-12-24 · The invented family for judging the looks (unattended decision, awaiting the user's approval)
- **Decision:** points the brief left open:
  1. **The web data goes through `hub_package.build`**, the filter that publishes to the hub, not through one of its own. Its tables and columns are the ones of the hub's package.
  2. **Private people are missing from the web data altogether.** The real hub keeps a nameless "?" for a child with two known parents; the mock-up has none.
  3. **`try-looks.sh --project` copies again at every start**, so changes made in the copy are lost.
- **Why:** one filter cannot forget what the other knows; the task asks for no private person at all; a fresh copy cannot be mistaken for the original.
- **Undo:** 2 is four lines in `_read_tables()`, 3 is the `rm -rf` in the script.
- **Affects:** `scripts/sample_archive.py`, `scripts/sample_pictures.py`, `scripts/try-looks.sh`, `tests/test_sample_archive.py`.

## 2026-12-24 · How the looks are switched (unattended decision, awaiting the user's approval)
- **Decision:** points the brief left open:
  1. **Without `data-look` the page is Default, dark** (first it was `today`, since removed).
  2. **Text, borders and fills of a colour step are separate variables.** The components keep most of their `zinc-*` and `brand-*` classes; a look gives them other values.
  3. **Lightboxes and labels on photographs stay dark in the light looks** (`.on-photo`).
  4. **Faded text is solid in the three looks**, because it fell below AA.
  5. **The choice is kept per browser** (`localStorage`), not per project.
- **Why:** the layout and most class names stay as they are, so a look can be deleted without touching the components.
- **Undo:** 1 and 5 are `frontend/src/look.ts` and the head script in `frontend/index.html`; 2 is the token block in `index.css`; 3 is `.on-photo` in `looks.css`.
- **Affects:** `frontend/src/`, `DESIGN.md`.

## 2026-12-26 · Which browser opens the window (unattended decision, awaiting the user's approval)
- **Decision:** points the wish left open:
  1. **Until something is chosen, the usual browser of the system opens the window**, if it can. This replaces point 1 of 2026-12-24 below: whoever uses Brave gets Brave from the next start.
  2. **Every browser has a profile folder of its own**, `.mnemosyne-window/<browser>`. What an earlier version left directly in `.mnemosyne-window` is not used any more and may be deleted by hand.
  3. **The setting has no "automatic".** It shows what opens the window now; a chosen browser that was removed gives way to the usual one.
- **Why:** a profile written by a newer browser may not open in another one.
- **Undo:** 1 is `choose()` in `backend/app_window.py`; 2 is one line in `launcher.py`.
- **Affects:** `launcher.py`, `backend/app_window.py`, `AppMenus.tsx`, `config.json` (`window_browser`).

## 2026-12-24 · How the app window behaves (unattended decision, awaiting the user's approval)
- **Decision:** points the spec left open:
  1. **Chrome is tried first, then Edge, then Chromium**, whatever the default browser is. On Linux Edge also comes before Chromium, which is often a snap that may not write its profile everywhere.
  2. **The window has its own browser profile**, `.mnemosyne-window` in the app folder. Links to websites open in that profile, without the user's logins.
  3. **Publishing, collecting from the hub and the check for missing files are waited for too**, like a scan. Nothing on the screen says that the app still works after its window is closed.
  4. **The power button still quits at once**, also during a scan, after its question.
- **Why:** a profile of its own is the only way to notice that the window was closed.
- **Undo:** `MNEMOSYNE_BROWSER=tab` gives the old behaviour; 1 is the lists at the top of `backend/app_window.py`; 3 is `_busy()` in `launcher.py`.
- **Affects:** `launcher.py`, `backend/app_window.py`.

## 2026-12-24 · How a branch is pulled (unattended decision, awaiting the user's approval)
- **Decision:** points the spec left open:
  1. **A connection code is a member link that may download**, chosen when the link is made. Whoever has it can also open the page.
  2. **Applying settles everything that was shown.** What was declined is not offered again; it stays listed, unticked, under "Not taken over earlier".
  3. **A field only they changed is taken unless unticked; a field both changed keeps the local value.** On the first pull there is nothing to compare with, so any difference counts as a conflict.
  4. **What disappeared there is only listed**, and a name taken off a photo there is not even mentioned.
  5. **Pulled records stay out of share profile ZIPs too**, not only out of hub publications. A pulled person is left out without a "?" in their place.
  6. **The mark is on records, not on details**: a birthplace taken into the user's own person is published with that person.
  7. **A full project export keeps the marks**, so a restored copy does not start publishing what is not the user's.
  8. **Mentions in merged texts now follow the people**, and the ordinary ZIP merge also brings religion, nationality, education, cause of death and notes, and undoes more. This changes the existing merge, not only pulls.
- **Why:** each point keeps what the user has and passes on nothing that somebody else chose to show.
- **Undo:** 1 is `download_for()` in `hub/access.py`; 2 is `_remember()` in `backend/hub_pull.py`; 3 and 4 are `changes()` in `backend/pull_compare.py` and the defaults in `HubBranches.tsx`; 5 and 6 are `_pulled_left_out()` in `backend/main.py`; 7 is `keep_origins` in `backend/export_utils.py`; 8 is `_LATER_FIELDS` and step 10 in `backend/merge_import.py`.
- **Affects:** `hub/`, `backend/hub_pull.py`, `backend/pull_compare.py`, `backend/merge_import.py`, `HubBranches.tsx`.

## 2026-12-24 · Uploads write in eight threads of their own (unattended decision, awaiting the user's approval)
- **Decision:** the hub collects 1 MB of an upload in memory and writes it in one of eight threads kept for uploads; a request waits up to 60 seconds for its turn at `hub.db` instead of 10.
- **Why:** the load check (40 guests with 10 photos each, `tests/load_gathering.py`) on a disk of 10 MB/s made everybody else wait 8 seconds for an answer, and a guest opening the link got an error 500. Afterwards they waited half a second, and nobody got an error. A photo is still flushed to the disk before the hub says it has it.
- **Undo:** `on_disk()` in `hub/submissions.py`, and the `timeout` in `connect()` in `hub/database.py`.
- **Affects:** `hub/`.

## 2026-12-24 · Three styles, each dark and light, with one arrangement
- **Decision (the user):** *Alap* (the former Darkroom) is the default, in dark; *Album* and *Ágak* stay to choose. Dark or light is a setting apart from the style. The look the app had before goes. The menu stands in the same place in every style and can be folded. The tree is spread out: a couple stands over its child, and that counts more than large portraits. In *Ágak* the four lines start from the chosen person.
- **Decision (the agent, open to change):** the name *Alap*, because "Sötét" as a style would clash with its light version; the hub starts in light, because relatives read it on a phone by daylight.
- **Why:** the user tried all three with a real collection and liked them, but found the different menus odd.
- **Affects:** `DESIGN.md`, `frontend/src/looks.css` and `Shell.tsx` on the design branch. Every new screen has to be checked in six combinations.

## 2026-12-24 · The hub runs at home first
- **Decision (the user):** the hub runs on the user's own computer until it has proved itself; a server and a domain are ordered after that. Encryption of the disk and of backups waits for the server.
- **Limits:** over the home Wi-Fi there is no HTTPS, so only on a trusted network; nobody reaches it from outside.
- **Affects:** `docs/specs/2026-12-24-shared-hub.md`, tasks 23 and 33 of the run.

## 2026-12-24 · The hub holds a tree of its own, and changes are approved there
- **Decision (the user):** members look at and edit the shared tree in the browser; everything they change is a proposal that the administrator approves on the hub. Whoever has a desktop app can upload a chosen part and take changes home. Where hub and computer differ, the user decides item by item. Every member sees the whole hub. The administrator signs in with a password, never a passkey. The server's disk is encrypted and unlocked by hand, and nothing restarts the server by itself.
- **Decision (technical, in the spec, not yet built):** a draft is a copy of the database, and a proposal is the three-way difference between the copy, its origin and live. The hub runs chosen handlers of `backend.main` through an allowlist, registered with `add_api_route` on its own application. Appending the desktop's route objects keeps the desktop's database session: in a trial a change meant for a draft went into the live tree.
- **Why:** approving in the desktop app mixes the shared tree with a private one that holds more, and a hub that is replaced at every publication would lose what was approved on it.
- **Replaces:** "A separate hub shows a filtered part" (2026-12-23), as far as the hub is read-only, the inbox is in the desktop app and `hub/` never imports `backend`. Filtering before the upload stays.
- **Affects:** `docs/specs/2026-12-24-shared-hub.md`.

## 2026-12-23 · How the hub's server is set up (unattended decision, awaiting the user's approval)
- **Decision:** points the spec left open:
  1. **The hub reaches the server as an archive** made by `deploy/pack.sh`, not with `git clone`: the page is built on the user's computer, and the server needs neither Node nor access to the repository.
  2. **Caddy comes from its own package source**, not Ubuntu's, and updates itself with the system.
  3. **The server restarts itself at 04:30** when a security update needs it.
  4. **Backups are whole folders with hard links and are not encrypted.** Replaced on 2026-12-26, see above. The key on the server can still delete them.
  5. **Restoring keeps the replaced data** next to the new, until the user deletes it.
  6. **No photo is taken below 2 GB of free disk** (the hub's own default is 256 MB), because the system shares the disk.
  7. **Ubuntu 24.04 or newer only.**
- **Why:** few steps, nothing to look after, and every step can be repeated or undone.
- **Undo:** 1 is `deploy/pack.sh`; 2, 3 and 7 are in `deploy/setup.sh`; 4 is `deploy/backup.sh`; 5 is `kept` in `deploy/restore.sh`; 6 is `HUB_MIN_FREE_MB` in `/etc/mnemosyne-hub/hub.env`.
- **Affects:** `deploy/`, `hub/backup.py`, `docs/hub-server.md`.

## 2026-12-23 · How the app publishes and accepts (unattended decision, awaiting the user's approval)
- **Decision:** points the spec left open:
  1. **The hub's address and key belong to a project**, not to the whole app, and a new address asks for its key again.
  2. **The review builds the real package**, and publishing refuses anything that differs from it by a byte. On a large branch the first review therefore takes as long as preparing every photo.
  3. **Words become notes or documents:** about a person a note, about a photo a text document with the photo, a recording a document. A photo's date and people are not changed by a correction; it is kept as text.
  4. **An answer to "Who is this?" names that one face**, not the whole unnamed group it is in.
  5. **A rejected contribution stays in the project folder**, so it can be put back. Nothing deletes it yet.
  6. **Accepted photos wait for a face scan** that the user starts.
  7. **The app contacts the hub when it opens and every ten minutes**, once a hub is set up. It only collects; it never publishes by itself.
  8. **The header is wider and its tabs closer together**, because the new button pushed the last buttons off a 1366 px screen in Hungarian.
- **Why:** each point errs towards what can be undone, and towards sending nothing the user has not seen.
- **Undo:** 1 is `_stored()` in `backend/hub_client.py`; 2 is `NotAsReviewed` in `backend/hub_package.py`; 3 and 4 are in `hub_accept` and its helpers in `backend/main.py`; 5 is `hub_reject` there; 6 is `/api/hub/inbox/scan`; 7 is `HubButton` in `HubTab.tsx`; 8 is the header in `App.tsx`.
- **Affects:** `backend/hub_*.py`, `backend/main.py`, `HubTab.tsx`, `HubInbox.tsx`.

## 2026-12-23 · How contributions are sent and kept (unattended decision, awaiting the user's approval)
- **Decision:** points the spec left open:
  1. **Quotas count originals waiting on the hub**: 20 GB per event link, 5 GB per member link, 5000 undecided contributions per link. Collecting makes room. Below 256 MB of free disk no file is taken.
  2. **At most 120 million pixels**, so a 108 megapixel phone works and a 200 megapixel mode does not. The hub never decodes a photo.
  3. **The app must name the SHA-256 it saved** before the hub deletes an original. A decision alone deletes nothing, not even a rejection.
  4. **A correction may also be about a photo** (who is in it, its date), because the photo page offers "Something is wrong here" too. The spec knew only persons.
  5. **A story that is both written and told arrives as two contributions.**
  6. **Sending starts as soon as photos are chosen**, one after the other, and goes on by itself when the connection returns.
  7. **"Who is this?" remembers the answered faces on the phone only**, so two relatives may name the same face.
- **Why:** a gathering shares one link and a weak network; nothing may be lost or stored twice, and nobody may learn what others sent.
- **Undo:** 1 is in `hub/settings.py` (or the environment) and `MAX_WAITING`; 2 is `MAX_PIXELS`, 3 `confirm_saved()` and 4 `PHOTO_FIELDS`, all in `hub/submissions.py`; 5 is `StoryForm` in `Contribute.tsx`; 6 is `SendPhotos.tsx`; 7 is `Who.tsx`.
- **Affects:** `hub/`, `frontend/src/hub/`, task 07.

## 2026-12-23 · How the page for relatives looks and behaves (unattended decision, awaiting the user's approval)
- **Decision:** points the spec left open:
  1. **A light page with the brand violet**, not the desktop app's dark look. The link pages of task 03 changed from green to match.
  2. **The page is built into `hub/dist/`**, a build of its own, so that copying `hub/` copies the page.
  3. **Placeholders are not in the list of people.** A row of "?" says nothing; they are reached from their relatives.
  4. **The language follows the phone**, and the name order follows the language: family name first in Hungarian, last in English.
  5. **The app is called "Családi album" on a home screen**, in every branch and language, because the manifest is readable without a session.
  6. **The CSP allows a manifest from the hub itself** (`manifest-src 'self'`).
- **Why:** older relatives read dark text on a light page more easily, and the manifest must not name a family.
- **Undo:** 1 is `@theme` in `frontend/src/hub/hub.css` and `hub/static/hub.css`; 2 is `hubPage` in `frontend/vite.config.ts` and `PAGE_DIR` in `hub/settings.py`; 3 is `People` in `frontend/src/hub/App.tsx`; 4 is `main.tsx` and `LanguageButton` there; 5 is `frontend/hub-public/manifest.webmanifest`; 6 is `SECURITY_HEADERS` in `hub/app.py`.
- **Affects:** `frontend/src/hub/`, `hub/`, `DESIGN.md`.

## 2026-12-23 · What the hub package holds, and how versions change (unattended decision, awaiting the user's approval)
- **Decision:** points the spec left open:
  1. **`hub/package_format.py` is shared by both programs.** The app imports this one standard-library module; the hub still never imports the app.
  2. **Rolling back deletes the newer version.** Whoever goes back may have seen something in it that should not be there. It can be published again from the app.
  3. **Picture documents are re-encoded** at full size as JPEG, to lose the location. PDFs, recordings and other files travel unchanged, with the metadata inside them.
  4. **A photo or file that cannot be read is left out** and reported; it does not stop the publication. The same goes for a TIFF with several pages.
  5. **Dismissed faces do not travel**, and neither do web addresses of sources that do not look like one.
  6. **The branch takes its title from the package.**
  7. **A relative's browser keeps pictures for an hour**, even if the link is revoked meanwhile.
- **Why:** one definition cannot drift apart; the rest errs towards holding back, or keeps one bad file from blocking everything.
- **Undo:** 2 is `roll_back()` and 6 the `UPDATE` in `install()`, both in `hub/packages.py`; 3 to 5 are in `backend/hub_package.py`; 7 is `send_file()` in `hub/app.py`.
- **Affects:** `hub/`, `backend/hub_package.py`.

## 2026-12-23 · How people get into the hub (unattended decision, awaiting the user's approval)
- **Decision:** points the spec left open:
  1. **`hub.admin revoke` closes the whole branch**: key, links and open sessions. There is no command yet that replaces only the key.
  2. **Member and event sessions use two cookies**, so a relative who scans the event's QR code stays signed in. A second member link adds its branch to the session.
  3. **A member session lasts 180 days**, an event session until its link expires, and an event link at most 90 days.
  4. **20 unknown tokens in 5 minutes make an address wait**, even with a good link; open sessions go on. A revoked or expired link does not count as a guess, because a whole gathering may share one address.
  5. **`Origin: null` is accepted only when the browser marks the request same-origin** (`Sec-Fetch-Site`). Browsers send it with every form under `Referrer-Policy: no-referrer`.
  6. **The access log drops query strings as well**, because a search holds a relative's name.
- **Why:** with only the key revoked, nobody could revoke the links it had made. The rest keeps older relatives from being locked out without weakening a check.
- **Undo:** 1 is `revoke()` in `hub/admin.py`; 2 is `cookie_name()` and 5 `Gate._same_origin()` in `hub/app.py`; 3 and 4 are constants at the top of `hub/access.py` and `hub/app.py`; 6 is `redact_path()`.
- **Affects:** `hub/`.

## 2026-12-23 · Keeping something at home is saved to the profile at once (unattended decision, awaiting the user's approval)
- **Decision:** a click on "Keep at home" in the review saves an exclusion in the share profile immediately, with an "Undo" beside it. Single notes got a record rule (`notes`, exclusions only) so that they can be held back like the rest. The warning about a tree that falls apart appears only when nothing else in the archive joins the parts.
- **Why:** an unsaved choice would be lost with the window, and the item would go out next time.
- **Undo:** save only on the action button: move the `api.share.update` call out of `save()` in `ShareReview.tsx`.
- **Affects:** `ShareReview.tsx`, `shareRules.ts`, `RECORD_RULES` in `share_filter.py`, `tree_splits()` in `share_contents.py`.

## 2026-12-23 · What "private" covers beyond the marked row (unattended decision, awaiting the user's approval)
- **Decision:** `backend/privacy.py` decides it once for the exports, the preview and the assistant. Four points the spec left open:
  1. **Duplicates of a held-back photo stay home too** (`duplicate_of`, or the same content hash), even when they are not marked. They are the same picture. A near-duplicate that is wrongly matched is held back as well.
  2. **A source made from a private document or event stays home**, and so does one that only private rows cite. A public fact that cites such a source loses the citation.
  3. **A private person's faces are deleted from an archive**, not turned into unknown faces.
  4. **A group of private people that touches fewer than two travelling people is dropped**, although each of them may have two neighbours. Otherwise a wholly private family would travel as a ring of "?".
- **Open question:** the neighbour rule of the spec is kept as written, so a private child whose *two* parents both travel has two neighbours and appears as "?", although nobody is connected through them. An exclusion in the profile removes them.
- **Why:** each point errs towards holding back, and what was sent cannot be called back.
- **Undo:** 1 and 2 are one block each in `held_back()`, 3 is one line in `strip_private`, 4 is the second loop of `placeholder_ids()`.
- **Affects:** `backend/privacy.py`, `backend/export_utils.py`, `backend/ai/private_view.py`.

## 2026-12-23 · A separate hub shows a filtered part; the local tree stays the master
- **Decision:** relatives use a small separate server program (`hub/`) that receives only a filtered package. The full tree stays on the user's machine. Contributions wait in a local inbox until the user accepts them, and a branch published by somebody else can be pulled with a three-way comparison. Invited relatives see living people in full, except what is private; a person can be private too.
- **Why:** relatives will not install an app or merge archives. The existing API has no login, one active project for the whole process and endpoints that list folders, so it must not be reachable from the internet.
- **Rejected:** hosting the existing app, two-way live sync, moving to Gramps Web (no visibility per branch).
- **Affects:** `docs/specs/2026-12-23-family-hub.md`.

## 2026-12-13 · Every change through a pull request; the user merges
- **Decision:** work happens on a branch from up-to-date `origin/main`, pushed and opened as a PR. The user tests it and merges; nothing is committed or pushed to `main` directly. `build.yml` builds every PR for all three platforms and keeps the bundles as artifacts on the run; only `main` publishes a release.
- **Why:** a merge to `main` is a release for every platform, and the user wants to test before that happens.
- **Affects:** `CLAUDE.md` → *Commits*, `.github/workflows/build.yml`. A branch can also be built and installed locally for testing (see `STATE.md`).

## 2026-12-12 · Two parallel setups merged; the released one kept
- **Decision:** `origin/main` had its own setup, Linux build and Linux self-update (2026-11-06), made in a session whose commits never reached this clone. The merge kept that infrastructure as released: `.github/workflows/build.yml`, `build_linux.sh`, `updater.py`, `mnemosyne.spec`, `scripts/check.sh`, `scripts/dev.sh`, the hooks, `.claude/guard.json`, `.claude/settings.json` and `.claude/rules/`. The features built here (library roots, missing images, import references, the duplicate fix) sit on top.
- **Why:** it had already run in CI and shipped, and installed apps already run its updater script; a second implementation would only have to be kept in step.
- **Affects:** `CLAUDE.md` now starts a task with `git fetch` and a comparison with `origin/main`.

## 2026-11-06 · Traps live in `.claude/rules/<area>.md`
- **Decision:** the *Traps* list moved out of `CLAUDE.md` into path-scoped rule files, loaded only when a matching file is touched. `CLAUDE.md` keeps the traps that apply everywhere. (A same-period alternative, one `docs/traps.md`, was dropped in the merge above.)
- **Why:** `CLAUDE.md` is loaded every session, and most traps concern one area only.
- **Affects:** `CLAUDE.md`, `.claude/rules/*.md`. A new trap goes into the rule file whose `paths:` covers the code; check the `paths:` still match.

## 2026-11-06 · The check compiles Python, never imports it
- **Decision:** `scripts/check.sh` = frontend `npm run build` (the type check) + `python -m compileall` over the Python sources.
- **Why:** importing the app package activates and migrates the real active project; `compileall` does not import.
- **Affects:** `scripts/check.sh`, `.githooks/pre-commit`.

## 2026-11-06 · Guard rules instead of prose for data safety
- **Decision:** `.claude/guard.json` blocks starting the app code without a scratch `MNEMOSYNE_APP_DIR` (or `scripts/dev.sh`), asks before touching the project folders or the app config, and asks before `git push` (a push is a release).
- **Why:** these were rules in `CLAUDE.md`; text is advisory, a hook is not.
- **Cost:** the guard reads the whole command text, so a shell heredoc that merely *mentions* a guarded path or command triggers it too. Write documents with the file tools.
- **Affects:** `.claude/guard.json` (enforced by the agentic-code plugin's hook).

## 2026-12-12 · Line endings normalised by `.gitattributes`
- **Decision:** `* text=auto`; `.bat` CRLF, `.sh` and hooks LF.
- **Why:** a Windows-edited checkout showed 60 files as fully rewritten with no real change, which hides real work in `git status`.
- **Affects:** `.gitattributes`.
