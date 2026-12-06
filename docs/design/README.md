# Design notes

Each file here is one numbered item of work: what was asked for, what was
built, and why it was built that way. The numbers are stable — code comments
and the notes themselves cite them as "item N", which means
`docs/design/NN-*.md`.

These notes were kept in `CLAUDE.md` up to release 1.1.0 (2026-09-22). The
"Not yet" lists at the ends of the items are a snapshot from then; open work
is tracked in GitHub Issues now, not here. A new design note is added when a
piece of work needs its reasoning written down, with the next free number.

## Items

1. [Amino-acid translation under CDS features](01-cds-translation.md)
2. [Copy and paste with features](02-copy-paste-features.md)
3. [Simulated cloning](03-simulated-cloning.md)
4. [Translation of any selected range in six frames](04-six-frame-translation.md)
5. [History panel](05-history-panel.md)
6. [Multiple open documents (tabs)](06-tabs.md)
7. [Enzyme table from REBASE](07-rebase-enzymes.md)
8. [Linear map export as SVG](08-linear-svg-export.md)
9. [Sequence view options](09-sequence-view-options.md)
10. [Linear molecule end handling](10-linear-ends.md)
11. [Sharing, without a backend](11-share-links.md)
12. [User documentation](12-user-guide.md)
13. [Licence](13-licence.md)
14. [Circular map zoom](14-map-zoom.md)
15. [Mobile-friendly layout](15-phone-reader.md)
16. [Make tiny features visible on the circular map](16-tiny-features.md)
17. [Create from scratch](17-new-document.md)
18. [Sidebar tab strip that stays on one row](18-sidebar-rail.md)
19. [Selecting amino acids in the sequence view](19-select-codons.md)
20. [Hide cut sites without losing the enzyme selection](20-hide-cut-sites.md)
21. [Show edits in the sequence view](21-edit-marks.md)
22. [Working copies: the opened file is never written to](22-working-copies.md)
23. [Feature naming: `/gene` outranks `/product`, so one gene's name spreads over every feature that mentions it](23-feature-naming.md)
24. [One way out: download, never write](24-download-only.md)
25. [A diff on the map, not only in the sequence](25-map-diff.md)
26. [Preview a primer before it becomes a feature](26-preview-channel.md)
27. [Name the features a diff removed](27-removed-feature-names.md)
28. [Drag the boundary between the map and the sequence](28-splitters.md)
29. [Map labels are written over by the ruler, and drift across the map as they are spaced](29-map-label-spacing.md)
30. [Filter the enzyme list by how many times an enzyme cuts, not just "once"](30-cut-count-filter.md)
31. [A crowded side of the map places its labels outrageously](31-crowded-map-labels.md)
32. [Key bindings for the things that were only ever a click away](32-key-bindings.md)
33. [File ▸ Compare with… another file on disk, or another tab](33-compare-with.md)
34. [Turning a sticky-ended molecule over loses the window shift](34-sticky-flip.md)
35. [A feature whose type changed reads as a removal and an addition](35-feature-type-change.md)
36. [PCR: the reaction that makes a part](36-pcr.md)
37. [Tests that a plasmid comes out as it went in](37-correctness-tests.md)
38. [Usage statistics that can say what is not used](38-usage-events.md)
39. [Isoschizomers share a row](39-isoschizomer-rows.md)
40. [Enzymes that cut on both sides of their site](40-double-cutters.md)
41. [The gel's percentage and ladder, and a reversible order](41-gel-settings.md)
42. [A double-digest partner for one enzyme](42-digest-partner.md)
43. [SnapGene fixtures, checked against Biopython](43-snapgene-fixtures.md)
44. [Dam and Dcm methylation](44-dam-dcm.md)
45. [Align: ambiguity codes, larger inputs, files](45-align-reads.md)
46. [Sequencing reads: AB1 and FASTQ](46-sequencing-reads.md)
47. [Site-directed mutagenesis](47-mutagenesis.md)
48. [Gateway cloning](48-gateway.md)
49. [The Cloning Bench](49-cloning-bench.md)
50. [Mutation testing before a release](50-mutation-testing.md)
51. [The undo history survives a reload](51-persistent-history.md)
52. [What a product was made from](52-made-from.md)
53. [Base styles: colour, highlight, bold and size](53-base-styles.md)
54. [Changing the case of bases](54-change-case.md)
55. [Thinner introns, and a thickness per feature](55-feature-thickness.md)
56. [A primer collection, and finding where its primers bind](56-primer-collection.md)
57. [Protein documents](57-protein-documents.md)
58. [Open a GenBank record from NCBI by accession](58-ncbi-fetch.md)
59. [Detect common features](59-detect-features.md)
60. [Numbered residues](60-numbered-residues.md)
61. [Configurable key bindings](61-configurable-keys.md)
62. [Alignment in a large view](62-alignment-large-view.md)
63. [Analysis results after an edit](63-analysis-after-an-edit.md)
64. [GenBank qualifiers with unpaired quotes](64-genbank-unpaired-quotes.md)
65. [Fidelity tables as Excel workbooks](65-fidelity-workbooks.md)
66. [The two-base end of a 3′-partial CDS](66-partial-cds-last-codon.md)
67. [Ranges through the origin, as a person reads them](67-ranges-through-the-origin.md)
68. [Overhang sets with two of one junction](68-degenerate-overhang-sets.md)
69. [One ORF per stop on a circle](69-circular-orf-per-stop.md)
70. [Small input and output edge cases](70-input-output-edge-cases.md)
71. [The order a MultiSite att pair runs in](71-multisite-att-order.md)
72. [Primer lists from Excel workbooks](72-primer-workbooks.md)
73. [A piece of a feature remembers what it was cut from](73-feature-provenance.md)
74. [CRISPR guide finder](74-crispr-guides.md)
75. [GC content track](75-gc-track.md)
76. [Assembling reads into a contig](76-read-assembly.md)
77. [Modular cloning standards and combinatorial plans](77-modular-standards.md)
78. [Bench protocol for a product](78-bench-protocol.md)
79. [Overlap-extension (SOE) PCR primers](79-overlap-extension-pcr.md)
80. [Verify clones](80-verify-clones.md)
81. [CRISPR base-editing windows and pegRNAs](81-crispr-editing.md)
82. [CRISPR paired nickases](82-crispr-paired-nickases.md)
83. [CRISPR guides as features](83-crispr-guides-as-features.md)
84. [Back-translate and recode a CDS](84-codon-recoding.md)
85. [Multiple sequence alignment](85-multiple-alignment.md)
86. [My parts](86-my-parts.md)
87. [Open a ZIP of sequence files](87-zip-import.md)
88. [Back up and restore all documents](88-backup-restore.md)
89. [Export the map as PNG, with figure options](89-map-png-export.md)
90. [Write SnapGene files](90-snapgene-writer.md)
91. [Search and link-preview metadata](91-seo-metadata.md)
92. [The Format menu as a settings list](92-format-menu.md)
93. [The Primers tab as three groups and a denser candidate list](93-primers-panel.md)
94. [One Export figure dialog for the map and the sequence view](94-export-figure-dialog.md)
95. [The app's own tooltip in place of the browser's `title`](95-custom-tooltip.md)
96. [The scroll hitch at 300 kb was the autosave](96-autosave-hitch.md)
97. [The checksum of a large document is taken in the analysis worker](97-seguid-worker.md)
98. [The enzyme list's digest is taken in the analysis worker](98-enzyme-digest-worker.md)
99. [The enzyme list does not wait for the ORFs](99-scans-apart.md)
100. [Every recognition site in one pass](100-one-pass-scan.md)
101. [The restriction scan goes before the checksum](101-scan-before-checksum.md)
102. [A faster SHA-1](102-sha1-loop.md)
103. [The autosave's GenBank text in a worker](103-autosave-worker.md)
104. [The open's last long task, the autosave in the first scroll, and the heap](104-open-long-task.md)
105. [The cut sites kept packed](105-packed-sites.md)
106. [Short and narrow laptop windows](106-short-and-narrow-windows.md)
107. [Primer workspace and one shared NCBI search](107-primer-workspace.md)
108. [Restriction-cloning ends: the engine](108-cloning-ends.md)
109. [Per-type feature visibility](109-feature-type-visibility.md)
110. [Scratch documents](110-scratch-documents.md)
111. [Browse all files, grouped products, Undo for Remove](111-file-browser.md)
112. [Cloning products open with the enzymes the reaction used](112-product-enzymes.md)
113. [Golden Gate ends in the primer workspace](113-golden-gate-primers.md)
114. [Tutorials as a standalone site section](114-tutorials-site.md)
115. [Grouped features in the views](115-feature-grouping.md)
116. [React `act(...)` warnings in the tests](116-act-warnings.md)
117. [Removing features by type or by variant](117-remove-features-in-bulk.md)
118. [Marking the gap between the pieces of a join](118-join-gaps.md)
119. [Showing one transcript of a gene](119-transcript-pick.md)
120. [Check primers for a clone](120-check-primers.md)
121. [Hairpin and dimer checks against Primer3](121-hairpin-dimer-oracle.md)
122. [Selected primer pairs against Primer3](122-primer-pairs-oracle.md)

## Changelog to 1.1.0

The status paragraph `CLAUDE.md` carried until 1.1.0, kept as it was. It is
**not kept up to date**: what each release since holds is in its
[GitHub Release notes](https://github.com/BooneAndrewsLab/PlasmidPop/releases)
(`CLAUDE.md` carried a paragraph per release until 1.10.0, then was trimmed
to decisions and rules on 2026-10-04; it names only the current version).

**1.0.0 is the first public release** (2026-09-22), the version the repo went
public at and the first to be archived on Zenodo for a citable DOI. Bump
`package.json` and `CITATION.cff` together; each GitHub Release gets a DOI of
its own, and the concept DOI in `CITATION.cff` stands for all of them.
**1.1.0** (2026-09-22) adds the primer settings, the sidebar reorder, the
aligned Enzymes filters and the phone reader's read-only Features list.
**The site deploys only when a GitHub Release is published** (`deploy.yml`;
the `github-pages` environment allows `main` and tags `v*`), so a push to main
reaches no user until a release carries it. The guide's header shows the
version (`__APP_VERSION__`, defined from `package.json` in `vite.config.ts`).

Build order steps 1–10 are implemented and committed; step 11 (backend) is
dropped rather than pending — the app stays a static site, and sharing is a
link, not an account (decided and built 2026-09-21, item 11). Beyond the build order, these have landed: Download GenBank
(write-back through the File System Access API came first and item 24 took
it out again), SVG map export, selection export, find (Ctrl+F), a full
feature editor, a History sidebar tab, sequence-view / selection SVG
export, tracked-changes marks for the sequence view (`src/core/diff/`, the
**Edits** menu), a bundled example
(pBR322), an optional REBASE enzyme table imported from the user's own
download (`src/io/rebase/`), and Matomo usage statistics (`src/app/analytics.ts`,
always on when configured, no user toggle by decision of 2026-09-18;
events at file open/new/download/export, enzyme show, primer design, align,
ligate, history jump, edit-mark baseline; the Pages workflow sets the
instance URL and site id 6). The view switcher, the Complement /
Translations / Cut sites toggles, the Format menu's sequence-view options,
the Edits baseline, the pane sizes and whether the sidebar is open are
remembered in localStorage
(`src/app/state/viewPrefs.ts`, applied and watched by `useViewPrefs`);
documents and enzyme ticks are unaffected. The logo
(`design/logo/`, made in Claude Design) is used for the favicon, PWA icons (`scripts/make-icons.sh`) and the toolbar lockup
(`src/app/components/Logo.tsx`; wordmark outlined by
`scripts/make-wordmark.py`, no webfont). Added 2026-09-19: runs of typing
coalesce into one undo step, the Cloning tab's assembly shelf survives a
reload, Golden Gate assembly (items 5 and 3 under "Potential new
features"), and the rough edges the REBASE import left (item 7) are
cleared. Added 2026-09-20: working copies, so the file a document was opened
from is never written to (item 22). Added 2026-09-21: **nothing writes to a
file at all any more** — a document lives in this browser and leaves it as a
download (item 24). Added 2026-09-21: a feature takes its name from the
qualifiers that suit its type, so `/gene` no longer labels every feature
inside a gene (item 23). Added 2026-09-21: **File ▸ Copy share link** — a
document travels whole inside the URL fragment, so it reaches the person it
is sent to without being uploaded anywhere, and the Matomo call now reports
a page URL with the fragment cut off (item 11). Added 2026-09-21: the
circular map's labels are spaced against the ruler's numbers and each other,
slide along the ring rather than across the map, and are left out with a
count in the corner rather than stacked on top of one another when the ring
is full — hovering a feature or a cut site brings its own back, and the SVG
export grows its canvas instead of dropping anything (item 29). Added 2026-09-21: a
**preview channel** both views draw beside the document's own annotation
(`src/view/overlay.ts`), used by the Primers tab for a designed pair and its
product and by Find for every match at once, so weighing up candidates costs
no edit (item 26). Added 2026-09-21: the boundaries between the map, the
sequence and the sidebar are **dragged** rather than fixed ratios
(`src/app/components/Splitter.tsx`, one splitter used twice; the fractions and
the sidebar's width are remembered in `viewPrefs`, **Format ▸ Reset the
layout** puts them back), and clicking the open sidebar tab collapses the
sidebar to its rail (item 28), and the Enzymes tab filters by how often an
enzyme cuts rather than only "once" (item 30; that filter and the supplier one
are remembered, the search box is not). Added 2026-09-21: a map label slides only
a short way from its own tick, the labels read in the order their ticks are
and their leaders do not cross, all three measured by rendering rather than
asserted (item 31), and the review before a download names the features a
removal took and where they were rather than counting them (item 27).
Added 2026-09-21: **every NCBI genetic code**, generated from
NCBI's own file rather than typed in — table 2's TGA is tryptophan, and
before this a mitochondrial gene was read with the standard code and chopped
short with nothing said (item 1) — a **Code** chooser for the Translate and
ORFs tabs (item 4), and a check of each CDS against the `/translation` its
file carries, reported in the status bar when a file is opened (item 1).
Added 2026-09-21: **File ▸ Compare with…**, which reads a file, says how the
open document differs from it and drops it, sharing its body with the
download review (item 33); features are matched by content there, since two
files agree on nothing internal. Added 2026-09-21: `Alt` **key bindings** for
the view toggles, the edit marks, the sidebar, the document tabs and the
share link, and `Ctrl+Shift+←`/`→` to extend a selection a codon at a time
(item 32). Added 2026-09-22: the **circular map marks tracked changes** too —
arcs over the backbone where bases are new or replaced, a wedge where they
closed up, an outline on a feature that was touched — and the review before a
download and **Compare with…** both open with that ring, so where a change
landed is the first thing said rather than the last (item 25). Added 2026-09-22:
a molecule has a **name that does not change with how it is written** — the
SEGUID v2 checksum (`src/core/checksum/`, our own synchronous SHA-1, checked
against the reference implementations' vectors), shown short in the status bar
and copied whole on a click. **Compare with… lines a rotated plasmid up**
before diffing it instead of calling it different throughout (item 33's last
open point), and a working copy carries
`PlasmidPop-derived-from: cdseguid=… pBR322.gb` into every file and share link
it leaves as, which is what items 22 and 11 were both waiting on. Added
2026-09-22: **turning a sticky-ended molecule over moves the window** the
sequence is written over, which the checksum had just caught it not doing
(item 34). Added 2026-09-22: **a phone reader** (`PhoneShell`, item 15) — under
600 px one pane at a time behind a bar of three tabs, a toolbar cut to the name
and the File menu, touch that taps and scrolls rather than selecting, and a
tapped feature keeping its label as a hovered one does. Added 2026-09-22:
**a diagnostic digest is chosen by its bands** rather than by how often an
enzyme cuts — every row carries the bands that enzyme alone would give and an
**Order** select sorts by how far apart they are, over a model of a 1 %
agarose gel (`src/core/analysis/gel.ts`, item 30). Added 2026-09-22:
**Gibson assembly** (`src/core/cloning/gibson.ts`, item 3), which joins parts
by the homology at their ends rather than by an enzyme's overhang, and takes
its parts from the open tabs and the ligation shelf alike, as Golden Gate now
does. Added 2026-09-22: the Cloning tab **shows one reaction at a time** and
**draws the digest's fragments on both views** through the preview channel,
where clicking one shelves it (item 3); **each document tab keeps its own
sidebar panel** (item 6). Added 2026-09-22: a feature that differs between
two files is **paired with the one it became** instead of being reported as a
loss and a gain, the review says what changed about it (`type gene → CDS`),
and the outline in the views is **solid where the bases moved and broken
where only the label did** (item 35). Added 2026-09-22: **PCR**
(`src/core/cloning/pcr.ts`, `src/core/primers/anneal.ts`, item 36) — the
Cloning tab's fourth reaction and the one that _makes_ a part rather than
joining parts, annealing a primer by its 3′ end so a 5′ tail (a site, a
Gibson arm, a mutation) is carried into the product; and the **gel is drawn**
rather than only described (`src/app/components/Gel.tsx`, item 30), a lane
beside a chosen ladder under the Enzymes tab's ticked fragments and under the
PCR products, where clicking a band selects that piece. Added 2026-09-22: **primer
settings** (`src/core/primers/criteria.ts`, `PrimerSettings.tsx`) — length,
Tm, GC and ΔTm ranges, where each primer is looked for relative to the
selection's start and end (a negative near edge reaches into it), and
filters for runs, hairpins (`longestHairpinStem`), self-dimers and 3′ dimers
with itself or the partner (`threePrimeComplementarity`), plus a required GC
clamp, a product size range, and refusing a primer that also anneals
elsewhere on the template (`requireSpecific`, on by default; cost in
`docs/perf-notes.md`); one `PrimerCriteria` drives both the designer and
**Check a primer**, and is kept in `viewPrefs`. The phone reader's Features
list (`FeatureList`'s `reader`) offers no Rename / Edit / Remove, so a
stray tap cannot fork a shared plasmid (item 15). The sidebar tabs now read Features, ORFs,
Translate, Primers, Enzymes, Cloning, Align, History, and the Enzymes tab's
Filter / Cuts / Order / Sold by sit in one two-column grid (`.panel__form`).
Tests: 972 passing.
Perf measurements live in `docs/perf-notes.md`.

## Open questions at 1.1.0

Moved to GitHub Issues; kept here as they stood, so several have since been
answered: the SnapGene versions to support and their fixtures (current
versions, with public samples in `src/io/fixtures/snapgene/` and the
installed SnapGene's own beside them, gitignored), the `/translation` check
following edits (item 1, done in 1.2.0), and the shelf's home (it belongs to
the Bench, item 49). The rest stand.

- Enzyme database source: settled and built (item 7). REBASE data is all
  rights reserved, so it is imported from the user's own download rather
  than bundled. Only a full bundle would need NEB's permission.
- Which SnapGene .dna versions to support and where to get test fixtures.
- Whether the `/translation` check should follow edits rather than run only
  when a file is opened, and where a per-feature "this no longer matches"
  marker would live if it did (item 1).
- Auth provider: moot, there is no backend (decided 2026-09-21).
- Where to refuse a share link for length, and what a document opened from
  one counts as in item 22's terms (item 11).
- Whether a preview can show a molecule that is not open. The channel draws
  spans on the document in front of you, which is why a Golden Gate or Gibson
  product cannot be previewed before it is assembled: it is a different
  molecule, not a range of this one. A PCR product _is_ a range of this one,
  which is why item 36 could preview its products and those two still cannot.
  Opening it and looking is the answer for now, and a second surface to draw
  on is a much larger idea than the want behind it (items 3, 26 and 36).
- Whether the shelf is the ligation's or the bench's. Both one-pot reactions
  take parts from it now, and a fragment clicked in a view lands there, but
  it still lives under **Ligation** and adding to it switches the picker
  there. If it grows a third use it wants a place of its own (item 3). A PCR
  product is the obvious third thing to put on it and deliberately is not:
  it opens as a tab, which the tube already takes (item 36).

123. [Sanger read assembly against a known construct](123-sanger-assembly-oracle.md)

124. [Free-energy hairpin and dimer checks](124-thermodynamic-hairpin-dimer.md)

125. [Primer3's hairpin criterion and ranking](125-primer3-hairpin-tm-and-ranking.md)

126. [A desktop app, and a project file that keeps the history](126-desktop-app-and-project-file.md)

127. [Select and copy in the alignment's large view, and the multiple alignment](127-alignment-select-copy.md)

128. [The multiple alignment's alphabet](128-msa-alphabet.md)

129. [The Align workspace, and the multiple alignment window with no document](129-align-workspace.md)

130. [Read pairs in assembly](130-assembly-read-pairs.md)

131. [Detect features: show what the rules hid](131-detect-hidden-calls.md)

132. [The wrong clones beside the right one on the check gel](132-wrong-clone-lanes.md)

133. [The CRISPR, Enzymes and Cloning panels beside Primers and Align (plan)](133-panel-workspaces.md)

134. [The Enzymes workspace, looked at in a browser (look pass of 133)](134-enzymes-look-pass.md)

135. [The CRISPR workspace, looked at in a browser (look pass of 133)](135-crispr-look-pass.md)

136. [The Cloning tab, looked at in a browser (look pass of 133)](136-cloning-look-pass.md)

137. [One tutorials entry point, with categories](137-tutorials-hub.md)

138. [Searching the guide](138-guide-search.md)

139. [Yeast assembly: in vivo homologous recombination](139-yeast-assembly.md)

140. [Tail primers for several inserts in one assembly](140-multi-insert-tails.md)

141. [Batch design: primers and cloning](141-batch-design.md)

142. [A Validation page, generated from what is committed](142-validation-page.md)

143. [The Batch page's Golden Gate constructs against pydna and Biopython](143-batch-golden-gate-oracle.md)

144. [Duplication scan: where logic is written twice, and which copies matter](144-duplication-scan.md)

145. [The Batch page's restriction-sites, homology-ends and Golden Gate extras against pydna and Biopython](145-batch-recipes-oracle.md)

146. [A worker pool for batch runs](146-batch-worker-pool.md)

147. [Paired reads: show, correct, switch off](147-paired-reads-controls.md)

148. [Why an open fails: error classes, a clearer message, a reason on open-failed](148-open-failures.md)

149. [Protein FASTA export: every CDS, one CDS, a gene's CDS, an ORF or a selection as .faa](149-protein-fasta-export.md)

150. [Features tab: filter the list by type](150-feature-type-filter.md)

151. [A failed open is a dismissible banner, not a status bar line](151-open-error-banner.md)

152. [CON (contig) records are refused, not opened empty](152-con-records.md)

153. [Malformed GenBank layouts are read or reported, never dropped](153-malformed-layouts.md)

154. [Open-failure hints: JSON-escaped text, a missing LOCUS, stray bases](154-open-failure-hints.md)

155. [Unsupported location syntax is named, not offset-numbered](155-unsupported-locations.md)

156. [Report this problem: a prefilled email the user sends](156-report-problem.md)

157. [Ask on open: a linear record with features across its end](157-ask-topology.md)

158. [Save warns which features cannot be written as read](158-save-warning.md)

159. [Search findings: site name, sitemap status, open options](159-seo-findings.md)

160. [Secondary PCR products from partial annealing sites](160-secondary-products.md)

161. [Location layouts: bond, remote, gap, trans-splicing, uncertain or unknown positions, old `<`/`>` forms and negative coordinates kept as read](161-location-layout.md)

162. [Named versions and a route protocol: History names as versions, the Made from tree as stages](162-versions-and-route-protocol.md)

163. [Content-Security-Policy in a meta tag: built at build time, inline code by hash, what was checked in a browser](163-content-security-policy.md)

164. [Watching dependencies: Dependabot updates and a runtime-only audit workflow kept out of the deploy gate](164-dependency-watch.md)

165. [Closing tabs in bulk: a context menu and a menu at the strip's end, a question only for unsent edits](165-close-tabs-menu.md)

166. [Tags, selection and bulk actions in Browse all files: several tags per document, Dexie 17 (a development build's folders become tags), Undo like Remove, carried by backups; range select, ZIP of a selection, capped open in tabs; group actions and filters](166-tags.md)

167. [Protein structure: the AlphaFold DB model of a CDS or protein by UniProt accession (EBI, accession only), drawn by a lazily loaded 3Dmol.js, selected residues marked only when the model matches the protein](304-protein-structure.md)
