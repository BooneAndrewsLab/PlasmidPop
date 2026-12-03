# 161. Location layouts: bond, remote, gap, trans-splicing and uncertain or unknown positions kept as read

Issue #466 (follow-up to #463, note 155), and the lossless half of #464
(note 158). A feature's model is flat: `strand`, `segments` and `joining`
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
  | { kind: 'verbatim'; text }; // remote ACC:a..b, gap(n): not on this sequence
type PositionSpelling = { kind: 'between'; offsets } | { kind: 'one-of'; offsets };
type EndSpelling = PositionSpelling | { kind: 'unknown'; offsets: [] }; // ? (#475)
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
a bond/site operator, a remote or gap piece, mixed strands, a spelled end, or
(#478) a join nested in an order or the reverse. Every location that parsed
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
otherwise that end is written plainly. So an edit inside the uncertainty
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

| Syntax                                                                    | Now                                                                                                                     | Model geometry                                                                         |
| ------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------- |
| `bond(a)`, `bond(a,b)`, `site(...)`, `join(bond(a),bond(b))`              | kept, written as read                                                                                                   | one segment per listed residue; `joining: 'order'` (the residues are not one molecule) |
| remote `ACC.v:a..b` inside a location with a local piece                  | kept, written as read                                                                                                   | the local pieces only                                                                  |
| `gap(n)`, `gap()`, `gap(unkN)` inside a location with a local piece       | kept, written as read                                                                                                   | the local pieces only                                                                  |
| trans-spliced `join(complement(a..b),c..d)`                               | kept, written as read; still drawn and translated on the forward strand, with a warning saying so                       | as before                                                                              |
| uncertain ends `(a.b)..c`, `a..(b.c)`, `one-of(a,b)..c`, `a..one-of(b,c)` | kept, written as read                                                                                                   | the outer bounds (`a..c`)                                                              |
| a location that is _only_ remote or gap pieces (#478)                     | kept as an `UnplacedFeature` of the record, written as read where it was in the table, with a warning                   | none: it is not a `Feature`                                                            |
| unknown end `1..?`, `?..5`, `(5.10)..?` (#475)                            | kept, written as read, with a warning that only the known end is drawn                                                  | the known end: one base for a number, its range for `(5.10)`                           |
| a whole position `(5.10)`, `one-of(5,10)` (#475)                          | kept, written as read, with a warning that the whole range is drawn                                                     | the range it lies in (`5..10`)                                                         |
| `?..?`, `?`, `one-of(1..5,7..9)`                                          | skipped: no known position, or not a position                                                                           |                                                                                        |
| `..<`, `>..`, trailing `>`                                                | skipped, as before: meaning not settled (#476)                                                                          |                                                                                        |
| negative coordinates                                                      | skipped, as before (#477)                                                                                               |                                                                                        |
| `join(...)` inside `order(...)` and the reverse (#478)                    | kept, written as read, with a warning; flattened as before only where pieces of different lists merge across the origin | as before: one operator, the outer one                                                 |

Deferred syntaxes are filed as issues #476 and #477.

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
  digests:** it is not in `doc.features`, so none of them see it. There is no
  UI to inspect or delete one; the open warning names it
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

## A join inside an order, and the reverse (#478)

A feature has one `joining` for all its segments, so the model still reads
`order(join(1..3,7..9),20..22)` as one order of three segments, as it always
did. The tree could already spell the nesting; it is now attached for the
nesting alone, and the warning says "handled as one order(...), saved as
read" instead of "flattened".

One case is still flattened. With a layout, two pieces that meet across the
origin of a circular sequence are merged into one segment only when they are
plain parts of the same list, on the same strand, listed forwards: that is
the only merge the writer can undo. Without one, any adjacent pair merges.
A nested location parsed before this change, so it must give the same
segments as it did: `parseLocation` merges both ways, and where the counts
differ (`order(join(50..60,95..100),1..3)` on 100 bases, or the nesting
listed complemented in transcript order) it attaches no layout and keeps the
old "flattened" warning. Keeping the layout there would have meant either
changing a feature that already opens one way or writing two pieces from one
segment into two different lists.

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

## Save notice (note 158)

Everything kept by a layout is written exactly, so none of it appears in the
"can't be written exactly as read" notice: trans-splicing, remote and gap
pieces, features with no part on this sequence, unknown ends, uncertain
positions and nested operators. A feature still skipped at open (`?..?`,
`5..<12`, negative coordinates) does.
