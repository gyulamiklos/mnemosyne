---
paths:
  - "backend/**/*.py"
---

# Backend

Moved verbatim from CLAUDE.md; loads when a file matching `paths` is read.

## Practical advice — backend

- **Follow the local shape, not your preferred architecture.** `main.py` being one flat module is a deliberate, working choice for an app this size; splitting a slice of it out is a refactor to propose, not to do in passing.
- **Serialisers are the contract.** A new field is added to the `_xxx_dict` that owns the resource and to the matching interface in `types.ts` in the same change, or the frontend gets `undefined` at runtime with no compile error.
- **Name parts, not display names.** Any payload carrying a person must carry the parts (`_doc_person_dict` is the reference), because `persons.name` is composed in one fixed order.
- **Migrations:** new *tables* appear via `create_all()`; new *columns* need an explicit `ALTER TABLE` in a version block, guarded so a re-run is a no-op (`PRAGMA table_info` pattern). *Changing* an existing column — dropping a `NOT NULL`, changing a type — has no `ALTER` at all in SQLite and needs the table-rebuild dance instead: `_drop_document_owner_not_null` in `database.py` is the worked example, and the README explains which parts of it are load-bearing. **Where a rebuild helper can decline** — no table yet, a stored DDL it does not recognise — guard the block on the *column* rather than on the version, as the v16→v17 block does. A version bump sitting beside a helper that quietly did nothing records success anyway, and a version-only check never looks at that database again.
- **A row that travels between databases needs a `stable_id`.** A local integer id means nothing in somebody else's project, so without one a merge has to *guess* which local row an incoming one is — and for a document, with no name or birth year to score, it cannot guess at all. `STABLE_ID_TABLES` in `database.py` is the one list; the ALTER, the index and both backfills read it. Two rules that are easy to get backwards: the id is filled in on the **source** before the export copy is taken (`ensure_stable_ids`), never in the copy, or the same row leaves under a new identity every send; and a row created *from* an incoming one keeps the incoming id (`_claim_stable_id`), because that is what makes the next exchange recognise it.
- **Deletes are hand-maintained.** ORM cascades do not cover the export copy, the merge importer, or files on disk. The export copy is a raw `sqlite3` connection with foreign keys **on** and a schema whose FKs disagree — some cascade, some set null, some declare nothing — so children go first, through `_delete_documents()` / `_delete_document_children()` / `_delete_relation_citations()` rather than a hand-written order at the call site. When you add a table with a `person_id` or `document_id` FK, the README checklist names every place that must learn about it.
- **Copy-then-filter is the export model.** `build_export_db` copies the whole database and then deletes what must not ship. A table you forget is exported, not omitted — this is where mistakes have a privacy cost.
- **Long work runs in a daemon thread** with progress in a lock-protected dict and a `GET .../status` endpoint the UI polls. Reuse that shape rather than blocking a request.

## Traps

- `document_persons` and `documents.person_id` must be kept in step by hand in merge, link/unlink and delete paths.
- Making a column nullable quietly widens every export: `WHERE x IN (SELECT …)` is never true of NULL, so rows the copy-then-filter used to delete now survive into the ZIP. Each such column needs its own `IS NULL` delete.
- `PRAGMA foreign_keys` is **silently ignored inside a transaction**, so a migration that needs FKs off must run on a connection with nothing open on it — otherwise the pragma appears to work and every `ON DELETE CASCADE` fires anyway.
- `transcript_pages.document_id` is `ON DELETE SET NULL`, and `Document.transcript` is a `viewonly` relationship, so deleting a document leaves the transcript alive and the page importable again. Making that relationship writable, or the FK a cascade, silently destroys work the user may have corrected by hand.
- **The `ON DELETE CASCADE` in `database.py`'s `CREATE TABLE IF NOT EXISTS` block is not what the database has.** `init_db_schema` runs `create_all()` *first*, so tables that also exist as models (`events`, `event_persons`, `event_images`) are built from the models — which declare no `ondelete` — and the `IF NOT EXISTS` statements below never fire. Read the real schema with `PRAGMA foreign_key_list(<table>)` on a copy before trusting a cascade. Raw SQL deleting an event therefore has to clear `event_images` by hand, and because these cleanups run *after* the request's main `commit()`, the constraint failure arrives as a 500 on a delete that already happened — it reads as "deleting is broken", not as "cleanup is broken".
- `images.duplicate_of` is a self-referential FK with no ORM relationship, so nothing orders deletes against it. Deleting an image that another row's `duplicate_of` still points to fails the FK check — even inside the same bulk-delete batch, since SQLAlchemy won't sequence a plain `Column` FK. Both `delete_image` and `bulk_delete_images` in `main.py` must null out inbound `duplicate_of` references before deleting.
