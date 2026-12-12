# Library roots, relative image paths, and missing images that are not deleted

Status: approved for implementation · 2026-12-12 · tasks are ticked as they land.

## Goal

A project must survive being opened on another machine, another operating system, or with a photo drive unplugged. Today every image row stores an absolute path, and the startup maintenance pass deletes every row whose file it cannot see, together with its faces, its event links and any named cluster left empty. Opening a Windows-made project on Linux, or starting the app on Windows while an external drive is offline, therefore silently destroys the face work for every photo outside the project folder.

After this change, photos are referenced through **library roots**: a named folder the app reads from without copying ("Gallery"), whose location is stored *per machine*. An image is a root plus a path relative to it. A root that is not reachable leaves its images untouched and asks the user where the folder is; a single file that is gone is *marked* missing, never deleted without the user. Importing an archive whose photos already exist in a local root points at them instead of copying them again.

For: the single user, who keeps one family archive across a Windows and a Linux machine on a shared drive.

## Behaviour (acceptance criteria)

### Missing files
- [x] No code path deletes an image row because its file is absent. Startup maintenance, activation maintenance and the scanner's Phase 1 prune all set `images.missing_since` instead (and clear it when the file is back).
- [x] A missing image keeps its faces, cluster, person link, event links and duplicate links.
- [ ] The gallery shows a missing image with a visible "missing" marker (icon + text, not colour alone) instead of a broken thumbnail. *(Implemented; not click-tested in a browser yet.)*
- [ ] A "Missing photos" view (reached from the maintenance notice in `ProjectSwitcher.tsx` and from the gallery) lists them with their root and relative path, offers **Recheck** and **Remove from project** (selected / all). Removal goes through the existing `bulk_delete_images` path, so cluster cleanup stays in one place. *(Implemented; not click-tested in a browser yet.)*
- [x] The maintenance notice says how many images became missing, not how many were removed.

