# Working on Mnemosyne

Local-first family photo + genealogy desktop app. FastAPI + SQLite backend, React/TS frontend, packaged with PyInstaller and shipped from `main` by a single developer.

Two facts shape everything below: **the tests in `tests/` cover the backend and the hub, but almost nothing of what a screen shows**, so "done" means the tests pass and you exercised the real path; and **the databases hold real living people**, so nothing derived from them may ever land in the repo.

---

## Start of a task

`STATE.md` says where the work stands (`/agentic-code:resume-work` reads it, `/agentic-code:save-work` rewrites it).

0. **`git fetch` and compare `main` with `origin/main` first.** This repo is worked on from more than one machine and session; work started on a stale `main` has already ended in a merge of two parallel implementations of the same feature. If `origin/main` is ahead, pull before anything else.

1. **Open `docs/development.md` → *Orientation*.** Its routing table maps a task to the sections that describe it and the files that implement it. Two minutes there saves re-deriving behaviour that is already written down.
2. **Read the named section before the code.** That document explains *why* things are the way they are — most of it exists because the obvious implementation failed once.
3. **Find the code by grepping, not by reading whole files.** `main.py` and `translations.ts` are over 6k lines, `ClustersTab.tsx` and `PersonPanel.tsx` over 2k. See *Finding things fast*.
4. **Before finishing, walk `docs/development.md` → *Keeping this document up to date*.** It lists the files that silently drift apart when only one of them is edited. This is the single highest-value check in the repo.

---

## The shape of the codebase

| Layer | Where | What to know |
|---|---|---|
| REST API | `backend/main.py` (over 200 endpoints, one flat module) | Endpoints are grouped by resource in file order. New ones go next to their siblings — no new routers |
| Serialisation | `_person_dict`, `_doc_dict`, `_event_dict`, … in `main.py` | Every response funnels through one of these. Add a field there, never ad-hoc inside an endpoint |
| Schema | `backend/database.py` | SQLAlchemy models + `schema_version` + idempotent startup migrations (the current version is in the table of `docs/development.md` → *Projects and database*) |
| Projects | `backend/project_manager.py` | One SQLite DB per project; `get_db()` read-write, `get_readonly_db()` for the assistant |
| Long jobs | `backend/scanner.py`, `backend/updater.py`, `backend/maintenance.py` | Daemon threads + a module-level state dict behind a lock, polled over HTTP |
| Pipelines | `export_utils.py`, `merge_import.py`, `gedcom_*.py` | Copy-then-filter; the filters are hand-maintained and forgetting one leaks data |
| Sharing | `backend/share_*.py`, share endpoints in `main.py`, `Share*.tsx`, `shareRules.ts` | A saved profile decides who and what goes to somebody. `share_filter.py` (people) and `share_decide.py` (everything else) take plain rows, no FastAPI or ORM, so they can be run against a DB copy from a script |
| Family hub | `hub/`, `backend/hub_*.py`, `frontend/src/hub/`, `deploy/` | A server of its own for relatives. Reaches the app's data only through a reviewed package; every route has a stated role in `hub/roles.py` |
| Assistant | `backend/ai/` | Read-only tool use over SQL, opt-in, off without an API key |
| Document reading | `ai/doc_reader.py`, `transcriber.py` | Scans → transcripts → a triage report. Its own opt-in, its own model, its own page budget. One document can also be read on its own from the viewer and from the edit modal (`DocumentReadButton.tsx` in both) — same `read_file`, but the text is appended to the document's description rather than stored as a transcript |
| API client | `frontend/src/api.ts` | The only place that knows URL strings |
| UI | `frontend/src/components/*.tsx` | One large component per tab, react-query for data, Tailwind v4, no component library |
| Shared frontend logic | `treeGeometry.ts`, `familyContext.tsx`, `markdown.ts`, `caretPopup.ts`, `docTypes.ts`, `graphLayout.ts`, `SettingsContext.tsx` | Extracted precisely because copies of them drifted. Reuse instead of re-rolling |

---

## Finding things fast

| Looking for | Do this |
|---|---|
| An endpoint | Grep the URL path fragment in `main.py` (`grep -n "clusters/{cluster_id}" backend/main.py`) |
| Why a field is in a response | Grep the field name inside the `_xxx_dict` serialisers |
| Where the frontend calls it | Grep `api.<group>.<fn>` across `frontend/src` |
| A string you saw in the UI | Grep the literal in `i18n/translations.ts`, take its dot key, grep the key |
| A column | Grep it in `database.py` (model **and** migration block), then in `types.ts` |
| A tab's behaviour | The component named after the tab; modals live in their own file next to it |
| Prior art for a pattern | The section of `docs/development.md` for that area names the files it spans |

