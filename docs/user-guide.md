# User guide

Everything the app does, step by step. For a first look see the [README](../README.md).

## What is Mnemosyne?

Mnemosyne (pronounced *"m·neh-MO-zin"* — the *m* is lightly voiced, the stress falls on the second syllable) is a desktop application for families who want to keep their photos and genealogy in one place — privately, on their own computer.

You point it at a folder of photos, and it automatically finds and groups faces. You then name the people it found, connect them to your family tree, attach documents (birth certificates, letters, old photos), write notes, and build a complete family history.

**Out of the box, nothing is uploaded anywhere.** Your photos, names, dates and notes stay on your computer, and the app works entirely offline. The face recognition runs locally — nothing is sent away to identify anyone.

Four features can reach the internet, and all four are yours to control:

| Feature | What leaves your computer | Default |
|---|---|---|
| **Update check** | A request to GitHub asking whether a newer version exists. No data about you or your family. | On — switch it off in Settings |
| **Family hub** | The people, photos, documents, events and notes you reviewed and published, to a small server of your own. | **Off** — it needs the address and key of your hub, and sends nothing you have not reviewed |
| **AI assistant** | Your question, plus the family data needed to answer it, goes to the AI provider you choose (Anthropic, OpenAI or Google). | **Off** — it does nothing until you add your own API key |
| **Web research** | The names, places and years in a query go to a search provider (Tavily) — separate from the AI provider above — when the assistant looks for corroborating historical records online. | **Off** — needs its own API key, on top of the assistant's |

The family hub, the assistant and web research are the only features that send your family data anywhere, and each has its own destination. All are opt-in. Anything you marked **private** never goes to the hub, and stays hidden from the assistant unless you explicitly allow it. The keys are stored on your own computer and never leave it except to the service they're for.

---

## System requirements

| | |
|---|---|
| **Windows** | Windows 10 or newer (64-bit) |
| **macOS** | macOS 11 Big Sur or newer |
| **Linux** | 64-bit, glibc 2.35 or newer (Ubuntu 22.04, Debian 12, Fedora 36 and later) |

No Python, no Node.js, no technical setup needed — just download and run.

---

## Installation

