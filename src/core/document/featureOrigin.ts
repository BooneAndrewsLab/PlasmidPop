import {
  type Feature,
  type FeatureLocation,
  type FeatureOrigin,
  type Qualifier,
  type Segment,
  type SequenceSpace,
  advanceCodonStart,
  isLocatedQualifier,
  keepLocatedWithinOwnSegments,
  leavingRecord,
  moveFeature,
  rangeSegment,
  siteSegment,
} from '../features';
import { newId } from '../ids';
import { type Range, foldPosition, wrapPosition } from '../range';
import { reverseComplement } from '../sequence';

/*
 * A piece of a feature remembers the feature it was cut from (#182), so that
 * ligation can put the pieces back together when, and only when, they meet
 * again exactly as they were. See `FeatureOrigin` and design note 73.
 *
 * Two coordinate systems meet here. A sequence's own (a source document, a
 * ligation product), and the original feature's: forward strand, base 0 the
 * first base of its reading. A placement ties them: the sequence position of
 * the original's base 0 (`at`), and whether the original reads along the
 * sequence or against it (`reverse`).
 */

interface Placement {
  readonly at: number;
  readonly reverse: boolean;
  readonly space: SequenceSpace;
}

/** A start in `space`, folded onto a circle; null off the ends of a linear one. */
function fold(start: number, length: number, space: SequenceSpace): number | null {
  if (space.topology === 'circular')
    return space.length === 0 ? null : wrapPosition(start, space.length);
  return start < 0 || start + length > space.length ? null : start;
}

/** A segment of the sequence in the original's own coordinates. */
function toOwn(seg: Segment, p: Placement): Segment | null {
  if (seg.kind === 'site') {
    const q = p.reverse ? p.at + 1 - seg.position : seg.position - p.at;
    return siteSegment(foldPosition(q, p.space.length, p.space.topology));
  }
  const length = seg.end - seg.start;
  const s = p.reverse ? p.at - (seg.end - 1) : seg.start - p.at;
  const start = foldPosition(s, p.space.length, p.space.topology);
  return rangeSegment(start, start + length, {
    partialStart: p.reverse ? seg.partialEnd : seg.partialStart,
    partialEnd: p.reverse ? seg.partialStart : seg.partialEnd,
    single: seg.single === true,
  });
}

/** A segment of the original's own coordinates on the sequence; null off a linear one. */
function fromOwn(seg: Segment, p: Placement): Segment | null {
  if (seg.kind === 'site') {
    const q = p.reverse ? p.at + 1 - seg.position : p.at + seg.position;
    const folded = fold(q, 0, p.space);
    return folded === null ? null : siteSegment(folded);
  }
  const length = seg.end - seg.start;
  const start = fold(p.reverse ? p.at - seg.end + 1 : p.at + seg.start, length, p.space);
  if (start === null) return null;
  return rangeSegment(start, start + length, {
    partialStart: p.reverse ? seg.partialEnd : seg.partialStart,
    partialEnd: p.reverse ? seg.partialStart : seg.partialEnd,
    single: seg.single === true,
  });
}

/** `map` applied to a location, turned round when the placement is. */
function relocate(
  location: FeatureLocation,
  p: Placement,
  map: (seg: Segment, p: Placement) => Segment | null,
): FeatureLocation | null {
  const segments: Segment[] = [];
  for (const seg of location.segments) {
    const next = map(seg, p);
    if (next === null) return null;
    segments.push(next);
  }
  if (p.reverse) segments.reverse();
  const strand = p.reverse
    ? location.strand === 'forward'
      ? 'reverse'
      : 'forward'
    : location.strand;
  return { strand, segments };
}

function rangesOf(feature: Feature): { start: number; end: number }[] | null {
  const out: { start: number; end: number }[] = [];
  for (const seg of feature.segments) {
    if (seg.kind !== 'range') return null;
    out.push(seg);
  }
  return out.length === 0 ? null : out;
}

function ownSpace(span: number): SequenceSpace {
  return { length: span, topology: 'linear' };
}

