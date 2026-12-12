---
version: alpha
name: "Mnemosyne"
description: "A local-first desktop app for one family's photographs, documents and genealogy, used by the person who keeps the family archive."
colors:
  primary: "#9333ea"          # brand-500: the main action
  on-primary: "#ffffff"
  secondary: "#a855f7"        # brand-400: focus borders, selected state, person links
  tertiary: "#d97706"         # amber-600: citation marks; amber-300/400 for warnings
  neutral: "#09090b"          # zinc-950: the page behind everything
  surface: "#18181b"          # zinc-900: panels, modals
  surface-raised: "#27272a"   # zinc-800: inputs, cards, hover rows
  border: "#3f3f46"           # zinc-700
  on-neutral: "#f4f4f5"       # zinc-100: primary text
  on-neutral-muted: "#a1a1aa" # zinc-400: the lowest text colour that passes AA on every surface
  error: "#f87171"            # red-400
  success: "#10b981"          # emerald-500
  link-page: "#38bdf8"        # sky-400: scan page references
typography:
  display:
    fontFamily: "Syne"
    fontSize: "1.5rem"
    fontWeight: 700
    lineHeight: 1.15
  headline:
    fontFamily: "Geist"
    fontSize: "1.125rem"
    fontWeight: 600
    lineHeight: 1.3
  body:
    fontFamily: "Geist"
    fontSize: "0.875rem"
    fontWeight: 400
    lineHeight: 1.5
  label:
    fontFamily: "Geist"
    fontSize: "0.75rem"
    fontWeight: 500
    lineHeight: 1.35
rounded:
  sm: "4px"     # rounded: tags, small chips
  md: "8px"     # rounded-lg: buttons, inputs, cards (the default)
  lg: "12px"    # rounded-xl: panels
  xl: "16px"    # rounded-2xl: modals
  full: "9999px" # avatars, face crops, pills
spacing:
  xs: "4px"
  sm: "8px"
  md: "12px"
  lg: "16px"
  xl: "24px"
components:
  button-primary:
    backgroundColor: "{colors.primary}"
    textColor: "{colors.on-primary}"
    typography: "{typography.label}"
    rounded: "{rounded.md}"
    padding: "6px 12px"
  input:
    backgroundColor: "{colors.surface-raised}"
    textColor: "{colors.on-neutral}"
    borderColor: "{colors.border}"
    focusBorderColor: "{colors.secondary}"
    rounded: "{rounded.md}"
---

<!-- Google Stitch DESIGN.md format (version alpha). Derived on 2026-12-12 from frontend/src/index.css and the Tailwind utilities the components actually use; it records the current system, it is not a new direction. It may evolve: change the theme and this file in the same commit. -->

## Overview
A dark, quiet workroom for a family archive: old photographs and handwritten registers are the colour on screen, and the interface stays in graphite and one violet accent so they keep the attention. What only this product has: real faces, real scans, real family trees. The UI frames them and does not compete with them.

- **Audience and use:** one archivist per family, on a desktop or laptop, in long sessions (tagging faces, transcribing, building the tree).
- **The one action:** depends on the tab; each tab has one primary button in brand violet, the rest are neutral.
- **Mode:** Operate everywhere. Dense, familiar patterns; the brand lives in the violet accent, the Syne display face and the film-grain texture.
- **Voice:** matter-of-fact, warm, never cute. Hungarian uses the informal *te* ("Kattints…", "Adj hozzá…"), consistently.
- **Off limits:** decoration on top of photographs; colour that competes with a scan; real names or data in any example or screenshot.

## Colors
- **Surfaces step by lightness, not by hue:** zinc-950 page → zinc-900 panel → zinc-800 input/card/hover → zinc-700 border. Neutrals are Tailwind's zinc.
- **Brand violet** (`brand-*` in `@theme`, index.css) is the only accent: brand-500 fill for the primary action, brand-400 for focus borders, selection and person mentions, brand-300/200 for text on dark.
- **States:** red-400 error, amber-300/400 warning and citation, emerald-500 success, sky-400 scan-page links. Never colour alone: pair with an icon or a word.
- **Contrast checked (WCAG 2.2 AA, on zinc-900):** zinc-100 16:1, zinc-300 12:1, zinc-400 6.9:1, brand-300 6.7:1, red-400 6.4:1, white on brand-500 5.4:1 — all pass. brand-400 as text is 4.5:1, borderline; use it for borders and large text, brand-300 for small text.
- **Known debt:** `text-zinc-500` (3.7:1 on zinc-900) and `text-zinc-600` (2.3:1) fail AA for normal text and are used widely for secondary lines. New code uses zinc-400 for secondary text; zinc-500/600 only for disabled or purely decorative text. Raise existing ones when touching a screen.
- No light theme.

