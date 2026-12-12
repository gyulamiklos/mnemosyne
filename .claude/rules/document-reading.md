---
paths:
  - "backend/transcriber.py"
  - "backend/ai/doc_reader.py"
  - "backend/ai/pdf_text.py"
  - "frontend/src/components/ScanReadModal.tsx"
  - "frontend/src/components/DocumentReadButton.tsx"
---

# Reading scanned documents

Moved verbatim from CLAUDE.md; loads when a file matching `paths` is read.

## Traps — matching and evidence

- Latin registers decline names, so a faithful transcript returns `Stephani`, not `Stephanus` — and the tree holds `István` anyway. The prompt asks for the nominative and does not reliably get it (the first real run returned one name nominative and two genitive off the same page); the matching therefore expands both sides in code, in `_given_variants` in `transcriber.py`. Case endings are undone on **given names only** — a Hungarian surname ending in `-i` is a place-name suffix, and stripping it wrecks the name.
- **An age in a record is evidence; a lifespan is barely any.** `_age_check` turns a stated age plus the entry's year into an implied birth year and compares it with the recorded one — agreement dates the match, a large gap rules it out, and a gap of two or three years settles **nothing**, because register ages are approximate. Do the arithmetic in Python and hand the model the answer; never ask a prompt to do sums it will do differently each run.
- **The index is not the document.** A precomputed table of names and dates is for *finding*; anything writing about a record must be given the record. Excerpting transcripts to 400 characters produced a report that was accurate about names and blind to what the entries said — and where a corpus is too large to send whole, give the model a tool to open a page (`read_page`) rather than a smaller slice of it.
- **A page is not a record.** A register page holds many entries; anything that pairs two people on a page must first establish they are in the *same* entry, or it invents relationships out of unrelated lines. The boundary is read from the **transcript** (`_entry_blocks` cuts on the register's own line numbering, `_place` puts a person in an entry when both parts of their name are written inside it) — not from a number the extraction supplies, which exists only for pages read after the question was added and can be checked against nothing. `_corroborating_relation` refuses to pair across entries and refuses entirely where either person cannot be placed. An entry is also the unit a match is *dated* against: a page spanning eight years lends all eight to everyone on it.
- **The extraction is an index of the page, not the page.** It stays for the two things it alone can do — assembling a name out of a ruled table's separate columns, and saying which role a name plays — and is not the source of anything else. Names are also swept out of the transcript directly, and the row handed to the report carries no `kind`/`date`/`place`/person list: beside a full transcript an index reads as a summary of it, and where the two disagree the short definite one wins.
- **No amount of name agreement is evidence of identity.** Surnames repeat across a village, given names within a family. In `transcriber.py` the top relevance rung is reachable only through `_corroborating_relation` — two names in roles that assert a relationship the tree already records. Dates can only ever get a page to the middle rung.
- **Don't spend money on a side effect.** The batch report is a paid call and runs only when the user presses the button; the free matching pass runs after every transcription because it is what they need in order to decide whether the paid one is worth it.
- **Absence of evidence is not evidence.** A name match with no date to check it against is a *candidate*, never a find — scoring "nothing contradicts this" as agreement is what put an 1860s record under an identification of a man born in 1920. The same bug twice over: `_page_years` also had to stop trusting the extraction's empty `date` field and read the transcript.
- **Where a model must not re-rank, hand it groups, not a sortable field.** `_capped_rows` returns a dict keyed by evidence level because a flat list with a `relevance` column got silently re-sorted.
