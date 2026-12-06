# 304. Protein structure (#363)

## What was asked

For a point mutant a scientist wants to see where the residue sits. Fetch the
predicted structure from the AlphaFold DB (EBI) by UniProt accession for a
selected CDS or a protein document, show it in a 3D panel, and mark the
residues of the selection.

## Decisions

- **What leaves the browser: a UniProt accession, nothing else.** Typed by
  the user, or read from a `db_xref` (`UniProtKB/Swiss-Prot:` or
  `UniProtKB/TrEMBL:`) on the selected feature (for a protein document, on
  the selected feature, else the first one that has one). No sequence, no
  lookup from a sequence, so no UniProt search either. Requests carry no
  cookies and no referrer (`alphafold.ts`). Opening the panel sends nothing;
  Fetch does. This makes EBI the second third-party host beside NCBI;
  CLAUDE.md's Backend bullet and the CSP (`connect-src`, item 163) say so.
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
  `menu`), `fetch`, and `fetch-failed` (named by the failure kind). Never the
  accession, a sequence or a protein name.
- **Where it lives**: a Structure… button under a selected CDS (or any
  feature of a protein document) in the feature list, and File ▸ Protein
  structure…. The panel is modal and reads the selection as it was when it
  opened; select residues, then open it.

## Not done here

- Caching fetched models in IndexedDB for offline use: it needs a new Dexie
  version, and the backup and migration tests that go with one, so it is its
  own issue.
- Marking an edit (a mutation made in the editor) rather than the
  selection, and a live update of the marks while the panel is open.
