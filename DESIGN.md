---
version: alpha
name: "Mnemosyne"
description: "A local-first app for one family's photographs, documents and genealogy, and the hub where relatives look at it together. Main style: Alap (Default), dark and light."
# The dark values have the plain names, the light ones end in -light. Rounded to hex; the source is
# frontend/src/looks.css, in oklch.
colors:
  primary: "{colors.action}"
  page: "#0f0d13"
  rail: "#141117"
  sheet: "#19161c"
  popover: "#1d1a21"
  raised: "#232028"
  line: "#302c34"
  edge: "#7d7884"
  ink: "#f1eff3"
  soft: "#b6b2bc"
  action: "#8747d7"
  on-action: "#ffffff"
  link: "#c6a9fc"
  focus: "#c6a9fc"
  danger: "#c9302d"
  warning: "#e8a95c"
  success: "#1f855d"
  provenance: "#e2b075"
  page-light: "#f3f3f6"
  rail-light: "#eaeaef"
  sheet-light: "#ffffff"
  popover-light: "#ffffff"
  raised-light: "#ececf1"
  line-light: "#d8d8df"
  edge-light: "#7f7f8c"
  ink-light: "#1a1924"
  soft-light: "#4d4b58"
  action-light: "#8747d7"
  on-action-light: "#ffffff"
  link-light: "#6c2cb4"
  focus-light: "#7935c6"
  danger-light: "#c22826"
  warning-light: "#a06604"
  success-light: "#157f58"
  provenance-light: "#6a440b"
typography:
  mark:
    fontFamily: "Syne"
    fontWeight: 700
  page-title:
    fontFamily: "Hanken Grotesk"
    fontSize: "1.25rem"
    fontWeight: 700
    lineHeight: 1.25
  section:
    fontFamily: "Hanken Grotesk"
    fontSize: "1rem"
    fontWeight: 600
  body:
    fontFamily: "Hanken Grotesk"
    fontSize: "0.875rem"
    fontWeight: 400
    lineHeight: 1.5
  small:
    fontFamily: "Hanken Grotesk"
    fontSize: "0.78rem"
  phone-title:
    fontFamily: "Hanken Grotesk"
    fontSize: "1.6rem"
    fontWeight: 600
    lineHeight: 1.25
    letterSpacing: "-0.01em"
  phone-heading:
    fontFamily: "Hanken Grotesk"
    fontSize: "1.2rem"
    fontWeight: 600
    lineHeight: 1.35
  phone-body:
    fontFamily: "Hanken Grotesk"
    fontSize: "1rem"
    lineHeight: 1.5
  phone-small:
    fontFamily: "Hanken Grotesk"
    fontSize: "0.9rem"
rounded:
  sm: "3px"
  md: "5px"
  lg: "6px"
  xl: "8px"
  2xl: "12px"
  full: "9999px"
spacing:
  xs: "4px"
  sm: "8px"
  md: "12px"
  lg: "16px"
  xl: "24px"
  control: "2.125rem"
  control-sm: "1.75rem"
  control-phone: "2.8rem"
components:
  button-primary:
    backgroundColor: "{colors.action}"
    textColor: "{colors.on-action}"
    rounded: "{rounded.lg}"
    height: "{spacing.control}"
  button-secondary:
    backgroundColor: "{colors.raised}"
    textColor: "{colors.ink}"
    borderColor: "{colors.line}"
    rounded: "{rounded.lg}"
  button-secondary-light:
    backgroundColor: "{colors.sheet-light}"
    textColor: "{colors.ink-light}"
    borderColor: "{colors.line-light}"
    rounded: "{rounded.lg}"
  field:
    backgroundColor: "{colors.raised}"
    borderColor: "{colors.edge}"
    rounded: "{rounded.lg}"
  field-light:
    backgroundColor: "{colors.sheet-light}"
    borderColor: "{colors.edge-light}"
    rounded: "{rounded.lg}"
---

<!-- Google Stitch DESIGN.md format (version alpha). It describes what is built: the desktop app, and the mock-up in frontend/mockup from which the shared hub will be made. Change a token and this file in the same commit. The brief is docs/specs/2026-12-24-looks.md. -->

## Overview
Photographs on a light table. The interface is a quiet, neutral ground with one violet, so that old photographs, handwritten registers and faces are the strongest thing on the screen, with the lamp off (dark) and on (light).

