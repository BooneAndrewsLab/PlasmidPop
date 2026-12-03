# 161. Location layouts: bond, remote, gap, trans-splicing, uncertain or unknown positions, old `<`/`>` forms and negative coordinates kept as read

Issue #466 (follow-up to #463, note 155), the lossless half of #464
(note 158), and its follow-ups #475, #478, #476, #477 and #492. A feature's model is flat: `strand`, `segments` and `joining`
(`order` or join). Every location syntax that does not fit that triple was
either skipped at open (bond/site, gap, remote, one-of, uncertain ends) or
read and written back as something else (trans-splicing, written as a
forward join).

## The choice: a layout tree whose leaves point at segments

Two mechanisms were weighed.

1. **Carry the original location text** on the feature and write it back
   while the geometry is unchanged. It serves every syntax at once, but any
   edit that moves the feature (an insertion upstream, which is the commonest
   edit there is) has to drop it, and the data loss comes back after an
   unrelated edit; and "unchanged" needs a fingerprint of coordinates that
   are meant to move.
2. **A typed tree of the location** (`Feature.layout`, a `LocationLayout` in
   `src/core/features/layout.ts`) whose leaves are _indices into the
   feature's segments_, not coordinates. The writer walks the tree and
   formats each segment leaf from the segment as it is now, so every edit
   that moves segments (insert, delete, rotate, paste, shift) moves the text
   with them for free, and only the parts that are not geometry on this
   sequence (an operator, a remote piece, a gap, an end's spelling) are held
   in the tree.

We build 2. It is a discriminated union, as CLAUDE.md asks, and one
mechanism serves #466 and #464:

```ts
type LayoutNode =
  | {
      kind: 'segment';
      index;
      start?: EndSpelling;
      end?: EndSpelling;
      whole?: PositionSpelling;
      length?;
    }
  | { kind: 'complement'; inner: LayoutNode }
  | { kind: 'list'; operator: 'join' | 'order' | 'bond' | 'site'; parts }
  | { kind: 'verbatim'; text } // remote ACC:a..b, gap(n): not on this sequence
  | { kind: 'off-record'; side: 'before' | 'after'; near; far }; // -27..-26 (#477)
type PositionSpelling = { kind: 'between'; offsets } | { kind: 'one-of'; offsets };
type EndSpelling =
  | PositionSpelling
  | { kind: 'unknown'; offsets: [] } // ? (#475)
  | { kind: 'marker'; mark: '<' | '>'; trailing; offsets: [] } // 5..<12, 5>..12 (#476)
  | { kind: 'negative'; offsets: [] | [n] } // -4..7 on a circle (#477)
  | { kind: 'off-record'; offsets: [n] }; // -41..73 on a line (#477)
interface LocationLayout {
  strand;
  joining?;
  root: LayoutNode;
}
```

`segments`, `strand` and `joining` stay the truth for everything but
writing: drawing, selection, translation, digests and the editor read them as
before. The layout is only _how the location is spelled_.

A layout is attached only when the plain formatter cannot spell the location:
a bond/site operator, a remote or gap piece, mixed strands, a spelled end,
(#478) a join nested in an order or the reverse, (#476) a `<` or `>` in an
old place, or (#477) a zero or negative coordinate. Every location that parsed
before parses to exactly the same `strand`, `segments` and `joining`, so
nothing about existing documents, tests or stored history changes.

## When a layout applies, and when it is ignored

The rule is checked in one place, `layoutFits`, every time a location is
formatted (GenBank/GenPept writer, share links, the feature list, the editor,
FASTA headers), not tracked through every edit:

- `layout.strand === feature.strand` and `layout.joining === feature.joining`;
- the tree's segment leaves are exactly `0..n-1`, once each, for the
  feature's `n` segments, and each leaf's segment is a range (a bond residue,
  an exon), as it was when read.

When it does not fit, the location is written from the segments as today: the
model's own text, never stale text. Within a fitting layout, a leaf's spelled
end (`(10.20)`, `one-of(1,5)`) is used only while that segment has the length
it was read with, does not wrap the origin, and has no `<`/`>` at that end;
otherwise that end is written plainly (`usable` in `location.ts` holds the
rule for each kind of spelling, the #476 and #477 ones included). So an edit inside the uncertainty
window, or a trim, cannot leave a window that no longer means anything. The
same guard serves an unknown end and a position spelled as a whole (below).

Edits that would make a fitting layout wrong are handled explicitly:

- **Reverse-complementing the sequence** (`SeqDocument.reverseComplement`)
  reverses the segments and flips the strand; `flipLayout` turns the tree
  with it: each local leaf is complemented and renumbered, remote and gap
  pieces are left alone (the other record did not turn over), double
  complements cancel, a `complement(join(...))` of complemented parts (and
  gaps, which have no strand) becomes the plain join in reverse, and a join of
  complemented parts becomes `complement(join(...))`. An `order(...)` turns
  the same way (#478): `complement(order(complement(a),complement(b)))` read
  back would be a reverse-strand feature with its inner strands ignored. Flipping twice gives
  the tree back exactly. Other flips (an extract of the reverse
  strand, a reversed placement) leave the strand mismatched, so the layout is
  ignored.
- **A piece of a feature is not the feature.** Anything given a
  `FeatureOrigin` (#182: an extract or a cut that kept part of the bases, a
  tip trim) loses its layout in `withOrigin`, so two pieces of a feature with
  a remote exon do not both claim it. Ligation that puts the whole original
  back restores it from `origin.whole`, layout and all.
- **The feature editor** shows the layout's text. Left as shown, the
  location is not re-read at all (renaming a trans-spliced CDS cannot change
  it), and the strand selector wraps or unwraps the outer `complement`
  (`layoutForStrand`). A retyped location is read like a file's, so it
  replaces the layout or removes it; the mixed-strand warning is not an error
  there, and a typed outer `complement(...)` still is.

Stored history, clipboard fragments and share links carry the layout: the
first two copy and validate it (`isLocationLayout`), a share link is GenBank
text. SnapGene `.dna` cannot hold any of these; export writes the segments
and lists the features in its loss notice. (Features with no part on this
sequence are the exception to all of this; see below.)

## Per syntax (supersedes the table in note 155)

| Syntax                                                                    | Now                                                                                                     | Model geometry                                                                         |
| ------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------- |
| `bond(a)`, `bond(a,b)`, `site(...)`, `join(bond(a),bond(b))`              | kept, written as read                                                                                   | one segment per listed residue; `joining: 'order'` (the residues are not one molecule) |
| remote `ACC.v:a..b` inside a location with a local piece                  | kept, written as read                                                                                   | the local pieces only                                                                  |
| `gap(n)`, `gap()`, `gap(unkN)` inside a location with a local piece       | kept, written as read                                                                                   | the local pieces only                                                                  |
| trans-spliced `join(complement(a..b),c..d)`                               | kept, written as read; still drawn and translated on the forward strand, with a warning saying so       | as before                                                                              |
| uncertain ends `(a.b)..c`, `a..(b.c)`, `one-of(a,b)..c`, `a..one-of(b,c)` | kept, written as read                                                                                   | the outer bounds (`a..c`)                                                              |
| a location that is _only_ remote or gap pieces (#478)                     | kept as an `UnplacedFeature` of the record, written as read where it was in the table, with a warning   | none: it is not a `Feature`                                                            |
| unknown end `1..?`, `?..5`, `(5.10)..?` (#475)                            | kept, written as read, with a warning that only the known end is drawn                                  | the known end: one base for a number, its range for `(5.10)`                           |
| a whole position `(5.10)`, `one-of(5,10)` (#475)                          | kept, written as read, with a warning that the whole range is drawn                                     | the range it lies in (`5..10`)                                                         |
| `?..?`, `?`, `one-of(1..5,7..9)`                                          | skipped: no known position, or not a position                                                           |                                                                                        |
| trailing `5..12>`, `5<..12`, `5>`, `5<` (#476)                            | kept, written as read                                                                                   | `5..>12`, `<5..12`, `>5`, `<5`: the same partial marks                                 |
| `5..<12`, `>5..12`, `5>..12`, `5..12<` (#476)                             | kept, written as read, with a warning that the end lies inside the range                                | the written bounds (`5..12`), no partial mark at that end                              |
| `<`/`>` beside a fuzzy `a.b`, a site, `(a.b)`, or twice on one number     | skipped, named                                                                                          |                                                                                        |
| negative coordinates on a linear sequence, `-41..73`, `-41..7373` (#477)  | kept, written as read, with a warning that only the part on the sequence is drawn                       | the part on the record, partial at each edge the feature runs off                      |
| a range wholly off a linear record inside such a location, `-27..-26`     | kept, written as read (an `off-record` node)                                                            | none, like a remote piece                                                              |
| negative coordinates on a circular sequence, `-4..7`, `-9..-3` (#477)     | kept, written as read, with a warning                                                                   | the position plus the length: `-4..7` is `join(96..100,1..7)` on 100                   |
| a location wholly off the record, a negative point, `5..-3`               | skipped, named                                                                                          |                                                                                        |
| `join(...)` inside `order(...)` and the reverse (#478)                    | kept, written as read, with a warning; pieces that meet across the origin stay separate segments (#492) | as before: one operator, the outer one                                                 |

The old marker forms and negative coordinates were deferred to #476 and #477
and are decided below.

## Features with no part on this sequence (#478)

`AF032048.1:67..345` alone, or `gap(100)` alone, has no base of this
sequence, and a `Feature` always has a segment: `createFeature` throws
without one, stored features are refused without one, and the interval
index, `featureExtent` and the code that draws, selects, moves and exports a
feature are written on that footing. Three ways
were weighed:

1. **A `Feature` with `segments: []`.** Every consumer above would need a
   guard, and one missed guard is a crash or a feature drawn at base 0. The
   invariant is worth more than the uniformity.
2. **A placeholder segment** (a site at 0) that the layout ignores. It would
   be drawn, selected and moved by edits as if it were there: a location read
   as something else, which note 155 rules out.
3. **Keep it beside the features**, as part of what the file says about the
   record: `DocumentMetadata.unplaced`, a list of `UnplacedFeature`
   (`type`, `qualifiers`, `layout`, `before`). Built.

It is the same mechanism, not a second one: the location is a
`LocationLayout` whose tree has no segment leaf (`isUnplaced`), made by
`parseLocation` (only when asked with `{ unplaced: true }`, which only the
GenBank reader does; the feature editor, the batch table and located
qualifiers still refuse such a location) and written by `formatLocation`
with no segments, for which `layoutFits` holds trivially: there is no
segment for it to go stale against.

What that means, surface by surface:

- **Drawing, selection, the feature list, the editor, translation,
  digests:** it is not in `doc.features`, so none of them see it. (The list
  of them in the Features panel and its Remove came later, #482, below.) The
  open warning names it
  (`<key> at <location>: no part on this sequence ... saved as read`, five by
  name, then a count).
- **Edits, set origin, change topology, reverse complement:** unchanged.
  Nothing of it is on this sequence, and the other record did not turn over
  (the same rule a remote piece of a placed feature follows in `flipLayout`).
- **GenBank/GenPept writing and share links:** written from the layout, with
  its qualifiers, in the feature table. `before` is how many placed features
  preceded it in the file, so an unedited record's table comes back in the
  same order; when features are added or removed it lands near where it was,
  and past the end it is written last.
- **Stored history and undo:** it rides in the metadata, which the codec
  already stores per state and compares as JSON; `copyMetadata` copies it and
  `isStoredHistory` validates it (`isUnplacedFeature`: a well-formed layout
  with no segment leaf). The field is optional, absent for none, so rows
  stored before it read as before.
- **Clipboard, extract, cloning products, open-as-protein:** not carried. A
  fragment is bases with the features on them; `extractRange` clears the
  list (a stretch is not the record); products and proteins start from new
  metadata.
- **SnapGene export:** not written, and the loss dialog counts them.
- **Save notice:** they are written exactly, so they are not in it.

## Listing and removing them (#482)

The only way to get rid of an unplaced feature was to edit the file. The UI
is a closed disclosure at the top of the Features panel, "Not on this
sequence" with a count, shown only when the record has some. Each row is its
name (gene, label, product or note, else the key), the key and the location
as read, with a Remove button (not in the phone reader, as for placed
features). They are not rows of the feature list: nothing is selectable, so
no Rename, Edit or group actions.

Remove is its own edit, `removeUnplaced { index }`, not `setMetadata`, so
history reads "Remove feature" rather than "Edit description". It rewrites
`metadata.unplaced` (absent again when empty), which the history codec
already stores per state, so Undo and the stored history need nothing new.
Nothing is drawn on the maps or the sequence view, as before. The residual
noted on #478 (a nested join/order meeting across the origin, still
flattened) is not part of this change.

## A join inside an order, and the reverse (#478)

A feature has one `joining` for all its segments, so the model still reads
`order(join(1..3,7..9),20..22)` as one order of three segments, as it always
did. The tree could already spell the nesting; it is now attached for the
nesting alone, and the warning says "handled as one order(...), saved as
read" instead of "flattened".

One case was still flattened, and #492 settled it. With a layout, two pieces
that meet across the origin of a circular sequence are merged into one
segment only when they are plain parts of the same list, on the same strand,
listed forwards: that is the only merge the writer can undo. Before #492 the
parse also merged both ways for a location that had parsed before layouts
kept nesting, and where the counts differed (`order(join(50..60,95..100),1..3)`
on 100 bases, the nesting listed complemented in transcript order, or
`join(>95..100,1..3)`) it attached no layout and kept the old "flattened"
warning, the nested operator or mark dropped.

**The decision (#492): the layout wins over the merge.** Pieces that the
writer cannot undo a merge of stay separate segments, so
`order(join(50..60,95..100),1..3)` is three segments (`50..60`, `95..100`,
`1..3`), one order, with its layout, and is written as read; the warning is the
ordinary "handled as one order(...), saved as read". Three ways were weighed:

1. **Keep the old flatten.** It keeps the segment count of a location that
   parsed before, but it drops the nested operator and the mark, which is the
   loss the whole layout is there to prevent.
2. **Two leaves for one merged segment** (a first and a second half of a
   wrapped segment, each in its own list). The segment count would not
   change, but `layoutFits` ("each leaf's index once"), `flipLayout`, the
   spelled-end guards and every edit that splits or joins a wrapped segment
   would each need a half-segment case, for a feature whose geometry is
   identical either way.
3. **Do not merge** where a layout is wanted. Built. Two adjacent segments
   that abut at the origin cover the same bases in the same order as the one
   wrapped segment: drawing, selection, translation and digests read the
   segments, and abutting pieces of a join are already how any layout with a
   spelled or complemented neighbour reads (`join(95..100,1..3>)` has never
   merged). Only the segment count of these locations changes, and only for
   the locations that lost information before. A location that round-tripped
   keeps its segments exactly: plain `join(95..100,1..3)` and nesting whose
   pieces meet inside one list (`order(join(95..100,1..3),50..60)`) still merge,
   and a linear record never merged anything.

The "flattened" warnings are gone with the case that raised them.

Not part of this change, found on the way: a transcript-order nesting
(`join(complement(order(1..3,35..40)),complement(20..30))`) turned over with
the sequence is written with the inner order listed the other way round to the
feature's segment order, so read back its segments are in another order (on a
linear record too). Not changed here.

## Unknown ends and whole uncertain positions (#475)

Both needed a decision on what to draw, since the model has only segments.

- **`1..?`, `?..5`.** An unknown end has no position, so the segment is what
  the file does say: the one base at the known end (the known end's own range
  when that is `(5.10)` or `one-of(...)`). The leaf carries
  `end: { kind: 'unknown' }` (or `start`) and the length it was read with.
  Extending the segment to the end of the sequence was rejected: it claims
  bases the record does not, and a CDS drawn that way would be translated.
  Marking the end partial (`>`) was rejected too: `>` means "beyond this
  record", which is a different statement, and the `<`/`>` flags feed
  translation and export. `?..?` and a bare `?` have no known base and stay
  skipped.
- **`(5.10)`, `one-of(5,10)` alone.** One base somewhere in a range. The
  segment is the range, as it already is for the `5.10` form; the leaf carries
  `whole`, the written values as offsets from the segment's start, and is
  written as read while the segment has its read length, no `<`/`>` and does
  not cross the origin.

In both the segments are an outline, not the feature's bases
(`isApproximate`), so each opens with a warning that says how it is drawn
("saved as read"; `isKeptAsReadWarning`, which the feature editor does not
treat as an error). A located qualifier (`/transl_except=(pos:?..6,...)`)
with such a location is treated as one we cannot read and left as written,
as it was when the syntax did not parse: moving it would rewrite it as base 6.
The length guard means any edit that makes the segment longer or shorter
writes the location plainly, and deleting the one known base of `1..?`
removes the feature like any other.

## `<` and `>` in the old places (#476)

The feature table definition puts `<` only before a start and `>` only
before an end, both meaning "the feature goes on beyond this base". Files
have them elsewhere: BioPerl's `NC_001284.gbk` (a RefSeq record) has
`complement(join(79740..<80132,81113..81297))` and
`complement(200001..<287916)`, and its `testfuzzy.genbank` has `5>..12`,
`5..<12`, `5..12>` and `<5..12>`.

**The meaning settled on** is the one the two readers that accept these forms
already share. Biopython reads `<n` as "before n" and `>n` as "after n" at
either end of a range (`BeforePosition`, `AfterPosition`); BioPerl's
`Bio::Location::Fuzzy` does the same and also reads the mark after the
number, `5>` as AFTER and `12<` as BEFORE. So:

- **A mark after its number means what it means before it.** `5..12>` is
  `5..>12` and `5<..12` is `<5..12`: the standard partial ends, spelled the
  old way. The segment gets the partial mark it would have had, and the leaf
  holds `{ kind: 'marker', trailing: true }` at that end, written while the
  segment still has the mark there (no length guard: it says nothing about
  the range). A point `5>` is `>5`, as it always parsed. No warning: nothing
  is interpreted that the standard form does not already say.
- **`>` at a start and `<` at an end say that end lies inside the written
  range**: `5..<12` ends somewhere before 12, `>5..12` and `5>..12` start
  somewhere after 5. The segment is the written bounds, as for `(a.b)` ends,
  and has **no partial mark** there. `partialEnd` means "continues beyond the
  record's stated end" and feeds translation and export; this says the
  opposite. The leaf holds the marker and is written while the segment has
  its read length and no partial mark at that end.

The second reading is the literal one, and it is not certain that the file
meant it: on a `complement(...)` a writer may have put `<` at the high end
meaning "5' partial". Both readings draw the same bases; they differ only in
the partial mark. Not setting it interprets the least, the text is written
back unchanged either way, and the feature opens with a warning that says how
it is drawn (`INWARD_MARK_WARNING`, a kept-as-read warning).

`>5..12` parsed before, its `>` silently dropped. It gives the same segments
now, plus the layout. Where the old parse merged it with a neighbour across
the origin (`join(>95..100,1..3)`) the two pieces now stay separate segments
(#492) so the mark is kept and the text written as read.

Reverse complement turns "before" into "after" and swaps the ends
(`5..<12` on 400 bases becomes `complement(>389..396)`); twice gives the tree
back.

Still skipped, by name: a mark beside a fuzzy `a.b` (`5.12>`, `5>.12>`), a
site, an uncertain end (`<(5.10)..20`) or twice on one number (`<5>..12`).
None has a reading two tools agree on.

## Negative coordinates (#477)

Both real files are **linear**: BioPerl's `dmel_2Lchunk.gb`
(`LOCUS 2L:14000-19000`, 5,001 bases, with `complement(-4163..7373)` and a
CDS `complement(join(-2781..-2655,...,-316..875,934..1712,5886..5945))`) and
Biopython's `negative_location.gb` (`complement(-2..492)`). They are chunks
cut from a longer sequence and numbered from the chunk's first base, so a
coordinate is ordinary arithmetic: 0 is the base before base 1, -1 the one
before that, and in the Drosophila chunk 7373 and `5886..5945` lie past the
last base the same way.

**On a linear sequence** such a coordinate is a base of the same molecule
that this record does not hold:

- A range across an edge (`-41..73`) is the part on the record, with the
  partial mark at that edge. That is what INSDC's `<1..73` says ("starts
  before the first sequenced base"), so translation and export treat it as
  they should. The leaf's end is `{ kind: 'off-record', offsets: [n] }`: how
  many bases past the edge the feature runs. It is written while the
  sequence is linear and the segment still reaches that edge with its mark,
  whatever its length; a position past the end is the length plus `n`, so it
  follows the length.
- A range wholly off the record (`-2781..-2655`, or `5886..5945` on 5,001
  bases) is an `off-record` node of the tree: `side`, and `near`/`far` counted
  outward from that edge. Like a remote piece it has no segment.
- **Past the last base only beside a negative coordinate.** `5..101` on 100
  bases was "outside the sequence" and still is: alone it is far more often
  a truncated sequence or the wrong record than chunk numbering. The minus
  sign is the mark of that numbering, and only in a location that has one are
  a zero and a position past the end read as coordinates. `0..5` alone stays
  the error it was.
- A location with every piece off the record (`-50..-10`) is still skipped,
  by name. It could be an `UnplacedFeature`, but those are defined as not
  moving with this sequence, and this would have to. No real file has one.

Why edge-anchored offsets are never stale: an edit inside the record changes
nothing off it. Bases inserted at position 0 are inside the record, between
the old base 1 and whatever lay before it, so a piece 2,781 bases before the
record still is. What does change is whether a _segment_ still runs off the
edge: after such an insertion the segment starts at base 3, its `off-record`
start no longer holds and it is written `<3..75`.

Two things could make such text wrong, and both are closed:

- **Text we could not read back.** A zero or a position past the end is read
  only beside a negative number, and an edit or a turn can remove the only
  one (the start that ran off the record no longer does; turned over,
  `-41..73` runs off the end instead). `formatLayout` therefore writes the
  layout once with everything it can spell and, if no negative coordinate
  came out, again without any of it: such ends from the segments, and no
  layout at all if a whole piece is off the record. Turned back, the layout
  is still on the feature and `-41..73` returns.
- **Another sequence.** The offsets are measured from this record's ends. A
  feature that leaves it whole (`extractRange`, `shiftFeature` for a paste or
  a cloning product, the `whole` kept in a piece's origin) passes through
  `leavingRecord`, which drops a layout with anything off the record. On a
  circular sequence (`setTopology`) the layout stays on the feature but
  `formatLayout` does not use a piece that needs an edge, nor `usable` an end.

`isApproximate` is true for these layouts, so a located qualifier
(`/transl_except=(pos:-2..1,...)`) with one is left as written, as it was
when it did not parse.

**On a circular sequence** nothing is off the record, so the same arithmetic
goes back across the origin: position `p <= 0` is base `p + length`. `-4..7`
on 100 bases is the segment `join(96..100,1..7)` makes, exactly. The leaf's
start is `{ kind: 'negative' }`, written as the segment's start less the
length while the segment still crosses the origin, has its read length and
no partial mark there. So it follows a set origin (`-2..9` after moving the
origin two bases) and is written with ordinary numbers once the feature is
clear of the origin or the sequence is opened into a line (where the wrapped
segment is split in two and the layout no longer fits). `-9..-3`, both ends
negative, is a range that stops before the origin; its end holds how far
before, and it is written so only while the segment is still there, so a
feature moved elsewhere does not keep numbers other programs cannot read.
More than once round (`-150..7` on 100) and an end past the last base are
skipped, by name. Reverse complement keeps a negative start where it is (the
turned segment still crosses the origin); a both-negative range lands just
after the origin and is written plainly.

Both open with a kept-as-read warning (`OFF_RECORD_WARNING`,
`NEGATIVE_WARNING`). A negative point (`-5`), site or fuzzy range, and a
negative end after a positive start (`5..-3`), are skipped, by name.

Possible follow-up, not filed: reading a position past the last base on a
linear sequence without a negative coordinate beside it. It would make the
grammar symmetric and the formatter's second pass unnecessary, at the cost of
keeping features that today are reported as outside the sequence.

## Save notice (note 158)

Everything kept by a layout is written exactly, so none of it appears in the
"can't be written exactly as read" notice: trans-splicing, remote and gap
pieces, features with no part on this sequence, unknown ends, uncertain
positions, nested operators, old marker forms and coordinates off the
record. A feature still skipped at open (`?..?`, `5.12>`, `-50..-10`) does.