1. Go to the [**Releases**](https://github.com/gyulamiklos/mnemosyne/releases/latest) page on GitHub
2. Download the file for your computer:
   - **Windows** → `Mnemosyne-windows.zip`
   - **Mac** → `Mnemosyne-mac.zip`
   - **Linux** → `Mnemosyne-linux.tar.gz`
3. Unzip the downloaded file (Linux: `tar -xzf Mnemosyne-linux.tar.gz`)
4. **Windows**: open the unzipped folder and double-click `Mnemosyne.exe`
   **Mac**: open the unzipped folder, double-click `Mnemosyne.app`
   **Linux**: run `./Mnemosyne/Mnemosyne` from a terminal. Put the folder somewhere you can write to (your home folder) — your projects are stored inside it. Later versions install themselves from the update icon, like on Windows and Mac

> **Mac note:** The app is not signed, so macOS blocks it the first time. Double-click it once and close the message, then open **System Settings → Privacy & Security**, scroll down to the line about Mnemosyne and click **Open Anyway**. You only need to do this once. (Control-click → Open works only on macOS 14 Sonoma and older.)

Mnemosyne opens in a window of its own, for which it uses Chrome, Edge, Chromium, Brave or Vivaldi: the one that is your usual browser, or one that is installed. **Settings → Open the app in** lists those found on your computer, and a tab in your browser; a change applies from the next start. **Closing the window quits the app.** If a scan, a document reading or an update is still running, it finishes in the background first; start Mnemosyne again meanwhile and you are back in the running app. The **power button** at the right end of the header quits at once.

Without one of these browsers (Firefox and Safari have no such window) it opens as a tab in your usual browser. Closing a tab does not stop the app, so quit with the power button. The environment variable `MNEMOSYNE_BROWSER=tab` always opens a tab, whatever the setting says.

---

## Getting started

When you open Mnemosyne for the first time, you'll see a mostly empty screen. Here's how to get going:

### Step 1 — Choose a folder to scan

1. Click the **Scan** tab at the top
2. Click **Choose folder** and select the folder where your photos are stored
3. Click **Start scan**

On the very first scan, the app downloads a face-recognition model (~300 MB). This is a one-time download — it won't happen again.

Scanning can take a while for large photo libraries. You can close and reopen the app at any time; it will continue from where it left off.

> **Tip:** Try to avoid duplicate or near-identical photos in your scan folder (e.g. burst shots, edited copies saved alongside originals). The face recognition engine treats each photo independently, so duplicates can create extra noise in the unclassified faces view and make grouping less accurate.

### Step 2 — Name the people

1. Click **Run clustering** (after scanning finishes) to group similar faces together
2. Go to the **Clusters** tab
3. You'll see groups of face thumbnails — each group represents one person
4. Click a group and type the person's name

### Step 3 — Build your family tree

1. Click the **Genealogy** tab
2. Click **Add person** to create a family member
3. Use the person panel on the right to fill in names, birth and death dates, and relationships (parents, children, spouses)
4. To connect a person to their face cluster from the photo library, use the **Link cluster** button in their profile

From here you can also attach documents, write notes with citations, and find the relationship path between any two people.

---

## What you can do

### Photos
- Browse and search all your scanned photos
- See which people appear in each photo
- Filter photos by person — useful for "show me all photos with Grandma"
- See which photos the app has **not scanned yet** for faces, and scan them with one button
- **Give an old photo its date** with the pencil beside it, or many at once by ticking them: a day, a month, a year or a decade (*1950s*). It counts instead of the date in the file, which for a scanned print is the day of scanning

### Family tree
- An interactive tree you can zoom and pan
- Click any person to see their full profile
- Choose how many generations of **Ancestors** and **Descendants** are shown, and with **Side branches** how distant the relatives beside them may be: brothers and sisters, then aunts, uncles and cousins, and further
- **Whole tree** shows every blood relative of the person in the middle at once, with their husbands and wives; **Close family only** goes back
- Export the tree as a PNG image (screen or print quality)
- A Statistics view shows names, places, decades and how complete your data is — click any bar, percentage or "longest lived" entry to jump straight to the matching people, so a gap like "20% have no birth year" becomes a list you can work through

### People profiles
- Full name, birth/death/christening/burial details
- Age is calculated automatically
- Parents, children, siblings, and spouses are listed with links
- Next to a spouse: the marriage year and place, the divorce year and place, and the sources they come from — recorded once and shown on both people's profiles
- When you add a child, you can say which spouse the child is also from — or that they are not from a spouse at all. The child then appears on both parents' profiles, so you never have to add the same child twice. If someone has children from more than one marriage, the list shows them grouped by the other parent
- Attach documents (PDFs, images, audio) directly to a person
- Write notes in plain text — they support **bold**, *italic*, headings, and lists
- Add footnote citations to your notes and link them to sources

### Documents
- Attach birth certificates, passports, letters, land records, wills, and more
- Documents can be linked to multiple people at once — or to nobody, if you don't want to decide yet
- Preview images and PDFs right in the app; lists show a small picture of each, also of the first page of a PDF
- Select multiple documents and download them as a ZIP

When you click **New**, Mnemosyne asks whether you want to upload a file you already have, or write a document right there.

**Writing a document in the app** is meant for the things that were never on paper — a family chronicle, a transcription of an old letter, notes from an afternoon of research:

- Write in **Markdown**: headings, **bold**, *italic*, lists, quotes. A Preview tab shows how it will look
- Type **@** to mention a person — the name becomes a link straight to their profile, and that person is added to the document's linked people on the right. Remove one with the picker if you didn't want it; deleting the mention from the text leaves the link alone
- Use **Cite** to add a `[1]`-style reference to another document, an existing source, or any free text you type ("Grandma's account, 1998"). References are listed at the bottom of the document
- **Attach photos** from your library to illustrate the text

**Linking people is optional.** Nothing stops you from saving a document with nobody attached — start writing, and let the links build up as you mention people. A document that belongs to no one still shows up in the list, in search and in a full backup; it is left out only where it has nowhere to go: a GEDCOM file, and an export narrowed to a particular family group.

Text documents behave like any other document everywhere else: they can be linked to several people, filtered, searched, downloaded, and they travel with every export.

### Reading scanned records (optional)

Old parish registers are hard going: the hand is unfamiliar, the language is often Latin or German, and a folder from an archive can hold hundreds of pages of which only a few concern your family. **Read scans**, on the Documents tab, is for exactly that pile.

- Point it at a folder. The files **stay where they are** — nothing is copied into your project yet
- Every page is read: you get the text **as written**, and the details pulled out of it — what kind of entry it is, its date, and everyone named in it with their role (child, father, mother, godparents, witnesses)
- When the last page is done, the whole batch is reported on in one go: which entries match people already in your tree, which are worth a look, what the folder covers as a whole, and which pages failed to read
- Pages are marked so you can jump straight to the ones that matter, and only those get imported into Documents as real documents
- **The reading is a reading, not a certified copy.** A word that could not be made out is marked `[?]`, and one the model is unsure of is marked `word[?]`. You can correct any transcript by hand, and your correction is kept — nothing overwrites it
- Once a page is imported, the assistant can read its transcript like any other document, and it turns up in search

This is **off until you switch it on**, in the assistant's settings. It sends the scans themselves to the AI provider you chose, which is more than the assistant sends when you just ask it a question — so it is a separate decision, with its own monthly limit on how many pages may be read.

### Events
- Record family events: births, marriages, military service, emigration, and more
- Associate multiple people with each event
- See events on a chronological timeline
- Write the description in the same rich editor documents use: formatting, `@` to name a person, and numbered source references. Typing `@` and picking someone also adds them to the event, and their name becomes a link to their page — in the title too

### Connections
- See who appears in photos together most often
- An interactive graph of who appears with whom. It is arranged to be read, not just displayed:
  - People who **hold the network together** — the ones who link otherwise separate circles — are drawn into the middle and ringed in amber. This is not simply "who is in the most photos": someone who appears rarely but is the only link between two families still lands in the centre, which is exactly the person worth noticing
  - **Separate groups are drawn apart**, each in its own frame with its own middle, instead of being pushed into one pile
  - Thicker, brighter lines mean a stronger connection. Hover a person to isolate their links, drag anyone to rearrange, and **Reset view** puts the computed arrangement back
- A ranked list view, if you would rather read the numbers than the picture

### Privacy
Any item can be marked **private**. Private items are **never exported** — not in ZIP archives, not in GEDCOM files — regardless of all other export settings. **What you save from a screen for yourself is different:** downloading photos or documents still contains private items, so look through them before you pass them on. The PNG of the tree leaves private people out; where one of them links two others, a question mark stands in their place. The AI assistant cannot see them either, unless you explicitly allow it in its settings.

| What | How to mark |
|---|---|
| Photos | Select one or more photos → **Make private** in the selection toolbar |
| People | Padlock button at the top of the person panel. A small padlock then marks them in the person list and on the tree card |
| Face clusters | Padlock icon on the cluster card |
| Relations (parent/child/sibling/spouse) | Padlock icon next to the person chip |
| Documents | Padlock icon in the document row (hover to reveal) |
| Notes | Padlock icon in the note card header |
| Events | Padlock icon on the event card or in the event detail view |

Private items show an **amber padlock** so they are always visible. Public items show a gray padlock on hover. Click either to toggle.

Only you can restore a private item to public — there is no "auto-export private" setting.

A private person who connects others in the tree is replaced by a **"?"** in what you send, so the family still hangs together. A "?" in an archive you received works the same way: it has no name and no profile to open.

**Sharing with a relative** starts with a profile: whose family tree it is, what happens to the living, what kinds of things go, and what stays at home. An event, a folder, a period, a place or every photo of somebody can stay, later ones too. Beside it you see at once what goes and what stays; you can search it, open one thing to read why, or tick several and bring them back. Everything is saved as you go.

**Doubtful photos wait for you**, and what waits does not go: somebody who is not in the profile is on it, only your closest family is, there are many unknown faces, its event is private, it is one of a burst, or a screenshot. *Decide* shows them in groups, and one key answers a whole group: ← these stay, → all go, ↓ one by one, space later, Z undo. What you answered is not asked again; *Answered* asks it again if you change your mind.

**You can also decide where you meet a thing.** A photo, a document, an event and a person each have *Who gets it?*, and so do many photos ticked at once: always, by the rules, or never, for each profile, or never in any.

It always ends in a review: every person, photo, document, event and note in the archive, each with **Keep at home** and **Undo**. Your choices are saved in the share profile. An event you keep at home keeps its photos and documents at home too, also a photo that belongs to another event as well. A photo you chose yourself still goes. At the top it warns about photos that also show somebody who is not in the archive, about their names left in texts, and about people without whom the tree falls into separate parts.

### Family hub (optional)
Relatives can look at a branch of your tree on their phones, without installing anything, and send back what they know. It needs a small server of your own (see [Family hub](development.md#family-hub)), or for trying it and for phones on your own Wi-Fi just your computer (`docs/hub-local.md`, in Hungarian); its address and key go into **Family hub**, the button with the two figures in the header.

- **Publish** — choose a share profile and look through exactly what goes to the hub. The first time it becomes the hub's family tree at once; later publications no longer change that tree and only reach relatives who take over your branch. Only what you reviewed is sent; if anything changes in the meantime, the app asks you to look again. It also shows what is new, gone or different since the last time. New profiles made here show living people in full, because the readers are the family; change that in the profile
- **Invitations** — one link for each relative, or one for all guests of a gathering, who can only send photos and stories. A link is shown once, with a QR code and a page to print in Hungarian and English. Revoking it stops it at once
- **Who they are in the tree** — a new member is asked to find themselves, or can do it later from the first page, and the tree then opens on them. The choice of an editor or administrator counts at once and only an administrator can change it, under *Members*; that of anybody else waits for an administrator. Whoever has an invitation for a person of the tree is not asked. *Settings → You in the tree* shows who one is, on a phone behind the portrait
- **Your password** — *Settings → Change password*, with the present one. The other devices have to sign in again, and an editor's desktop app needs a new connection code
- **Sending photos** needs only the link and a browser: *Send photos* is on the hub's first page
- **What relatives send** is reviewed on the page of the hub, under *Review*, and goes into the hub's tree there: names, stories, corrections, and photos with their day and their event. The photos of a gathering are one entry, whoever sent them; those that look alike stand beside each other. An administrator also makes the link for a gathering there, under *Members*, for an event of the tree and with a page to print
- **Your own tree into the shared one** — an editor or administrator of the hub gets a **connection code** on its page, under *Settings → Connect the desktop app*, and pastes it into their own app under **Family hub**. While the hub has no tree, its first page shows an administrator these steps and goes on by itself. **Send to the hub** then asks *Everybody* or *Only a part*, and shows exactly what would go. What they send waits on the hub until they have settled what is in question: somebody with a similar name, a date that differs, a person nobody is connected with, a date that cannot be, somebody who would be their own ancestor. Then it goes into their draft and to the review. Nothing on the hub is deleted by an upload, and sending again brings only what is new
- **Inbox** (in the app) — only for a branch that is not the hub's own tree. Photos, stories, recordings, names for faces, corrections and missing relatives wait here. Nothing changes in your tree until you accept it, and you can edit it first. If a corrected detail has changed on your side since the relative saw it, the app shows both before replacing yours. What you reject can be put back
- **Take over a branch** (in the app, under *Advanced*) — if a relative uses Mnemosyne too, they can publish their own branch and give you the **link of the branch**: a link for relatives made with *They may take it over into their own Mnemosyne* ticked. Paste it here, press **Look for changes**, and choose what to take over: people, relations, photos with the names on them, documents, events, notes and sources. The next time only what is new or different is offered. Where both of you changed the same detail, yours stays unless you choose theirs; what they removed is only listed. **Undo** puts everything back for 30 minutes. You need no hub of your own for this
- **Bring home** — with a key of your own (above), the same place compares your computer with the shared tree on the hub, in both directions. For each difference you take the hub's, keep yours, or send yours; photos and documents come along. What only the hub changed is ticked already; where both changed something, yours stays. Nothing is deleted here and nothing of yours is sent unless you choose it, and what you send waits on the hub until you settle and submit it there. What is private here is neither compared nor sent. If you made something private after it was sent, the page names it at the top, with a link to each on the hub, where you can delete it. **Undo** works for 30 minutes, and a copy of the project's database as it was before is kept in the project's folder under `hub-copies` (the last five). To go back to one, close the app, delete `photo_organizer.db-wal` and `photo_organizer.db-shm` in the project's folder and put the copy in the place of `photo_organizer.db`; files of documents that were deleted here lie beside the copy
- What you took over from somebody else is not in your own publications or shared archives unless you tick it in the review
- The number on the button is how many are waiting. The app looks for new ones when it opens and every ten minutes
- New photos have no faces yet: press **Find faces** in the inbox after accepting them

### Language and name order
- The interface is available in **English** and **Hungarian**
- Switch anytime from **Settings** (gear icon, top right) → **Language**
- The choice is saved locally and persists across sessions
- The built-in document type names are translated too. If you rename a type yourself in **Manage types**, your own wording is kept in both languages
- **Name order** (Settings → given name first, or family name first) applies everywhere a person's name is shown — the tree, profiles, mentions, and the document lists and pickers. Searching works with either order, so "Anna Minta" and "Minta Anna" both find the same person

### Telling people apart
Four relatives can easily share a name. Wherever you pick a person from a list — linking a document, mentioning someone with **@**, assigning a face cluster — each entry shows their years and, underneath, their closest family: **♥** spouse, **↑** parents, **↓** children.

### Search
- Press **Ctrl+K** (Windows) or **Cmd+K** (Mac) to search everything at once — names, documents, notes — from anywhere in the app

### Relationship finder
- Select any two people and find the shortest path between them in the family tree
- Shows the path as a small family tree: parents stand above their children, spouses and siblings side by side
- Spouses are joined by a **double line**, everybody else by a plain one
- Export it as a PNG image

### AI assistant (optional)

This is the feature that sends your family data off your computer, so it is off until you decide otherwise.

- **Off until you turn it on.** It needs an API key — from [Anthropic](https://console.anthropic.com), [OpenAI](https://platform.openai.com/api-keys) or [Google](https://aistudio.google.com/apikey) — stored on your own computer and never sent anywhere except to that provider. You can save several keys and switch between them
- **Switch it off any time** in Settings → *Enable assistant*. The button and the Ctrl+J shortcut disappear with it, and nothing is sent anywhere
- Click the sparkle button at the top (or press **Ctrl+J**) to open it beside whatever tab you are on — ask about your tree in plain language and the tree stays visible while it answers
- It can **only read** your data. It cannot create, edit or delete anything
- Every person and photo it mentions becomes a link — to the profile, or to the gallery filtered to exactly those pictures — so you can check any claim it makes
- You see each lookup it performs, and can expand any of them to read the raw result
- Anything you marked **private** stays hidden from it unless you explicitly allow it
- It knows who *you* are from the person the family tree opens on, so "my grandfather" means yours. Pin that person with the pin button on the genealogy tab
- Conversations are saved with the project and are **never included in any export**
- Choose how it writes above the message box: **Structured** for concise, scannable answers, or **Storyteller** for a family history told as flowing prose. The choice is remembered on this device and applies to your next message
- Type **@** to reference a person or **#** to reference a document while asking a question — the same pickers as elsewhere in the app. This tells the assistant exactly who or what you mean, which matters most for a given name that repeats in the family
- **Web research is a separate, second off-switch** in the same Settings screen. Turned on, the assistant can search the web and read pages — including PDFs — for historical records that might corroborate what your tree already says, and tells you plainly when something looks like a match rather than editing anything itself. It needs its own [Tavily](https://tavily.com) API key, has its own daily search limit you set, and is off by default because it sends the names, places and years in your question to that search provider, not only to the AI provider you already chose

---

## Updating

Mnemosyne can update itself automatically. Here's how:

1. When you open the app, it quietly checks if a new version is available (after about 5 seconds)
2. If an update is found, a small **colored dot** appears on the cloud icon in the top-right corner of the header
3. Click the cloud icon to open the update window
4. Click **Download update** and wait for it to finish (you can keep using the app while it downloads)
5. Click **Apply & Restart** — the app will close, update itself, and reopen

**Your family tree, photos, and settings are completely safe.** The update process copies your data to the new version before making any changes.

If you prefer to check for updates manually, go to **Settings** (gear icon, top right) → turn off **Auto-check on startup** → then click the cloud icon whenever you want to check.

---

## Your data

- **Your source photos are never modified.** Mnemosyne only reads them; it never moves, renames, or changes the original files.
- **By default, nothing leaves your computer.** The app works fully offline. Four features can reach the internet, all under your control:
  - the **update check** against GitHub (turn it off in Settings) — it sends no data about you;
  - the **family hub**, which is off until you enter its address and key. What you reviewed and published goes to that server, and nothing else;
  - the **AI assistant**, which is off until you add an API key. While it is on, your questions and the family data needed to answer them go to the provider you picked. Switch it off in Settings and the widget, the shortcut and the network traffic all go with it.
  - **web research**, a separate off switch in the assistant's own settings. While on, a query's names, places and years go to the search provider you configured — its own API key, its own daily limit, independent of the assistant's provider.
- All your data (family tree, notes, documents) is stored in a folder called `projects/` next to the app. You can back it up by simply copying that folder.
