import { type SegmentJoining, type Strand } from './feature';
import { type Segment } from './segment';

/**
 * How a feature's location is spelled when the plain `strand` + `segments` +
 * `joining` triple cannot spell it (item 161): a `bond(...)` or `site(...)`
 * operator, a remote (`ACC.1:5..9`) or `gap(n)` piece, parts on both strands
 * (trans-splicing), an uncertain end (`(10.20)..30`, `one-of(1,5)..20`), an
 * unknown one (`1..?`), a position that is uncertain as a whole (`(5.10)`),
 * or a `join` inside an `order`.
 *
 * The tree's leaves are indices into the feature's segments, not
 * coordinates: the writer formats each leaf from the segment as it is now, so
 * an edit that moves the segments moves the text with them. Only what is not
 * geometry on this sequence is held here. `layoutFits` says when the tree
 * still describes the feature; when it does not, the location is written
 * from the segments alone.
 */
export interface LocationLayout {
  /** The feature's strand when the tree was made; a feature on the other one ignores it. */
  readonly strand: Strand;
  /** The feature's `joining` when the tree was made. */
  readonly joining?: SegmentJoining;
  readonly root: LayoutNode;
}

export type LayoutNode = SegmentLeaf | ComplementNode | ListNode | VerbatimNode;

/** One of the feature's segments, by index, with how its ends were spelled. */
export interface SegmentLeaf {
  readonly kind: 'segment';
  readonly index: number;
  /** The segment's kind when read; a segment of the other kind does not fit. */
  readonly segment: Segment['kind'];
  readonly start?: EndSpelling;
  readonly end?: EndSpelling;
  /**
   * The whole location spelled as one uncertain position, `(5.10)` or
   * `one-of(5,10)`: a single base somewhere in the segment, which spans the
   * outermost values. `offsets` count bases from the segment's start.
   */
  readonly whole?: PositionSpelling;
  /**
   * The segment's length when read, set with a spelled end or a spelled
   * whole: the spelling is used only while the segment still has this length.
   */
  readonly length?: number;
}

export interface ComplementNode {
  readonly kind: 'complement';
  readonly inner: LayoutNode;
}

export type ListOperator = 'join' | 'order' | 'bond' | 'site';

export interface ListNode {
  readonly kind: 'list';
  readonly operator: ListOperator;
  readonly parts: readonly LayoutNode[];
}

/**
 * A piece that is not on this sequence: a remote `ACC.1:5..9` (bases of
 * another record) or a `gap(n)` (bases nobody has). Edits here never move
 * it, so it is written exactly as read.
 */
export interface VerbatimNode {
  readonly kind: 'verbatim';
  readonly text: string;
}

/**
 * An uncertain position: `(10.20)` (`between`, two values) or
 * `one-of(1,5,7)`. `offsets` are the written values in the order written,
 * each as a count of bases from one bound of the segment (which spans the
 * outermost value), so they move with the segment.
 */
export interface PositionSpelling {
  readonly kind: 'between' | 'one-of';
  readonly offsets: readonly number[];
}

/**
 * An unknown end, `?` in `1..?` and `?..5` (#475): nobody knows where the
 * feature ends, so it has no values. The segment holds what is known, which
 * for `1..?` is the one base at the other end.
 */
export interface UnknownEnd {
  readonly kind: 'unknown';
  readonly offsets: readonly [];
}

/**
 * How one end of a range was spelled when it was not a plain number. An
 * uncertain end's offsets count bases inward from the segment's bound at
 * that end.
 */
export type EndSpelling = PositionSpelling | UnknownEnd;

/**
 * Whether the layout holds a location whose segments are only an outline of
 * it: an unknown end, or a single base somewhere in a range. The segments of
 * such a location say where it is drawn, not which bases it is.
 */
export function isApproximate(layout: LocationLayout): boolean {
  let found = false;
  eachLeaf(layout.root, (leaf) => {
    if (leaf.whole !== undefined || leaf.start?.kind === 'unknown' || leaf.end?.kind === 'unknown')
      found = true;
  });
  return found;
}

function eachLeaf(node: LayoutNode, visit: (leaf: SegmentLeaf) => void): void {
  switch (node.kind) {
    case 'segment':
      visit(node);
      return;
    case 'complement':
      eachLeaf(node.inner, visit);
      return;
    case 'list':
      for (const part of node.parts) eachLeaf(part, visit);
      return;
    case 'verbatim':
      return;
  }
}