- **Two settings.** The *style* is Alap / Default (`base`), Album or Ágak / Branches; *dark or light* goes with each. Alap, dark, is what opens when nothing was chosen. Everything here describes Alap unless it names another style; the last two sections before the old relatives' page say what Album and Branches change.
- **The desktop app operates:** one archivist, long sessions, dense screens, mouse and keys.
- **The hub is read and enjoyed:** relatives from 15 to 85, a few minutes at a time, mostly on a phone. **Alap, light, on a phone** is the version older relatives will use by daylight; judge every hub screen there first.
- **One main action per screen**, in violet. The rest is neutral.
- **Voice:** matter-of-fact, warm, never cute. Hungarian says *te*.
- **Off limits:** decoration on photographs, colour that competes with a scan, real names or data in any example or picture.

## Colors
Components name a colour by its meaning, never by a value. `index.css` has the names, `looks.css` the values: form (font, corner, spacing) under `[data-look]`, colour under `[data-look][data-mode]`.

| Token | Dark | Light | For |
|---|---|---|---|
| `page` | `#0f0d13` | `#f3f3f6` | the ground of everything |
| `rail` | `#141117` | `#eaeaef` | navigation, and the bars at the foot of a phone |
| `sheet` | `#19161c` | `#ffffff` | what lies on the page: panels, rows, cards |
| `popover` | `#1d1a21` | `#ffffff` | what floats: dialogs, menus |
| `raised` | `#232028` | `#ececf1` | a control, a hover, an empty portrait |
| `line` | `#302c34` | `#d8d8df` | a divider |
| `edge` | `#7d7884` | `#7f7f8c` | the border of a field, at least 3:1 |
| `ink` | `#f1eff3` | `#1a1924` | text |
| `soft` | `#b6b2bc` | `#4d4b58` | lesser text, still above 7:1 |
| `action` | `#8747d7` | `#8747d7` | the one main button |
| `on-action` | `#ffffff` | `#ffffff` | text on it |
| `link` | `#c6a9fc` | `#6c2cb4` | links, the current place |
| `focus` | `#c6a9fc` | `#7935c6` | the ring of the keyboard |
| `danger` | `#c9302d` | `#c22826` | a destructive fill |
| `warning` | `#e8a95c` | `#a06604` | a warning mark |
| `success` | `#1f855d` | `#157f58` | a mark of success |
| `provenance` | `#e2b075` | `#6a440b` | a source |

- **Light is a drawing of its own, not the dark one inverted.** The page is slightly cool, navigation one step darker, sheets white. What can be filled in or pressed is white with an edge, because grey on a light page looks switched off. In the dark the same things are one step lighter than their ground.
- **Violet** is the main action, the selection, the current place and the focus. Nothing else: not marriages, not decoration.
- **Contrast:** text 4.5:1 as drawn, the border of a field 3:1. `ink` on the page is 16.9 (dark) and 15.7 (light), `soft` 9.3 and 7.7, white on `action` 5.4.
- **Text never fades.** Quieter text takes `soft`; opacity on it falls below AA. Only a control that is switched off may be faint.
- **Never colour alone:** an icon, a letter or a word goes with it.
- **`text-white` only on a filled colour or a photograph.** A neutral control that lights up uses `ink-strong`.
- **`.on-photo` keeps its contents dark in every style and mode.** The whole viewer of a photo has it, not only the picture, or its words are dark on black by daylight.
- Red, amber, green and blue have separate variables for text, border and fill, because by daylight they move in opposite directions. The older `zinc-*` and `brand-*` classes are redefined per style; new code uses the names above.
- Fills and borders stay inside sRGB; canvas and saved pictures read colours with `token()` from `look.ts`.

## Typography
- **Hanken Grotesk** for everything. **Syne** only for the word mark.
- **Desktop:** root 17 px. Body `text-sm`, small print never under 13 px, page title 1.25 rem bold (1.4 rem in the hub), section heads 1 rem in `ink`. Dates and counts have `tabular-nums`.
- **The hub on a phone has four sizes and two weights**, tokens in `frontend/src/hub/hub.css`, and no other:

| Class | Size | For |
|---|---|---|
| `text-title` | 1.6 rem, 27 px, 600 | the name of the page: one on a screen |
| `text-heading` | 1.2 rem, 20 px, 600 | the name of a part of it, of a sheet, of a decade |
| `text-base` | 1 rem, 17 px | what is read, what is typed; in 600 the name of a person, an event, a piece of news |
| `text-sm` | 0.9 rem, 15 px | what is said about them: years, places, relatives, hints; the words on buttons and under icons |

  `text-xs` and `font-medium` of the shared pieces become `text-sm` and 600 there. A line that is more important gets the 600, not another size. Outside the scale are only the mark, the initials in a large portrait and the tree, which is a drawing. `scripts/browser/hub_fits.mjs` fails on anything else.
