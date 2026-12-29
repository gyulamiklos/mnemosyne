# State

Updated: 2026-12-29. Keep this to one page: `/agentic-code:save-work` rewrites it, `/agentic-code:resume-work` reads it first. Start every session with `git fetch` and compare `main` with `origin/main`.

## What this is
Mnemosyne: a local-first family photo and genealogy desktop app (FastAPI + SQLite, React/TS), with a hub for relatives. Every change goes through a PR that the user tests and merges; a merge to `main` is a release for Windows, macOS and Linux.

## Now
- **Everything up to PR #20 is on `main`** (2026-12-29), no PR is open. Schema v28, hub schema 17.
- **The repository began anew on 2026-12-29** with the whole history of `main`; build numbers start from 1 again. PR numbers up to #20 in these notes belong to the one before, `mnemosyne-old` (private). Clones and branches from before are not to be pushed; clone again.
- **Releases:** build 77 of the old repository is all of `main` up to #20, and the first build of the new one is the same code. If GitHub gives no macOS runner within 15 minutes nothing is published for anybody: `gh run rerun <id> --failed`. Never use build 62, its scan erases dates.
- **The hub's server** runs #20 since 2026-12-29, as on `main`. The address and the way in are in the agent's memory: the repository is public. Seven checked copies from before the updates are in `/var/lib/mnemosyne-hub/before-2026-12-2*`; delete them when all is well.
- **Boxes of faces on the hub** were mended (#17); the two trees from before are in `staging/faces-before-2026-12-29` on the server, delete when all is well.
- **No backup of the hub, by the user's decision** (2026-12-26). Keys of the trial: `~/mnemosyne-backup-key`.
- **The user's install** is `/opt/mnemosyne`, build 73 on 2026-12-29, with their real project. Leave the data alone.
- **Not explained:** a photo once stayed *Not scanned yet* after a scan; no trial on a copy repeated it. A scan now shows its error, so ask what the page says.
- **Never tried:** Windows and macOS by hand, an iPhone.

## Waiting on the user
- Look at the whole names on a real phone; they were only tried in a browser of that size.
- Install the first release of the new repository here and on the other computers. An installed build 73 or 77 is offered it only if it is of a later day. Below 66 no scan of newly pulled photos.
- Send the invitations with `dist/utmutato/` (made by `node scripts/browser/relatives_guide_page.mjs`). Everybody is an editor, with one shared link: *Members*, *New code*, *Edit*. First to one or two, one of them with an iPhone; link each to their person on *Members*; withdraw the code when everybody is in. The three editor-link choices under *Mine* in `docs/decisions.md` (2026-12-29) wait for approval.
- Keep the disk's header and the keys in VeraCrypt; set the living in the share profile to *Everything*; send a photo from an iPhone and from their own phone.
- **To decide:**
  - how long originals of refused and undecided photos stay on the hub; they hold the place the phone wrote into them;
  - whether plain downloads and the PNG of the tree leave private records out, and whether "Everybody" may leave out photos nobody is linked to;
  - the entries "awaiting the user's approval" in `docs/decisions.md`, above all that a new family code lets people in at once;
  - whether a photo sent in better quality may replace the one that is there (proposed, not asked for);
  - the questions in `docs/specs/2026-12-25-several-hubs.md`; until then connect a project to one hub only;
  - whether a viewer with a password can be made an editor directly (with the editor link they can, under another name); a button to change one's own password (missing);
  - the outdated lines in `CLAUDE.md` and `.claude/rules/` ("no test suite", schema v21, old sharing and event files).

## Next step
1. **The front page** (`docs/front-page`): a short `README.md` with pictures, `docs/user-guide.md`, `docs/development.md`, the browser scripts in `scripts/browser/`. It waits for the user to look at it and merge.
2. **Split the tests, in a PR of its own** (the user's request, 2026-12-28: no more developing with checks this slow).
   - **Aim:** a commit runs the build and only the tests that belong to the changed files; the whole set runs on GitHub for every PR, on several machines side by side. Today `build.yml` runs no test, so the whole set must be there before the hook runs less.
   - **Measured:** 916 tests, over 10 minutes on five threads. They start a real hub; each edit in a draft costs it about 0.2 s of real work. Slowest: `test_hub_attack` 332 s, `test_hub_drafts` 250 s, `test_hub_family` 222 s, `test_deploy.Backup` and `.Update` 140 s each.
   - **No help:** scratch folders in memory together with splitting by class. When splitting by class, leave out the base classes without tests; they count as failures.
3. Proposed: a looser threshold for matching faces to known people (`eps * 0.7` in `clusterer.py`); test it with strangers' faces first.
4. Click through the library-roots UI: the banner and Locate, the Missing filter, Recheck and Remove.
5. The other tabs of the app follow in the new styles.

## Known gaps, all low
- Names of tree groups are kept in the browser by id for all projects together (`mnemosyne_group_names`). An app busy for over 2 seconds counts as stopped and a second one starts (`_running_instance_port`, read but not tried).
- A phone edits only the first occupation on the hub; `PhotoPicker.tsx` has no caller; `mnemosyne.spec` lists unused hidden imports.
- `scripts/browser/hub.mjs` (empty hub) and `scripts/browser/hub_take_home.mjs` stop at an old text; `scripts/browser/hub_desk.mjs` fails now and then.

## Working here
- Python: `~/.venvs/mnemosyne/bin/python`; `dev.sh` looks for a `.venv` that is not there. A local package: `-m PyInstaller mnemosyne.spec --noconfirm --distpath <scratch>/dist --workpath <scratch>/work`, never while a commit's check rebuilds `frontend/dist`.
- All tests in ten to fifteen minutes: `TEST="bash ~/.cache/mnemosyne-dev/tests-side-by-side.sh" git commit …`.
- Update the server: `hub.backup snapshot` to the encrypted disk, `deploy/pack.sh`, then `deploy/update.sh` from the unpacked folder.
- Never push `feat/hub-second-trial` and `unattended/*`. Keep `~/.cache/mnemosyne-review` and `~/.cache/mnemosyne-next` (reports of the runs). Other clones there, `~/coauthor-cleanup` and merged branches can go when the user agrees.

## Friction
- A fix was released after a trial that checked only what it was meant to change; it erased dates beside it. Compare the whole row before and after a trial on a copy.
- The macOS runner is often missing: on 2026-12-28 and 29 three of four merges published nothing. Proposed, for the user to decide: publish Windows and Linux without waiting for macOS and add the Mac bundle when it is ready, with `concurrency` in `build.yml` so that an older build never becomes the latest.
- Every commit waits over 10 minutes for the tests. Next step 2 ends it.
- Browser scripts with their own time limit fail when three run at once; run two.
