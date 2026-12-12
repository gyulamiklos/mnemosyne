# Decisions

One entry per lasting decision, newest first. A changed decision is edited in place (with the date of the change), not duplicated. Older decisions live in `README.md` and `CLAUDE.md`, next to the code they explain; this log starts on 2026-12-12.

## 2026-12-12 · Traps live in `docs/traps.md`, grouped by area
- **Decision:** the *Traps* list moved verbatim out of `CLAUDE.md`; `CLAUDE.md` keeps an area index and the three traps that cost real data.
- **Why:** `CLAUDE.md` is loaded every session; at 43 KB it cost about 11k tokens each time, and the traps alone were 16 KB, most of them relevant to one area only.
- **Affects:** `CLAUDE.md`, `docs/traps.md`. A new trap goes under its area in `docs/traps.md`.

## 2026-12-12 · The check parses Python, never imports it
- **Decision:** `scripts/check.sh` = `ast.parse` over `backend/` + `npm run build`. No formatter or linter was added.
- **Why:** importing `backend` activates and migrates the real active project. Adding ruff or prettier is a new dependency and would reformat the whole codebase; that is its own decision.
- **Affects:** `scripts/check.sh`, `.githooks/pre-commit`.

## 2026-12-12 · Guard rules instead of prose for data safety
- **Decision:** `.claude/guard.json` blocks running `backend` without `MNEMOSYNE_APP_DIR` and deleting or moving the user's project folders or app config; it asks before `git push` (a push is a release) and before opening a real project database read-write with `sqlite3`.
- **Why:** these were rules in `CLAUDE.md`; text is advisory, a hook is not.
- **Cost:** the guard reads the whole command text, so a shell heredoc that merely *mentions* a forbidden command is blocked too. Write documents with the file tools, not through the shell.
- **Affects:** `.claude/guard.json` (enforced by the agentic-code plugin's hook).

## 2026-12-12 · Line endings normalised by `.gitattributes`
- **Decision:** `* text=auto`; `.bat` CRLF, `.sh` and hooks LF.
- **Why:** a Windows-edited checkout showed 60 files as fully rewritten with no real change, which hides real work in `git status`.
- **Affects:** `.gitattributes`.