- **A field** is never under 16 px, or an iPhone enlarges the page.
- **In the phone's tree** a name is 16 px and the years 14 px at full size; from afar the name grows to 21 px and the years go.
- Names wrap; they are cut only in the tree and in a line of relatives.
- The fonts come from Google Fonts. For an app that keeps everything at home they should be served from it; still open.

## Layout
- **Rhythm** of 4 px. Dense in the app (gaps 4 to 12 px); on a phone 1 rem at the edge and space, not lines, between parts.
- **App, computer: one arrangement in every style.** A rail at the left has the project on top, as wide as the rail, the places in two groups with icon and word, and the services at the foot. One bar takes the title, one short fact, search and the actions of the page. A style changes colour, type, corners and how the open tab is marked, never where something stands.
- **The rail folds** to its icons (13.5 rem to 3.625 rem) by its right edge: a click on it, or pulling it past the middle; a small arrow on the edge says so, seen only under the mouse, with the keyboard, and on a touch screen. It stays as it was left; below 1100 px it starts folded. No icon moves when it folds, and a word too long for one line takes two. Folded, every icon shows its word at once, for the mouse and the keyboard. The page takes its new width in one step; only folding slides, 150 ms, because opening would break the words anew at every width.
- **The chosen person** stands beside the tree and its tools, over it in a narrow window (1000 px, in Album and Branches 1100 px). A tab writes its `PageHeader` once and the bar shows it. Where the bar is tight, the search gives way first, then the short fact, the title last.
- **Hub, computer:** the real hub has one arrangement in all styles, that of Default; the mock-up still shows Album and Branches with a menu of their own. The same rail with *Család*, *Fényképek* and *Közös munka*; at its foot whoever is signed in, one press to change dark and light, and signing out.
- **A page of the hub that is read or decided stands in the middle** on a computer, in one of two widths: `reading` (42 rem) for what is read from top to bottom, `list` (64 rem) for lists and comparison. `Column`, `Head` and `Foot` in `frontend/src/hub/bits.tsx` take the same width, so the title begins and the buttons end where the page does; no page sets a width of its own. What is to be done on a page that is otherwise empty lies on a card (`CARD`), as on *Asztali app összekötése* and *Fotót küldök*; on a phone it is the page. The photos, the tree, people and home use the whole width; the door has two halves.
- **Hub, phone:** no bar on top; only home begins with the mark. Elsewhere what one looks at starts at the edge; what one does is at the bottom, within reach of the thumb: five places with icon and word, over them the foot of the page (search, the actions of a person). Behind one's own portrait on the home page is the menu: the work, *Megjelenés* (Világos, Sötét), signing out.
- **Reach:** every target on a phone is at least 44 px. No sideways scrolling from 360 px on. Room for the phone's own edges is `--safe-top` and `--safe-bottom`.
- **A sheet** opens half, over the tree that stays in use; pulled up it is the page, pulled down it closes. Back and Esc close the topmost thing and nothing under it.

## Elevation & Depth
Steps of lightness, then space, then a hairline. A shadow belongs to what floats: `--elevation-raised` for tools over the tree, `--elevation-modal` for dialogs. By daylight a print on the table has a hairline and a soft shadow (`--print-shadow`), because white on near-white has no edge of its own. No glow, no gradient, no grain.

## Shapes
Small corners: 6 px for controls and prints, 8 px for groups, 12 px for dialogs and sheets. Photographs in a grid have none. Portraits are rounded squares, not circles: a print, not a badge. Nested corners are concentric.

