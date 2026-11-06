---
paths:
  - "frontend/src/**"
---

# Frontend

Moved verbatim from CLAUDE.md; loads when a file matching `paths` is read.

## Practical advice — frontend

- **All URLs live in `api.ts`.** Components call `api.x.y()`; a `fetch` in a component is a smell (the two deliberate exceptions are the streaming assistant read and browser-driven downloads).
- **react-query keys are `['name', id]` arrays.** After a mutation, invalidate *every* key that shows the changed thing — the list, the detail, and the counts. A stale sibling list is the most common bug in this codebase.
- **Tabs talk through `App.tsx`.** Cross-tab jumps are the `navTo*` callbacks passed down as props (`navToImages`, `navToGenealogy`, `navToEvent`, …) plus a `navTarget` the child consumes. There is no global store; don't add one for a single jump.
- **Components are big on purpose.** Keep new UI inside the tab that owns it and lift only what a second caller genuinely needs. What is already shared: pickers (`PersonSelect.tsx`), relative context lines (`familyContext.tsx`), `@` mentions and one-line mention fields (`mentions.tsx`), document **and event** descriptions (`DescriptionField.tsx`, parameterised by owner), tree geometry (`treeGeometry.ts`), Markdown rendering (`markdown.ts`), caret popups (`caretPopup.ts`), connections-graph layout (`graphLayout.ts`).
- **Prefer the field that already exists to a new one beside it.** Text produced *about* a document belongs in its description, not in a field of its own: the description is already editable with mentions and citations, already searched, already exported, and `ai/tools.py`'s `_doc_dict` hands the assistant the whole of it with every document it lists. A parallel field buys nothing and creates two things that must be kept in step — the same failure as the second copy below, one layer down. `DocumentReadButton.tsx` is the worked example: the vision reading is appended to the description, and `transcript_pages` stays the batch reader's alone.
- **The second copy is the bug.** When the same interaction exists on two screens, extract it *then* — not later. Every inconsistency the user has had to report here (a mention list showing relatives on one screen and bare names on another, a rich description editor on one screen and a plain textarea on another) was a near-copy that drifted, and each was cheaper to prevent than to reconcile. If a screen needs the same thing shaped slightly differently, parameterise the difference instead of forking the component.
- **Layout maths is the exception to "keep it in the tab".** `treeGeometry.ts` and `graphLayout.ts` have one caller each and still live outside their component, because a pure function taking data and returning coordinates can be *run and measured* — against a copy of a real project, outside the browser — and in a repo with no test suite that is the only way to check a layout beyond looking at it. If you write one, keep it free of React and of `api.ts` imports so it can be imported by a plain Node script.
- **A text field whose values repeat is `VocabInput`, not an `<input>` or a `datalist`.** Occupation, religion, nationality, education, cause of death and title already are; which columns count is a registry (`FIELD_SOURCES` in `backend/field_values.py`), and the frontend never names a column. `SuggestInput` is the **one** dropdown implementation — `PlaceInput` and `VocabInput` are wrappers that supply options and row decoration and nothing else. Do not register names or event titles: a name field is not a vocabulary, and offering existing people while a new person is being typed invites picking the wrong one.
- **A place field is `PlaceInput`, never a bare `<input>`.** It offers what the project already uses, so the same village stops accumulating a spelling per typist. The comma levels (`house number, settlement, region, country`) are split **server-side** in `backend/places.py` and arrive already divided — never parse a place string in a component, and never add a place column without adding it to `PLACE_COLUMNS`.
- **Three renderings are never done by hand:** strings through `useT()`, dates through `formatPartialDate()` / `monthNames()` with `useDateLocale()`, names through `displayPersonName(person, nameOrder)`.
- **Markdown bodies** render through `renderMarkdown()` into a container classed `note-content` (reading rhythm) or `note-preview` (clamped card excerpt). Those two classes carry the spacing; don't add margins on the container instead.
- **Styling is Tailwind v4 utilities on a dark palette**, matching the surrounding component. No CSS files per component, no UI kit.

## Traps

- In `markdown.ts` the citation rule eats link forms if the order changes.
- Tree card size lives in `treeGeometry.ts` only; a second copy makes the exported PNG disagree with the screen.
- Event photo strips are capped by `ROW_PHOTO_LIMIT` / `EDITOR_PHOTO_LIMIT` in `EventTimeline.tsx`. `EventEditor` is shared by three tabs, so a number hardcoded in one of them is a cap that only some screens have.
- Anything popup-anchored to a textarea caret goes through `caretPopup.ts`, not the field's own rect.
- **Markdown escapes what it thinks is code, including your injected anchors.** A line indented four spaces past its surroundings becomes `<pre><code>`, so a model that over-indented one continuation line produced person references rendering as literal `<a href=…>` text. Indented code blocks are switched off in `markdown.ts`; fenced blocks still work. Never assume HTML injected before a Markdown parse survives it.
- **A new modal's panel must call `stopPropagation()` on its own click.** `useBackdropClose` in `modalBackdrop.ts` closes whenever a click's mousedown and click share a target — it never checks that the target *is* the backdrop. A panel that omits it closes on every button inside it, and the symptom is not "the modal is broken": it is the app apparently dumping you back on whatever tab was underneath. Every other modal in the repo already does this; grep for `stopPropagation` in a new one before believing it works.