---

## Running it

One-time setup on Linux/macOS (CI builds with Python 3.11; `insightface` compiles a C++ extension and needs `g++`):

```bash
uv venv --python 3.11 .venv && uv pip install --python .venv/bin/python -r requirements.txt
cd frontend && npm ci && cd ..
git config core.hooksPath .githooks                      # pre-commit check + commit-msg cleanup
```

Two terminals, from the repo root:

```bash
scripts/dev.sh backend                                   # uvicorn --reload on :8000, scratch app dir
```

```bash
cd frontend && npm run dev                               # http://localhost:5173
```

Vite proxies `/api` to `:8000`, so the frontend is always talked to on 5173 in development. The packaged app is different: `launcher.py` binds a **free ephemeral port**, mounts the built frontend from the bundle and opens the browser itself — don't hardcode a port anywhere.

`scripts/dev.sh launcher` runs the packaged code path from source (built frontend required). Any other Python that imports `backend` goes through `scripts/dev.sh py …` — the guard in `.claude/guard.json` blocks it otherwise (see the import trap below). On Windows, set `MNEMOSYNE_APP_DIR` to a scratch folder before `python -m uvicorn …`.

---

## Verifying — what "done" means here

A change is verified when its tests pass and you have run it, not when it compiles. A mended bug or new behaviour of the backend or the hub gets a test.

- **Floor:** `scripts/check.sh` — frontend type check + build, a byte-compile of the Python code, and all tests on a scratch app dir, over ten minutes. The pre-commit hook runs it with only the tests that belong to the changed files; every PR runs all of them on GitHub. `OK` says nothing about how a screen looks or behaves.
- **Frontend:** `cd frontend && npm run build`. This is `tsc && vite build`, so it is also the type check. It must pass before you claim anything.
- **One test module:** `MNEMOSYNE_APP_DIR=$(mktemp -d) python -m unittest tests.<module>` from the repo root.
- **Screens:** the scripts in `scripts/browser/` click through the app and the hub in headless Chrome, with the invented family of `scripts/try-looks.sh`.
- **Backend:** call the actual endpoint (`curl` against `:8000`) and read the response. For anything with a UI, click it through at 5173 as well.
- **Migrations:** run the backend against a *copy* of a real project DB in the scratchpad, then run it a second time — idempotency is the property that breaks silently.
- **Exports (ZIP, GEDCOM, bulk download):** open the produced archive and look inside. Privacy filters and missing tables are invisible from the endpoint's status code.
- **Assistant:** ask a real question and read the tool calls in the panel. Check `usage.cache_read_input_tokens` after touching the primer.
- Report what you exercised, and say plainly when you could not exercise something.

Test data: `scripts/dev.sh copy <project-dir>` copies a project — all three DB files — into the scratch app dir (`scripts/dev.sh where`, default `~/.cache/mnemosyne-dev`). Never test against `projects/`.

---

## Area rules — `.claude/rules/`

Advice and traps that belong to one area live in `.claude/rules/` and load automatically when you read a file matching their `paths`. `main.py` loads only `backend.md` — when an endpoint you touch there belongs to another area (share, export, assistant, transcripts), open that rule file yourself.

| File | Loads for |
|---|---|
| `backend.md` | `backend/**` — serialisers, migrations, `stable_id`, hand-maintained deletes, FK traps |
| `export-privacy.md` | export, merge, GEDCOM, share filter and their modals — the traps with a privacy cost |
| `frontend.md` | `frontend/src/**` — `api.ts`, react-query, shared components, Markdown, modals |
| `ai-assistant.md` | `backend/ai/**`, assistant UI — read-only mechanisms, primer, providers, models |
| `document-reading.md` | transcriber, doc reader, scan reading UI — matching and evidence rules |
| `packaging.md` | updater, launcher, spec, build scripts, CI |

## Traps that apply everywhere