## Components
- **The shared pieces are in `frontend/src/ui/`**: `Button`, `IconButton`, `Field` with `Input`, `Select`, `SearchField`, `Checkbox`, `Switch`, `Segmented`, `Tag`, `Avatar`, `Menu`, `Popover`, `Dialog`, `SidePanel`, `Toolbar`, `SelectionBar`, `PageHeader`, `EmptyState`, `Skeleton`, `Toast`, `PhotoGrid`, `Icon`, and for editors `EditWindow`, `EditGroup`, `SaveBar`. With the development server running, `/?gallery` shows each in its states.
- **Button:** `primary`, `secondary`, `quiet`, `danger`. A link that looks like a secondary button has the class `ui-secondary`, a button that looks like a search field `ui-search`; without them they stay grey by daylight beside white ones.
- **A page** is a `PageHeader` (name, one short fact, lesser actions, one primary), a `Toolbar` (filters and search left, the view right), then the content.
- **Icons:** `Icon` only, one 20 px grid and one stroke, no emoji. Without words it needs a `label`.
- **Keyboard:** Tab enters a `Segmented`, a `Menu` or a `PhotoGrid` once, the arrows move inside. Focus is always visible and goes back to where it was.
- **States:** loading is `SkeletonList` in the shape of the content, never the empty state. An empty state says what to do. An error says what happened and how to go on.
- **Fields whose values repeat** are `VocabInput` or `PlaceInput`; people are picked with `PersonSelect`.
- **People:** never a name alone. Years, place and close relatives stand under it on every row.
- **Reference chips** in rendered Markdown are bordered `raised` chips that turn violet on hover.
- **An editor** is an `EditWindow`: `EditGroup`s of labelled fields named as questions (*Mi történt?*, *Mikor és hol?*), at the right what is looked at (photos, people), under them when narrow. The bar with *Mégse* and the one violet *Mentés* stays in view; deleting is at its left. Unsaved changes ask in the same bar, not in another window. Where there is nothing yet, the button to add is the place itself, large and dashed. The editor of a person is the same with `side`: at the right edge, as high as the page and 48 rem wide, in pairs of groups (birth beside christening, death beside burial) that stand under each other when narrow.
- **A new window is a `Dialog`.** `full` is for a window with two sides (a share profile); in a narrow one the sides become two pages. The older ones stop click propagation themselves (`modalBackdrop.ts`).

## The tree
- A person is a **print**: the portrait with the name and years under it. Every couple stands over its child, and the tree is spread out so that this can be seen at once.
- **The chosen person** has a violet edge. **The person the tree starts from** has, in the hub, the one print in the colour of the text: white among dark ones, dark among white ones. In the app a star marks them.
- **Lines are neutral.** `--tree-descent` runs to children, `--tree-marriage` between a couple.
- **On a phone** the four grandparents fit the width and four generations the height. `+2` opens relatives, a minus closes them; by daylight both are white discs with an edge, because a dark disc would be the strongest thing on a face. What is seen is small, what the finger may hit is 44 px.
- Touching a card never moves it; the camera moves only as far as the sheet needs.
- **From afar** (below 0.8) the years go and the first name takes the whole width of its print, as large as its length allows. On a phone of the hub the tree gets no smaller than 0.6, where a name is still 10 to 17 px high; `+2` is 37 px wide there, and the minus is hidden.
- **The whole tree on a phone is a strip** at the foot of a wide tree: everybody a small mark, the largest families by name, the reader's place in violet, and a window over what is on the screen. The thumb drags the window as it drags the years under the photos. *Az egész fa* opens every branch at the smallest size, with the same person in sight.

## Photos
- **The contact sheet:** rows of equal height from edge to edge with 2 px between them, without rounded corners or captions. In the hub a year is written on the photo where it begins.
- **Rows** are 230 px high in the app, 250 px in the hub on a computer and 170 px on a phone.
- **The scale of years** (hub): one bar per year, as long as there are photos; the page follows the thumb. On a phone it stands at the right side, the newest on top as on the page, with the year at the thumb written large beside it; the events have one of decades.
- **An open photo is on black from edge to edge, in both modes.** On a computer the facts stand at the right and the film under it; on a phone everything is below, and a tap hides it.
- **Names on faces** are switched on by a button. On a phone the faces have numbers, and the names are in a row below.
- The leading photo of a page (home, a person, an event) runs to the edges in its own shape.

## Album
An album one turns the pages of. Only what differs from Alap:

| Token | Dark | Light |
|---|---|---|
| `page` | `#26172d` | `#f7f5f9` |
| `sheet` | `#302137` | `#ffffff` |
| `raised` | `#3a2a41` | `#f2eff4` |
| `ink` | `#f4f0f7` | `#281c30` |
| `soft` | `#cdc3d2` | `#554b5c` |
| `action` | `#ebd1ec` | `#632267` |
| `on-action` | `#2d1233` | `#ffffff` |
| `focus` | `#f0d3f1` | `#803385` |
| `leaf` | `#16091b` | `#23132a` |
| `--mount` | `#f0edf2` | `#ffffff` |

