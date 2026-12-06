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
- **Looking the accession up (#504).** An explicit **Look up** button, not a
  lookup on open: opening the panel still sends nothing, so the promise above
  stands, and a user who has typed an accession is never searched for. Look up
  asks `https://rest.uniprot.org/uniprotkb/search` (checked 2026-12-05,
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
  `found`, `none` or `failed`, never an accession, gene or organism. UniProt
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
  checkbox the user can clear turns its boost off. The list is in the flow, at
  most eight rows. The dialog has one fixed size (90vw to 72rem by 85vh to
  60rem, flex column, the 3D area taking the rest), the list is an overlay
  under the box with its own single scrollbar, and the message lines reserve
  their space, so nothing moves when the list opens or closes. Ranking adds
  a name match (gene equal to the typed word, a protein-name word equal to it,
  or the `/product` phrase in the name) below length, since many unrelated
  proteins share 396 residues and `tet*` also matches tetrakisphosphate. The
  organism boost is offered only for a binomial that is not a plasmid or
  synthetic construct. Checked in a browser: the `tet` gene of a 396-residue
  CDS lists P02981 first, the dialog height is identical before and after
  the list opens, and the dialog itself does not scroll.
  **Prefill: option (a).** With no `db_xref`, the box starts with the feature's
  own name (`/gene`, else `/product`, else its name; `searchText` in
  `target.ts`), but the first search waits for a focus or an edit
  (`armed`): opening the panel still sends nothing, so the stage-1 promise
  holds, while the user's record text goes out only after they engage with the
  box, as gene text goes to NCBI only when typed. Searching on open was
  rejected because it would break that promise for every opening of the panel.
  The explicit Look up button (above) remains for the `/protein_id` path.
  Analytics: `structure / suggest`, outcome only (`found`, `none`, `failed`).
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
  `menu`), `fetch`, and `fetch-failed` (named by the failure kind), and `lookup` (named `found`, `none` or `failed`). Never the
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