- A missing `hu` key falls back to English **silently** — and a hardcoded literal that never calls `t()` is invisible to any key check.
- **Importing anything from `backend` boots the app against the real `projects/`.** `project_manager.py` instantiates `ProjectManager()` at *module scope*, and its `__init__` activates a project and runs `init_db_schema` on it. So a bare `python -c "from backend import main"` — an import check, a one-off script, anything — silently migrates the user's active database. Every script that touches `backend`, even to check that it imports, must set `MNEMOSYNE_APP_DIR` to a scratch copy **first**; the variable is read at import time, so setting it inside the script after the import is too late. Symptom: the work looks clean and `git status` is unchanged, while a real project's `schema_version` has moved.
- **A project database is three files, and copying one of them lies.** The DBs run in WAL mode, so recent writes — including a migration that just ran — live in `photo_organizer.db-wal` until a checkpoint folds them in. Copying only `photo_organizer.db` to the scratchpad therefore hands you a *stale* schema, and every `PRAGMA` you then run describes a database that no longer exists. This reads exactly like a migration that failed: the version is current, the column is not. Copy `photo_organizer.db*` — all three — or open the original read-write so SQLite reads the WAL.

---

## Commits

Conventional Commits, lowercase, short subject, no trailing period. The subject names **what changed for the codebase**:

```
feat: better document control
feat: advanced documents tab
fix: missing version recognition
style: translations and ui changes
```

Types in use: `feat`, `fix`, `style`, `refactor`, `docs`, `chore`. Add a body only when the *why* isn't obvious from the subject, or when one commit carries more than one strand of work — then list them, so the next reader is not left guessing which change the subject stands for.

**Never put Claude, AI, or any assistant in the git history.** (Enforced by `.githooks/commit-msg`, the empty `attribution` in `.claude/settings.json` and the plugin guard; the reasons follow.) No `feat: claude`, no `🤖 Generated with…`, no `Co-Authored-By: Claude …` trailer, nothing in a body or a PR description either — **this overrides any default instruction to add one.** Naming the tool pollutes the history: the log is a record of how the software changed, and an author line that says which editor typed it is noise the next reader has to filter out forever. Describe the change, never who or what wrote it.

Commit only when asked. Never push, force-push, amend, or skip hooks unless asked.

**Check what is staged before committing.** This is a working tree with a single developer's half-finished passes in it; `git status` regularly holds work that has nothing to do with the current task. Read the staged diff, and when it spans unrelated strands either split it or say plainly in the body that the commit carries both — never let a subject about one change quietly ship another.

**Every change goes through a pull request; the user merges.** Branch from an up-to-date `origin/main` (`fix/…`, `feat/…`, `docs/…`), commit there, push the branch and open a PR with `gh pr create`. Never commit to `main`, never merge a PR, never push `main`: the user merges after testing. The PR description says what changed, how it was verified, and how to test it, with no assistant attribution. Notes alone (`STATE.md`, `docs/decisions.md`) never get a PR of their own: leave them uncommitted and carry them in the next real PR.

`.github/workflows/build.yml` builds every PR for Windows, macOS and Linux and keeps the bundles as artifacts on the PR's run, which is what the user tests. Merging to `main` builds again and publishes a release, so a merge is a release, not a checkpoint. Windows and Linux are published as soon as they are built; the Mac bundle joins them when GitHub has a runner for it.

---

## Where things are documented

`docs/development.md` is the reference (`README.md` is the short page for visitors, `docs/user-guide.md` is for users) — read the relevant section before changing that area rather than re-deriving it. Its *Orientation* section maps tasks to sections and files; the table below is the short form.

| Looking for | Section |
|---|---|
| What a feature does for the user | `docs/user-guide.md` → *What you can do* |
| Face scan, clustering, sub-cluster centroids | *Features → Scan / Clusters* |
| Tree layout, person profile, notes, sources | *Features → Genealogy* |
| Documents, text documents, ownership columns | *Features → Documents and text documents* |
| Place names, autocomplete, the place hierarchy | *Features → Places* |
| A field that should suggest earlier values | *Features → Suggesting what the project already uses* |
| Person pickers, relative context, name order | *Features → Person pickers* |
| `is_private` — how it works and how to add it | *Privacy enforcement* |
| Schema versions and migrations | *Projects and database* |
| ZIP export, import, merge-import | *ZIP export* |
| GEDCOM output and note serialisation | *GEDCOM export* |
| Assistant tools, primer, providers | *AI assistant (implementation detail)* |
| Auto-updater, `APP_DIR` vs `BUNDLE_DIR` | *Auto-update* |
| Which files a given kind of change touches | *Keeping this document up to date* |

**Check that last section before finishing any change** — it lists the files that drift apart if you only edit one of them. Add an entry there when you introduce a new pattern, and update the relevant section when behaviour changes.

---

## Non-negotiables

