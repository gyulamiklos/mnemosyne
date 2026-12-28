# State

Updated: 2026-12-28. Keep this to one page: `/agentic-code:save-work` rewrites it, `/agentic-code:resume-work` reads it first. Start every session with `git fetch` and compare `main` with `origin/main`.

## What this is
Mnemosyne: a local-first family photo and genealogy desktop app (FastAPI + SQLite, React/TS), with a hub for relatives. Every change goes through a PR that the user tests and merges; a merge to `main` is a release for Windows, macOS and Linux.

## Now
- **Everything is on `main`**, PR #14 the last (2026-12-28). Open: `feat/share-profile-news` (photos taken over from others follow the share profile, *New since the last sending*, a reason when *Send these* changes nothing). Schema v28, hub schema 16.
- **Releases:** 62 has the scan of photos pulled from the hub (#13), but its scan **erases their dates**. #14 mends that; its build is run 64 (`52380376112`), not out when this was written. If the macOS runner is missing: `gh run rerun <id> --failed`.
- **The hub's server** runs #11 to #13 since 2026-12-28; #14 needs no update there. The address and the way in are in the agent's memory: the repository is public. Three checked copies from before the updates are in `/var/lib/mnemosyne-hub/before-2026-12-2*`; delete them when all is well.
- **No backup of the hub, by the user's decision** (2026-12-26). The keys of the trial are in `~/mnemosyne-backup-key`.
- **The user's install** is `/opt/mnemosyne`, build 62, with their real project. The dates lost there were filled in by the user by hand; leave the data alone.
- **By design:** the hub keeps the pixels and the date of an uploaded photo, no camera and no place, and deletes the original once accepted.
- **Not explained:** a photo once stayed *Not scanned yet* after a scan; no trial on a copy repeated it. A scan now shows its error, so ask what the page says.
- **Never tried:** Windows and macOS by hand, an iPhone.

## Waiting on the user
- Try and merge the open PR. Photos taken over that were already told *Send these* go with the next sending.
- Install the release after 62 here and on the other computers. Until then no scan of newly pulled photos.
- Send the invitations with `dist/utmutato/` (made by `node scripts/relatives_guide_page.mjs`). Two editors from before are reviewed until switched on *Members*.
- Keep the disk's header and the keys in VeraCrypt; set the living in the share profile to *Everything*; send a photo from an iPhone and from their own phone.
- **To decide:**
  - how long originals of refused and undecided photos stay on the hub; they hold the place the phone wrote into them;
  - whether plain downloads and the PNG of the tree leave private records out, and whether "Everybody" may leave out photos nobody is linked to;
  - the entries "awaiting the user's approval" in `docs/decisions.md`, above all that a new family code lets people in at once;
  - the questions in `docs/specs/2026-12-25-several-hubs.md`; until then connect a project to one hub only;
  - whether a viewer with a password can be made an editor directly; a button to change one's own password (missing);
  - the outdated lines in `CLAUDE.md` and `.claude/rules/` ("no test suite", schema v21, old sharing and event files).

## Next step
1. Check that the release with #14 is out: `gh release list --limit 2`.
2. Proposed: a looser threshold for matching faces to known people (`eps * 0.7` in `clusterer.py`); test it with strangers' faces first.
3. Click through the library-roots UI: the banner and Locate, the Missing filter, Recheck and Remove.
4. The other tabs of the app follow in the new styles.

## Known gaps, all low
- Names of tree groups are kept in the browser by id for all projects together (`mnemosyne_group_names`). An app busy for over 2 seconds counts as stopped and a second one starts (`_running_instance_port`, read but not tried).
- A phone edits only the first occupation on the hub; `PhotoPicker.tsx` has no caller; `mnemosyne.spec` lists unused hidden imports.
- `scripts/hub.mjs` (empty hub) and `scripts/hub_take_home.mjs` stop at an old text; `scripts/hub_desk.mjs` fails now and then.

## Working here
- Python: `~/.venvs/mnemosyne/bin/python`; `dev.sh` looks for a `.venv` that is not there. A local package: `-m PyInstaller mnemosyne.spec --noconfirm --distpath <scratch>/dist --workpath <scratch>/work`, never while a commit's check rebuilds `frontend/dist`.
- All tests in ten to fifteen minutes: `TEST="bash ~/.cache/mnemosyne-dev/tests-side-by-side.sh" git commit …`.
- Update the server: `hub.backup snapshot` to the encrypted disk, `deploy/pack.sh`, then `deploy/update.sh` from the unpacked folder.
- Never push `feat/hub-second-trial` and `unattended/*`. Keep `~/.cache/mnemosyne-review` and `~/.cache/mnemosyne-next` (reports of the runs). Other clones there, `~/coauthor-cleanup` and merged branches can go when the user agrees.

## Friction
- A fix was released after a trial that checked only what it was meant to change; it erased dates beside it. Compare the whole row before and after a trial on a copy.
- The macOS runner is often missing: a release was cancelled and two merges in a row can publish an older build as the latest. Proposed: `concurrency` with cancel in `build.yml`.
- The side-by-side test script lies outside the repository. Proposed: move it into `scripts/`.
- The guard against starting the app on real data stops commands that only mention it (twice).
- Browser scripts with their own time limit fail when three run at once; run two.