### Library roots
- [x] Every image belongs to exactly one root. Two kinds: the built-in **project root** (the project's own folder: `images/`, `imported/`) and **external roots** (folders the user scanned).
- [x] A root's identity (stable id, display name) lives in the project database; its location on *this* machine lives in `config.json` under `library_roots[<project_id>][<root stable_id>]`. With no config entry, the root's `last_known_path` from the database is tried.
- [x] A root is **reachable** when its location is an existing directory. Images of an unreachable root are neither marked missing nor deleted by anything.
- [x] Scanning a folder inside a reachable root's location attaches new images to that root. Scanning any other folder creates a new root at that folder, named after it (renamable).
- [x] An unreachable root shows a banner: "Folder *Gallery* is not available on this computer. [Locate…]". Locate takes a folder path (same input as the scan screen's folder field), checks it on the server — at least one of a sample of up to 20 of the root's relative paths must exist under it, and the response says how many matched — then saves it to `config.json`, refreshes paths and re-runs maintenance. A location matching nothing is refused with that count, not saved.
- [x] Roots can be renamed. Removing a root is out of scope.

### Migration of existing projects
- [x] On upgrade, every image is assigned a root and a relative path, with no user action:
  - a path inside the project's own folder (recognised by the `projects/<project id>/` segment in either separator style) → project root;
  - otherwise images are grouped by their first three path components (drive or `/` + two folders), and each group becomes one external root at the deepest directory common to the group, named after that directory's last component, `last_known_path` = that directory as written in the stored path.
- [x] Windows and POSIX separators are both recognised, regardless of the OS running the migration.
- [x] The migration is idempotent and guarded on the columns (the v16→v17 pattern): a re-run changes nothing.
- [x] After migration on the machine that wrote the paths, nothing changes visibly. On another machine the roots show as unreachable until located.

### Import and export
- [x] The ZIP export carries `library_roots` and each image's `root` stable id and `rel_path`, in addition to what it carries today. Images still travel as files (current behaviour, unchanged).
- [x] ZIP import (`import_project_zip`), before extracting an image, looks for a local copy, in this order: stable_id in a local project (as today) → content hash in a local project (as today) → **a local root with the same root stable id, at `rel_path`** → **a local root whose `last_known_path` is a prefix of the image's `source_path`, at the remainder** (both separator styles). A candidate counts only if its SHA-256 equals the image's `content_hash`. On a match the imported image references that root and the extracted copy is deleted; otherwise it lands in the project root as today.
- [x] Merge import uses the same lookup (one shared function, not a copy) before writing a file into `imported/`.
- [x] **A rollback deletes only files the import created.** `added_image_ids` entries carry `owns_file: true|false`; `gedcom_import.py`'s rollback deletes the file only when `owns_file` is true. A referenced photo in an external root is never deleted by a rollback.

### Linux build (last task)
- [x] `build_linux.sh` produces a runnable `dist/linux/Mnemosyne/Mnemosyne` (installed into its own folder, see the README) on Linux from `mnemosyne.spec`; the macOS `BUNDLE` step runs only on macOS.
- [x] The updater does not offer or install a Windows/macOS asset on Linux: on Linux it reports "updates are not available for this platform" and never downloads.
- [x] The packaged Linux app starts, opens the browser and serves a project from its own `projects/` next to the executable. *(Browser opening suppressed in the test run; serving and import verified.)*

## Out of scope
- Removing or merging roots; moving images between roots.
- Exporting "references only" ZIPs without photo files.
- Relative paths for `transcript_pages.source_path` (scans) — same problem, separate change; noted in README.
- Finding a renamed/moved file inside a root by content hash (a "relink by hash" pass).
- Publishing Linux builds from CI.

## Design

**New module `backend/library_roots.py`** — pure functions plus a thin DB layer, no FastAPI imports, so it can be run from a script against a copy:
- `split_path(p) -> list[str]` (both separators), `derive_roots(paths, project_id) -> ...` (migration grouping, pure, tested on invented paths).
- `location(root, project_id, cfg) -> Path | None`, `is_reachable(...)`.
- `resolve(img, roots, cfg) -> Path | None`.
- `refresh_paths(db, project_id)` — rewrites `images.path` for every image of a reachable root.
- `root_for_new_file(db, abs_path)` — used by the scanner.
- `find_local_copy(img_row, roots, cfg, local_index) -> (root_id, rel_path) | None` — shared by ZIP import and merge import.
- `locate(db, root_id, new_path) -> (matched, sampled)`.

**Schema (`database.py`):**
- v20: `images.missing_since DATETIME NULL` (ALTER, `PRAGMA table_info` guard).
- v21: table `library_roots(id, stable_id, name, kind ['project'|'external'], last_known_path)` via `create_all()`; `images.root_id INTEGER NULL REFERENCES library_roots(id)`, `images.rel_path TEXT NULL` (ALTER, guarded); data migration filling them, guarded on "any image with `root_id IS NULL`". Add `library_roots` to `STABLE_ID_TABLES`.

**`images.path` becomes a derived cache.** It keeps its column, uniqueness and every current reader (around 30 call sites in `main.py`, `scanner.py`, `export_utils.py`, `gedcom_export.py`, `ai/tools.py`), but the canonical location is `(root_id, rel_path)`. Only `library_roots.py` writes `images.path`: `refresh_paths` on project activation and after Locate, and the scanner/import helpers when they create rows. This is a deliberate trade against rewriting 30 readers; a reviewer must check that nothing else assigns `images.path`. For an unreachable root the cache keeps its old value, and readers get a 404 as they do today for a missing file.

**Maintenance (`maintenance.py`)**: for each reachable root, `missing_since = now` where the resolved file is absent and `NULL` where present; unreachable roots are skipped; nothing is deleted. `_state` reports `missing_images`, `newly_missing`, `unreachable_roots`. The README *Gallery maintenance* section, which today describes deletion on an unmounted drive as intended, is rewritten.

**Scanner (`scanner.py`)**: Phase 1's "remove records under this root that no longer exist" becomes "mark missing"; new rows get `root_id`/`rel_path` via `root_for_new_file`.

**API (`main.py`, next to the existing project/maintenance endpoints)**: `GET /api/library-roots` (id, name, kind, location, reachable, image count, missing count), `PATCH /api/library-roots/{id}` (name), `POST /api/library-roots/{id}/locate` (`{path}`), `GET /api/images/missing`. Serialisation through one `_root_dict`; `_image_dict` (or the equivalent image serializer) gains `missing` and `root_name`, mirrored in `types.ts`.

**Frontend**: URLs in `api.ts`; banner and missing-photos view live in the tab/components that already own maintenance and the gallery (`ProjectSwitcher.tsx`, `ImagesTab.tsx`). All strings in `en` and `hu`. Invalidate `['images']`, `['library-roots']`, `['missing-images']`, `['maintenance-status']` after Locate and Remove.

**Export (`export_utils.py`)**: the copy keeps `library_roots`, `root_id`, `rel_path`; `rel_path` and `last_known_path` describe the sender's folders, exactly like the existing `source_path` — note it in the README's export section (privacy-check).

Follows: idempotent migrations with column guards (`_drop_document_owner_not_null` area in `database.py`), daemon-thread maintenance with a status dict (`maintenance.py`), per-machine settings merged into `config.json` (`ProjectManager._write_config`).

## Tasks

Each is one commit; run `scripts/check.sh`; exercise the path on a scratch copy (never `projects/`); tick here.

1. [x] **Stop deleting.** *(Also: a rescan keeps faces when only the mtime changed and the content hash did not — copies across drives reset mtime, and the scanner used to wipe faces for them.)* v20 `missing_since`; `maintenance.py` and the scanner prune mark instead of delete; status reports missing counts; README *Gallery maintenance* rewritten. *Check:* scratch copy with paths that do not exist on this machine → start → image and face counts unchanged, `missing_since` set.
2. [x] **Missing photos UI.** Marker in the gallery, missing-photos view with Recheck / Remove, maintenance notice wording, `en` + `hu`. *Check:* click through at 5173; Remove deletes through `bulk_delete_images`.
3. [x] **Roots model and migration.** `library_roots.py` (pure parts first, run against invented path lists from a script), v21 schema + data migration, scanner attaches roots, `refresh_paths` on activation. *Check:* migrate a scratch copy twice (idempotent), print roots and per-root counts, compare resolved paths with the old ones on the machine that wrote them.
4. [x] **Unreachable roots and Locate.** Maintenance skips unreachable roots; roots API; banner + Locate; config.json entry. *Check:* scratch copy on a machine where its roots do not exist → banner, nothing marked missing; Locate a wrong folder → refused with count; Locate the right folder → photos served, maintenance clean.
5. [x] **ZIP export/import reference local copies.** *(Also: an image whose file is not in the archive keeps its root at its old path, so Locate can bring it back.)* Export carries roots; `find_local_copy` with hash verification; legacy `source_path` translation. *Check:* export from scratch app A, import into scratch app B that has a root over a **copy** of the photos → images referenced, no extracted duplicates, hash mismatch case falls back to copying.
6. [x] **Merge import + rollback safety.** Same lookup; `owns_file` in `added_image_ids`; rollback honours it. *Check:* merge into a scratch project whose root is a scratch **copy** of photos, roll back, confirm referenced files still exist and created ones are gone.
7. [x] **Linux build.** *(Superseded on merge: origin/main already had a Linux build and self-update, which was kept; see docs/decisions.md.)* `build_linux.sh`, `BUNDLE` only on darwin, updater refuses on Linux, README. *Check:* build, run `dist/Mnemosyne/Mnemosyne` with its own empty `projects/`, import a test ZIP, open the gallery.

## Verification (end to end)

In the scratchpad, never against `projects/`, and never with a root pointing at the real photo folders while running import, merge or rollback (a defect there deletes originals; use a copied folder):
1. Copy a real project (all three `photo_organizer.db*` files) into `<scratch>/app/projects/`; start with `MNEMOSYNE_APP_DIR=<scratch>/app`.
2. Before the change: image count N drops to near zero after startup (reproduces the bug). After: N unchanged, roots unreachable, banner shown.
3. Locate each root → thumbnails load; delete one file in a copied root → after restart it is marked missing, faces intact; Remove → gone through the normal delete path.
4. Export ZIP → import into a second scratch app with a root over a copy of the photos → referenced, not duplicated.
5. `scripts/check.sh` is green; README sections (*Gallery maintenance*, *Projects and database* schema table, *ZIP export*, *Keeping this document up to date* entry for "anything that writes `images.path` goes through `library_roots.py`") updated.
6. `privacy-check` on task 5: the ZIP now also carries root names and their sender-side folder paths.