/** What `layoutFits` needs of a feature. */
export interface LaidOutLocation {
  readonly strand: Strand;
  readonly segments: readonly Segment[];
  readonly joining?: SegmentJoining | undefined;
}

/**
 * Whether `layout` still describes `location`: same strand and joining, and
 * its leaves name each of the segments exactly once, each of the kind it was
 * read as. An edit that drops or splits a segment, turns the feature over or
 * changes its operator makes it not fit, and the location is then written
 * from the segments.
 */
export function layoutFits(layout: LocationLayout, location: LaidOutLocation): boolean {
  if (layout.strand !== location.strand) return false;
  if ((layout.joining ?? null) !== (location.joining ?? null)) return false;
  const leaves: SegmentLeaf[] = [];
  eachLeaf(layout.root, (leaf) => leaves.push(leaf));
  if (leaves.length !== location.segments.length) return false;
  const seen = new Set<number>();
  for (const leaf of leaves) {
    if (location.segments[leaf.index]?.kind !== leaf.segment || seen.has(leaf.index)) return false;
    seen.add(leaf.index);
  }
  return true;
}

/**
 * Whether the layout has no piece on this sequence at all: only remote and
 * gap pieces (#478). Such a location belongs to no `Feature`, which always
 * has a segment; the document keeps it apart (`UnplacedFeature`).
 */
export function isUnplaced(layout: LocationLayout): boolean {
  let leaves = 0;
  eachLeaf(layout.root, () => leaves++);
  return leaves === 0;
}

function isGap(node: LayoutNode): boolean {
  return node.kind === 'verbatim' && node.text.startsWith('gap(');
}

/**
 * `node` complemented, cancelling a double complement and turning a
 * complemented join or order round: the complement of pieces listed in
 * order is their complements listed the other way.
 */
function complementOf(node: LayoutNode): LayoutNode {
  if (node.kind === 'complement') return node.inner;
  if (
    node.kind === 'list' &&
    (node.operator === 'join' || node.operator === 'order') &&
    node.parts.length > 0 &&
    node.parts.some((p) => p.kind === 'complement') &&
    node.parts.every((p) => p.kind === 'complement' || isGap(p))
  ) {
    // complement(join(complement(a),gap(5),complement(b))) is join(b,gap(5),a):
    // a gap has no strand.
    return {
      kind: 'list',
      operator: node.operator,
      parts: node.parts.map((p) => (p.kind === 'complement' ? p.inner : p)).reverse(),
    };
  }
  return { kind: 'complement', inner: node };
}

/** An end spelled on the other end: the values are written in the order they now read. */
function turned(spelling: EndSpelling): EndSpelling {
  if (spelling.kind === 'unknown') return spelling;
  return { kind: spelling.kind, offsets: [...spelling.offsets].reverse() };
}

/** A whole-position spelling counted from the segment's other end, in the order now read. */
function turnedWhole(spelling: PositionSpelling, length: number): PositionSpelling {
  return {
    kind: spelling.kind,
    offsets: spelling.offsets.map((o) => length - 1 - o).reverse(),
  };
}

function flipLeaf(leaf: SegmentLeaf, count: number): SegmentLeaf {
  return {
    kind: 'segment',
    index: count - 1 - leaf.index,
    segment: leaf.segment,
    ...(leaf.end === undefined ? {} : { start: turned(leaf.end) }),
    ...(leaf.start === undefined ? {} : { end: turned(leaf.start) }),
    ...(leaf.whole === undefined || leaf.length === undefined
      ? {}
      : { whole: turnedWhole(leaf.whole, leaf.length) }),
    ...(leaf.length === undefined ? {} : { length: leaf.length }),
  };
}

function flipNode(node: LayoutNode, count: number): LayoutNode {
  switch (node.kind) {
    case 'segment':
      return complementOf(flipLeaf(node, count));
    case 'complement':
      return complementOf(flipNode(node.inner, count));
    case 'list': {
      const list: ListNode = { ...node, parts: node.parts.map((p) => flipNode(p, count)) };
      // join(complement(b),gap(5),complement(a)) reads better, as NCBI
      // writes it, as complement(join(a,gap(5),b)).
      const inner = complementOf(list);
      return inner.kind === 'list' ? { kind: 'complement', inner } : list;
    }
    case 'verbatim':
      // Another record's bases, or a gap: turning this sequence over does
      // not turn them.
      return node;
  }
}

