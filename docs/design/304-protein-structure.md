# 304. Protein structure (#363)

## What was asked

For a point mutant a scientist wants to see where the residue sits. Fetch the
predicted structure from the AlphaFold DB (EBI) by UniProt accession for a
selected CDS or a protein document, show it in a 3D panel, and mark the
residues of the selection.

## Decisions

- **What leaves the browser for the model: a UniProt accession, nothing
  else.** Typed by the user, or read from a `db_xref` (`UniProtKB/Swiss-Prot:`
  or `UniProtKB/TrEMBL:`) on the selected feature (for a protein document, on
  the selected feature, else the first one that has one). No sequence, and no
  lookup from a sequence. Requests carry no cookies and no referrer
  (`alphafold.ts`). The AlphaFold DB is asked only on Fetch. This makes EBI
  the second third-party host beside NCBI; CLAUDE.md's Backend bullet and the
  CSP (`connect-src`, item 163) say so. (Stage 1 also promised that opening
  the panel sends nothing at all; that held until 2026-12-05, see "Search on
  open" below: the feature's own name now goes to UniProt as the panel opens.)
- **Looking the accession up (#504; changed in #505).** First an explicit
  **Look up** button, so that the `/protein_id` never went out unasked. The
  maintainer found the button a step too many, and #505 (2026-12-06) removed
  it: the lookup now runs as the panel opens, for a CDS with a `/protein_id`
  and no `db_xref` accession, sending that identifier only (version dropped;
  never the `/gene` or the organism, which the lookup code can use but the
  panel no longer passes). On a match the box is filled and the name search
  is skipped; on none, an ambiguity or a failure, a compact note ("...Entries
  are listed by name instead") shows in the reserved status strip and the
  name search on open follows as before (it waits for the lookup, so only one
  of them is in flight). Typing in the box aborts the lookup. Fetch stays a
  press. The lookup asks `https://rest.uniprot.org/uniprotkb/search` (checked 2026-12-05,
  `Access-Control-Allow-Origin: *`; `fields=accession,sequence,reviewed`) first
  by the CDS's `/protein_id` (version dropped: `xref:refseq-ID OR xref:embl-ID`;
  a versioned id finds nothing), then by `/gene` plus the record's organism
  (`gene_exact` and `organism_name`, genus and species only). Only that
  identifier or those names are sent, with no credentials and no referrer.
  A candidate counts only if its sequence passes `matchModel`, the rule the
  highlighting uses; among matches the reviewed (Swiss-Prot) ones win, TrEMBL
  is taken only without one, and if more than one is left in that tier it is
  ambiguous and nothing is filled. The box is filled, Fetch stays a press.
  No sequence-checksum lookup (decided 2026-12-05). Failures are `offline`,
  `network`, `server` or `bad-answer`. Analytics: `structure / lookup`, named
  `found`, `none` or `failed`, never an accession or an identifier (the event
  is now the lookup on open). UniProt
  is the third third-party host, in the CSP `connect-src` and CLAUDE.md.
- **Autocomplete in the accession box (#504).** The main path: as the user
  types a gene or protein name, `uniprotkb/search` is asked (debounced 400 ms,
  from three characters, aborted when superseded, never for text that parses
  as an accession) for `(gene:w* OR protein_name:w*)` per typed word, fields
  `accession,protein_name,gene_primary,organism_name,length,reviewed`. The
  dropdown (the NCBI gene box's list classes and keyboard handling: arrows,
  Enter picks, Escape closes the list only) shows accession, name, gene,
  organism, length and reviewed; an entry whose length equals the CDS's says
  "same length as this protein". Picking fills the box; Fetch stays manual and
  the post-fetch `matchModel` check is unchanged. Only words the user typed are
  sent, plus, while the box is unedited, the feature's `/product`. Ranking is
  done in the browser: entries whose length equals the CDS translation's first
  (the strongest sign: a search for `tet` otherwise lists human TET3 above the
  396-residue E. coli tet protein), then reviewed, then the record's organism
  (metadata or a source feature's `/organism`, never "synthetic construct" and
  the like), then UniProt's order. To get the exact-length entries even when
  the text matches many longer ones, the search first asks
  `(text) AND length:[L TO L]` and, when that fills fewer than eight rows, the
  plain query too, merged without duplicates (two requests per search, both
  carrying only the typed words and a number). The organism is never sent; a
  checkbox the user can clear turns its boost off. The list is an overlay
  under the box, about eight rows, with its own single scrollbar (the layout
  is in "Layout" below), so nothing moves when it opens or closes. Ranking adds
  a name match (gene equal to the typed word, a protein-name word equal to it,
  or the `/product` phrase in the name) below length, since many unrelated
  proteins share 396 residues and `tet*` also matches tetrakisphosphate. The
  organism boost is offered only for a binomial that is not a plasmid or
  synthetic construct. Checked in a browser: the `tet` gene of a 396-residue
  CDS lists P02981 first, the dialog height is identical before and after
  the list opens, and the dialog itself does not scroll.
  **Prefill.** With no `db_xref`, the box starts with the feature's own name
  (`/gene`, else `/product`, else its name; `searchText` in `target.ts`).
  The `/protein_id` is resolved on open (above).
  Analytics: `structure / suggest`, outcome only (`found`, `none`, `failed`).
- **Search on open (user decision, 2026-12-05).** The prefilled name is
  searched as the panel opens: no click, no keystroke and no debounce for
  that first search, the box focused so the arrow keys and Enter work on the
  list at once. The first version (option (a)) made the first search wait for
  a focus or an edit, to keep the stage-1 promise that opening sends nothing;
  the user asked for the list without the click ("can the autocomplete run
  immediately without clicking in the input?") and decided that sending the
  feature's own name on open is fine. What goes out on open is what a click
  sent before: the name in the box and, while it is unedited, the feature's
  `/product`, with the protein's length as a number; never the sequence, and
  never the organism, which still only ranks in the browser. Nothing is sent
  on open when the feature has a `db_xref` accession (an accession is nothing
  to search for: the box shows it and Fetch is the next step), when the name
  is under three characters, or when nothing is selected. It stays abortable
  (the first keystroke aborts it) and later searches stay debounced. Fetch
  stays a press and the post-fetch `matchModel` check is unchanged. The
  guide, FAQ, README, SECURITY.md, `llms.txt` and CLAUDE.md say so; no
  analytics event changed (`suggest` now also counts the search on open).
- **Layout (2026-12-05, after a screenshot from the user).** The first dialog
  gave most of its fixed size to the controls and a paragraph of grey text,
  and squeezed the 3D view, the point of the panel, into what was left. Now a
  grid of four rows in one fixed size (up to 84rem by 64rem, the window less
  its 16 px margin; never under 26rem tall, so a short window scrolls the
  backdrop, the one scrollbar): a head (title, what is selected, **What is
  sent**, Close), one line of controls (box, Fetch, the organism
  checkbox), a status strip, and the view, which takes the rest (868 of
  1015 px in a 1920x1047 window, 621 of 768 at 1280x800). Nothing moves: the
  list and the What-is-sent note are overlays, the view's box is there before
  a model is, and the status strip keeps two lines (four under 600 px) and
  shows one message at a time, in this order: not an accession, a Fetch
  error, looking up the protein_id, its answer, searching, a search error, what the model is and
  how it matches, else what to do next. The paragraph of what is sent is
  behind the **What is sent** button (`aria-expanded`, Escape closes it
  before the panel; it is still the dialog's `aria-describedby`). The legend
  and the view buttons lie over the view's corners (see "Interaction"). Under 600 px the controls stack above the view,
  which keeps about two thirds of the height (498 of 764 px at 390x780).
  Closing gives the focus back to what opened the panel.
- **Interaction (#505, 2026-12-06).** From the maintainer trying the dialog.
  _Click a residue_: `viewer.ts` sets every atom clickable and the callback
  centres the view on the residue (3Dmol `center`, 400 ms, zoom kept) and
  reports `{name, number, pLDDT}` (the B-factor); the panel labels it over the
  view ("Ala 78 · pLDDT 96, very high"), adding the protein's own number when
  the model's differs (a fragment model). 3Dmol fires a click only when the
  pointer has not moved between press and release, so a drag never clicks
  (checked in the source and by dragging in a browser); the callback also
  ignores buttons other than the main one, and a click on the background hits
  nothing. _Panning_: the real 3Dmol gestures, read from its source and
  checked in a browser, are drag = rotate, **Ctrl-drag or middle-drag = pan**,
  **right-drag and Shift-drag = zoom** (not pan), scroll = zoom, three-finger
  touch = pan, pinch = zoom. The hint over the view names these. For
  trackpads and fingers a **Pan** toggle makes a plain drag pan: capture-phase
  mouse and touch listeners on the box, calling 3Dmol `translate` (whose y
  counts upwards), so the press never reaches 3Dmol's rotate. **Centre on
  marks** (only with marks) zooms to the marked residues plus 8 either side,
  since the bare marks fill the view and crop the side chains. Not done: the
  touch path of Pan was not tried on a device; only mouse events were.
- **Framing.** 3Dmol's `zoomTo` fits the model to the view's height, so in a
  box taller than wide the sides were cropped (seen at 390 px); `viewer.ts`
  steps back by the aspect ratio there, and follows its box with a
  `ResizeObserver`. Hiding the marks restyles without reframing.
- **Accession syntax** is UniProt's documented pattern (`accession.ts`). A
  canonical `-1` isoform suffix is dropped; any other isoform is refused,
  because the AlphaFold DB models the canonical sequence only and would be
  answering a different question.
- **The API**, checked 2026-12-05: `GET /api/prediction/{accession}` returns
  a JSON array, one entry per model, with `sequence`/`uniprotSequence`,
  `sequenceStart`, `entryId`, `pdbUrl`, `cifUrl`, `uniprotDescription`,
  `organismScientificName`. 404 means no model, 400 a malformed accession.
  Both it and `/files/…` answer with `Access-Control-Allow-Origin: *`. We
  take the PDB file (pLDDT is the B-factor) and accept a file URL only on
  `https://alphafold.ebi.ac.uk/files/`.
- **Viewer: 3Dmol.js (BSD-3-Clause)**, behind `src/structure/viewer.ts`, the
  only file that names it. It is a dynamic `import()` run when a model has
  been fetched, so it is a chunk of its own (about 600 kB, not in the main
  bundle); the service worker precaches it with the rest. It draws on WebGL
  (the Canvas-2D rule is for the sequence view and the circular map), as a
  cartoon coloured by pLDDT in the AlphaFold DB's four bands. Its
  string-`eval` (callbacks given as text) and worker (surfaces) paths are not
  used, so the CSP needs nothing beyond the EBI origin; the build prints a
  bundler warning for the `eval` in its source, which is expected.
- **Highlighting never guesses** (`residues.ts`). The protein of the CDS is
  translated with the app's own translation, so reverse-strand,
  multi-segment and origin-spanning CDSs number their codons as they read.
  The model's sequence must have the same length and differ in at most 2 %
  of residues (at least one): an identical protein is marked with no
  remark, a point mutant is marked and the differing residues are named, and
  anything else is reported as different (length or content) and nothing is
  marked. A trailing stop is not a residue. A fragment model's start offsets
  the numbering. If the selection is the whole protein, nothing is marked,
  since marking everything says nothing.
- **Analytics** (item 38): `structure / open` (named `cds`, `protein` or
  `menu`), `fetch`, `cached` (#502), and `fetch-failed` (named by the failure kind), and `lookup` (named `found`, `none` or `failed`). Never the
  accession, a sequence or a protein name.
- **Where it lives**: a Structure… button under a selected CDS (or any
  feature of a protein document) in the feature list, and File ▸ Protein
  structure…. The panel is a dock beside the editor (#503, below).

## Model cache (#502)

A model seen once opens again with no request, offline too.

- **Where**: Dexie version 18 adds `structureCache` (`id, accession,
lastUsedAt`), a new table with no upgrade step. `src/storage/structureCache.ts`
  holds it. A row is one model version, `accession|entryId`, with the parsed
  prediction record (the fields `parsePrediction` returns, not the raw JSON,
  which holds far more than the app uses) and the PDB text. A cached `pdbUrl`
  is checked against the AlphaFold host again when read.
- **Staleness**: a cached model is used as it is; a model is a published
  version, so there is no timer. The status line says "From this browser's
  copy, so nothing was sent" with a **Refresh** button that refetches and
  replaces the row. A newer `entryId` for the same accession replaces the old
  row, so one version per accession is kept.
- **Cap**: 50 models and 100 MB (models are about 0.2 to 3 MB, so the count
  binds first). Past either, the model opened longest ago is evicted (every
  open of a cached model stamps `lastUsedAt`); the model just stored is never
  evicted, and one larger than the cap is not kept.
- **Failure**: every function fails soft. A quota error or an IndexedDB that
  fails (a private window) returns "not cached" and "not kept", and the panel
  works from the network as before, with no message.
- **Clearing**: the Storage and backup panel lists the count and size of the
  cached models, with **Clear cached models**.
- **Not user data**: the cache holds public third-party data only, never a
  sequence of the user's. `backup.ts` names its tables one by one and
  `structureCache` is not among them, so it is neither backed up nor restored
  (a backup naming it is ignored); it is not in the document list either.
  Tests pin both.
- **Offline**: a cached model opens with the panel offline. Offline and not
  cached, the existing "You are offline" message stays.
- **Analytics**: `structure / cached` (a model opened from the copy); no
  accession.

## Changed residues, a live panel, local context (#503)

- **What "unedited" means**: the model's sequence, not the document's undo
  history. `matchModel` already compares the protein with the model and lists
  the differing residues (same length, at most 2 % of them); `changedResidues`
  only adds the amino acid each side has (`Ala78Val`: model, protein's own
  number, protein). The history would need the CDS to be tracked through
  edits that move it, and says nothing about a protein opened as it is; the
  model is what the panel already trusts. The cost: a natural variant that
  differs from the UniProt entry is marked too, which the guide says.
  Insertions, deletions and frameshifts change the length, so `matchModel`
  refuses them and nothing is mapped (the panel says the residues cannot be
  matched); the alignment that maps them was built afterwards (#506, below).
  Reverse-strand,
  multi-segment and origin-spanning CDSs go through `translateCds` as before
  (tested on an edited two-segment CDS on each strand).
- **Colour**: green `#00a651` (`CHANGED_COLOUR`), because the pLDDT bands use
  blue, light blue, yellow and orange and the selection is magenta. Where a
  residue is both selected and changed, green wins. Legend entry "Differs from
  the model"; the status strip names up to six ("Differs from the model
  (green): Arg2Lys, ...") and then "and N more". Hide marks hides both.
- **Live, as a dock, not a modal.** The dialog was already a pure function of
  the editor state (target, marks, match were `useMemo`s over the document and
  selection), it was only modal, so nothing could change under it. Making it a
  dock was cheap: the backdrop no longer dims or takes the pointer
  (`pointer-events: none`), the panel is a 38 rem column on the right at full
  height with `aria-modal="false"`, the editor shortcuts work again, and an
  Escape from an element outside the panel is left to the editor. A "Re-read
  selection" button was rejected: it would sit on a modal that hides the
  editor, and a stale view the user must remember to refresh is the failure to
  avoid. Under 600 px the dock fills the screen and is modal as before (no room
  beside the editor), the one case where the marks cannot change under it.
  Details: the loaded model keeps only the model and file; the match is derived
  from the current protein, so editing the CDS re-compares at once. When the
  selection leaves every CDS the last target is kept (no empty panel after a
  click on bare DNA) but shown without marks, with a plain note in the head and
  status strip. A different CDS selected is compared with the loaded model
  and, if it is another protein, says so. It does not refetch.
- **Local context** (`src/structure/context.ts`, pure TS): pLDDT is the
  B-factor; exposure is the Shrake-Rupley accessible surface (128 golden-spiral
  points, 1.4 Å probe, Bondi radii C 1.70 N 1.55 O 1.52 S 1.80, heavy atoms as
  AlphaFold files have them) of the residue over the amino acid's theoretical
  maximum (Tien et al. 2013), banded buried < 20 %, partly exposed < 50 %,
  else exposed. A neighbour-count proxy was not used because the exact value
  for one residue costs one pass over the atoms. Neighbours: residues, except
  the two next in sequence, with any atom within 5 Å of a side-chain atom
  (glycine: its alpha carbon). The change in words uses Zamyatnin volumes
  (similar under 10 Å3, slightly under 30, much from 60), charge at pH 7
  (D, E negative; K, R positive; H neutral) and Kyte-Doolittle (similar under
  1). Shown as a block under the view, a row of fixed height (9.6 em, 13.5 em
  under 600 px) so a click moves nothing, headed by the caveat "Context only:
  the model shows the unchanged fold, and this does not predict the effect of
  the mutation". No ΔΔG, no server call, no "damaging" ranking.
- **Validation**: unit tests on a hand-made fragment (known neighbours, an
  isolated atom's full sphere, a fully ringed atom's zero, a residue wrapped by
  14 others buried). Against Biopython `ShrakeRupley` (2000 points) on 45
  random atoms of mixed elements: total 843.0 against 852.9 Å2, a 10-atom
  subset 205.4 against 208.1 (1 %, the sampling error of 128 points). No real
  AlphaFold file is committed: the one-off check of a real model was done in
  the browser (below), since the AlphaFold files host answered a command-line
  fetch with 403 and the fix would have been to spoof a browser.
- **Time**: measured under Node on synthetic protein-density models: 400
  residues, parse 10 ms, one residue's context 2 to 11 ms; 3000 residues
  (24 000 atoms), parse 63 ms once per loaded model, context 9 to 10 ms. Under
  the 50 ms line for a typical protein and a click, so no worker; the 3000
  residue parse is the one place that crosses it, once, at load.
- **Analytics**: none added (the existing `fetch` and `cached` events cover it).

## Trial, 2026-12-06 (#503): placement, click-to-select, timeout, spin

- **Placement.** The dock covered or squeezed the editor. In the side-by-side
  view (not stacked, not a phone) the panel is the map's pane (`App.tsx`,
  `structureInPane`; the same component with `pane`), so the sequence view keeps
  its width and nothing is saved or restored: the view stays "both", the map is
  just not drawn while the panel is open. In any other view, including one
  chosen while it is open, it docks and the app pads its right edge
  (`app--docked`). Backup if this is not liked: keep the dock and collapse the
  sidebar to its rail while the panel is open.
- **A click selects the codon.** `codonRange` (residues.ts) is the inverse of
  `residuesInSelection`: a residue to the range its three bases span (forward
  strand, reverse-strand codons included, a wrapping range across the origin;
  `null` when a join splits the codon, then the view only centres). Only with a
  matching model (the model number less the offset is the protein's). The
  selection names no feature, so the panel pins the CDS it was made in
  (`pin`) for as long as the selection is exactly that codon; without it two
  overlapping genes would swap the protein under the click.
- **Centre on marks** centres on the selected residues alone (the changed ones
  only when nothing is selected): 3Dmol's `zoomTo` centres on the middle of the
  box, which for two distant sites is neither.
- **Lookup of the selected protein.** The `/protein_id` lookup and the box's
  hint follow the CDS selected now, not the one the panel opened with.
- **UniProt timeout.** 10 s (`UNIPROT_TIMEOUT_MS`), then "UniProt did not
  answer in time"; the caller's own abort stays silent. A hung host left the
  panel on "Searching" for minutes.
- **Spin** (viewer `setSpin`): a toggle, off by default, one turn in 30 s about
  the centre of the view (the marks after Centre on marks); a press, touch or
  scroll on the view stops it; off under `prefers-reduced-motion`; only while
  the canvas is visible.

## Marks across an insertion, deletion or frameshift (#506)

- **Where**: `src/structure/indel.ts` (the mapping and its words),
  `matchModelWithIndels` in `residues.ts`. `matchModel` is unchanged and is
  tried first, so a protein of the model's length takes the same path as
  before; the panel and nothing else calls the new one. The UniProt candidate
  search (`lookup.ts`) still calls `matchModel`, so it still ranks and accepts
  only entries of the protein's own length: it does not guess at an indel in a
  protein it is only searching for, and the user types the accession.
- **Method.** Common prefix and suffix first. If they cover the whole shorter
  protein it is a plain insertion or deletion, and the placement is exact.
  Otherwise the stretch between them is aligned (`alignPairwise`, global,
  BLOSUM62, BLAST gap costs: the core aligner, nothing new) when it is at most
  250 000 cells, so it cannot stall the main thread; a larger one is left
  unmapped. The aligned columns give the pairs, the substitutions among them
  (at most 2 % of the model, the rule `matchModel` uses; more is an unmatched
  stretch) and the gaps. Nothing is guessed about a protein that shares less
  than 10 residues at its ends with the model (`MIN_SHARED`): it is refused
  with `matchModel`'s length reason, so an unrelated protein that happens to
  start with Met is never taken for a frameshift of the model.
- **What is marked.** Selected residues map through the alignment; residues
  with no counterpart are left out and counted ("N selected residues have no
  position in the model"). Substitutions are green as before. A model residue
  the edit deleted is green too (it is the edit's site, and an in-frame
  deletion would otherwise mark nothing); an insertion is not drawn, since its
  residues have no position and marking its neighbours would be a guess.
  A click in the view selects the codon only when the model residue has a
  protein residue (`proteinResidueOf`), and the picked residue's label uses it
  instead of the fixed offset.
- **Frameshift tail.** A suffix of fewer than 3 residues is a chance match, not
  an anchor (one in twenty garbage tails ends in the model's last residue), so
  the protein is followed to the first residue that differs, which is set
  against the model's as the site (named and green), and the rest is reported
  as not following the model. A protein cut short by a stop codon is the same
  rule with nothing after the site, and reads as a deletion at the end. The
  frameshift is recognised by its shape, not by the DNA: a compensating
  frameshift with a long matching suffix is aligned as a stretch, and, when its
  garbage window has more than a few differing columns, left unmatched between
  its two ends.
- **Repeats.** A pure insertion or deletion can sit anywhere from
  `shorter - suffix` to `prefix` (one place when they are equal). When there is
  more than one, the residues it could cover are left unmapped on both sides
  (the residues of a run are the same amino acid, but which number a selection
  falls on is not known), and the panel says the edit is in a repeat. The
  aligner would pick one placement arbitrarily, so it is not used here.
- **Tests**: `indel.test.ts` (insertion, deletion, same length unchanged,
  frameshift, first and last residue, repeats, an aligned stretch, an
  unalignable one, refusals, and an edited CDS read through `translateCds` on
  each strand, in a join and across the origin), and the dialog test for
  the origin-spanning CDS (a point mutant, and a codon deleted, with the
  selection across the origin), an insertion and a frameshift.
- **Not done**: no HGVS-style name for an insertion or deletion
  (`p.Ser13_Val15del`) and no marking of the insertion's neighbours. Both are
  displayed plainly instead.