/** FNV-1a over the bases, case folded: what an intron of a piece is checked against. */
export function basesHash(text: string): number {
  let h = 0x811c9dc5;
  const upper = text.toUpperCase();
  for (let i = 0; i < upper.length; i++) {
    h ^= upper.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h;
}

/** The bases `[start, end)` of the original's own space, read 5′ to 3′ on the sequence. */
function ownBases(
  start: number,
  end: number,
  p: Placement,
  bases: (r: Range) => string,
): string | null {
  if (end <= start) return '';
  const seg = fromOwn(rangeSegment(start, end), p);
  if (seg?.kind !== 'range') return null;
  const text = bases({ start: seg.start, end: seg.end });
  return p.reverse ? reverseComplement(text) : text;
}

/**
 * The record a piece of `feature` keeps of it, `feature` being whole on the
 * sequence `space` whose bases `bases` reads. Null for a feature that cannot
 * be laid out on its own: one with a site, or with segments that overlap or
 * run backwards (trans-splicing), which is then never joined back.
 */
export function originRecord(
  feature: Feature,
  space: SequenceSpace,
  bases: (r: Range) => string,
): Omit<FeatureOrigin, 'from' | 'to'> | null {
  const ranges = rangesOf(feature);
  const first = ranges?.[0];
  const last = ranges?.[ranges.length - 1];
  if (ranges === null || first === undefined || last === undefined) return null;
  const reverse = feature.strand === 'reverse';
  const fivePrime = reverse ? last.end - 1 : first.start;
  const at = foldPosition(fivePrime, space.length, space.topology);
  const raw = relocate(feature, { at, reverse, space }, toOwn);
  if (raw === null) return null;
  // Segments read 5' to 3' usually run on along the sequence, round a
  // circle if need be. A join on a linear molecule may also step back
  // (`join(88..93,4..14)`); its own space then starts at the lowest base.
  let low = 0;
  let span = 0;
  for (const seg of raw.segments) {
    if (seg.kind !== 'range') return null;
    low = Math.min(low, seg.start);
    span = Math.max(span, seg.end);
  }
  const p: Placement = { at: reverse ? at - low : at + low, reverse, space };
  const own = relocate(feature, p, toOwn);
  if (own === null) return null;
  span -= low;
  const moved = moveFeature(feature, space, ownSpace(span), (loc) => relocate(loc, p, toOwn));
  if (moved === null) return null;
  const { origin: _origin, ...rest } = moved;
  // Kept in its own coordinates, for whatever sequence its pieces end up on:
  // a layout that measured from this record's ends is not kept (#477).
  const whole: Feature = leavingRecord({
    ...rest,
    id: feature.id,
    strand: 'forward',
    segments: own.segments,
  });
  // An intron's bases, so that pieces cut apart in it join back only across
  // the same ones. A join that steps back has none between those two.
  const gaps: number[] = [];
  for (let i = 1; i < own.segments.length; i++) {
    const a = own.segments[i - 1];
    const b = own.segments[i];
    if (a?.kind !== 'range' || b?.kind !== 'range') return null;
    const text = ownBases(a.end, b.start, p, bases);
    if (text === null) return null;
    gaps.push(basesHash(text));
  }
  const all = ownBases(0, span, p, bases);
  if (all === null) return null;
  return { key: feature.id, whole, span, gaps, bases: basesHash(all) };
}

/** Bases in the original's range segments, laid end to end. */
function totalOf(origin: FeatureOrigin): number {
  return origin.whole.segments.reduce((n, s) => n + (s.kind === 'range' ? s.end - s.start : 0), 0);
}

/**
 * The bases `[from, to)` of the original (along its own bases from the 5′
 * end) as a feature of its own space, as cutting it there would leave them:
 * cut sides partial, `/translation` gone, located qualifiers only where
 * their bases are kept, and a CDS read from its first whole codon.
 */
function ownPiece(origin: FeatureOrigin, from: number, to: number): Feature {
  const total = totalOf(origin);
  if (from === 0 && to === total) return origin.whole;
  const segments: Segment[] = [];
  let along = 0;
  for (const seg of origin.whole.segments) {
    if (seg.kind !== 'range') continue;
    const length = seg.end - seg.start;
    const s = Math.max(from, along);
    const e = Math.min(to, along + length);
    if (e > s) {
      const start = seg.start + s - along;
      const end = seg.start + e - along;
      segments.push(
        rangeSegment(start, end, {
          partialStart: seg.partialStart || (segments.length === 0 && from > 0),
          partialEnd: seg.partialEnd || (e === to && to < total),
        }),
      );
    }
    along += length;
  }
  const piece: Feature = {
    ...origin.whole,
    segments,
    qualifiers: origin.whole.qualifiers.filter((q) => q.name !== 'translation'),
  };
  return advanceCodonStart(
    keepLocatedWithinOwnSegments(piece, ownSpace(origin.span)),
    from,
    origin.whole,
  );
}

/** `feature` on the sequence of `p`, or null when some of it falls off a linear one. */
function place(feature: Feature, p: Placement, span: number): Feature | null {
  const moved = moveFeature(feature, ownSpace(span), p.space, (loc) => relocate(loc, p, fromOwn));
  return moved === null ? null : { ...moved, strand: p.reverse ? 'reverse' : 'forward' };
}

/** The original's own position of the base `along` its bases from the 5′ end. */
function ownPosition(origin: FeatureOrigin, along: number): number | null {
  let acc = 0;
  for (const seg of origin.whole.segments) {
    if (seg.kind !== 'range') continue;
    const length = seg.end - seg.start;
    if (along < acc + length) return seg.start + along - acc;
    acc += length;
  }
  return null;
}

/** The bases a feature covers as runs of (start, length), abutting segments merged, folded on a circle. */
function coverage(feature: Feature, space: SequenceSpace): string {
  const runs: [number, number][] = [];
  for (const seg of feature.segments) {
    if (seg.kind !== 'range') return '';
    const start = foldPosition(seg.start, space.length, space.topology);
    const prev = runs[runs.length - 1];
    if (
      prev !== undefined &&
      foldPosition(prev[0] + prev[1], space.length, space.topology) === start
    ) {
      prev[1] += seg.end - seg.start;
    } else runs.push([start, seg.end - seg.start]);
  }
  return JSON.stringify(runs);
}

function isOrigin(value: unknown): value is FeatureOrigin {
  if (typeof value !== 'object' || value === null) return false;
  const o = value as Record<string, unknown>;
  const whole = o['whole'] as Record<string, unknown> | null | undefined;
  return (
    typeof o['key'] === 'string' &&
    typeof o['span'] === 'number' &&
    typeof o['from'] === 'number' &&
    typeof o['to'] === 'number' &&
    Array.isArray(o['gaps']) &&
    typeof o['bases'] === 'number' &&
    typeof whole === 'object' &&
    whole !== null &&
    Array.isArray(whole['segments']) &&
    Array.isArray(whole['qualifiers'])
  );
}

/**
 * Where on `space` the original of `piece` would lie for the piece to be
 * the bases it says it is: the placement, or null when the piece no longer
 * matches its record (an edit since the cut added or took bases) or has none.
 */
export function placementOf(piece: Feature, space: SequenceSpace): Placement | null {
  const origin = piece.origin;
  if (!isOrigin(origin) || origin.from < 0 || origin.to <= origin.from) return null;
  if (origin.to > totalOf(origin)) return null;
  const ranges = rangesOf(piece);
  const first = ranges?.[0];
  const last = ranges?.[ranges.length - 1];
  const own = ownPosition(origin, origin.from);
  if (first === undefined || last === undefined || own === null) return null;
  const reverse = piece.strand === 'reverse';
  const raw = reverse ? last.end - 1 + own : first.start - own;
  const at = foldPosition(raw, space.length, space.topology);
  const p: Placement = { at, reverse, space };
  const expected = place(ownPiece(origin, origin.from, origin.to), p, origin.span);
  if (expected === null || coverage(expected, space) !== coverage(piece, space)) return null;
  return p;
}

/**
 * The record for a piece holding the bases `[from, to)` of `feature`
 * (counted from its 5′ end along its own bases), `feature` lying whole on
 * `space`. A feature that is itself a piece passes its own record on, so
 * every piece names the first feature cut; one edited since its cut is
 * taken as a feature in its own right. Null when no record can be made.
 */
export function pieceOrigin(
  feature: Feature,
  from: number,
  to: number,
  space: SequenceSpace,
  bases: (r: Range) => string,
): FeatureOrigin | null {
  const own = feature.origin;
  if (own !== undefined && placementOf(feature, space) !== null) {
    return { ...own, from: own.from + from, to: own.from + to };
  }
  const record = originRecord(feature, space, bases);
  return record === null ? null : { ...record, from, to };
}

/**
 * `after`, what an edit that took bases off only one tip (`start` or `end`)
 * of a linear sequence left of `before` (on `space`, before the edit), as
 * `extractRange` would leave it: a CDS that lost bases has no `/translation`
 * (#179), and the piece keeps a record of just the bases it still holds,
 * made here when `before` was a whole feature (#199) and narrowed when it
 * already was a piece.
 */
export function narrowedAtTip(
  before: Feature,
  space: SequenceSpace,
  after: Feature,
  tip: 'start' | 'end',
  bases: (r: Range) => string,
): Feature {
  const count = (f: Feature): number =>
    f.segments.reduce((n, s) => n + (s.kind === 'range' ? s.end - s.start : 0), 0);
  const total = count(before);
  const lost = total - count(after);
  if (lost <= 0) return after;
  const clipped: Feature =
    after.type === 'CDS' && after.qualifiers.some((q) => q.name === 'translation')
      ? { ...after, qualifiers: after.qualifiers.filter((q) => q.name !== 'translation') }
      : after;
  if (after.origin !== before.origin) return clipped;
  const fivePrime = (tip === 'start') === (before.strand !== 'reverse');
  const from = fivePrime ? lost : 0;
  const to = fivePrime ? total : total - lost;
  return withOrigin(clipped, to > from ? pieceOrigin(before, from, to, space, bases) : null);
}

/** `feature` with `origin` as its record, or with none. */
export function withOrigin(feature: Feature, origin: FeatureOrigin | null): Feature {
  if (origin !== null) {
    // A piece is not the feature its layout spells (item 161): two pieces of
    // a feature with a remote exon must not both claim it. The whole one put
    // back together gets it again from `origin.whole`.
    if (feature.layout === undefined) return { ...feature, origin };
    const { layout: _layout, ...rest } = feature;
    return { ...rest, origin };
  }
  if (feature.origin === undefined) return feature;
  const { origin: _dropped, ...rest } = feature;
  return rest;
}

/** The qualifiers a piece shares with its original: all but those a cut gives each piece its own of. */
function shared(qualifiers: readonly Qualifier[]): string {
  return JSON.stringify(
    qualifiers
      .filter(
        (q) => q.name !== 'codon_start' && q.name !== 'translation' && !isLocatedQualifier(q.name),
      )
      .map((q) => [q.name, q.value]),
  );
}

/** Whether a piece still is what its cut left: same kind of feature, name and qualifiers. */
function unchanged(piece: Feature, origin: FeatureOrigin): boolean {
  const whole = origin.whole;
  return (
    piece.type === whole.type &&
    piece.name === whole.name &&
    piece.joining === whole.joining &&
    shared(piece.qualifiers) === shared(whole.qualifiers)
  );
}

/** A segment as plain data, for comparing two records' originals. */
const segmentKey = (s: Segment): unknown =>
  s.kind === 'site' ? ['site', s.position] : [s.start, s.end, s.partialStart, s.partialEnd];

/**
 * Whether two records are of the same original, not just of one feature id
 * (#187): ids survive edits, so "Open mutant" or a digest of one document
 * before and after an edit gives pieces of two versions under one key.
 */
function sameOriginal(a: FeatureOrigin, b: FeatureOrigin): boolean {
  if (a === b) return true;
  if (a.key !== b.key || a.span !== b.span || a.bases !== b.bases) return false;
  if (a.gaps.length !== b.gaps.length || a.gaps.some((g, i) => g !== b.gaps[i])) return false;
  const shape = (w: Feature): string =>
    JSON.stringify([
      w.type,
      w.name,
      w.strand,
      w.joining ?? null,
      w.segments.map(segmentKey),
      w.qualifiers.map((q) => [q.name, q.value]),
    ]);
  return shape(a.whole) === shape(b.whole);
}

interface Candidate {
  readonly index: number;
  readonly piece: Feature;
  readonly origin: FeatureOrigin;
  readonly placement: Placement;
}

/**
 * The features of a sequence (`space`, bases `sequence`) with the pieces of
 * one original that meet again exactly as they were cut put back together
 * (#182). Two pieces join when one holds the original's bases just before
 * the other's, both lie where one placement of the original puts them (so
 * no base was lost or gained between them), on the same strand, and any
 * intron the cut fell in has its own bases back. Pieces that add up to the
 * whole original give the original back, `/translation`, `/transl_except`
 * and all, when every base of it is the original's again; fewer give one
 * larger piece. Everything else is left as it is.
 */
export function rejoinPieces(
  features: readonly Feature[],
  space: SequenceSpace,
  sequence: string,
): Feature[] {
  const candidates: Candidate[] = [];
  features.forEach((piece, index) => {
    const origin = piece.origin;
    if (origin === undefined) return;
    const placement = placementOf(piece, space);
    if (placement === null || !unchanged(piece, origin)) return;
    candidates.push({ index, piece, origin, placement });
  });
  if (candidates.length < 2) return [...features];
  const bases = (r: Range): string =>
    r.end <= space.length
      ? sequence.slice(r.start, r.end)
      : sequence.slice(r.start) + sequence.slice(0, r.end - space.length);

  // Whether `b` carries on exactly where `a` stops.
  const follows = (a: Candidate, b: Candidate): boolean => {
    if (a.origin.to !== b.origin.from || !sameOriginal(a.origin, b.origin)) return false;
    if (a.placement.reverse !== b.placement.reverse || a.placement.at !== b.placement.at)
      return false;
    // A cut between two segments of the original: the bases between must be its intron's.
    let along = 0;
    const segs = a.origin.whole.segments;
    for (let i = 0; i < segs.length - 1; i++) {
      const seg = segs[i];
      const next = segs[i + 1];
      if (seg?.kind !== 'range' || next?.kind !== 'range') return false;
      along += seg.end - seg.start;
      if (along === a.origin.to) {
        const text = ownBases(seg.end, next.start, a.placement, bases);
        return text !== null && basesHash(text) === a.origin.gaps[i];
      }
    }
    return true;
  };

  const used = new Set<number>();
  const next = new Map<number, Candidate>();
  const hasPrevious = new Set<number>();
  for (const a of candidates) {
    const b = candidates.find(
      (c) => c.index !== a.index && !hasPrevious.has(c.index) && follows(a, c),
    );
    if (b === undefined) continue;
    next.set(a.index, b);
    hasPrevious.add(b.index);
  }
  const out = new Map<number, Feature>();
  for (const head of candidates) {
    if (hasPrevious.has(head.index) || !next.has(head.index)) continue;
    let tail = head;
    used.add(head.index);
    for (let n = next.get(tail.index); n !== undefined; n = next.get(tail.index)) {
      tail = n;
      used.add(n.index);
    }
    const { origin, placement } = head;
    const from = origin.from;
    const to = tail.origin.to;
    const joined = place(ownPiece(origin, from, to), placement, origin.span);
    if (joined === null) {
      // Cannot happen for pieces that each placed; leave them be if it does.
      for (let c: Candidate | undefined = head; c !== undefined; c = next.get(c.index)) {
        used.delete(c.index);
      }
      continue;
    }
    const whole = from === 0 && to === totalOf(origin);
    // The original comes back, `/translation` and all, only over its own
    // bases: one changed inside a piece since the cut (an edit, a PCR
    // mismatch) leaves the pieces apart (#188). A larger piece has no
    // `/translation` to be wrong, and is checked when it is completed.
    const own = whole ? ownBases(0, origin.span, placement, bases) : null;
    if (whole && (own === null || basesHash(own) !== origin.bases)) {
      for (let c: Candidate | undefined = head; c !== undefined; c = next.get(c.index)) {
        used.delete(c.index);
      }
      continue;
    }
    out.set(
      head.index,
      withOrigin({ ...joined, id: newId() }, whole ? null : { ...origin, from, to }),
    );
  }
  const result: Feature[] = [];
  features.forEach((f, i) => {
    const joined = out.get(i);
    if (joined !== undefined) result.push(joined);
    else if (!used.has(i)) result.push(f);
  });
  return result;
}
