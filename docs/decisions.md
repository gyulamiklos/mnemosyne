# Decisions

One entry per lasting decision, newest first. A changed decision is edited in place (with the date of the change), not duplicated. Older decisions live in `README.md` and `CLAUDE.md`, next to the code they explain; this log starts in 2026-11.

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