/**
 * The layout after the whole sequence is reverse-complemented, which
 * reverses a feature's segments (`count` of them) and flips its strand.
 * Every piece on this sequence is complemented where it stands, so the
 * molecule the location describes is the same one.
 */
export function flipLayout(layout: LocationLayout, count: number): LocationLayout {
  return {
    strand: layout.strand === 'forward' ? 'reverse' : 'forward',
    ...(layout.joining === undefined ? {} : { joining: layout.joining }),
    root: flipNode(layout.root, count),
  };
}

/**
 * The layout of a location typed without its outer `complement(...)`, for a
 * feature put on `strand` (the feature editor's strand selector). Undefined
 * when it cannot be made to agree.
 */
export function layoutForStrand(
  layout: LocationLayout,
  strand: Strand,
): LocationLayout | undefined {
  if (layout.strand === strand) return layout;
  if (layout.strand === 'forward') {
    return { ...layout, strand, root: { kind: 'complement', inner: layout.root } };
  }
  if (layout.root.kind === 'complement') return { ...layout, strand, root: layout.root.inner };
  return undefined;
}

// ------------------------------------------------------------ stored data

/** Deeper trees than this are not read back; GenBank locations nest a few levels at most. */
const MAX_DEPTH = 32;

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function isCount(v: unknown): v is number {
  return typeof v === 'number' && Number.isInteger(v) && v >= 0;
}

function isPositionSpelling(v: unknown): boolean {
  if (v === undefined) return true;
  if (!isRecord(v)) return false;
  const offsets = v['offsets'];
  if (!Array.isArray(offsets) || !offsets.every(isCount)) return false;
  return (
    (v['kind'] === 'between' && offsets.length === 2) ||
    (v['kind'] === 'one-of' && offsets.length > 0)
  );
}

function isEndSpelling(v: unknown): boolean {
  if (isRecord(v) && v['kind'] === 'unknown') {
    return Array.isArray(v['offsets']) && v['offsets'].length === 0;
  }
  return isPositionSpelling(v);
}

/** A stored leaf's `whole`: with the length it is measured in, and no spelled end beside it. */
function isWholeSpelling(v: Record<string, unknown>): boolean {
  const whole = v['whole'];
  if (whole === undefined) return true;
  const length = v['length'];
  return (
    isPositionSpelling(whole) &&
    isRecord(whole) &&
    isCount(length) &&
    Array.isArray(whole['offsets']) &&
    whole['offsets'].every((o) => isCount(o) && o < length) &&
    v['segment'] === 'range' &&
    v['start'] === undefined &&
    v['end'] === undefined
  );
}

function isNode(v: unknown, depth: number): boolean {
  if (depth > MAX_DEPTH || !isRecord(v)) return false;
  switch (v['kind']) {
    case 'segment':
      return (
        isCount(v['index']) &&
        (v['segment'] === 'range' || v['segment'] === 'site') &&
        isEndSpelling(v['start']) &&
        isEndSpelling(v['end']) &&
        isWholeSpelling(v) &&
        (v['length'] === undefined || isCount(v['length']))
      );
    case 'complement':
      return isNode(v['inner'], depth + 1);
    case 'list': {
      const parts = v['parts'];
      return (
        (v['operator'] === 'join' ||
          v['operator'] === 'order' ||
          v['operator'] === 'bond' ||
          v['operator'] === 'site') &&
        Array.isArray(parts) &&
        parts.length > 0 &&
        parts.every((p) => isNode(p, depth + 1))
      );
    }
    case 'verbatim':
      return typeof v['text'] === 'string' && v['text'] !== '';
    default:
      return false;
  }
}

/** Whether stored or pasted data is a well-formed `LocationLayout`. */
export function isLocationLayout(v: unknown): v is LocationLayout {
  return (
    isRecord(v) &&
    (v['strand'] === 'forward' || v['strand'] === 'reverse') &&
    (v['joining'] === undefined || v['joining'] === 'order') &&
    isNode(v['root'], 0)
  );
}

/** Whether two layouts are the same tree. Both are plain data. */
export function layoutEqual(a: LocationLayout | undefined, b: LocationLayout | undefined): boolean {
  if (a === b) return true;
  if (a === undefined || b === undefined) return false;
  return JSON.stringify(a) === JSON.stringify(b);
}