- **Type:** Literata for names, titles and dates under photos; Figtree for the rest. Corners 2 to 8 px. Wide margins (`--page-pad` 3 rem).
- **Mounts:** a photograph has a white edge (`--mount`) and the shadow of a card (`--mount-shadow`), with its date under it. **The mounts stay white in the dark**, so the photographs are the lightest things on the screen.
- **The leaf** (`leaf`) is the dark page behind the leading photograph and nothing else. By daylight it is aubergine; in the evening the page itself is, and the leaf is a step darker.
- **The action** is aubergine by daylight and as pale as the mounts in the evening. The ring of whoever is chosen keeps a gap to a mount.
- **Bar and rail:** the title in the bar is large (2.35 rem, Literata); the word of the open tab is underlined, folded its icon.
- **Tree:** oval portraits with the name under them, a marriage is a double line.
- **Person:** a spread beside the tree, the leaf with the portrait at the left and the life at the right. **A photo** opens beside the gallery first.
- **Hub:** photos and events by decade with a row of decades to jump; on a phone events turn like pages.

## Branches
A map of descent. Only what differs from Alap:

| Token | Dark | Light |
|---|---|---|
| `page` | `#0e1517` | `#f5f9f7` |
| `sheet` | `#141e20` | `#ffffff` |
| `raised` | `#1d272a` | `#ecf1f1` |
| `ink` | `#ecf1f2` | `#112527` |
| `soft` | `#aab7b8` | `#445354` |
| `action` | `#dfeaed` | `#102227` |
| `on-action` | `#0e1517` | `#ffffff` |
| `focus` | `#dfeaed` | `#102227` |
| `line-1` | `#76acfc` | `#0871c1` |
| `line-2` | `#fbb961` | `#ad591b` |
| `line-3` | `#3f9b65` | `#07502c` |
| `line-4` | `#ec76b3` | `#ab3b79` |
| `line-0` | `#626b6d` | `#9ca7a7` |
| `on-line` | `#091113` | `#ffffff` |

- **Colour means descent and nothing else.** Each grandparent is a line with a colour (`line-1` to `line-4`), a letter A to D and a family name; `line-0` is for whoever is outside all four. The letter always stands with the colour, and `on-line` is the colour of a letter on a disc. A letter in running text is a step darker by daylight, and the green one a step lighter at night.
- **The lines start from the chosen person**, with nobody chosen from the pinned one; in the hub from whoever stands open on the screen, else from whoever is signed in. Tree, list, key, panel and photos always share that start, and *Ágak: név* says whose lines they are. In the app the tree is drawn again around that person; in the hub it stays where it is and only the colours change.
- **Without known parents there are no lines:** everything is grey and a sentence says why.
- **The action is the ink itself**, light in the dark.
- **Type:** Schibsted Grotesk. Corners 4 to 14 px.
- **Bar and rail:** the open tab has a bar of ink at the edge.
- **The chosen person** (`--person-column`) stays at the right on every tab, and the photos are theirs; with nobody chosen the key of the lines stands there in a wide window. The list of people is the one the tree opens, with rings and letters.
- **Tree:** a round portrait with a ring in the person's lines; from every parent a wide line runs to the child, and lines that meet run on side by side. A marriage is a thin grey line.
- **Photos** have a slim band in the lines of the people on them and open on a table in the colour of the page, not on black.
- **Hub, phone:** the key stands over the places in tree, photos and events and is the filter by line. The timeline has a lane for each line.

## Do's and Don'ts
- Do: let photographs and scans carry the colour.
- Do: look at every hub screen in Alap, light, at 390 px first.
- Do: check a new surface in all six combinations.
- Don't: write a hex value or a mode-dependent class in a component; ask for a token.
- Don't: put a second accent, a gradient or a glow on a surface.
- Don't: build a control that is in `ui/` already.

## Motion
Short, and only where something moves for a reason: colours on hover 120 to 150 ms, a card finding its place 220 ms, a sheet 240 ms, the photo and the tree under the finger without delay. The assistant panel slides in and fades up. Everything is switched off under `prefers-reduced-motion`.

## The page for relatives
`frontend/src/hub/` is the hub as people open it. It takes the tokens above and starts in Alap, light; style, dark or light and language are in *Beállítások*.

