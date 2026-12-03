# 161. Location layouts: bond, remote, gap, trans-splicing and uncertain ends kept as read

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
  | { kind: 'segment'; index; start?: EndSpelling; end?: EndSpelling; length? }
  | { kind: 'complement'; inner: LayoutNode }
  | { kind: 'list'; operator: 'join' | 'order' | 'bond' | 'site'; parts }
  | { kind: 'verbatim'; text }; // remote ACC:a..b, gap(n): not on this sequence
type EndSpelling = { kind: 'between'; offset } | { kind: 'one-of'; offsets };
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
a bond/site operator, a remote or gap piece, mixed strands, or a spelled end.
Every location that parsed before parses to exactly the same feature with no
layout, so nothing about existing documents, tests or stored history changes.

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
window, or a trim, cannot leave a window that no longer means anything.

Edits that would make a fitting layout wrong are handled explicitly:

- **Reverse-complementing the sequence** (`SeqDocument.reverseComplement`)
  reverses the segments and flips the strand; `flipLayout` turns the tree
  with it: each local leaf is complemented and renumbered, remote and gap
  pieces are left alone (the other record did not turn over), double
  complements cancel, a `complement(join(...))` of complemented parts (and
  gaps, which have no strand) becomes the plain join in reverse, and a join of
  complemented parts becomes `complement(join(...))`. Flipping twice gives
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
and lists the features in its loss notice.

## Per syntax (supersedes the table in note 155)

| Syntax                                                                          | Now                                                                                               | Model geometry                                                                         |
| ------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------- |
| `bond(a)`, `bond(a,b)`, `site(...)`, `join(bond(a),bond(b))`                    | kept, written as read                                                                             | one segment per listed residue; `joining: 'order'` (the residues are not one molecule) |
| remote `ACC.v:a..b` inside a location with a local piece                        | kept, written as read                                                                             | the local pieces only                                                                  |
| `gap(n)`, `gap()`, `gap(unkN)` inside a location with a local piece             | kept, written as read                                                                             | the local pieces only                                                                  |
| trans-spliced `join(complement(a..b),c..d)`                                     | kept, written as read; still drawn and translated on the forward strand, with a warning saying so | as before                                                                              |
| uncertain ends `(a.b)..c`, `a..(b.c)`, `one-of(a,b)..c`, `a..one-of(b,c)`       | kept, written as read                                                                             | the outer bounds (`a..c`)                                                              |
| a location that is _only_ remote or gap pieces                                  | skipped, as before (#478)                                                                         | no segment to hold                                                                     |
| `1..?`, `?..5`, a whole location `(5.10)`                                       | skipped, as before (#475)                                                                         |                                                                                        |
| `..<`, `>..`, trailing `>`                                                      | skipped, as before: meaning not settled (#476)                                                    |                                                                                        |
| negative coordinates                                                            | skipped, as before (#477)                                                                         |                                                                                        |
| `join(...)` inside `order(...)` and the reverse, in an otherwise plain location | flattened with a warning, as before (#478)                                                        |                                                                                        |

Deferred syntaxes are filed as issues #475-#478.

## Save notice (note 158)

A trans-spliced feature, and a remote one with a local piece, are now written
exactly, so they no longer appear in the "can't be written exactly as read"
notice. A feature still skipped at open (remote-only, and the syntaxes still
unsupported) does.
