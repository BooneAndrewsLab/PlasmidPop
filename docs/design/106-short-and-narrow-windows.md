# 106. Short and narrow laptop windows

Done in 1.17.5 (#292); point 6 for #296. Seen on a small MacBook in Safari 16.6 with a
circular plasmid in the Both view: five parts of the layout degraded when
there was little height or width. Each fix is a patch to the existing
layout, with no new setting.

1. **Sidebar rail.** Icons alone when the labels do not all fit; see
   item 18 for the measurement.
2. **Header.** Undo and Redo are curved arrows (first the characters `↶` `↷`, drawn as SVG from 1.17.6 because macOS fonts render them as bent arrows, #293), with the name (kept as
   the `aria-label`, so queries by name still work) and the shortcut in the
   tooltip. The planned `⋯` overflow menu for the least-used groups was
   _not_ built: it was only to follow if the icons alone did not stop the
   wrap at about 1100 px, and that could not be checked from the session
   (no browser reached the dev server). Reopen the issue if the `?` still
   drops to a row of its own.
3. **Map labels.** A cut-site label with less room than its full text drops
   its position first (`fitCutLabel`: `AlwNI`, the position left to the
   hover), and is shortened with an ellipsis only when the names alone do
   not fit, so a number is never cut. `+N labels not shown` is hoverable and
   tappable: `renderCircularMap` returns its box and the full text of each
   label left out (`hiddenLabels`), and `CircularMapView` shows
   `hiddenLabelsTip` in the follow tooltip, twelve names and a count. The
   linear view needed nothing: it writes the enzyme name only, never the
   position, and has no count.
4. **Edit bar.** The visible hint is `Insert bases…` with the long text in
   its tooltip. Find is a magnifier and Delete selection a bin (both keep
   their names as `aria-label`; Find is `Find…` so it stays distinct from
   the find bar's own field). Add feature stays text: a `+` would sit
   beside the map's zoom `+`. On a bar narrower than 860 px (a container
   query on `.editbar`, so it follows the pane and not the window) Style,
   Case, Set origin here and Make linear sit behind `More ▾`. The group is
   always mounted, so Alt+Y and Alt+U stay bound, but with `More` closed
   on a narrow bar the menu they open is out of sight.
5. **Storage panel.** `persisted() === true` does not exempt Safari from
   its seven-day cap, so where the cap warning applies
   (`mayBeDroppedAfterAWeek`) the "agreed to keep them" sentence is left
   out (`persistenceSentence`).
6. **A phone on its side (#296, after 1.17.6).** At about 800 x 400 the
   desktop layout applies (wider than `PHONE_QUERY`) and the toolbar took
   four rows, 154 px of 400: the logo and name; File, History, View and the
   three toggles; Format and Edits; the `?`. `SHORT_WINDOW_QUERY`
   (`layout.ts`: at most 1000 px wide and 500 px high) names that window,
   and two changes bring the toolbar to one row of 49 px at 800 x 400 and
   844 x 390, measured in iframes of the dev server:
   - **The toggles go into Format.** `SHOW_IN_FORMAT_QUERY` is the short
     window or the stacked layout's 720 px, where `.toolbar__show` had been
     hidden by CSS with no other way to them but the keys. There the toolbar
     does not render the group, and `FormatMenu`'s `viewToggles` puts
     Complement, Translations and Cut sites first under **Show**, as
     checkbox items with their keys, the same setters and the same
     analytics. A protein, which has none of the three, gets neither. This is
     the edit bar's `More ▾` (point 4) applied to the toolbar, but into an
     existing menu rather than a new one: a fourth menu beside File, Format
     and Edits would cost the row what it saved.
   - **The rest is drawn tighter** in a CSS block on the same query, with a
     601 px floor so the phone's own rules are untouched: smaller padding
     and gaps, the logo at 22 px, the toolbar's own buttons (not those in
     its menus' lists) at 4 x 8 px padding, the name capped at 20vw, and the
     size and shape back under the name as on a phone (the 720 px rule hid
     them only to make room for the toggles). Wrapping stays on, so a name
     or a font that does not fit costs a second row, not an overflow.
     The width cap leaves a wide short window as it was: its toolbar fits on
     one row with the toggles in it. Not measured: a real phone, and the
     36 px buttons of `pointer: coarse`, which the desktop Chrome used cannot
     emulate; at that height the row is about 48 px plus padding. Also seen
     in the same session, unchanged here: at 1280 x 800 the `?` still drops
     to a row of its own (point 2's open question).

7. **Icons up to 1100 px (#489).** At about 1000 px the toolbar still
   wrapped and the `?` sat alone on a second row. File, Format, Edits and
   the three toggles (where they are in the toolbar) render both a drawing
   (`.toolbar__icon`) and their words (`.toolbar__label`) through
   `ToolbarContent`; one media query, 601 to 1100 px, shows the drawings and
   hides the words. No layout JS: the words stay as each button's
   `aria-label` (and tooltip), so nothing is unlabelled. The View
   switcher keeps its words. jsdom does not apply CSS, so the test checks
   only that each button has a name and both parts.

   **The icons were not enough (#489 reopened).** Measured in Chrome at
   1000 px the `?` still wrapped (the row needed about 53 px more; at 1100
   it fitted with about 47 px to spare). A second block in the same
   601 to 1100 px query, placed before the short-window rule so that rule
   keeps its say at 800 x 400, takes the rest from the row: the logo shows
   its mark alone (`.logo` is 27 px wide with `preserveAspectRatio="xMinYMid
slice"`, so the SVG is cut at the mark and keeps its `aria-label`), the
   name and size stack as on a phone, the document block is capped at 160 px
   (the row wraps by the width the name asks for, so the cap has to be on
   the block, with the ellipsis inside it; the full name is in the name
   button's tooltip), and the toolbar gap, side padding and the actions'
   gap are 12, 10 and 10 px. Measured in headless Chrome with the example
   document SYNPBR322: one row at 1100, 1000, 900 and 800 px, with about
   300, 200, 100 and 0 px of free space between the name and the buttons;
   at 780 px the `?` wraps alone again. A 40-character name keeps one row
   down to about 900 px (free space there 23 px). The toolbar is about 8 px
   taller (57 px) because the size now sits under the name.

8. **The name gives way before anything wraps (#494).** Measured in headless
   Chrome and Firefox with SYNPBR322, with and without the edited dot, and
   with an 85-character name, every 2 px from 601 to 1400 px and every
   20 px to 2000: the `?` sat alone on a row at 631-669, 761-799 and
   1217-1263 px (to 875 and 1800 px with the long name), and the buttons
   dropped under the logo and name at 601-629, 721-759 and 1101-1215. The
   row breaks lines by each item's flex base size, which was the name's
   full width (capped at 160 px below 1100), so it wrapped before the name
   was squeezed. Three changes, in CSS and one wrapper:
   - `.toolbar__end` holds `.toolbar__actions` and the `?` as one flex item
     (`margin-left: auto` moved to it), so a row that cannot hold the
     buttons breaks before both and the `?` is never alone. On a phone it
     is `display: contents` and `.toolbar__actions` takes the margin back,
     so the phone layout is unchanged (rects at 320 to 600 px compared
     before and after, with and without a document).
   - From 601 px `.toolbar__doc` is `flex: 1 1 0` with a 4rem floor: its
     base size for the line break is 0, so it grows to fill the row (to its
     160 px cap below the icon range's end) and shrinks to the floor before
     the buttons wrap. `.toolbar__meta` takes `flex-shrink: 100000` with an
     ellipsis, so the size and shape go first and the name keeps its
     letters (a shrink of 100 still took a fraction of a pixel from the
     name, which clipped its last letter).
   - The icon range (File, Format, Edits and the toggles as drawings, the
     mark-only logo) now ends at 1160 px, not 1100: the words' row needs
     about 1130 px with the name at its floor, and a wider font would have
     wrapped just above 1100.

   After: the `?` is never alone, at any width, in both browsers and for
   both name lengths. The buttons still drop to a second row, with the `?`,
   where they truly cannot fit with the name at its floor: 601-649 px (657
   with the long, edited name) and 721-771 px (779). They need about 515
   px (toggles in Format) and 637 px (toggles shown) beside the logo, a
   64 px name and the gaps; making them fit below that would mean tighter
   buttons at widths that fit today, which was left alone.

9. **The view switch is a menu below 900 px (#495).** After #494 the buttons
   still dropped under the logo at 601-649 px (657 with an edited or long
   name) and 721-771 px (779), because the Sequence / Map / Both control is
   about 120 px of the row: the buttons needed about 515 px (toggles in
   Format) and 637 px, and with the menu they are 394 px at 601-720 and 516 px
   at 721-899 (646 px with the control, at 900 and up). Below 900 px
   (`VIEW_MENU_QUERY`, `(max-width: 899px)`, in `layout.ts`) it is one
   `ViewMenu` button, as File, Format and Edits are: it shows the current
   view's drawing (`viewSequence`, `viewMap`, `viewBoth` in `ToolbarIcon`)
   and a caret, is named `View: Map` etc. for `aria-label` and tooltip (with
   the Alt+V hint), and opens a list of three `menuitemradio` items with a
   tick on the current one and the hint under them. The toolbar picks one
   control or the other from `useMediaQuery(VIEW_MENU_QUERY)`; CSS does not
   hide one of two copies, so jsdom and assistive tech see one. Alt+V is
   `useViewShortcuts` and does not care which is shown. The phone's own tabs
   and the protein case (no map to choose, so neither control) are as
   before; a short window (point 6) meets the query only below 900 px, where
   the menu only gives it more room.

   Measured in headless Chrome and Firefox, SYNPBR322, edited (with the dot)
   and an 85-character name, every 2 px from 601 to 1400 and every 20 px to
   2000, at 800, 500 and 400 px of height: before, the row broke at the
   widths above (and at 601-655, 663 edited, with a 400 or 500 px high
   window); after, **one row at every width, 601 to 2000, in both browsers
   and for all three names**, at every height. At 601 px the name block is
   136 px with a 64 px floor, and at 721 px (the toggles appear) 134 px, so
   about 70 px is spare at both; at 900 px, where the three-way control
   returns, the gap to the buttons is 35 px. The two thresholds were left
   where they were: bringing the toggles out of Format at 601-720 px would
   cost about 122 px, more than the 72 px spare, and the icon range's end at
   1160 px is set by the words' row (point 8), which the menu does not touch.