- **One arrangement, that of Alap, in all three styles:** the foldable rail on a computer, five places with words at the foot of a phone. Album and Ágak change colours, letters and corners only.
- **A person** begins with the portrait from edge to edge, cut out of its photo. Over the tree the same person is a sheet: half open the face, the name and what can be done; pulled up, everything.
- **The tree and the people on a computer** (`frontend/src/hub/desk/`) are the desktop app's screens in the arrangement of Default, in every style. Above them stands one bar: for an editor how many changes the draft has, the switch between *A vázlatod* and *A közös fa*, *Mi változott?* and the submit button; for an administrator, until they have read it, that a change is live at once; for a viewer nothing. Whoever is changed in the draft has a pencil on their card in the tree and the words *a vázlatodban* in the lists.
- **Photos, events, documents and connections on a computer** are the desktop app's screens too. A photo has no file name there: beside it stand its day, everybody on it by their face with years and relatives, the unnamed ones last with *Ki ez?*, then the events and what is written about it. The box around a face shows only while the pointer is on the face or on its row.
- **Fonts come from the hub** (`hub-public/fonts/`), in the weights the styles use.
- **The mark** (`Mark.tsx`) is the bust of the app beside its name, in the colour of links. It is small over home on a phone and over the guests' page, large at the door, and stands in the rail on a computer.
- **Home on a phone** has one order: the mark and one's own portrait, the name of the family tree as the title, who is greeted; the photo of the day with its event; *Megnyitom a családfát* as the one violet button, search; what waits; what is new; what is coming. On a computer the name of the tree is the title in the bar.
- **At the door** the mark and the name stand over one form; what is wrong stands beside its field, in words.
- The plain link pages (`hub/static/hub.css`) have the values of Alap light written out, because they are served without the build.
- **A face on an open photo:** its frame leads to the person; one without a name asks who it is.
- **Sending:** the chosen photos are the page, large. What is on its way is pale, what has arrived is whole with a tick, what has failed says why. Thanks stand at the top when it is done.
- **The review** goes by person: portrait, years and relatives once, then each change with the old and the new value side by side. New, changed and deleted have a word and a sign and not only a colour. A conflict shows both values with who made them and takes no "accept all". What a deletion takes along stands before the choice. The foot counts what is still open.
- **Going back** to an earlier state asks first and says what will be gone.
- **The guests' page of an event** is the page of sending with the small mark and the name of the event and nothing else, in Alap light.

## Checks
| What | With |
|---|---|
| The values, and telling the lines apart when colour-blind | `scripts/contrast.py` |
| The app as drawn | `scripts/browser/shots.mjs --audit --look <style> --mode <dark or light>` |
| The event editor in its three places, with pictures in every style | `scripts/browser/event_editor.mjs --url … --out <folder>` |
| The mock-up as drawn | `scripts/browser/mockup_shots.mjs --audit --look … --mode … --size 390` |
| The app with mouse and keys | `scripts/browser/flows.mjs --look … --mode …` |
| The mock-up with fingers, mouse and keys | `scripts/browser/mockup.mjs --look … --mode …` |
| Who stands where in the tree, also with several marriages | `scripts/browser/layouts.mjs` |
| The tools of the tree in the app and on the hub: side branches, whole tree, zoom, the bar at 1024 and 1440 px, a family of a thousand | `scripts/browser/tree_controls.mjs --out <folder>` |
| What stands at the first paint, the rail included | `scripts/browser/first_paint.mjs` |
| The hub itself, each role, drawn contrast included | `scripts/browser/hub.mjs` |
| The hub's tree and a person with fingers, and how smoothly the tree moves | `scripts/browser/hub_phone.mjs` |
| That every page and sheet of the hub fits a phone, in both languages, with no size or weight outside the scale | `scripts/browser/hub_fits.mjs` |
| Pictures of home and of what stands before it, in every style | `scripts/browser/hub_home.mjs --out <folder>` |
| The hub's photos, events and sending with fingers, a cut connection, 2000 photos | `scripts/browser/hub_photos.mjs` |
| Photos and documents that cannot be read after they were chosen | `scripts/browser/hub_unreadable.mjs` |
| The hub's tree and people on a computer, and that no call leaves the list | `scripts/browser/hub_desk.mjs --look … --mode …` |
| Its photos, events, documents and connections, and that HTML and SVG are only offered for download | `scripts/browser/hub_desk_rest.mjs --look … --mode …` |
| That every page of the hub that is a column (review, history, members, draft, connecting the app, sending, a guest's page, no tree yet) stands in the middle at 1440 and 1920 px, and fits at 390 px | `scripts/browser/hub_middle.mjs --look … --mode …` |
| The hub's review, history and draft, with fingers and with the keyboard alone | `scripts/browser/hub_review.mjs --look … --mode …` |