## Typography
- **Geist** for everything working (UI, body, numbers); **Syne** (`font-display`) only for a few display headings, where its wide, slightly odd shapes give the brand its voice. Keep it rare.
- Root size 17px (`html` in index.css). The working scale is small: `text-xs` is the most used size, `text-sm` for body, `text-lg`/`text-xl` for headings. Long-form text (notes, transcripts) renders through `note-content`, which owns its own rhythm.
- Tabular figures (`tabular-nums`) where years or counts line up in columns.
- **Hosting:** currently loaded from Google Fonts in `index.html`. For a local-first, privacy-minded app this sends the user's IP to Google on every launch and breaks offline; self-hosting both families (both are OFL) is an open improvement.

## Layout
- Full-height app shell (`h-screen`), a tab bar, one large component per tab, side panels and modals over it.
- Spacing rhythm on the 4px grid, dense: gaps of 4–12px (`gap-1`…`gap-3`), controls `px-3 py-1.5`.
- Density is high on purpose: the archivist compares many faces, rows and records at once.

## Elevation & Depth
Hierarchy comes from surface steps and 1px zinc borders. Shadows appear only on things that float above the shell (modals, popovers, the assistant panel): `shadow-2xl`, no coloured glows except the deliberate `shadow-brand` on the assistant launcher. A fixed film-grain overlay (`body::after`, 2.8% opacity) gives flat surfaces tactility; keep it under 4%.

## Shapes
`rounded-lg` (8px) is the default for buttons, inputs and cards; `rounded-xl`/`rounded-2xl` for panels and modals; `rounded-full` for faces, avatars and pills. Nest concentrically: an inner element's radius is the outer one minus the padding.

## Components
- **Buttons:** one primary (brand-500 fill, white text) per view; secondary is zinc-800 fill with zinc-200 text; quiet icon buttons are zinc-400 text that lightens on hover with a zinc-800 background.
- **Inputs:** zinc-800 fill, zinc-700 border, brand-400 border on focus. Repeating values use `VocabInput`/`PlaceInput`, people use `PersonSelect` (see CLAUDE.md).
- **Focus:** many inputs set `focus:outline-none` and rely on the border change; every new control needs a visible `focus-visible` state.
- **Reference chips** in rendered Markdown (photo, gallery, document) are bordered zinc-800 chips that turn violet on hover (index.css).
- **Modals:** zinc-900 panel, `rounded-2xl`, `shadow-2xl`; the panel stops click propagation (`modalBackdrop.ts`).
- Every list a person is picked from shows life summary and close relatives under each name.

## Do's and Don'ts
- Do: let photographs and scans carry the colour; the UI stays neutral around them.
- Do: one violet primary action per view.
- Don't: add a second accent hue, gradients on surfaces, or text below zinc-400 for anything the user must read.
- Don't: hand-roll a component that already exists (`SuggestInput`, `DescriptionField`, `PersonSelect`).

## Motion
Short and functional: colour transitions on hover (`transition-colors`), 150–300ms. The assistant panel has the only signature motion (slide-in 260ms, fade-up 220ms on `cubic-bezier(0.22, 1, 0.36, 1)`, a breathing caret, a slow shimmer on the empty-state heading), and all of it is switched off under `prefers-reduced-motion` in index.css. New motion follows the same rule.

## Platforms
Web UI in a desktop browser window opened by the packaged app (Windows, macOS). The theme lives in `frontend/src/index.css` (`@theme` brand scale, fonts, Markdown and assistant styles) and in Tailwind v4 utilities in the components; there is no component library and no per-component CSS.
