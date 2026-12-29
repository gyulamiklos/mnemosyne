# The mock-up of the shared hub

A clickable page with an invented family, to choose a look with (`docs/specs/2026-12-24-looks.md`). Nothing is saved, no server is needed, and it is in no build that ships.

- **Data first:** `python3 scripts/sample_archive.py <folder> --web frontend/mockup/data` (30 MB, not in git). `scripts/try-looks.sh` makes it when it is missing.
- **Open it:** `npx vite`, then `/mockup.html`; or `npm run build:mockup` and any web server on `mockup-dist/`. A file opened from disk does not work, because browsers load no modules that way.
- **Links:** `?look=album&mode=light&role=editor&size=phone`, and the place after `#`, for instance `#/tree?sheet=11`.
- **Check it:** `node scripts/browser/mockup.mjs --look album --mode light [--out <folder>] [--only tree,photos]`; pictures and contrast with `node scripts/browser/mockup_shots.mjs`.
- **Dark and light** are those of the app (`src/look.ts`), in the bar and where a reader changes them: `ModeChoice` in the menu of a phone, `ModeButton` or `useOtherMode()` in a shell.

**Pieces that became real live in `src/hub/`** (`frame.tsx`, `Sheet.tsx`, `Scroller.tsx`, `bits.tsx`, `PhotoRows.tsx`, `Shell.tsx`, `Door.tsx`, `route.ts`). The mock-up imports them, so a change there changes the hub; run `scripts/browser/hub.mjs` too. `data-arrangement` on the frame says whose arrangement is drawn: here that of each look, in the hub always `base`.

## Making a look

Colours come from the tokens of `looks.css`, so that a screen works in both modes; no fixed colour in a component or in the `.css` of a look, except on a photograph.

Put screens into `looks/<name>/` and name them in `looks.ts`. What a look does not draw is the plain screen from `screens/` in its tokens, so it works at every step. A screen gets the same props as the plain one it replaces.

| Need | Take |
|---|---|
| The family and questions about it | `useFamily()`, `useFamilyOf(id)`, `kinOf()` |
| Who is signed in, home, search | `useSession()`, `useHome()`, `useSearch(text)` |
| Editing, the draft | `useEditForm(target)`, `useEditing().keep()`, `useDraft()` |
| Review, settling, sending | `useProposals()`, `useReview(id)`, `useChangeText()`, `useUpload()`, `useAnswers()`, `useSending()` |
| The tree | `useTree(person, cardSize)` and `<TreeStage>`: the look gives `renderCard`, `renderHandle`, `renderLines`. A node has `role` and `line` (2 father, 3 mother, 4 to 7 the grandparents), which colours can follow. `childPath(…, 'curve')` draws curves |
| A photo over everything | `<PhotoStage>`; the look writes the controls and `renderName` |
| Rows of photos, a face | `<PhotoRows>` (`frame` for a white edge, `below` for captions), `<Portrait>` |
| Something over the page | `<Sheet>`; opened with `useOverlay(name).open()`, never with a state of its own, or the back button does not close it |
| Which place is current, counts | `usePlaces()` |

Rules that are easy to miss:

- **`wide:` instead of `md:`.** The design has the size of its frame, which may be a phone on a wide screen. In code: `useWide()`, `useFrame()`. No `vh`, no `position: fixed`.
- Room for the phone's edges is `var(--safe-top)` and `var(--safe-bottom)`.
- Texts are in `texts.ts`, in both languages.
- Never a name alone: years and relatives go with it (`yearsOf`, `lifeLine`, `useRelatives`).
- `looks/base/`, `looks/album/` and `looks/branches/` are finished examples. What only CSS can say is in the `.css` file of each, imported by `mockup.css`.
- **A couple stands over its child** when the card size has `families`, the room between two families. All three set it.
- **State that outlives a page** (Branches: the picked line, the chosen person) goes into `Around`, which a look can put round all its screens. Branches also provides the app's `LinesContext` there; without it rings and letters draw nothing. Its lines start from whoever stands open on the screen, else from whoever is signed in.
- The tree itself (`camera.ts`, `layout.ts`, `TreeStage.tsx`) and the photo viewer live in `src/hub/`, where the real hub uses them; here are only the wrappers that put the invented family in.
- The coloured lines of a tree are `tree/streams.ts`, pure and measured by the script. They need `face` in the card size, so that handles stay at the portrait.
- Hooks for that CSS: `.person-face` (the portrait in a list), `.toasts`, and `data-far` on the tree while it is too small to read more than a name.
- Keep the `data-…` marks listed in `scripts/browser/mockup.mjs`, and the Hungarian names of the buttons, or change the script with them.