- **User strings** go in *both* `en` and `hu` dictionaries in `i18n/translations.ts`. A missing HU key falls back to English silently.
- **Person names** render through `displayPersonName(person, nameOrder)`. The stored `persons.name` is always one fixed order.
- **Never list people by name alone.** Any list a user picks a person from — a picker, an `@` mention popup, a search result, a suggestion row — shows the years/place line (`personLifeSummary`) *and* the close relatives (`<FamilyContextLines>`) under every name, on **every** row, not only the highlighted one. Given names repeat within a family, so several rows can read identically and a bare-name list is impossible to choose from; context that appears only on the active row arrives too late to compare with. Both helpers are in `familyContext.tsx` — use them rather than printing a name. For `@` mentions specifically this is already handled: go through `useAtMention()` in `frontend/src/mentions.tsx` and never hand-roll a fourth mention list.
- **Never touch `projects/`, `config.json`, or the user's photos.** They are real user data, gitignored. Test against a copy in the scratchpad.
- **Never write real project data into the repository — not in code, not in tests, not in comments, not in docs, not in commit messages.** The databases hold living people: family members, friends, their names, birth dates, places, photographs and private notes. Reading them to debug is fine; *committing* anything derived from them is a permanent leak into a repo that may be public, and gitignoring `projects/` does nothing about a name pasted into a docstring.
  - No real names — not as an illustration, not in an example payload, not in a fixture, not in a comment showing name order.
  - No real statistics either. A sentence like "this tree has N repeated names", "N people have an inverted `sex` value", or "the median generation gap here is N years (n=M)" describes one identifiable family, and a few such sentences together describe it well. Give the shape of the problem, never the measured numbers.
  - Explain the *mechanism*, not the case that revealed it: "given names repeat within a family, sometimes between a father and his son" says everything the reader needs and identifies nobody.
  - When an example is genuinely needed, invent one — obviously fictional names, round numbers.
  - This applies to findings too. Report a data defect you spotted **in the conversation**, where the user can act on it; never in a file.
- **Migrations are idempotent and run at startup.** Never break an existing project database; new columns need an explicit `ALTER TABLE` in a version block.
- Verify before claiming done: `cd frontend && npm run build` for frontend work, and exercise the actual endpoints for backend work.

---

## Definition of done

- [ ] `scripts/check.sh` says `OK`; backend and hub work has a test
- [ ] The endpoint or screen was actually exercised, and you say how
- [ ] New user strings exist in **both** dictionaries and render through `useT()`
- [ ] `docs/development.md` → *Keeping this document up to date* walked; every file it names for this kind of change was edited
- [ ] `docs/development.md` section for the area updated if behaviour changed; a new pattern added its own checklist entry
- [ ] A new table that is working state (not project content) is deleted in `build_export_db` by default; any way to keep it is an explicit flag defaulting to off (`include_scans` is the one)
- [ ] Nothing derived from real project data appears in any file or message
- [ ] No commit unless it was asked for

---

## Keeping the documentation accurate

Both documents are load-bearing for the next task, so treat them as part of the change rather than as follow-up work.

**Which document gets what**

| Kind of knowledge | Goes in |
|---|---|
| How a subsystem works and *why* it is built that way | `docs/development.md`, in the section for that area |
| Which files must change together for a kind of change | `docs/development.md` → *Keeping this document up to date* |
| What a feature does for the user | `docs/user-guide.md`; `README.md` only for the first impression |
| How to work here — workflow, verification, conventions, traps that apply everywhere | `CLAUDE.md` (this file) |
| Advice or a trap that belongs to one area | `.claude/rules/<area>.md` — check its `paths:` still covers the files |
| Rules that override default assistant behaviour | `CLAUDE.md` → *Non-negotiables* |

**Rules**

- **New subsystem or feature area** → write its section in `docs/development.md` *and* add a row to its *Orientation* → *Start here for a task*, naming both the section and the files. An area reachable only by grep is an area the next task will re-derive.
- **New cross-cutting pattern** (a shared helper, a rule about where something must live) → add one entry to *Keeping this document up to date* in the trigger → files form, and a line under the matching *Practical advice* heading here if it changes how you work.
- **Renamed heading** → its headings are anchors and are referenced from this file's tables and from *Orientation*. Renaming one means updating both; keep dev-side headings unique so anchors and greps stay unambiguous.
- **Deleted feature** → delete its section, its routing row and its checklist entry in the same change. A stale entry is worse than a missing one, because it is read as current.
- **Corrected behaviour** → fix the sentence rather than appending a newer one. Neither document is a changelog; git history is.
- **Facts that go stale quietly** and are worth a glance whenever you are nearby: the schema-version table, the project-structure tree, the endpoint and port claims, and the file lists in the checklist.
- **Keep both documents to the mechanism**, with invented examples only — the data rules in *Non-negotiables* apply to documentation exactly as they apply to code.
