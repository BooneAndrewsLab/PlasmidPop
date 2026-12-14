# Primers

The **Primers** tab designs PCR primer pairs for a selected region, checks
primers you already have, and keeps your own list of primers,
[My primers](#my-primers), with where each of them binds on the document.
The tab itself is short — the selection, a quick check, the primers already
on the document — and the work is done in the
[primer workspace](#the-primer-workspace), a larger panel beside the map.

Melting temperatures use the nearest-neighbour method (SantaLucia 1998,
unified parameters) at 500 nM oligo and 50 mM monovalent salt. They are
good to about ±2 °C for ordinary PCR primers; adjust for your buffer.

## The Primers tab

- **Selection** names the current selection (`251–350 · 100 bp`) and
  **Design primers…** opens the workspace on its Design page for it. With
  nothing selected it opens the workspace all the same: pick a feature
  there, or switch to cloning an insert into this plasmid, which needs no
  selection. Once a
  design has been made, **Last design · 10 pairs ›** reopens the workspace on
  its Results.
- **Quick check** takes a pasted primer and gives its length, Tm, GC content
  and whether it ends in a GC clamp, with where it binds on the document
  (each site previewed in the views; click one to select it). **Full check ›**
  opens the workspace's Check page, which adds the warnings and the actions.
  The Cloning tab's PCR boxes have a **Check ›** that fills Check with their primer.
- **On this document** lists the document's `primer_bind` features with their
  strand and position; click one to select it.
- **My primers…** opens the workspace on your list.

## The primer workspace

The workspace takes the sidebar's place, widened, with the map live beside
it: a design is judged by where it lands, so the map stays in view and
follows every click. The sequence view yields to it in the Both view and
comes back when it closes; the boundary between the map and the workspace
can be dragged like the other pane boundaries, and is remembered. A rail
down its left edge names its six pages — **Design**, **Results**, **Batch**, **Check**,
**Clone check** and **My primers** — each with a heading of its own and a
count where there is one; `↑` and `↓` on the rail move between them.

The workspace is a region of the window, not a dialog: nothing is greyed
out behind it, the map and the toolbar keep working, and `Escape` closes it
only while the keyboard is inside it (an open **Settings** folds first). Its
**✕** closes it too, as does choosing another sidebar tab. `Escape` and **✕**
take you back to the tab whose link opened the workspace (the Cloning tab's
**Clone an insert into this plasmid ›**, for one), or stay on the Primers tab
when it was opened from there. The Primers tab offers the last design to come
back to, with everything as it was left. On a window narrower than about 1000 px the workspace takes the whole
area under the toolbar; on a phone it fills the screen, with the pages as
tabs across the top, and **Primers** is one of the tabs under **Details**. In
both of those the map cannot be beside the workspace, so a **Map** strip
across its top draws the whole document as one ribbon — the features, the
selection and whatever the page is previewing — and follows every click;
its label folds it away and brings it back, and a short window starts with
it folded.

## Designing primers for a region

1. Select the region to amplify in either view, through the origin of a
   circle too: the Design page gives the target as the status bar does,
   `591–20 · 30 bp` on a 600 bp plasmid. **Target** offers two ways of
   choosing it:
   - **Selection**: whatever is selected, live — click the map or the
     sequence and the target follows. When the selection is exactly a
     feature, its name is given (`lacZα 146–469 · 324 bp · reverse strand`).
   - **Feature**: pick one of the document's features from a list; it is
     selected for you. A later click elsewhere takes over, as above.

   While a target is selected, the two stretches the designer will search —
   the forward primer's window before it and the reverse primer's after it,
   as **Settings** sets them — are drawn in the views as previews.

2. Click **Design primers**. The workspace goes to **Results**. Until
   something is selected the button is off, with "Select a region or pick a
   feature" beside it to say why.
3. Up to ten pairs are listed in a table, best first: the rank (**#**),
   the product size, the Tm difference (**ΔTm**), then each primer's bases
   5′→3′ with its Tm and GC content, and **Spec.**, the pair's specificity
   (see [below](#checking-specificity-with-ncbi-primer-blast)). Click a
   column heading to sort by it, again to turn the order round. The box
   above the table narrows the rows to the pairs with a run of bases
   (`acgtac`, four or more), a position inside a site or the product
   (`150`), or a rank (`#3`); the chips keep only the pairs with **ΔTm ≤ 1**
   °C, a **GC clamp** on **both** primers, or **No hairpin** (no hairpin with a ΔG below −1 kcal/mol). The count
   says how many of the pairs are shown.
4. Select a pair — click its row, or with the keyboard in the table press
   `↓` and `↑` (`Home`, `End` for the first and the last). The pair is
   drawn in both views without touching the document: the two sites as
   dashed arrows pointing the way each primer reads, and the product
   between them as a bracket (see [Previews](03-viewing.md#previews)). The
   product is selected too, so the views scroll to it and the status bar
   gives its length. Pointing at another row shows that pair for as long
   as the pointer is there, so candidates can be compared without
   annotating anything. Under the table the selected pair is given in
   full: each primer's bases, length, Tm, GC content, position and whether
   it ends in a GC clamp, and the checks — the free energy (ΔG, kcal/mol) of
   each primer's best hairpin and self-dimer, of the best dimer between the
   two (**cross-dimer**), the 3′-end pairing of each primer in bases and
   the 3′ pairing between the two (**cross**), and **elsewhere**, whether either
   primer would also anneal somewhere else on the document. Under the checks
   a line says whether the pair would give a
   [secondary product](#secondary-products-from-partial-annealing-sites) on
   the document, and lists each one if so. Untick **Show
   on map** to take the drawing and the selection off while keeping the
   pair selected; closing the workspace takes them off too. If you have
   selected something else in the meantime that selection is yours and is
   left alone.
5. **Add both** annotates the pair as `primer_bind` features
   (the primer sequence goes in a `/note`), so the sites are on the map and
   saved with the file. Unlike showing it, this is an edit: it goes into the
   History as one step, and one **Undo** takes both back.
6. **Save both** keeps the two primers in [My primers](#my-primers), named
   after the document (`pUC19 fwd 1`, `pUC19 rev 1`), with the target, Tm
   and GC content in their notes. **Copy** puts both oligos on the
   clipboard, a name and the bases a line each, ready for an order form.

On a phone the table is a list of rows — rank, product, ΔTm and the two
Tms — and the selected row opens out into the same detail; **Sort by** is
a list above it.

**Export .xlsx**, next to the count above the table, downloads the pairs
as an Excel workbook (it works in LibreOffice and Google Sheets too). The
file holds the rows as they are shown, so the current sort and filter
apply, and each pair keeps its rank. It has three sheets: **Results**, with
the table's columns (product in bp, Tm in °C, GC in %) but the primers in
full; **Primers**, one row per oligo with its name (`pUC19 fwd 1`), bases,
length, Tm and GC, ready to paste into an order form; and **Design**, which
names the template, the target, the settings now in force (they may have
been changed since the pair was designed), how many pairs are in the file,
and the sort and filter. Numbers are numbers, so Excel can sort and
calculate on them. The button is off when no pair is shown. The file is
`<document name>-primer-results.xlsx`; it is made in your browser and is
only a download. The export is of what is shown, not of every pair the
design found: clear the filter first to get them all.

If nothing qualifies, select more flanking sequence, look further from the
selection, or loosen the settings.

A design belongs to the sequence it was made on. If you edit the bases, reverse
complement, or change the topology or origin, the list is cleared, because
the coordinates and oligos no longer fit; select the target and design
again. Adding or editing annotations leaves it alone. Selecting something
else while on Results keeps the list but takes its preview off the map, and
**Target changed — Design again** at the top goes back to Design for the new
selection; the Design page's **Last design** line goes the other way.

## Batch design

**Batch**, the rail's third page, designs many primer pairs from a table
instead of one at a time: a row for each region or each point mutation, run
one after another, with the results in a table and the oligos saved together.
It is on the workspace's rail, so on a phone, where the workspace is not
offered, it is not there. The tutorial
[Batch: many primer pairs and many inserts at once](../tutorials/batch-primers.md)
walks through it with a sample plasmid.

The **Method** select at the top says what a row is designed as: **Primer
pairs**, which is what the rest of this section describes, or one of the three
cloning recipes, **Restriction sites**, **Golden Gate part** and **Homology
ends**, which put each row's insert into one vector
([below](#cloning-many-inserts-into-one-vector)).

A line over the results says what they were run with (for example _Restriction
sites into pLig-Vector (EcoRI/BamHI)_, or _Primer pairs on_ a template). The
results always belong to what is on the page: change the rows (typing, a paste,
a file, **Generate scan rows**), the method, template, vector, enzymes, kit or
overlap, or the primer **Settings**, and the results, the pool check and the
order and protocol actions are cleared, and a run in progress is cancelled with
its finished rows discarded. **Design** again to get them for the new input.
When the run used primer Settings other than the defaults, the line names them
(_Primer pairs on BP-Plasmid; changed primer settings: Dimer ΔG −2.5_).

**The rows.** Paste them from a spreadsheet into the **Rows** box (tab-,
comma- or semicolon-separated), or **Upload a table…** (CSV, TSV or an Excel
`.xlsx`; a workbook's first sheet with a header row is read). The first row
names the columns, in any order, spelled loosely as a primer list's are:

- `name` (required, used once; a repeat, without regard to case, is a bad row);
- `template` — an open tab or a loaded record, by name; blank means the one
  picked under **Template**, which starts as the document in front;
- `region` — where to design, as `100-250`, as a GenBank location
  (`complement(100..250)`, `join(...)`, a range across the origin of a plasmid)
  or as a feature's name;
- `change` — the bases that replace the region, which makes the row a
  point-mutation design (back-to-back primers, as the Cloning tab's mutagenesis
  makes them); `-` or `del` in it deletes the region;
- `tm` and `size` — a Tm to aim at (a window of 5 °C either side for a pair, the
  target Tm for a mutation) and the longest product, for this row only.

Other columns are kept as notes and ignored; columns that only the cloning
designs use (`left`, `right`, `enzyme`, `kit`, `include_start`, `include_stop`)
are read and the row says it left them alone. A row with only bases and no
region cannot be designed here, since a pair needs a target to flank.

The page checks the table as you type: **2 rows ready, 1 row with a problem and
not run**, and the rows with a problem are listed under it with their line
and what is wrong (a template that is not open, a region past the ends, bases
that are not IUPAC letters). The rest run. At most **96 rows** are designed at
once; rows past that are counted, not looked at, so split a longer table.

**Load templates…** reads GenBank or FASTA files whose records can then be
named in a `template` cell, beside the open tabs, for a batch across several
plasmids without opening each one.

**Generate scan rows…** fills the table for a scan: pick a gene (a coding
feature of the template), the residue every codon becomes (alanine by
default) and, for a long gene, a window of the protein with **From** and
**Through**. It writes one ordinary row per codon (`gene_K12A`, the codon's
region and the new codon, the nearest one, so the fewest bases change),
replacing the table, so you can edit or delete rows before running. Codons that
cannot be a row are left out and counted: already that residue, a stop, or
split by an intron.

**Design N rows** runs the table. Each row is its own request to the analysis
worker, so the page stays usable and the results table fills as rows finish,
with a progress bar and **Cancel**, which keeps the rows already done (a
change to the input discards them instead, as above). A row
that cannot be designed (no pair meets the criteria, no such template) is
listed as **failed** with the reason, and the others go on. The criteria are
the Settings'. The batch and its results stay with the document while you
visit other pages and come back; they are kept only in this page's memory, never
saved, and a reload starts clean.

**The results.** One row each: a status chip (**designed**, **warnings** or
**failed**), the name, both oligos, their Tms, the product's size (for a
mutation, the new plasmid's) and the first warning. Click a column to sort;
`↑` and `↓` move the selection. A pair row shows its **best** pair, as Results
lists it first; design the region on the Design page to see the others.
Selecting a row shows both oligos in full under the table and, when it was
designed on the document in front and that has not changed, draws the pair on
the map as Results does.

- **Open product** on a mutation row opens the template with the change made as
  a new tab (a scratch one, kept when you edit or save it).
- **Save all to My primers** keeps every designed oligo, named `name fwd` and
  `name rev`, with a note of the template; oligos already there under the same
  name and bases are skipped.
- **Order sheet…** opens a small dialog that turns the designed oligos into a
  plate-format CSV, described below.

**Pool check.** Under the results, once a run is over, a summary reads all the
oligos together: names used twice, identical bases under two names, cross-dimers
stronger than ΔG −6 kcal/mol (most stable first) and the spread of the Tms.
Two primers only form a cross-dimer if they are in the same tube, so for pairs
that go into separate reactions the dimer line is a hint, not a fault; it
matters for oligos you pool. Primers designed for neighbouring regions of one
template often pair with one another, since they overlap in sequence.

**The order sheet.** **Order sheet…** (enabled once a run has designed oligos)
lists every designed oligo, two per row (`name fwd`, `name rev`, as Save all
names them; a mutation's two primers likewise), as a CSV with the columns
`plate,well,name,sequence,length,scale,purification,notes`. The sequence is
upper case, 5′ to 3′, with any ambiguity codes as they are; `length` is
counted from it; `notes` carries the row's first warning, if it has one.
**Scale** and **Purification** are free text, written unchanged on every line
(they start as `25 nmol` and `desalted`). Wells are filled **along rows**
(A1, A2, … A12, B1, …) or **down columns** (A1, B1, … H1, A2, …), and the
97th oligo starts plate 2, in the same well order; plates count from 1. The
dialog previews the first lines.

The sheet is vendor-neutral: no vendor's template is built in, so copy the
columns you need into your vendor's form, or rename the header cells to the
ones its template wants (the columns are in a fixed order, and a spreadsheet
program can move or delete them). A vendor rejects a repeated name, so the
dialog lists duplicate names, without regard to case, as problems and does not
let you download until they are fixed (rename the rows in the table and run
again); two names with the same bases are shown as a warning, since the oligo
would be paid for twice. **Download CSV** only saves a file in your browser;
nothing is sent anywhere.

### Cloning many inserts into one vector

With **Restriction sites**, **Golden Gate part** or **Homology ends** chosen in
the **Method** select, each row is **one insert to clone into one vector**, and
the batch makes one construct for each row, designed exactly as the
[Cloning workspace](#cloning-ends-primers-that-put-two-restriction-sites-on-an-insert)
designs one insert. The Cloning tab's **Design many inserts ›** link opens the
page on a cloning method.

**The vector** is picked under **Vector**: it starts as the document in front,
and may be any open tab or a loaded record. It is the same for every row; what
changes from row to row is the insert. **Insert template** takes the place of
**Template**: a row with a `region` and no `template` cell takes its insert from
that one. An insert is either the row's own bases (`sequence`, which needs no
template), a `region` of a template (read on the reverse strand for
`complement(...)`), or, with neither, the whole template. The Generate-scan
helper is for primer pairs and is not there for the cloning methods.

**What each recipe needs and reads.** The page lists the columns the method
reads under the select, and says before you run when your table has others
that it will ignore (a row that sets one is told, too). Beyond `name`,
`template`, `region` and `sequence`:

| Method                | Setting                                                | Columns read                                                                                                                                  |
| --------------------- | ------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------- |
| **Restriction sites** | the **5′ enzyme** and **3′ enzyme**, the enzymes' pair | `enzyme` (a pair, forward first: `EcoRI/BamHI`), `left` and `right` (extra bases between each site and the insert, as a Kozak sequence), `tm` |
| **Golden Gate part**  | the **Enzyme**; the overhangs are the destination's    | `enzyme` (one, or two sharing the tube), `left` and `right` (the two overhangs), `include_start`, `include_stop`, `tm`                        |
| **Homology ends**     | the **Kit**, and for yeast the **Homology** in bp      | `kit` (`In-Fusion`, `NEBuilder HiFi` or `Yeast assembly`, or `infusion`, `hifi`, `neb`, `yeast`)                                              |

`size` and `change` are never read by a cloning recipe; `tm` is a window of
5 °C either side, as for a pair, and is not read by a kit's tails. An enzyme or
kit that does not exist fails that row, with the designers' own message.
In the restriction recipe the sites go where the vector's cloning site is, else
anywhere in the vector; the page has no field for a region of the vector.

**What is checked once.** Anything that is the same for every row is checked
before the first row runs, and said once, not once per row. A **homology**
vector must be **linear** and hold the kit's homology at its ends: a circular
vector is refused with the designers' own reason (digest it, or amplify it by
inverse PCR, and use that fragment) and nothing is designed. A **Golden Gate**
destination must have the enzyme's two sites around the stretch it releases,
and its overhang pair, the same for every part, is shown above the results
with what the design rules, or an imported
[fidelity table](12-cloning.md#measured-fidelity), say of it. A **restriction**
pair must be enzymes in the set.

**Design N rows** runs the rows one after another in the analysis worker, with
progress and **Cancel**, as for primer pairs; a row that cannot be designed
(no such template, a region the designer refuses, an enzyme that does not
cut) is **failed** with the reason and the rest go on.

**The results** are a table of a status chip, the name, the two primers, the
Tms of their annealing parts, the **Construct**'s size in bp and the first
warning, sortable as the pair table is. Selecting a row shows its detail: both
oligos with their parts told apart, as the Cloning page shows them (a
restriction or Golden Gate oligo's lower-case padding, site, spacer and extra
bases and its upper-case annealing part; a homology oligo's upper-case vector
end and lower-case annealing part), the construct's size and every warning.
A cloning row is **not drawn on the map**: its construct opens as a tab.

- **Save all to My primers** keeps every designed oligo as `name fwd` and
  `name rev`, written as the Cloning page saves them (the case that marks the
  tail is kept), with a note of the recipe and the vector.
- **Order sheet…** is the same dialog as for pairs, over these oligos.
- **Open product** (in a row's detail) opens that row's construct as a scratch
  tab; **Open all constructs** opens every construct, but **only up to 12**,
  so it never opens a wall of tabs: above 12 it is switched off and the page
  says so. The zip below is not limited.
- **Download constructs** saves one GenBank file for each designed row in a
  single ZIP (`<vector>_constructs.zip`, a file named for each row). It is a
  download only; nothing leaves your machine.
- **Protocol…** writes one protocol for the batch, as Markdown or HTML, as the
  [protocol for a product](12-cloning.md#protocol-for-a-product) does for one:
  the protocol of each construct (its reactions in order and its expected
  diagnostic digest, with the **vector in ng** and **insert : vector** ratio
  the dialog asks for) under **one** table of the **oligos to order**, each
  sequence once, however many constructs use it, called as Save all and the
  order sheet call them. A construct that made no product is named as having no
  protocol. It is built when you choose a format, a construct at a time, so the
  page stays usable.

A construct, like a product from the Cloning workspace's **Simulate**, remembers
its PCR, digests and ligation or assembly: its History tab's **Made from** tree
shows them, and **Protocol…** works for it. A homology construct carries the
same record whether it is made here, on the Cloning page or on the Bench.

## Cloning ends: primers that put two restriction sites on an insert

The Design page has a second mode, **Clone an insert into this plasmid**
(the switch at the top; **Primers on this sequence** is the design above).
With a plasmid open as the vector it designs the two primers that amplify
an insert from another tab with a restriction site on each 5′ tail, so
that after PCR and a double digest the insert's ends match the vector cut
with the same two enzymes, in one direction. The mode is remembered per
document, and **Results** shows whichever design was made last. The
Cloning tab's **Clone an insert into this plasmid ›** opens the workspace
here. Step 3 offers three kinds of end: two restriction sites, a
[Golden Gate part](#golden-gate-ends-primers-that-make-the-insert-a-part)
and [homology ends](#homology-ends-in-fusion-nebuilder-and-yeast-tails) for
In-Fusion, NEBuilder HiFi and yeast assembly. Overlap-PCR (SOE) tails are
designed on the [Bench](12-cloning.md#the-bench), beside their reaction.

1. **Where on the vector.** The selection, live, as in the plain mode —
   the polylinker, say — with the same **Selection** / **Feature** chooser.
   With nothing selected the one feature named as the cloning site (`MCS`,
   `multiple cloning site`, `polylinker`) is taken, and failing that the
   whole plasmid, in which case the line says so and the candidates are
   the enzymes that cut it once anywhere; select a region to narrow them.
   The line under it names the enzymes that cut inside the region.
2. **What to insert.** **Feature in another tab…** lists every open DNA
   tab's features and, when it has one, its selection; the insert is read
   off that tab, so an edit there follows and a closed tab is said rather
   than kept. **Gene from NCBI…** is the same search as File ▸ Open from
   NCBI, with **Add** where that one says Open: the record opens as a tab of its own (it is the PCR template) and
   its CDS — else its gene, else the whole record — becomes the insert,
   while the workspace stays on the vector. The insert's line gives its
   first and last bases and, once the scans are in, which of the region's
   enzymes cut inside it. **Orientation** says which end goes to which cut;
   **Flip** turns the insert round, for a vector whose promoter runs the
   other way.
3. **Enzymes.** Pairs are suggested, not picked blind: each enzyme must
   cut the vector exactly once, inside the region, past the vector's
   dam/dcm host, leave a sticky end, not be Type IIS, have room to cut
   beside the other, give two ends that cannot ligate to each other (so
   the insert goes in one way and the vector cannot close), and cut the
   insert nowhere. Usable pairs come first, the wider stretch between the
   cuts first; the rest are greyed with the reason, the long tail folded
   behind **N more excluded pairs**. Click a row (or `↓` `↑` in the table)
   to pick a pair; the two sites are drawn on the map. **Any two enzymes…**
   picks any pair at all from every enzyme that cuts the vector, excluded
   ones included: Design then warns instead of refusing. A pair picked
   before the region or the insert changed is kept and said to be unusable
   with its reason.
4. **Design primers** is off, with the reason beside it, until an insert
   and two enzymes are set. **Settings** has two rows of its own in this
   mode — **Padding**, the bases 5′ of each site (6 by default), and
   **Junction**, whether the padding is chosen so that padding, site and
   insert spell no new site where they meet — above the shared ones, which
   judge the part that anneals.

Each primer is padding + site + an annealing part on the insert's end, and
on Results each oligo is written as ordered, 5′→3′: the tail in lower case
(padding in grey, the site in the cut colour and underlined), the annealing
part in upper case. **Tm** and GC are the annealing part's, since that is
what the first cycles see; **PCR** is the product with its tails. The
picked pair is row 1 and up to five other suggested pairs follow, designed
with the same settings, so EcoRI · BamHI can be compared with EcoRI · PstI
without going back. The selected row's detail names both ends — enzyme,
site with its cut, padding, overhang, how the vector is cut — the warnings
in full, and the actions: **Simulate** runs PCR on the insert's tab, the
digest with both enzymes and the ligation into the vector's backbone, and
opens the product as a new document named `vector-insert` (the thumbnail
in the pane is that product drawn small, so what it shows is what opens,
with the two enzymes ticked in its Enzymes tab; it remembers its PCR, digests
and ligation, so its [History](13-history.md#made-from) tab shows them and
**Protocol…** works for it); **Check primers…** does
the same and lands on the
[Clone check](#checking-a-clone-by-colony-pcr) page for the product,
which then knows where the insert is, what the empty vector is and that
these two primers can be reused;
**Save both** keeps the primers in [My primers](#my-primers) as
`insert-F-enzyme` and `insert-R-enzyme`; **Copy** puts both on the
clipboard; **Use in PCR** fills Cloning ▸ PCR with them and the insert's
tab as the template; **Check specificity…** opens Primer-BLAST with the
two annealing parts only, since the tails match no template.

**Warnings** come in two colours. Red means the clone will be wrong: an
enzyme that cuts inside the insert (the digest cuts the product too), one
that cuts the vector never or more than once, a site on the vector blocked
by its dam/dcm host, two ends that ligate to each other or one enzyme used
twice (the insert can go in either way), a Type IIS enzyme (its cut lands
beside the site, so the overhang is the insert's own bases — for a part
with overhangs of your own, switch **Ends** to **Golden Gate part**), a site the
amplicon spells beyond the two intended. Amber means look before ordering:
padding raised because the enzyme cuts poorly within a few bases of an end
(NEB's cleavage-near-the-end chart: NotI and PmeI want 8, NdeI 7, SalI 4),
two sites too close together for a double digest (digest with one enzyme,
then the other), a new site made where padding, site and insert meet, an
annealing part that misses the settings, or one that binds elsewhere on
the insert's tab.

The methylation rule: the vector's host decides whether a site on the
vector cuts, and the insert's does not — the amplified insert is a PCR
product and carries no methylation, so a site in it cuts whatever the tab
it came from says.

### Golden Gate ends: primers that make the insert a part

Step 3 has a second kind of end: **Ends ▸ Golden Gate part**, beside
**Two restriction sites**. It designs the two primers that turn the insert
into a [Golden Gate](12-cloning.md#golden-gate) part, each one

```
5′ padding · Type IIS site · spacer · overhang · annealing part 3′
```

with the site pointing into the part, so the enzyme cuts past it and the
site leaves with the flank. Nothing about the geometry is typed in: the
spacer's length and the overhang's are read off the enzyme's own row of the
table, so BsaI (`GGTCTC(1/5)`) and BsmBI get one spacer base and a 4-base
overhang, BbsI (`GAAGAC(2/6)`) two and four, and SapI (`GCTCTTC(1/4)`) one
and three. The line beside the picker says which. Only enzymes the table
can express this way are offered: one that cuts on both sides of its site,
leaves a blunt end or a 3′ overhang, or has an ambiguity code in its site,
is left out.

- **Enzyme.** BsaI by default; BsmBI, BbsI, SapI and the other Type IIS
  enzymes in the table follow. **and** adds a second enzyme for a tube that
  holds parts made for two, as the Bench's Golden Gate does; its site must
  not be in the part either.
- **Overhangs.** Choose a pair, or type four bases (three for SapI). The
  list offers every position of the bundled standards — the MoClo plant
  common syntax, the Yeast Toolkit — so a CDS part is `AATG`…`GCTT`, and,
  when the enzyme opens the plasmid in front, the pair that plasmid's own
  cut ends ask for, as **From pGG-Destination: GGAG…CGCT**. That last one
  is the way to be sure the part fits the destination you have open. Both
  overhangs are written as they read on the **top strand**; the reverse
  primer carries the right one reverse-complemented for you.
- **Start and stop codons.** `AATG` is `A` plus a start codon, so when the
  region begins with `ATG` the overhang spells it and the annealing part
  begins at the base after it — the note under the fields says so. Untick
  **Include the stop codon** (it is off by default) to leave the region's
  own stop out, so that a tag or a second domain follows in frame; untick
  **Include the start codon** for an N-terminal fusion part. Only those two
  codons are ever taken as spelled by an overhang: a part whose first base
  happens to be the overhang's last keeps it, since eating it would shift
  the frame for nothing.

The note under the fields is the design as it would be made: the part's
length, what each overhang does, how many coding bases reach the right
overhang and whether that is a whole number of codons, the PCR product's
length, and in red anything that would spoil it. **Design primers** then
puts the one part on Results — one design, not a table of pairs — with the
oligos written as ordered, the part the reaction releases, the warnings and
the same actions. **Simulate** runs the PCR on the insert's tab and then
the Golden Gate into the plasmid in front, with every other open tab the
enzyme releases a part from in the tube, and opens the circle with the
enzyme ticked in its Enzymes tab; **Check primers…** opens the same circle
on the [Clone check](#checking-a-clone-by-colony-pcr) page, the uncut
destination being the empty vector. When there is no destination, or the
enzyme opens nothing in it, or the set needs parts that are not open, it
says which in plain words and gives the PCR product alone — which is the
part, ready for the Bench.

Red warnings: a site for the enzyme (or the second one) inside the part,
which the reaction would cut; a site the tails and the part spell between
them. Amber: an overhang that is its own reverse complement, the same
overhang at both ends, or one a base away from another in the tube, by the
rules the [assembly](12-cloning.md#golden-gate) is judged by; coding bases
that do not reach the right overhang in frame; an ambiguity code in the
annealing part; and the padding, annealing, specificity and dimer warnings
of the restriction ends above.

### Homology ends: In-Fusion, NEBuilder and yeast tails

**Ends ▸ Homology ends** designs the two primers that give an insert the
ends of a linear vector, so that the insert joins it by homology rather than
by a digest and ligation — the same design the Bench's
[**Design insert primers**](12-cloning.md#in-fusion-and-nebuilder-designing-the-insert-primers)
card makes, here beside the cloning mode's other two kinds of end. Each
primer is

```
5′ the vector's end · annealing part 3′
```

The vector is the document in front and must be **linear**: digest it, or
amplify it by inverse PCR, and open that in a tab first. A circular one has
no ends to copy and Design says so. No region is chosen, since the tails
come from the vector's two ends, and the pair table and the padding and
junction settings do not apply. Step 2 picks the insert as before.

- **Kit.** **In-Fusion** (15 bases of homology), **NEBuilder HiFi** (20) or
  **Yeast assembly** (40 by default; **Homology (bp)** sets 20 to 80).
- **Join the insert reverse-complemented** reads the insert on the other
  strand (a reverse-strand feature starts reverse-complemented already).

**Results** shows the two oligos with the vector's end in upper case and
the part that anneals in lower case, any warnings, and the circle the PCR
and the assembly would make; **Simulate** opens it. **Save both** puts the
primers in [My primers](#my-primers) as `<insert>-IF-F` and `-R` (`-NEB-`,
`-YA-` for the other kits), **Copy** copies both and **Use in PCR** sends
them to Cloning ▸ PCR with the insert's tab as the template. A single
insert only: an assembly of several inserts is designed on the Bench.

## Checking a clone by colony PCR

A colony is screened by PCR before a miniprep: a pair with one primer on
the vector and the other in the insert gives a band only when the insert
is there, and which junction it spans says which way round the insert
went; a pair on the vector either side of the insert gives one size with
it and another without. **Clone check** designs such pairs on the product
itself.

Open it on a product the app just made: **Check primers…** beside
**Simulate** in [cloning mode](#cloning-ends-primers-that-put-two-restriction-sites-on-an-insert)
and under a [Golden Gate part](#golden-gate-ends-primers-that-make-the-insert-a-part),
**Design check primers…** under the map of a
[Bench](12-cloning.md#the-bench) product (Ligation, Golden Gate, Gibson,
Gateway, Yeast assembly), **Check primers…** beside a Modular product, an In-Fusion or
NEBuilder design and an Overlap PCR fusion, and the Primers tab of such a
product offers **Check a clone · … product ›**. The page
then names the product, the **vector** (the one chosen under **Against**
on the Bench's Ligation, otherwise the longest part), the **insert** (and
the junctions inside it for a build of several parts), the **empty vector**
— that vector as it went in,
or the cut vector closed on itself; when it cannot close, or is a PCR
product with no phosphates to close with, the page says so and checks the
pairs on the product alone — and whether the **orientation** is fixed by
the method (two different sticky ends, Golden Gate overhangs) or open (one
enzyme at both ends, blunt ends). The product keeps this with its stored
document: close it and reopen it from Recent files, or reload the page, and
the page still knows its insert, junctions and empty vector. It keeps them
only while the product's bases are as they were made, so an edit anywhere in
it, inside the insert or out, drops them (undoing the edit brings them back).
Then, and on any document made elsewhere, the page says **No cloning context
is kept for this document, so the selection is the insert**: the insert is the
**selection** and the empty vector is any open circular tab you pick, or
none. What is kept lives in this browser's storage only (and in a
[backup](02-files.md#backing-up-and-restoring-everything) you make): it is not in the
GenBank file you download or in a share link.

- **Reuse** takes one primer as given — the insert's own primer from the
  design, one from the product's record, or one of My primers — and
  designs only its counterpart across the junction it points at; the
  counterpart's Tm follows the reused primer's annealing part rather than
  the settings' range. With a tailed primer the tail is counted in the
  band, as the PCR panel counts it. **Design both primers** designs the
  whole pair.
- **Band from … to** is the size window a band must fall in (300–1,000 bp
  by default) and **From the junction** how far from the junction either
  primer must keep (50 bp), so a few bases lost or gained at the join do
  not sit under a primer. The [settings](#settings) are the primer
  designer's own, and every designed primer must anneal nowhere else on
  the product, neither as a whole nor by its 3′ end alone (15 or more
  bases, up to two mismatches), which is how the PCR simulator would prime
  from a second site and draw an extra band.
- **Design check primers** then gives, best first, up to five pairs across
  each junction and five flanking the insert. The table says what each
  pair spans and the band it gives on the **clone**, on the **empty**
  vector and on the clone with its insert **reversed** (— for no band;
  n/a where there is no empty vector, or the method fixes the orientation).
  A pair that also amplifies the empty vector, or whose empty-vector band
  is the clone's size, keeps its row and says so in its detail. A junction
  with no room for a pair — a part shorter than the distance kept from its
  junctions, or a window the insert does not fit — is named under the
  table, with what to change.

Selecting a pair draws its two sites and its band on the map, with the
insert as a bracket, and opens its detail: both primers with Tm, GC and
position, what the pair tells, the three expected bands, and a gel of the
same three lanes, judged by the agarose and ladder the gels share.
**Add both** annotates the sites as `primer_bind` features in one undo
step, **Save both** keeps the pair in My primers with the band it gives,
**Copy** puts both oligos on the clipboard and **Use in PCR** fills
Cloning ▸ PCR with them on this product, so the colony PCR can be
simulated on any tab. The bands are the ones the PCR simulation gives, run
on each of the three molecules; sizes include a reused primer's tail. The
detail also says whether the pair would give a
[secondary product](#secondary-products-from-partial-annealing-sites) on the
clone, vector backbone included; one that is predicted is listed and drawn
in the **Clone** lane as a fainter, dashed band. The
document's [protocol](12-cloning.md#protocol-for-a-product) then lists the
best pair across each junction and the best flanking one, and orders
their oligos.

The design runs in the background and the page says so; a design is kept
with the document until its bases change.

## Secondary products from partial annealing sites

A primer does not need its whole length to prime. A dozen bases at its 3′
end that pair strongly, or most of the primer with a few mismatches, can
hold it down for long enough to be extended, and two such sites facing each
other give a second band. The **Elsewhere** setting and the PCR simulation
count a site only when 15 or more 3′ bases match with at most two
mismatches; this check looks for the weaker ones as well.

It runs by itself in three places, on the document in front of you:

- under a selected pair on **Results**;
- under a selected pair on **Clone check**, on the clone, so the vector
  backbone is searched with the insert;
- in **Cloning ▸ PCR**, for the two primers typed in, on the template chosen
  (see [PCR](12-cloning.md#pcr)).

What counts as a site: the primer's last 5 bases pair exactly; going back
from there, at least 10 bases are annealed with no more than 4 mismatches;
and that stretch, paired with the template under it, has a free energy
(ΔG) of −11 kcal/mol or lower, by the same model as the dimer checks. That
is about what 13 or 14 matching 3′ bases of even composition give, and about half
of what a designed primer has at its own site. Both strands are searched,
through the origin of a circular document. Ambiguity codes in a primer pair
as they do elsewhere; an N in the document pairs with nothing here.

A product needs one site priming rightwards and one priming leftwards,
facing each other. One primer can make both and prime itself. Products up
to 5,000 bp are reported, or up to the wanted product's length when that is
longer; in PCR also no longer than the polymerase reaches.

Each product is listed with its size and its two sites: which primer, which
way it points, where it anneals, how many of its bases anneal there, the
mismatches, and the ΔG. For example:

`1,310 bp: Forward → 3,230–3,253 (24 of 24 nt, ΔG −22.5) and Forward ← 1,075–1,094 (20 of 24 nt, 4 mismatches, ΔG −10.0)`

Here the forward primer makes the band alone: its own site, and a second
one on the other strand where 20 of its bases anneal with four mismatches.
The weaker the ΔG of a product's weaker site, the less likely the band; a
higher annealing temperature is the usual remedy, and another pair the
sure one. On the gels a predicted secondary product is a band with a dim fill and a bright,
coarsely dashed outline, so it reads as "possible" beside a solid, designed
band; a line under the gel says so, and the band is named as such when
pointed at.

**No secondary product predicted on this document** means what it says and
no more. Only the document is searched. Sites in a genome, in a
co-transformed plasmid or in any other DNA in the tube are not seen; for a
genome use Primer-BLAST, below. The prediction is of where a primer could
be extended, not of how much product a given polymerase, annealing
temperature and cycle number would make of it.

A document longer than 50 kb is searched in the background, and the line
reads **Checking for secondary products…** until it is done.

## Checking specificity with NCBI Primer-BLAST

Whether a pair would also amplify something in a genome cannot be checked
in the browser: no genome is bundled, and the
[secondary-product check](#secondary-products-from-partial-annealing-sites)
sees only the document. **Check specificity…**, under a
selected pair on Results and under a picked pair in
[My primers](#my-primers), opens NCBI's
[Primer-BLAST](https://www.ncbi.nlm.nih.gov/tools/primer-blast/) in a new
tab with the two primers already in its form. When the document has an
NCBI accession (a record opened from NCBI, say) the form also gets it as the
template, its organism, a genome database to search, and a product-size range
that fits the pair; otherwise choose those there. Run the search on NCBI's
site.

What leaves the browser: the two primer sequences, in the address of the
page that opens, plus the template's NCBI accession and organism when the
document has them. When the document annotates an mRNA (a gene opened from NCBI does)
whose exons hold both primers, that transcript's accession is the template,
so the result names the gene the pair targets; a pair in an intron or outside
every transcript uses the record's own accession instead. The two primers
swap places when the template reads the other way round, as Primer-BLAST
wants the first one on the template's top strand — never its sequence or name, and a name that is not an
NCBI accession is not sent — and nothing at all until you click. The **Spec.** column says **not
checked** for every pair: the answer stays on NCBI's page for now.

## Settings

**Settings**, under the target on the Design page, sets what a designed
primer has to be. It is folded by default; its row says **changed** once any
setting is off its default and then names what differs (`Tm 55–62 °C, Dimer ΔG
−2.5`), so a changed filter shows as well as a changed range. Open it to see
and change them all; each setting that is off its default has a **default …**
button beside it (for example **default −6**, or **default 55–65 °C** for a
range) that puts back just that one, and the cloning padding and junction rule
have the same. Every candidate that breaks one of them is refused, and the
same numbers are what **Check a primer** warns about, so a pasted primer is
judged by the rules the designed ones had to pass. They are remembered in
this browser, from plasmid to plasmid; **Reset to defaults** puts them back.

| Setting    | Default                  | What it means                                                                                                                                                                                                                                                                                                               |
| ---------- | ------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Length     | 18–27 nt                 | Shortest and longest primer.                                                                                                                                                                                                                                                                                                |
| Tm         | 55–65 °C                 | Melting temperature range.                                                                                                                                                                                                                                                                                                  |
| GC         | 35–65 %                  | GC content range.                                                                                                                                                                                                                                                                                                           |
| ΔTm        | ≤ 3 °C                   | Largest Tm difference between the two primers of a pair.                                                                                                                                                                                                                                                                    |
| Forward    | 0–200 bp before start    | Where the forward primer may lie.                                                                                                                                                                                                                                                                                           |
| Reverse    | 0–200 bp after end       | Where the reverse primer may lie.                                                                                                                                                                                                                                                                                           |
| Base run   | ≤ 4                      | Longest run of one base (`GGGG` is 4).                                                                                                                                                                                                                                                                                      |
| Hairpin    | ΔG > −2 kcal/mol         | Free energy of the most stable hairpin the primer can fold into (loop of at least 3 bases), at 37 °C and 50 mM Na⁺. A primer at or below the number is refused. Less negative is more lenient.                                                                                                                              |
| Hairpin Tm | ≤ 47 °C                  | Melting temperature of the most stable hairpin, the measure Primer3 limits (`PRIMER_MAX_HAIRPIN_TH`, also 47 °C). A primer whose hairpin melts above the number is refused, even when its ΔG is mild: a short G/C stem has a small ΔG but melts high.                                                                       |
| Dimer      | ΔG > −6 kcal/mol         | Free energy of the most stable duplex a primer makes with itself, and of the most stable one the two primers of a pair make with each other. A primer or pair at or below the number is refused.                                                                                                                            |
| 3′ dimer   | ≤ 4 bp, ΔG > −5 kcal/mol | A primer or pair is refused when its 3′ end pairs with itself or with the other primer over more than this many bases **and** that 3′ duplex, the matched bases alone, is at or below the ΔG: a stable duplex anchored at the 3′ end is the dimer a polymerase can extend. A longer match of weak A/T pairs is not refused. |
| GC clamp   | preferred                | Tick **required** to refuse a primer that does not end in G or C.                                                                                                                                                                                                                                                           |
| Product    | 0–20,000 bp              | Shortest and longest product a pair may give. 20 kb is the most the PCR reaction will make.                                                                                                                                                                                                                                 |
| Elsewhere  | refused                  | Refuse a primer that would also anneal somewhere else on either strand — exact 3′ end, up to two mismatches elsewhere, the same rule as **Check a primer**'s binding sites. Untick it to allow a primer inside a repeat.                                                                                                    |

**How far to trust the hairpin and dimer settings.** They are
nearest-neighbour free-energy calculations (SantaLucia's stacking energies
with loop, mismatch and dangling-end terms, a small version of what
Primer3's `thal` does), not counts of base pairs, so a G/C stem weighs more
than an A/T one and a dimer with a mismatch or two short runs is found. The
hairpin loop energies, including the extra stability of triloops and
tetraloops such as GNA, GNRA, are SantaLucia and Hicks's (2004, with its
supplement); the other loop terms were fitted to Primer3's output, so the
agreement below is partly by construction. Against Primer3's calculations on a fixed set of
300 primers and 199 pairs (rich in hairpins and dimers), the same primers
were flagged 95 % of the time for hairpins (Primer3 dG at or below
−2 kcal/mol), 96 % for self-dimers and 96 % for primer pairs (dG at or
below −6 kcal/mol); the mean ΔG differs from Primer3's by 0.3 kcal/mol for
hairpins and 0.5–0.7 for dimers. Five further sets of the same kind, not used
for the fit, gave 93–96 % for hairpins and 91–98 % for dimers. The
separate **3′ dimer** setting adds to them: a stable duplex at a 3′ end can
be extended wherever the rest of the primer sits, so a match over the length
is also refused when the free energy of the matched bases alone is at or
below the 3′ ΔG (−5 kcal/mol). Before that cutoff, the length decided
alone, and a 5–8 bp A/T-rich 3′ match that Primer3 finds weak was refused:
the pair check agreed with Primer3 79 % of the time, 95 % with the cutoff
(self-dimers 91 % and 96 %). The **Hairpin
Tm** limit is an estimate from the same model, with a hairpin loop that adds
entropy and no enthalpy (as in SantaLucia and Hicks), and the Tm is steep in ΔG:
on 800 primers inside the designer's Tm and GC limits, it flags 96 % of the ones
Primer3 refuses at 47 °C (98–99 % on two other sets), and 12 % of all
primers it flags where Primer3 would not (13–15 % on the other sets; the
estimate is raised by 3 °C on purpose, since a miss lets through what Primer3
would refuse and a false flag only costs a candidate).
Check a
primer you care about in Primer3 or your supplier's tool. The data and the
full report are in design notes 121 and 124.

**How far to trust the pairs the designer picks.** On 40 fixed test
templates, 200 of the designer's top pairs were handed to Primer3 with the
same settings (primers of 18–27 nt, Tm 55–65 °C, GC 35–65 %). Every pair
meets the Tm and GC limits by Primer3's numbers, and our Tm matches
Primer3's to 0.005 °C. Primer3 accepts 98.5 % of the pairs outright; the other
1.5 % (3 pairs) each hold a primer whose hairpin it calls too stable by its own
criterion (the melting temperature of the structure), one our hairpin fold
rates a little lower. The designer's best pair is Primer3's best pair in 10 of the
40 templates and overlaps it (both primers) in 20; at least one of our five
pairs overlaps one of Primer3's five in 36. Scored by Primer3's own pair
penalty, the median best pair of ours is 1.2 times Primer3's best. Read the
list as acceptable candidates in nearly Primer3's order. Where our best pair
scores worse by Primer3's penalty, it is mostly because our rules are
stricter (a hairpin that melts a few degrees high, a stronger self-dimer, a
primer that anneals elsewhere), or because we also prefer a GC clamp and
balanced GC, which Primer3 does not weigh by default. The data and the
full report are in design notes 122 and 125.

**Where to look** is measured from the selection's edges: the forward primer
lies wholly between the two distances before the start, the reverse primer
between the two after the end. A negative number reaches _into_ the
selection, so `-30`–`0` for the forward primer puts it on the selection's
own first bases — how an ORF is amplified from its start codon. To keep
primers well clear of the region, as for sequencing across it, raise the
near edge: `50`–`200` leaves at least 50 bp between each primer and the
selection.

When you [clone an insert](#cloning-ends-primers-that-put-two-restriction-sites-on-an-insert) the **Product**
and **Where to look** rows are greyed out: the primers sit at the two ends of
the insert, and the product is the insert plus the enzyme-site tails, so
neither is a choice. The other settings still hold the annealing parts.

Among the candidates that pass, pairs are ranked by a penalty that is,
first, Primer3's own: a point per °C a primer's Tm is from the middle of the
range and a point per base its length is from 21 nt. Smaller terms break the
ties: GC away from the middle of its range, a missing GC clamp (0.3), a
weak hairpin and self-dimer (the less negative their ΔG the better), 3′
self-pairing, and the Tm difference of the pair. The pair's product size does
not count, as in Primer3's defaults, so a pair a little further from the
target can rank above a nearer one: set **Forward** and **Reverse** to keep
the primers close.

## Checking a primer

Paste a sequence into the tab's **Quick check**, or into the workspace's
**Check** page (**Full check ›** takes the pasted primer there). You get its
length, Tm, GC content and, when it ends in G or C, **clamp**; the Check
page adds, under those, a warning for each setting it breaks — too short or
too long, Tm or GC out of range, a long run of one base, a hairpin
or self-dimer whose ΔG is at or below its limit, a 3′ end that pairs with
itself — and for a missing GC clamp, then a line with the three measures
themselves (`No hairpin, self-dimer ΔG −2.1, 3′ dimer 2 bp`; the ΔG is in
kcal/mol).

With eight or more bases, both also search the document for **binding
sites** on both strands: the 3′ end must match exactly and up to two
mismatches are allowed elsewhere. Every site found is previewed in both
views at once, so off-target binding is visible at a glance, and a site's
mismatches are marked on its arrow at the bases they fall on. The Check
page lists the sites in a table at the right — strand, position,
mismatches; the tab lists them under the box — and clicking a position
selects the site. On the Check page, **Add sites as primer_bind** annotates
them all, as one step a single **Undo** takes back, and **Save to My
primers** keeps the primer in [My primers](#my-primers).

A **degenerate primer** — one with ambiguity codes, such as `NNK` for a codon
library — is a mix of molecules, and the check says so: **mix of 8** gives
how many molecules the mix holds, and its tooltip how many positions are
degenerate. Tm and GC content are given as the range over the mix
(`Tm 58.2–63.9 °C`). A setting is broken when all of the mix breaks it, and
**Part of the mix** says when only some does. Past 4,096 molecules (six
`N`s) the Tm is not given. A code binds wherever it stands for the
template's base, so a degenerate primer's sites are the ones some molecule
of the mix binds at, as in PCR. Hairpins and dimers are measured on the
plain bases; a code pairs with nothing.

Use this to check a primer from a paper or an old order against the plasmid
you have, and to spot off-target binding.

Note that this search asks whether the **whole** oligo matches, which is the
right question for "is this primer specific to my plasmid" and the wrong one
for a cloning primer with a 5′ tail — a restriction site or a Gibson homology
arm matches the template nowhere. To amplify with such a primer, use
[Cloning ▸ PCR](12-cloning.md#pcr), which anneals by the 3′ end and reports
the rest as a tail. To design the tailed primers that fuse two or more fragments
by PCR, use the Bench's [Overlap PCR](12-cloning.md#overlap-pcr).

## My primers

**My primers**, the workspace's last page (the tab's **My primers…** button
opens it, with the count), is your own list of primers as a table: a name,
the bases, the length (**nt**), the Tm of the bases (none for a degenerate
primer) and notes for each, with **Edit**, **PCR fwd**, **PCR rev** and
**Delete** at the right. Click a column heading to sort by it, again for
the other way round; the order is remembered. The box above the table
finds primers by name, notes or bases. The list is kept in this browser's
storage, beside the recent files, and like it it never leaves the browser
except as a file you download, or as the two primers of a pair you send to
Primer-BLAST (below). It is the same list whichever document is open. On a
phone the table scrolls sideways.

### Adding primers

- **Add primers ▸ One primer**: a name, the bases (5′ to 3′, IUPAC codes
  allowed) and notes. Without a name it is called `Primer 1`, `Primer 2` and
  so on.
- **Add primers ▸ Paste many**, then **Add pasted**, or **From a file…**,
  reads a list in any of these shapes:
  - FASTA: `>name notes` and the bases on the lines below;
  - a table, as CSV, tab-separated (what a spreadsheet copies) or
    semicolon-separated: with a header naming `name`, `sequence` and `notes`
    columns in any order, or without one, when the column of bases is the
    sequence, the first other column the name and the rest notes;
  - one primer per line, the bases alone or after a name;
  - an Excel workbook (`.xlsx`), such as an oligo order sheet. Its sheets
    are tried in order and the first one with a primer in it is read, as a
    table is; the report says which sheet when there are several. Sheets are
    not added together. A workbook in which no sheet has a primer is turned
    away with the names of its sheets. An old `.xls` workbook or an
    OpenDocument `.ods` one is not read: save it as `.xlsx` or CSV first.

  The header need not be the first row: a title or address above it is
  passed over. Order-sheet headers such as `Oligo Name`, `Sequence Name`,
  `Sequence (5' to 3')` or `Sequence 5'->3'` are understood, and a
  `5' Modification` column is added to the notes. `5′-…-3′`, spaces
  between the bases and IDT's modification codes (`/5Phos/ACGT…`, which go
  into the notes) are fine. You can also drop the file on the **Paste many**
  box; a file is read by what is in it, whatever its name. Lines (or a
  sheet's rows) with no primer in them are named in the report under the
  box. A primer already in the list under the same name and with the same
  bases is left out rather than added twice; the same bases under another
  name are added.

- **Save both** under a designed pair, and **Save to My primers** under
  **Check a primer**.
- **From this document's primer_bind features** adds every `primer_bind`
  feature of the open document, and **Save to My primers** in the feature
  editor adds one. The oligo is taken from a `sequence:` note when the
  feature has one (the Primers tab and SnapGene write one, and it holds a
  5′ tail the template does not have), otherwise it is the bases under the
  feature, read along its strand.

**Edit** and **Delete** change one primer; **Delete all…**, at the foot of
the page, asks once more before emptying the list.

### A pair from the list

Tick the box at the left of two primers, the forward one first, and a
line under the table names the pair: **Check specificity…** opens NCBI
Primer-BLAST with the two in its form (what that sends is
[above](#checking-specificity-with-ncbi-primer-blast)), **Swap** turns
the pair round, **Use in PCR** puts them in the two slots of
[Cloning ▸ PCR](12-cloning.md#pcr), and **Clear** unticks both.

### Finding where they bind

Tick **Find in** _the document_, beside the filter box. Every primer of
the list is searched on both strands and, on a circular sequence, through
the origin, the way [PCR](12-cloning.md#pcr) anneals a primer: by its 3′
end. The last five bases must match exactly; before them up to two
mismatches are allowed (**Mismatches** sets it, from none to three), and a
site needs at least 15 annealed bases (**Shortest site** sets it, from 10
to 20). The two settings appear beside the tick box while it is ticked,
with how many of the primers bind. What does not anneal at the 5′ end is
reported as a tail, so a cloning primer with a restriction site or a
homology arm on it is found by the part that binds.
Primers shorter than the shortest site are counted but not searched; lower
**Shortest site** to search a short sequencing primer. Under 15 bases a site
is more likely to be there by chance, which is why it is not the default.

Each site is listed under the table with its strand, position, name,
mismatches and tail, and every site is drawn on both views at once as a
[preview](03-viewing.md#previews), mismatches marked on its arrow. The
search runs again as you edit.

- Click a site to select the bases it anneals to.
- **Add** annotates one site as a `primer_bind` feature, with the whole
  oligo in a `sequence:` note and the primer's notes after it; **Add all
  sites as primer_bind** annotates every one. Either is one step in the
  History, so a single **Undo** takes it back.
- **PCR fwd** on a forward site, or **PCR rev** on a reverse one, puts the
  primer in that slot of [Cloning ▸ PCR](12-cloning.md#pcr), under its own
  name; the list's own **PCR fwd** and **PCR rev** buttons do the same for
  any primer. A line under the sites says what PCR holds, and **Open PCR**
  goes there. Editing the bases in PCR by hand drops the name.

At most 200 sites are listed and drawn; a primer inside a repeat can bind
many more.

### Downloading the list

**Download CSV** writes `primers.csv` (`name,sequence,notes`), which reads
back exactly as it was. **Download FASTA** writes `primers.fasta`, one
`>name notes` record per primer; a FASTA name ends at the first space, so
spaces in a name become underscores. Either can be pasted or loaded back, in
this browser or another. Download the list now and then: a browser can clear
its storage (see [Files and storage](02-files.md#local-storage-and-recent-files)).
