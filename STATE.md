# State

Updated: 2026-12-30. Keep this to one page: `/agentic-code:save-work` rewrites it, `/agentic-code:resume-work` reads it first. Start every session with `git fetch` and compare `main` with `origin/main`.

## What this is
Mnemosyne: a local-first family photo and genealogy desktop app (FastAPI + SQLite, React/TS), with a hub for relatives. Every change goes through a PR that the user tests and merges; a merge to `main` is a release for Windows, macOS and Linux.

## Now
- **`main` holds everything up to PR #2** (2026-12-29). Open: `feat/tree-and-hub`, one PR with everything below. Schema v28, hub schema 17.
- **The repository began anew on 2026-12-29** with the whole history of `main`. PRs #11 to #20 in these notes and the decisions belong to the one before, `mnemosyne-old` (private). Never push a clone or a branch from before; clone again.
- **Releases:** the latest is build 104, for Windows and Linux; its Mac file waited for a runner when this was written (run 52494919135). If the run failed: `gh run rerun <id> --failed` adds the file. Build 2 is the same app and has a Mac file. Never use build 62 of the old repository, its scan erases dates.
- **The hub's server** runs #20, whose program is that of `main`. The address and the way in are in the agent's memory: the repository is public. Seven checked copies from before the updates are in `/var/lib/mnemosyne-hub/before-2026-12-2*`; delete them when all is well.
- **Boxes of faces on the hub** were mended (#17); the two trees from before are in `staging/faces-before-2026-12-29` on the server, delete when all is well.
- **No backup of the hub, by the user's decision** (2026-12-26). Keys of the trial: `~/mnemosyne-backup-key`.
- **The user's install** is `/opt/mnemosyne`, still build 73, with their real project. Leave the data alone.
- **Not explained:** a photo once stayed *Not scanned yet* after a scan; no trial on a copy repeated it. A scan now shows its error, so ask what the page says.
- **Never tried:** Windows and macOS by hand, an iPhone.

## The open pull request
From a relative's feedback, made by an unattended run on 2026-12-29 (five and a half hours, 13 tasks, no usage limit) and mended after two reviews. Its notes are in `~/.cache/mnemosyne-night/unattended/notes/`; that branch is never pushed.
- The tree at a computer: a stepper for side branches, the whole tree, nobody private on the PNG. The hub: *Who are you* also for editors, a simpler menu, one's own password, every occupation on a phone. Photo folders: *Remove all missing* takes only what the page shows, and never the photos of a drive that is not mounted.
- **After the merge** update the hub's server the same day: the new app names a menu an older hub does not have.

## Waiting on the user
- Look at the whole names on a real phone; they were only tried in a browser of that size.
- Update the install here from its update icon (73 should be offered 104, not tried yet), then the other computers. No export and import: an export leaves out what is private. Below 66 no scan of newly pulled photos.
- Send the invitations with `dist/utmutato/` (made by `node scripts/browser/relatives_guide_page.mjs`). Everybody is an editor, with one shared link: *Members*, *New code*, *Edit*. First to one or two, one of them with an iPhone; link each to their person on *Members*; withdraw the code when everybody is in. The three editor-link choices under *Mine* in `docs/decisions.md` (2026-12-29) wait for approval.
- Keep the disk's header and the keys in VeraCrypt; set the living in the share profile to *Everything*; send a photo from an iPhone and from their own phone.
- **To decide:**
  - how long originals of refused and undecided photos stay on the hub; they hold the place the phone wrote into them;
  - whether plain downloads and the PNG of the kinship window leave private records out, and whether "Everybody" may leave out photos nobody is linked to;
  - the entries "awaiting the user's approval" in `docs/decisions.md`, above all that a new family code lets people in at once;
  - whether a photo sent in better quality may replace the one that is there;
  - the questions in `docs/specs/2026-12-25-several-hubs.md`; until then connect a project to one hub only;
  - whether a viewer with a password can be made an editor directly (with the editor link they can, under another name).

## Next step
1. Look at the first run of the *Tests* workflow on a pull request (`.github/workflows/tests.yml`, never tried).
2. Proposed: a looser threshold for matching faces to known people (`eps * 0.7` in `clusterer.py`); test it with strangers' faces first.
3. *Export* under the filters *Private* and *Missing* of the photos fails with 404; decide first whether private photos may leave that way.
4. The other tabs of the app follow in the new styles.

## Known gaps, all low
- The packaged app takes another port at every start, so what the browser keeps (names of tree groups, language, look) is probably forgotten then; read, not tried. An app busy for over 2 seconds counts as stopped and a second one starts (`_running_instance_port`, read but not tried).
- Two people who save the occupations of the same person on the hub in the same moment: the later one wins (`save()` in `frontend/src/hub/Edit.tsx`). The server could refuse a list that began from an older one.
- On a phone the order of occupations cannot be changed; `mnemosyne.spec` lists unused hidden imports.

## Working here
- Python: `~/.venvs/mnemosyne/bin/python`; `dev.sh` looks for a `.venv` that is not there. A local package: `-m PyInstaller mnemosyne.spec --noconfirm --distpath <scratch>/dist --workpath <scratch>/work`, never while a commit's check rebuilds `frontend/dist`.
- Pictures of the README: `scripts/browser/readme_shots.mjs`. All tests in ten minutes: `python3 scripts/run_tests.py --all`.
- Update the server: `hub.backup snapshot` to the encrypted disk, `deploy/pack.sh`, then `deploy/update.sh` from the unpacked folder.
- Never push `feat/hub-second-trial` and `unattended/*`. Keep `~/.cache/mnemosyne-review` and `~/.cache/mnemosyne-next` (reports of the runs). Other clones there, `~/coauthor-cleanup` and the local branches from before 2026-12-29 can go when the user agrees.

## Friction
- A fix was released after a trial that checked only what it was meant to change; it erased dates beside it. Compare the whole row before and after a trial on a copy.
- A commit in `hub/` or `backend/` still runs most tests, 6 to 10 minutes; one of pages or notes takes about 20 seconds.
- Browser scripts with their own time limit fail when three run at once; run two, and none beside `run_tests.py --all`, whose tests with a time limit then fail.
