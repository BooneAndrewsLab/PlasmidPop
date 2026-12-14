# Proteins

A protein opens as a document of its own, with one letter per residue, and
its features (domains, sites, mature peptides) drawn on it as they are on
DNA.

## Opening a protein

- **A protein FASTA file** (`.faa`, or any FASTA file). Each record says what
  it is by its letters: one with letters no base has (E, F, I, L, P, Q, …)
  opens as a protein. A record written only in nucleotide codes (A, C, G, T,
  U and the IUPAC ambiguity codes) is always DNA, even a short peptide that
  happens to be spelt that way, so a DNA file is never taken for a protein.
- **A GenPept file** (`.gp`, `.gpff`): an NCBI protein record, GenBank's
  format with `aa` in the LOCUS line. Its header, references and features
  are read as a GenBank file's are, with feature positions in residues. A
  site listed as `order(...)` (the residues a ligand touches, say) stays an
  `order(...)` and is written back as one.
- **A SnapGene protein file** (`.prot`): its residues, features and notes
  (see [Formats](02-files.md#formats)).
- **File ▸ Open from NCBI…** with a protein accession (`NP_000509`,
  `AAA12345`): the GenPept record is fetched and opens as if you had
  downloaded it (see
  [Opening a record from NCBI](02-files.md#opening-a-record-from-ncbi)).
- **Translate ▸ Open as protein**, from a CDS feature or a frame of a DNA
  document (see below). What the DNA had annotated inside the CDS — a
  domain, a site, a signal or mature peptide, a `misc_feature` marking a
  motif — comes with it, on the residues those bases code for. A feature
  that runs past the CDS keeps the part inside it and is marked partial
  there. What is about the DNA itself (a promoter, an intron, a primer site)
  is left behind.
- **New**, and choose **Protein**, to type or paste one.
- **Pasting residues** with nothing open, without a FASTA header at all:
  they open as a protein when the text is shaped like a sequence — one block
  or wrapped lines, of at least ten letters. Nearly every letter is an amino
  acid, so a sentence would pass the alphabet; the shape is what keeps
  prose out. Text written only in nucleotide codes is still bases.

## What a protein has, and what it does not

The sequence view shows the residues with the ruler counting them, and the
toolbar says `147 aa, protein`. Features, Find, Style, Case, Undo, History,
Compare with… and share links all work as they do for DNA. Find looks for
residues as well as feature names: `X` in what you type matches any residue,
and `B`, `Z` and `J` either of the two they stand for.

Everything that reads DNA is gone rather than greyed out: the map and the
view switcher, the Complement, Translations and Cut sites toggles and their
keys, Reverse complement and Make circular, and the Enzymes, ORFs, Translate,
Primers, CRISPR and Cloning tabs, the GC content track, sticky ends and
dam/dcm methylation, and **Detect features**, whose parts are DNA. A protein is not offered as a template,
insert or vector on the Bench. Typing takes residues only, and residues do
not paste into DNA, nor bases into a protein: translate DNA first.

A protein downloads as GenPept (`.gp`) from **File ▸ Download GenPept…**, and
as protein FASTA (`.faa`) from **Export sequence as FASTA**.

## Aligning two proteins

The [Align](11-align.md) tab works in front of a protein: paste or drop
another protein — residues, a protein FASTA record or a GenPept file — and
it is aligned against the document, globally or locally. Two differences
from a DNA alignment:

- **It is scored by BLOSUM62**, the matrix protein comparisons are usually
  read against, so a conservative substitution counts in favour rather than
  against. The match line says which is which: `|` the same residue, `:` a
  substitution the matrix thinks likely (`K` against `R`, `L` against `I`),
  `.` one it does not. Gaps cost what BLAST charges for a protein.
- **There is no second strand** to try, so nothing is said about one and the
  alignment is never reported as a reverse complement.

## The Protein tab

The **Protein** tab gives, for the whole protein or the residues selected:

- **Length** in residues.
- **Molecular weight**, from average residue masses plus one water.
- **Theoretical pI**, from the pK values of Bjellqvist et al., with the
  N-terminus's pK depending on the first residue, as ExPASy ProtParam
  computes it, and the **charge at pH 7**.
- **The extinction coefficient at 280 nm** in water (Pace et al., 1995):
  5500 per Trp and 1490 per Tyr, plus 125 per cystine when every pair of Cys
  forms one. Both values are given, with the absorbance of 1 g/L (Abs 0.1%)
  for each. A protein with no Trp, Tyr or Cys has none, and says so.
- **Composition**: how many of each residue, and what share.

These are computed as ExPASy ProtParam computes them, and agree with it. A
stop (`*`) is not counted as a residue. Ambiguous residues (B, Z, X) are
weighed by an average and given no charge, and the tab says the numbers are
then estimates.

## Back-translate

At the foot of the Protein tab, **Back-translate** writes DNA for the
protein, with the same host, codon choice, enzyme sites and GC and run limits
as [Recode a CDS](09-translate.md#recode-a-cds-for-a-host). A stop (`*`) is
added at the end when the protein has none. It reports the CAI and any limit it
could not meet; **Open as DNA** opens the result as a new document with the CDS
annotated, and the DNA is translated again first to check it gives the protein.
A protein with ambiguous residues (X, B, Z) has no codon for them and is
refused. The protein document itself is not changed.

## Open as protein

In a DNA document's **Translate** tab:

1. Under **CDS features**, click **Open as protein** beside a CDS. The protein
   opens in a new tab named after the CDS, on its Protein tab. It is the
   CDS's translation as drawn under it in the sequence view: its own genetic
   code (`/transl_table`), `/codon_start`, `/transl_except` (a
   selenocysteine shows as `U`), every piece of a `join`, and the reverse
   strand read from its reverse complement, and the residue two bases at a
   partial 3′ end give when they fix it (see
   [Translation](09-translate.md)). The stop that ends it is left off; a stop
   inside it stays, as `*`, since it is what the bases say.
2. Or select a stretch of DNA and click **Open as protein** on one of the six
   frames. That frame's translation opens as it stands, stops and all, named
   after the document, the range and the frame, and read with the genetic
   code chosen in the tab.

The protein carries the DNA's organism, and a comment saying what it was
translated from. The DNA is not changed.

## Protein structure

**File ▸ Protein structure…**, or **Structure…** under a selected CDS (or any
feature of a protein document) in the Features tab, shows the structure the
AlphaFold DB predicts for the protein, with the residues you selected marked.

1. Select the CDS, or the bases of the codons that interest you (a point
   mutant's site, say), then open the panel. For a protein document, select
   the residues. The panel does not block the editor: in the side-by-side view it
   takes the map's place (the map is back when you close it), in other views
   it sits beside the editor. Select something else, or edit the sequence, and
   the marks follow (below). On a phone it fills the screen instead, so choose
   first.
2. The **UniProt accession** is filled in when the feature has a `db_xref`
   such as `UniProtKB/Swiss-Prot:P69905`; otherwise type one (`P69905`; a
   non-canonical isoform is refused), or type a gene or protein name. Without
   a `db_xref` the box starts with the feature's `/gene`, else `/product`,
   else its name, and the list of UniProt entries whose gene or protein name
   starts with those words opens by itself, the box ready for the arrow keys;
   edit the text (three characters or more) to search again. Entries with exactly your
   protein's number of residues come first ("same length as this CDS"), then
   those named like your text (or the `/product`), reviewed ones, and those of
   the record's organism, which a checkbox switches off (offered only for a
   real species, not a plasmid or "synthetic construct"). Pick one with the
   mouse, or the arrow keys and Enter; **Fetch** stays yours to press, and the
   sequence check still runs after it. With a `/protein_id` and no `db_xref`,
   the panel first looks the identifier up at UniProt as it opens ("Looking up
   the protein_id…" above the view) and, if it finds the one entry whose
   sequence is your protein, fills the box with that accession and skips the
   name search; if not, it says so and lists entries by name as above. It
   never presses Fetch.
3. Press **Fetch**. The model is drawn, whole, as a cartoon coloured by
   AlphaFold's confidence (pLDDT): blue is very high, orange very low. Drag to
   turn it, scroll to zoom, and hold Ctrl while dragging (or drag with the
   middle button) to pan; the hint over the view says so. **Pan** makes a plain
   drag pan instead, for a trackpad or a finger. **Spin** turns the model slowly
   (about one turn in 30 seconds) about the centre of the view, so after
   **Centre on marks** the marks stay in sight; a click, touch or scroll on the
   view stops it, and it does nothing when your system asks for reduced motion.
   Click a residue to centre the
   view on it and select its codon in the sequence view (for a protein
   document, the residue), so you can see where to mutate it: a label names it (for example "Ala 78 · pLDDT 96, very high"),
   with your protein's own number too when the model's numbering differs; a
   click on the background does nothing, and a drag never counts as a click. A
   residue in a codon that a join splits is centred but not selected, and
   nothing is selected while the model and your protein do not match.
   **Reset view** frames the whole model again, **Centre on marks** (shown when
   residues are marked) centres and zooms on them with their surroundings (on the selected
   residues, or on the ones an edit changed when nothing is selected), and
   **Hide marks** takes the magenta off to show the confidence colours
   underneath. The line above the view says which model it is and how it
   matches your protein.

**The `/protein_id` lookup.** As the panel opens on a feature with a
`/protein_id` and no `db_xref`, it sends UniProt (`rest.uniprot.org`) that
identifier, without its version. A hit is used only if its sequence is your
protein by the rule below; a reviewed (Swiss-Prot) entry is preferred, an
unreviewed one taken only if no reviewed one matches. If none matches, or
several equally good ones do, the panel says there is no confident match and
fills nothing. Typing in the box stops the lookup.

**What is sent.** When the feature has a `db_xref` accession, opening the
panel sends nothing. Otherwise, a `/protein_id` is sent to UniProt
(`rest.uniprot.org`) as the panel opens, only that identifier. When that finds
nothing (or there is no `/protein_id`) and the box starts with the feature's
name, opening the panel sends that name (its `/gene`, `/product` or name, and
the `/product` with it while the box is unedited) to UniProt for the list;
after that, the words you type. Never the sequence, and never the organism,
which only ranks the list in your browser. Fetch sends the accession to the
AlphaFold DB at EBI (`alphafold.ebi.ac.uk`). The sequence never leaves your
browser. The panel's **What is sent** button says the same. The viewer
(3Dmol.js) loads when a model is shown.

**Offline, and the copies kept.** A model you have fetched is kept in this
browser (the AlphaFold DB's record and model file, public data; never your
sequence), up to 50 models or 100 MB, the one opened longest ago going first.
Press Fetch for it again and it opens from this browser's copy, with nothing
sent and no connection needed; the panel says so, and **Refresh** asks the
AlphaFold DB again. A model not seen before needs a connection. The copies are
not part of a backup (they can be fetched again); **Clear cached models** under
Storage and backup on the start screen removes them. A browser that will not
keep them (a private window) just fetches each time.

**Which residues are marked.** Those of the selected codons (read as the
translation under the CDS reads them, on either strand, across a join or the
origin), in magenta, and the residues your protein has changed, in green. The
panel stays open (in the map’s place, or beside the editor) and reads the document as it is now, so the
marks follow the selection and your edits; if the selection leaves every CDS,
the last protein stays in view with no marks, and the panel says so, rather
than keep marks that no longer describe the selection. They are marked only
when the model's sequence is your protein: identical, differing by a few
substitutions, or (below) with an insertion or deletion in it. If the protein
is not the model's, the panel says so and marks nothing rather than mark the
wrong residue. Selecting the whole protein marks nothing.

**Marking a mutant.** The model's sequence (what UniProt has) is taken as the
unedited protein. Where your CDS translates to a different amino acid, the
residue is green, the legend says "Differs from the model", and the line above
the view names it as `Ala78Val`: the model's amino acid, the residue number in
your protein, yours (a fragment model adds its own number). A point mutant, or
a few of them (up to 2 % of the length), is what this covers. A natural variant that differs from the UniProt entry is marked the same way: the comparison is with the model, not with your earlier edits.

**An insertion, a deletion or a frameshift.** The protein then has another
length than the model, so it is lined up with the model first: the residues
both share at the start and the end settle a plain insertion or deletion, and a
small stretch that differs on both sides is aligned with the pairwise aligner
(protein scoring). What has a counterpart is marked and numbered as before. What
cannot be mapped is said in the line above the view, and is never marked:

- _Inserted residues_ have no position in the model ("3 residues inserted
  (protein residues 13 to 15) have no position in the model"). If you selected
  them, the panel says how many selected residues have no position.
- _Deleted residues_ are the model's, so they are green, in the model's
  numbering ("Deleted from the protein (green): model residues 13 to 15").
- _A frameshift_ changes every residue after the first changed codon (so does a
  new stop codon, which also shortens the protein). The protein is followed up to
  the first residue that differs, which is named and green; the panel says the
  rest "no longer follows the model" and leaves it unmarked. A protein cut short
  by a stop codon is a deletion at the end.
- _A repeat_ (the same residues several times in a row) hides where an
  insertion or deletion sits: the residues it could have moved over are left
  unmarked, and the panel says the edit is in a repeat.
- _A stretch too different_ to line up (more than a few substitutions between
  the matching ends, or too long to align in the page) is left unmarked.

A protein that shares less than ten residues at its ends with the model, or
differs everywhere, is still not the model's, and the panel says so. The list
of UniProt entries still ranks by the same number of residues as your protein,
so for a protein with an insertion type the accession (or pick the entry) and
press Fetch.

**The context block.** Under the view, for the residue you clicked (else the
first changed residue, else a single selected residue): its pLDDT; how exposed
it is, as the share of its surface a water-sized probe can reach (buried under
20 %, partly exposed under 50 %, else exposed); the residues within 5 Å of its
side chain (not its two sequence neighbours; the first twelve are named); and,
for a changed residue, whether the new amino acid is larger or smaller, how its
charge changes (histidine counted as neutral) and whether it is more
hydrophobic or hydrophilic on the Kyte-Doolittle scale. It is worked out in
your browser from the model's coordinates; nothing is sent. It is context and
not a prediction: the model shows the unchanged fold, the numbers describe that
fold, and nothing here says whether the mutant folds, is stable or works. There
is no stability value and no ranking of mutations as harmful.

**What it is for.** It is a map of where things sit in the folded protein,
which helps with a few bench decisions:

- _Placing a mutation_: whether the residue is in a helix or a loop, near an
  active site or an interface, buried or on the surface.
- _Tags and truncations_: orange and yellow (low-confidence) stretches are
  usually disordered ends and linkers, which are safer places for a tag or a
  cut than a well-folded end.
- _Constructs_: domain boundaries show where to start and stop a clone for
  expression or purification.
- _Choosing residues_: a surface residue to label or mutate without upsetting
  the fold.
- _Explaining a result_: a first guess at why a mutant fails, for instance a
  buried hydrophobic residue changed to a charged one.

**What it cannot tell you.** The model is the wild-type protein. It does not
predict what your mutation does, and neither do the marks or the context block:
a point mutant folds in the model exactly as the wild type does, and AlphaFold-type predictors are not reliable at showing
the effect of one substitution. Likewise an insertion, a deletion or a frameshift is shown against the unchanged fold: the green residues say where the protein differs, not how it folds with the change. It is weak for disordered regions, complexes,
ligands and multimers, and it needs a UniProt entry, so a synthetic or heavily
engineered protein may have none. Treat it as context for a decision, not as
evidence that a mutant will work.
