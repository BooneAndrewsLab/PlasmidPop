import { type Topology, rangePieces } from '../range';
import { type SegmentJoining, type Strand } from './feature';
import {
  type EndSpelling,
  type LayoutNode,
  type ListOperator,
  type LocationLayout,
  type MarkedEnd,
  type OffRecordNode,
  type PositionSpelling,
  type SegmentLeaf,
  hasChunkNumbering,
  layoutFits,
  someLayoutNode,
} from './layout';
import { type Segment, rangeSegment, siteSegment } from './segment';

/**
 * GenBank feature location grammar (DDBJ/ENA/GenBank Feature Table §3.4.3):
 *
 *   location   := complement(location) | join(location, ...) | order(location, ...)
 *               | bond(location, ...) | site(location, ...) | gap(n) | ACC.v:simple | simple
 *   simple     := end..end | a | a^b | a.b | (a.b) | one-of(a, b, ...)
 *   end        := [<>]n | n[<>] | -n | (a.b) | one-of(a, b, ...) | ?
 *
 * Coordinates in the text are 1-based inclusive; our segments are 0-based
 * half-open. What the segments cannot hold (a bond/site operator, a remote or
 * gap piece, parts on both strands, an uncertain or unknown end, a position
 * uncertain as a whole, a `<` or `>` in one of the old places, a zero or
 * negative coordinate) goes in the location's `layout` so it is written back
 * as read (item 161). What is left that we do not model (`?..?`, a one-of of
 * ranges, a location wholly off the record) is rejected with an
 * `UnsupportedLocationError` that names the syntax (item 155). So is a
 * location with no part on this sequence, unless the caller asks for it
 * (`unplaced`): it has no segment, so it cannot be a feature's.
 */

export class LocationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'LocationError';
  }
}

/**
 * A range that runs from a higher position to a lower one on a linear
 * sequence: it only makes sense across the origin of a circular one (#462).
 */
export class OriginSpanError extends LocationError {
  constructor(a: number, b: number) {
    super(`location ${a}..${b} spans the origin of a linear sequence`);
    this.name = 'OriginSpanError';
  }
}

/** The INSDC location syntaxes we recognise but do not model. */
export type UnsupportedSyntax = 'remote' | 'gap' | 'one-of' | 'uncertain' | 'marker' | 'negative';

const DESCRIPTIONS: Readonly<Record<UnsupportedSyntax, string>> = {
  remote:
    'locations with only remote (cross-entry) parts, none on this sequence, are not supported',
  gap: 'gap(...) locations with no part on this sequence are not supported',
  'one-of':
    'one-of(...) is supported only as a position or an end of a range, such as one-of(1,5)..20; a one-of(...) of ranges is not',
  uncertain:
    'an unknown position (?) or an uncertain one, such as (5.10), is supported only alone or as an end of a range with a known end, such as 1..? and (5.10)..20; other uses are not',
  marker:
    '"<" or ">" is supported before or after a plain end of a range, such as 5..<12 and 5>..12; other placements, such as 5.12>, are not',
  negative:
    'a negative coordinate is supported only as an end of a plain range, such as -41..73, in a location with a part on this sequence; other uses are not',
};

/**
 * What a location that failed to parse most likely used, most specific
 * first. Only failed parses are classified, so a form that parses (an
 * uncertain end of a range, a remote part beside a local one) never is.
 */
const UNSUPPORTED: readonly { readonly syntax: UnsupportedSyntax; readonly test: RegExp }[] = [
  { syntax: 'negative', test: /(?:^|[(,.<>])\s*-\d/ },
  { syntax: 'marker', test: /\.\s*<|\d\s*[<>]/ },
  { syntax: 'uncertain', test: /\?|\(\s*\d+\s*\.\s*\d+\s*\)/ },
  { syntax: 'one-of', test: /\bone-of\s*\(/ },
  { syntax: 'gap', test: /\bgap\s*\(/ },
  { syntax: 'remote', test: /(?:^|[(,\s])[A-Za-z][\w.]*:\s*[<>]?\d/ },
];

/** A location in INSDC syntax that the editor recognises but cannot represent. */
export class UnsupportedLocationError extends LocationError {
  constructor(
    readonly syntax: UnsupportedSyntax,
    /** What is unsupported, in plain words, without the location itself. */
    readonly description: string,
    message: string,
  ) {
    super(message);
    this.name = 'UnsupportedLocationError';
  }
}

function unsupportedError(text: string, syntax: UnsupportedSyntax): UnsupportedLocationError {
  const description = DESCRIPTIONS[syntax];
  const shown = text.length > 60 ? `${text.slice(0, 57)}...` : text;
  return new UnsupportedLocationError(
    syntax,
    description,
    syntax === 'remote'
      ? `Cannot parse location "${text}": ${description}`
      : `${description} (location "${shown}")`,
  );
}

function classifyFailure(text: string, original: LocationError): LocationError {
  for (const u of UNSUPPORTED) {
    if (u.test.test(text)) return unsupportedError(text, u.syntax);
  }
  return original;
}

type LocNode =
  | { readonly kind: 'complement'; readonly inner: LocNode }
  | { readonly kind: 'list'; readonly operator: ListOperator; readonly parts: readonly LocNode[] }
  /** A remote `ACC.v:a..b` or a `gap(n)`: no bases of this sequence. */
  | { readonly kind: 'verbatim'; readonly what: 'remote' | 'gap'; readonly text: string }
  /** A range wholly off a linear record, made of a range by `placeOffRecord`. */
  | OffRecordNode
  | SimpleNode;

type SimpleNode =
  | {
      readonly kind: 'range';
      readonly a: number;
      readonly b: number;
      readonly partialStart: boolean;
      readonly partialEnd: boolean;
      /** `a.b` form: a single base somewhere between a and b. */
      readonly fuzzy: boolean;
      /**
       * `(a.b)`, `one-of(...)` or `?` for the start (`a` is its lowest
       * value), or a `<`/`>` in an old place (#476).
       */
      readonly startSpell?: EndSpelling;
      /** The same for the end; `b` is its highest value. */
      readonly endSpell?: EndSpelling;
      /** `>a..b` with nothing else unusual: it parsed before #476, its `>` dropped. */
      readonly legacyMark?: boolean;
      /** A location that is `(a.b)` or `one-of(...)` alone: one base somewhere in `a..b`. */
      readonly wholeSpell?: PositionSpelling;
    }
  | {
      readonly kind: 'point';
      readonly a: number;
      readonly partialStart: boolean;
      readonly partialEnd: boolean;
      /** `5<`: the mark written after the number (#476). */
      readonly startSpell?: MarkedEnd;
      /** `5>`. */
      readonly endSpell?: MarkedEnd;
    }
  | { readonly kind: 'site'; readonly a: number; readonly b: number };

/** One end of a range as written: a number, `(a.b)`, `one-of(a,b,...)` or `?` (no values). */
interface Bound {
  readonly kind: 'plain' | 'between' | 'one-of' | 'unknown';
  readonly values: readonly number[];
  /** A plain number written with a minus sign. */
  readonly signed?: boolean;
  /** `<` or `>` written before a plain number. */
  readonly lead?: '<' | '>' | null;
  /** The same written after it. */
  readonly trail?: '<' | '>' | null;
}

/** How a bound that is not a plain number is spelled, its values counted as `offset` says. */
function endSpelling(bound: Bound, offset: (value: number) => number): EndSpelling | undefined {
  if (bound.kind === 'plain') return undefined;
  if (bound.kind === 'unknown') return { kind: 'unknown', offsets: [] };
  return { kind: bound.kind, offsets: bound.values.map(offset) };
}

function marked(mark: '<' | '>', trailing: boolean): MarkedEnd {
  return { kind: 'marker', mark, trailing, offsets: [] };
}

/**
 * What the marks at one end of a range say (#476). `outward` is the mark
 * that means "beyond this record" there, `<` at a start and `>` at an end:
 * the segment's partial mark, spelled only when it trails its number. The
 * other mark puts the end somewhere inside the range and is always spelled.
 */
function endMarks(
  bound: Bound,
  outward: '<' | '>',
): { partial: boolean; spelling: MarkedEnd | undefined } {
  const mark = bound.lead ?? bound.trail ?? null;
  if (mark === null) return { partial: false, spelling: undefined };
  const trailing = bound.lead == null;
  if (mark === outward)
    return { partial: true, spelling: trailing ? marked(mark, true) : undefined };
  return { partial: false, spelling: marked(mark, trailing) };
}

const LIST_OPERATORS: readonly ListOperator[] = ['join', 'order', 'bond', 'site'];

class LocationParser {
  private pos = 0;

  constructor(private readonly text: string) {}

  parse(): LocNode {
    const node = this.parseNode();
    this.skipWs();
    if (this.pos !== this.text.length) this.fail(`unexpected "${this.text.slice(this.pos)}"`);
    return node;
  }

  private fail(reason: string): never {
    throw new LocationError(`Cannot parse location "${this.text}": ${reason}`);
  }

  private skipWs(): void {
    while (this.pos < this.text.length && /\s/.test(this.text.charAt(this.pos))) this.pos++;
  }

  private tryConsume(token: string): boolean {
    this.skipWs();
    if (this.text.startsWith(token, this.pos)) {
      this.pos += token.length;
      return true;
    }
    return false;
  }

  private expect(token: string): void {
    if (!this.tryConsume(token)) this.fail(`expected "${token}" at offset ${this.pos}`);
  }

  private parseNode(): LocNode {
    if (this.tryConsume('complement(')) {
      const inner = this.parseNode();
      this.expect(')');
      return { kind: 'complement', inner };
    }
    for (const operator of LIST_OPERATORS) {
      if (this.tryConsume(`${operator}(`)) {
        const parts: LocNode[] = [this.parseNode()];
        while (this.tryConsume(',')) parts.push(this.parseNode());
        this.expect(')');
        return { kind: 'list', operator, parts };
      }
    }
    if (this.tryConsume('gap(')) {
      const m = /^\s*((?:unk)?\d*)\s*\)/.exec(this.text.slice(this.pos));
      if (m === null) this.fail(`expected a gap length at offset ${this.pos}`);
      this.pos += m[0].length;
      return { kind: 'verbatim', what: 'gap', text: `gap(${m[1] ?? ''})` };
    }
    this.skipWs();
    const remote = /^[A-Za-z][\w.]*:/.exec(this.text.slice(this.pos));
    if (remote !== null) {
      // Another record's bases: read to check the syntax, kept as written.
      const begin = this.pos;
      this.pos += remote[0].length;
      this.parseSimple();
      return {
        kind: 'verbatim',
        what: 'remote',
        text: this.text.slice(begin, this.pos).replace(/\s+/g, ''),
      };
    }
    return this.parseSimple();
  }

  private parseNumber(): number {
    this.skipWs();
    const m = /^\d+/.exec(this.text.slice(this.pos));
    if (m === null) this.fail(`expected a number at offset ${this.pos}`);
    this.pos += m[0].length;
    return Number.parseInt(m[0], 10);
  }

  private parseBound(): Bound {
    if (this.tryConsume('?')) return { kind: 'unknown', values: [] };
    if (this.tryConsume('one-of(')) {
      const values = [this.parseNumber()];
      while (this.tryConsume(',')) values.push(this.parseNumber());
      this.expect(')');
      return { kind: 'one-of', values };
    }
    if (this.tryConsume('(')) {
      const a = this.parseNumber();
      this.expect('.');
      const b = this.parseNumber();
      this.expect(')');
      return { kind: 'between', values: [a, b] };
    }
    return { kind: 'plain', values: [this.parseNumber()] };
  }

  private mark(): '<' | '>' | null {
    if (this.tryConsume('<')) return '<';
    return this.tryConsume('>') ? '>' : null;
  }

  /**
   * One end as written: a number with a `<` or `>` before or after it, a
   * number with a minus sign, or one of the uncertain forms.
   */
  private parseEnd(): Bound {
    const lead = this.mark();
    if (lead !== null) return { kind: 'plain', values: [this.parseNumber()], lead };
    if (this.tryConsume('-')) {
      // No space between the sign and its digits.
      if (!/\d/.test(this.text.charAt(this.pos)))
        this.fail(`expected a number at offset ${this.pos}`);
      return { kind: 'plain', values: [-this.parseNumber()], signed: true };
    }
    const bound = this.parseBound();
    return bound.kind === 'plain' ? { ...bound, trail: this.mark() } : bound;
  }

  private parseSimple(): SimpleNode {
    const first = this.parseEnd();
    const partialStart = first.lead === '<' || first.trail === '<';
    const leadingGreater = first.lead === '>';
    if (this.tryConsume('..')) {
      const second = this.parseEnd();
      if (first.kind === 'unknown' && second.kind === 'unknown') {
        this.fail('a range needs one known end');
      }
      // An unknown end has no position: the range is what the other end
      // says, one base for a plain number.
      const a = Math.min(...(first.kind === 'unknown' ? second : first).values);
      const b = Math.max(...(second.kind === 'unknown' ? first : second).values);
      const startMarks = endMarks(first, '<');
      const endMarksOf = endMarks(second, '>');
      const startSpell = startMarks.spelling ?? endSpelling(first, (v) => v - a);
      const endSpell = endMarksOf.spelling ?? endSpelling(second, (v) => b - v);
      return {
        kind: 'range',
        a,
        b,
        partialStart: startMarks.partial,
        partialEnd: endMarksOf.partial,
        fuzzy: false,
        ...(startSpell === undefined ? {} : { startSpell }),
        ...(endSpell === undefined ? {} : { endSpell }),
        ...(leadingGreater && endSpell === undefined && !second.signed ? { legacyMark: true } : {}),
      };
    }
    if (first.signed === true) this.fail('a negative position must be an end of a range');
    if (first.kind === 'unknown') this.fail('an unknown position must be an end of a range');
    if (first.kind !== 'plain') {
      // `(5.10)` or `one-of(5,10)` alone: a single base somewhere in 5..10.
      const lowest = Math.min(...first.values);
      return {
        kind: 'range',
        a: lowest,
        b: Math.max(...first.values),
        partialStart: false,
        partialEnd: false,
        fuzzy: false,
        wholeSpell: { kind: first.kind, offsets: first.values.map((v) => v - lowest) },
      };
    }
    const a = first.values[0] ?? 0;
    if (first.trail == null) {
      if (this.tryConsume('^')) {
        return { kind: 'site', a, b: this.parseNumber() };
      }
      if (this.tryConsume('.')) {
        const b = this.parseNumber();
        return { kind: 'range', a, b, partialStart, partialEnd: false, fuzzy: true };
      }
      return { kind: 'point', a, partialStart, partialEnd: leadingGreater };
    }
    // `5>` is `>5` and `5<` is `<5`, the mark written after the number.
    return first.trail === '<'
      ? { kind: 'point', a, partialStart: true, partialEnd: false, startSpell: marked('<', true) }
      : { kind: 'point', a, partialStart: false, partialEnd: true, endSpell: marked('>', true) };
  }
}

/** Where something sits on the sequence: a feature's location without the rest of the feature. */
export interface FeatureLocation {
  readonly strand: Strand;
  readonly segments: readonly Segment[];
  /** `'order'` for GenBank's `order(...)`; absent for `join(...)` (#95). */
  readonly joining?: SegmentJoining | undefined;
  /**
   * How the location is spelled when the three fields above cannot spell it
   * (item 161); used for writing only, and only while it fits them.
   */
  readonly layout?: LocationLayout | undefined;
}

/**
 * The warning for a location whose parts are on different strands. Said in
 * one place so a reader of the warnings can tell it from the others (#464).
 */
export const MIXED_STRAND_WARNING =
  'mixed-strand location (trans-splicing): drawn and translated on the forward strand, saved as read';

/** The warning for `1..?` and `?..5` (#475): what is drawn is only what is known. */
export const UNKNOWN_END_WARNING =
  'location with an unknown end (?): only its known end is drawn, saved as read';

/** The warning for a whole location `(5.10)` or `one-of(5,10)` (#475). */
export const UNCERTAIN_POSITION_WARNING =
  'a single position somewhere in a range: drawn as the whole range, saved as read';

/**
 * The warning for `>5..12` and `5..<12` (#476): an end said to lie after the
 * written start, or before the written end.
 */
export const INWARD_MARK_WARNING =
  'an end marked as lying inside the written range (">" at the start or "<" at the end): drawn to the written positions and not as partial, saved as read';

/** The warning for a linear location with coordinates off the record (#477). */
export const OFF_RECORD_WARNING =
  'coordinates before the first base or past the last one: only the part on this sequence is drawn, as a partial feature, saved as read';

/** The warning for a zero or negative coordinate on a circular sequence (#477). */
export const NEGATIVE_WARNING =
  'zero or negative coordinates counted back across the origin of the circular sequence, saved as read';

/** The warning for a location read with `unplaced` that has no part on this sequence (#478). */
export const UNPLACED_WARNING =
  'no part on this sequence (only remote or gap parts): not drawn or listed, saved as read';

/**
 * Whether a `parseLocation` warning only says how a location that is kept
 * and written back exactly is drawn. Nothing is lost, so where a location is
 * typed (the feature editor) these are not errors.
 */
export function isKeptAsReadWarning(warning: string): boolean {
  return warning.endsWith('saved as read');
}

export interface ParsedLocation extends FeatureLocation {
  readonly warnings: readonly string[];
}

interface FlatPart {
  readonly node: SimpleNode;
  readonly complemented: boolean;
  /** The list it is a direct part of, if any. */
  readonly parent: LocNode | null;
}

/** What a location holds besides plain parts, which only a layout can keep. */
interface Extras {
  verbatim: 'remote' | 'gap' | null;
  operator: boolean;
  /** A join inside an order, or the reverse. */
  nested: boolean;
  /** A range wholly off the record (#477). */
  offRecord: boolean;
}

/**
 * The warning for a join nested in an order (or the reverse) that could not
 * be kept, and the one for the same location when its layout keeps it (#478).
 */
const NESTED_WARNINGS = {
  order: {
    flattened: 'join(...) inside order(...) flattened into the order',
    kept: 'join(...) inside order(...): handled as one order(...), saved as read',
  },
  join: {
    flattened: 'order(...) inside join(...) treated as join(...)',
    kept: 'order(...) inside join(...): handled as one join(...), saved as read',
  },
} as const;

function keptNestedWarning(warning: string): string {
  for (const w of Object.values(NESTED_WARNINGS)) if (warning === w.flattened) return w.kept;
  return warning;
}

function isJoinOrOrder(node: LocNode): boolean {
  return node.kind === 'list' && (node.operator === 'join' || node.operator === 'order');
}

/**
 * The parts of a location in the order it lists them. `top` is the list the
 * location is made of (under any outer `complement`), whose operator becomes
 * the feature's `joining`; a join or order of the other kind nested inside it
 * cannot be kept in the segments, since a feature has one operator for all of
 * them, and is flattened into it with a warning. The layout keeps the nesting
 * for writing where it can (`parseLocation`).
 */
function flatten(
  node: LocNode,
  complemented: boolean,
  parent: LocNode | null,
  top: LocNode,
  out: FlatPart[],
  warnings: string[],
  extras: Extras,
): void {
  switch (node.kind) {
    case 'complement':
      flatten(node.inner, !complemented, null, top, out, warnings, extras);
      return;
    case 'list':
      if (node.operator === 'bond' || node.operator === 'site') extras.operator = true;
      else if (
        node !== top &&
        top.kind === 'list' &&
        isJoinOrOrder(top) &&
        top.operator !== node.operator
      ) {
        extras.nested = true;
        warnings.push(NESTED_WARNINGS[top.operator === 'order' ? 'order' : 'join'].flattened);
      }
      for (const part of node.parts) flatten(part, complemented, node, top, out, warnings, extras);
      return;
    case 'verbatim':
      if (extras.verbatim !== 'remote') extras.verbatim = node.what;
      return;
    case 'off-record':
      extras.offRecord = true;
      return;
    case 'range':
    case 'point':
    case 'site':
      out.push({ node, complemented, parent });
  }
}

function isSpelled(node: SimpleNode): boolean {
  if (node.kind === 'site') return false;
  return (
    node.startSpell !== undefined ||
    node.endSpell !== undefined ||
    (node.kind === 'range' && node.wholeSpell !== undefined)
  );
}

function spelledAs(node: SimpleNode, kind: EndSpelling['kind']): boolean {
  return node.kind !== 'site' && (node.startSpell?.kind === kind || node.endSpell?.kind === kind);
}

/** `>5..12` or `5..<12`, trailing or not: an end said to lie inside the range. */
function hasInwardMark(node: SimpleNode): boolean {
  if (node.kind !== 'range') return false;
  return (
    (node.startSpell?.kind === 'marker' && node.startSpell.mark === '>') ||
    (node.endSpell?.kind === 'marker' && node.endSpell.mark === '<')
  );
}

type RangeNode = Extract<SimpleNode, { kind: 'range' }>;

/** A range of two plain numbers, whose coordinates may be zero or negative (#477). */
function isPlainRange(node: LocNode): node is RangeNode {
  return node.kind === 'range' && !node.fuzzy && node.wholeSpell === undefined;
}

function someRange(node: LocNode, test: (range: RangeNode) => boolean): boolean {
  if (node.kind === 'complement') return someRange(node.inner, test);
  if (node.kind === 'list') return node.parts.some((p) => someRange(p, test));
  return isPlainRange(node) && test(node);
}

function mapRanges(node: LocNode, map: (range: RangeNode) => LocNode): LocNode {
  if (node.kind === 'complement') return { kind: 'complement', inner: mapRanges(node.inner, map) };
  if (node.kind === 'list') return { ...node, parts: node.parts.map((p) => mapRanges(p, map)) };
  return isPlainRange(node) ? map(node) : node;
}

/**
 * A range with a zero or negative coordinate on a linear sequence (#477):
 * the feature runs off the record, as in a chunk cut from a longer sequence
 * and numbered from the chunk's first base. A range across an edge becomes
 * the part on the record, partial at that edge, with how far it runs past it
 * as the end's spelling; a range wholly off the record becomes an off-record
 * piece. In a location numbered that way a position past the last base is
 * read the same; in any other it is the error it always was.
 */
function offLinearRecord(node: RangeNode, seqLength: number, fail: () => never): LocNode {
  const { a, b } = node;
  const bare =
    !node.partialStart &&
    !node.partialEnd &&
    node.startSpell === undefined &&
    node.endSpell === undefined;
  if (b <= 0 || a > seqLength) {
    if (a > b || !bare) fail();
    return b <= 0
      ? { kind: 'off-record', side: 'before', near: 1 - b, far: 1 - a }
      : { kind: 'off-record', side: 'after', near: a - seqLength, far: b - seqLength };
  }
  const before = a <= 0;
  const after = b > seqLength;
  if (!before && !after) return node;
  if (before && (node.partialStart || node.startSpell !== undefined)) fail();
  if (after && (node.partialEnd || node.endSpell !== undefined)) fail();
  const { legacyMark: _legacy, ...rest } = node;
  return {
    ...rest,
    a: before ? 1 : a,
    b: after ? seqLength : b,
    partialStart: node.partialStart || before,
    partialEnd: node.partialEnd || after,
    ...(before ? { startSpell: { kind: 'off-record', offsets: [1 - a] } as const } : {}),
    ...(after ? { endSpell: { kind: 'off-record', offsets: [b - seqLength] } as const } : {}),
  };
}

/**
 * A range with a zero or negative coordinate on a circular sequence (#477):
 * the position counted back from base 1, so 0 is the last base and
 * `-4..7` runs across the origin. Nothing is off a circle.
 */
function acrossOrigin(node: RangeNode, seqLength: number, fail: () => never): LocNode {
  const { a, b } = node;
  if (a > 0 && b > 0) return node;
  const start = a + seqLength;
  if (a > 0 || start < 1 || node.partialStart || node.startSpell !== undefined) fail();
  const negative = { kind: 'negative', offsets: [] } as const;
  if (b <= 0) {
    if (a > b || node.partialEnd || node.endSpell !== undefined) fail();
    const endSpell = { kind: 'negative', offsets: [-b] } as const;
    return { ...node, a: start, b: b + seqLength, startSpell: negative, endSpell };
  }
  // More than once round, or an end past the last base.
  if (b >= start) fail();
  return { ...node, a: start, startSpell: negative };
}

/** The location with its negative coordinates given their meaning (#477). */
function placeOffRecord(
  root: LocNode,
  text: string,
  seqLength: number,
  topology: Topology,
): LocNode {
  // The minus sign is the mark of such numbering. A zero beside one is a
  // position like the others; alone, `0..5` is the error it always was.
  if (seqLength < 1 || !someRange(root, (r) => r.a < 0 || r.b < 0)) return root;
  const fail = (): never => {
    throw unsupportedError(text, 'negative');
  };
  return mapRanges(root, (range) =>
    topology === 'circular'
      ? acrossOrigin(range, seqLength, fail)
      : offLinearRecord(range, seqLength, fail),
  );
}

function hasUnknownEnd(node: SimpleNode): boolean {
  return (
    node.kind === 'range' &&
    (node.startSpell?.kind === 'unknown' || node.endSpell?.kind === 'unknown')
  );
}

function simpleToSegment(
  node: SimpleNode,
  seqLength: number,
  topology: Topology,
  warnings: string[],
): Segment {
  const check = (n: number): void => {
    if (n < 1 || n > seqLength) {
      throw new LocationError(`position ${n} is outside the sequence (1..${seqLength})`);
    }
  };
  switch (node.kind) {
    case 'point':
      check(node.a);
      return rangeSegment(node.a - 1, node.a, {
        partialStart: node.partialStart,
        partialEnd: node.partialEnd,
        single: node.partialStart !== node.partialEnd,
      });
    case 'site': {
      check(node.a);
      const wrapsToOne = node.a === seqLength && node.b === 1;
      if (node.b !== node.a + 1 && !wrapsToOne) {
        warnings.push(
          `site ${node.a}^${node.b} is not between adjacent bases; using ${node.a}^${node.a + 1}`,
        );
      }
      if (node.a === seqLength) {
        if (topology === 'circular') return siteSegment(0);
        return siteSegment(seqLength);
      }
      return siteSegment(node.a);
    }
    case 'range': {
      check(node.a);
      check(node.b);
      if (node.fuzzy)
        warnings.push(`fuzzy location ${node.a}.${node.b} treated as ${node.a}..${node.b}`);
      const opts = { partialStart: node.partialStart, partialEnd: node.partialEnd };
      if (node.b >= node.a) return rangeSegment(node.a - 1, node.b, opts);
      if (topology === 'linear') {
        throw new OriginSpanError(node.a, node.b);
      }
      return rangeSegment(node.a - 1, node.b + seqLength, opts);
    }
  }
}

/**
 * Joins consecutive `x..L, 1..y` pieces of a circular sequence into one
 * origin-spanning segment, which is how NCBI writes such features.
 * `mayMerge(k)` says whether piece `k` may be merged into the one before it.
 * Returns the segments and, for each piece, the index of the segment it went
 * into.
 */
function mergeOriginSpanning(
  segments: readonly Segment[],
  seqLength: number,
  mayMerge: (k: number) => boolean,
): { segments: Segment[]; into: number[] } {
  const out: Segment[] = [];
  const into: number[] = [];
  segments.forEach((seg, k) => {
    const prev = out[out.length - 1];
    if (
      prev?.kind === 'range' &&
      seg.kind === 'range' &&
      prev.end === seqLength &&
      seg.start === 0 &&
      seg.end <= seqLength &&
      prev.end - prev.start + seg.end <= seqLength &&
      mayMerge(k)
    ) {
      out[out.length - 1] = rangeSegment(prev.start, seqLength + seg.end, {
        partialStart: prev.partialStart,
        partialEnd: seg.partialEnd,
      });
    } else {
      out.push(seg);
    }
    into.push(out.length - 1);
  });
  return { segments: out, into };
}

/**
 * The layout tree of `node`, its plain parts numbered in the order `flatten`
 * lists them (`next` counts them). `leafFor` gives the leaf of a part, or
 * null for one merged into the part before it, which is left out of its list.
 */
function layoutNode(
  node: LocNode,
  next: { n: number },
  leafFor: (raw: number) => SegmentLeaf | null,
): LayoutNode | null {
  switch (node.kind) {
    case 'complement': {
      const inner = layoutNode(node.inner, next, leafFor);
      return inner === null ? null : { kind: 'complement', inner };
    }
    case 'list': {
      const parts: LayoutNode[] = [];
      for (const part of node.parts) {
        const laid = layoutNode(part, next, leafFor);
        if (laid !== null) parts.push(laid);
      }
      return { kind: 'list', operator: node.operator, parts };
    }
    case 'verbatim':
      return { kind: 'verbatim', text: node.text };
    case 'off-record':
      return node;
    case 'range':
    case 'point':
    case 'site':
      return leafFor(next.n++);
  }
}

export interface ParseLocationOptions {
  /**
   * Read a location with no part on this sequence (`AF032048.1:67..345`,
   * `gap(100)`) instead of refusing it (#478). It comes back with no segments
   * and a layout of its remote and gap pieces, which is not a feature's
   * location: only a caller that keeps such a thing apart from the features
   * (the GenBank reader) asks for it.
   */
  readonly unplaced?: boolean;
}

export function parseLocation(
  text: string,
  seqLength: number,
  topology: Topology,
  options: ParseLocationOptions = {},
): ParsedLocation {
  let root: LocNode;
  try {
    root = new LocationParser(text).parse();
  } catch (e) {
    throw e instanceof LocationError ? classifyFailure(text, e) : e;
  }
  root = placeOffRecord(root, text, seqLength, topology);
  let warnings: string[] = [];
  const parts: FlatPart[] = [];
  const extras: Extras = { verbatim: null, operator: false, nested: false, offRecord: false };
  let strand: Strand = 'forward';
  let reverseOrder = false;
  let mixed = false;

  const top = root.kind === 'complement' ? root.inner : root;
  if (root.kind === 'complement') {
    // complement(join(a..b, c..d)): parts are listed in forward order.
    strand = 'reverse';
    flatten(root.inner, false, null, top, parts, warnings, extras);
    if (parts.some((p) => p.complemented)) {
      warnings.push('nested complement() inside complement(); inner strands ignored');
      mixed = true;
    }
  } else {
    flatten(root, false, null, top, parts, warnings, extras);
    const complemented = parts.filter((p) => p.complemented).length;
    if (complemented === parts.length && parts.length > 0) {
      // join(complement(c..d), complement(a..b)): listed in transcript order,
      // so reverse to get forward order.
      strand = 'reverse';
      reverseOrder = true;
    } else if (complemented > 0) {
      warnings.push(MIXED_STRAND_WARNING);
      mixed = true;
    }
  }
  if (parts.length === 0) {
    // Every piece off the record: what is there measures from a record no
    // feature here is on, so it is not kept beside the features either.
    if (extras.offRecord) throw unsupportedError(text, 'negative');
    // Only remote or gap pieces: nothing on this sequence to hold.
    const tree = options.unplaced === true ? layoutNode(root, { n: 0 }, () => null) : null;
    if (tree === null) throw unsupportedError(text, extras.verbatim ?? 'remote');
    const order = top.kind === 'list' && top.operator === 'order';
    return {
      strand,
      segments: [],
      ...(order ? { joining: 'order' as const } : {}),
      layout: { strand, ...(order ? { joining: 'order' as const } : {}), root: tree },
      warnings: [UNPLACED_WARNING],
    };
  }
  if (parts.some((p) => hasUnknownEnd(p.node))) warnings.push(UNKNOWN_END_WARNING);
  if (parts.some((p) => p.node.kind === 'range' && p.node.wholeSpell !== undefined)) {
    warnings.push(UNCERTAIN_POSITION_WARNING);
  }
  if (extras.offRecord || parts.some((p) => spelledAs(p.node, 'off-record'))) {
    warnings.push(OFF_RECORD_WARNING);
  }
  if (parts.some((p) => spelledAs(p.node, 'negative'))) warnings.push(NEGATIVE_WARNING);

  // A location that parsed before layouts could keep it: a nested join or
  // order (#478), or `>5..12`, whose mark was dropped (#476).
  const isLegacy = (node: SimpleNode): boolean => node.kind === 'range' && node.legacyMark === true;
  const parsedBefore = extras.nested || parts.some((p) => isLegacy(p.node));
  // What only a layout can write, and never parsed without one.
  const needsLayout =
    extras.verbatim !== null ||
    extras.operator ||
    extras.offRecord ||
    mixed ||
    parts.some((p) => isSpelled(p.node) && !isLegacy(p.node));
  const n = parts.length;
  const ordered = reverseOrder ? [...parts].reverse() : parts;
  const raw = ordered.map((p) => simpleToSegment(p.node, seqLength, topology, warnings));
  // With a layout, only two plain parts of one join or order merge, so the
  // merged segment is written back as the same two pieces in the same list.
  const mayMerge = (k: number): boolean => {
    // Reversed, two parts of one list would come back written the other way round.
    if (reverseOrder) return false;
    const a = ordered[k - 1];
    const b = ordered[k];
    return (
      a !== undefined &&
      b !== undefined &&
      a.parent !== null &&
      a.parent === b.parent &&
      isJoinOrOrder(a.parent) &&
      a.complemented === b.complemented &&
      !isSpelled(a.node) &&
      !isSpelled(b.node)
    );
  };
  const mergedWith = (may: (k: number) => boolean): { segments: Segment[]; into: number[] } =>
    topology === 'circular'
      ? mergeOriginSpanning(raw, seqLength, may)
      : { segments: raw, into: raw.map((_, k) => k) };
  let laidOut = needsLayout || parsedBefore;
  let merged = mergedWith(laidOut ? mayMerge : () => true);
  if (parsedBefore && !needsLayout) {
    // This location parsed before a layout could keep it, and must give the
    // same segments now. Where they merged two pieces across the origin that
    // a layout could not write back as listed, there is no layout: the
    // nesting is flattened and the mark dropped, as they were.
    const flat = mergedWith(() => true);
    if (flat.segments.length !== merged.segments.length) {
      laidOut = false;
      merged = flat;
    }
  }
  if (laidOut && extras.nested) warnings = warnings.map(keptNestedWarning);
  if (laidOut && parts.some((p) => hasInwardMark(p.node))) warnings.push(INWARD_MARK_WARNING);
  const segments = merged.segments;
  const joining: SegmentJoining | undefined =
    (top.kind === 'list' && top.operator === 'order') || extras.operator ? 'order' : undefined;
  const location = joining === undefined ? { strand, segments } : { strand, segments, joining };
  if (!laidOut) return { ...location, warnings };

  const leafFor = (r: number): SegmentLeaf | null => {
    const k = reverseOrder ? n - 1 - r : r;
    const index = merged.into[k] ?? 0;
    if (k > 0 && merged.into[k - 1] === index) return null;
    const seg = segments[index];
    const node = parts[r]?.node;
    if (
      seg === undefined ||
      node === undefined ||
      node.kind === 'site' ||
      seg.kind !== 'range' ||
      !isSpelled(node)
    ) {
      return { kind: 'segment', index, segment: seg?.kind ?? 'range' };
    }
    return {
      kind: 'segment',
      index,
      segment: 'range',
      ...(node.startSpell === undefined ? {} : { start: node.startSpell }),
      ...(node.endSpell === undefined ? {} : { end: node.endSpell }),
      ...(node.kind !== 'range' || node.wholeSpell === undefined ? {} : { whole: node.wholeSpell }),
      length: seg.end - seg.start,
    };
  };
  const tree = layoutNode(root, { n: 0 }, leafFor);
  if (tree === null) return { ...location, warnings };
  const layout: LocationLayout =
    joining === undefined ? { strand, root: tree } : { strand, joining, root: tree };
  return { ...location, layout, warnings };
}

// ------------------------------------------------------------------ writing

function formatRangePiece(
  start: number,
  end: number,
  partialStart: boolean,
  partialEnd: boolean,
  single: boolean,
): string {
  if (end - start === 1 && !partialStart && !partialEnd) return String(end);
  // A one-base segment that came in as `<23` / `>30` goes back out that way;
  // `<23..23` stays a range.
  if (single && end - start === 1 && partialStart !== partialEnd) {
    return `${partialStart ? '<' : '>'}${end}`;
  }
  return `${partialStart ? '<' : ''}${start + 1}..${partialEnd ? '>' : ''}${end}`;
}

function formatSegment(seg: Segment, seqLength: number, topology: Topology): string[] {
  if (seg.kind === 'site') {
    // GenBank cannot express a site before base 1 or after the last base of
    // a linear sequence; clamp to the nearest legal site.
    let a = seg.position;
    if (topology === 'circular' && a === 0) return [`${seqLength}^1`];
    a = Math.min(Math.max(a, 1), Math.max(seqLength - 1, 1));
    return [`${a}^${a + 1}`];
  }
  const pieces = rangePieces(seg, seqLength);
  return pieces.map((piece, i) =>
    formatRangePiece(
      piece.start,
      piece.end,
      i === 0 && seg.partialStart,
      i === pieces.length - 1 && seg.partialEnd,
      seg.single === true,
    ),
  );
}

/** 1-based position `x` brought into `1..seqLength`, for an end spelled across the origin. */
function wrapPosition(x: number, seqLength: number): number {
  return seqLength > 0 ? ((((x - 1) % seqLength) + seqLength) % seqLength) + 1 : x;
}

function spell(spelling: EndSpelling, values: readonly number[]): string {
  if (spelling.kind === 'unknown') return '?';
  return spelling.kind === 'between' ? `(${values.join('.')})` : `one-of(${values.join(',')})`;
}

/** What a layout is written for: the feature's segments and the sequence they are on. */
interface Writing {
  readonly segments: readonly Segment[];
  readonly seqLength: number;
  readonly topology: Topology;
  /**
   * Whether the text may count on having a negative coordinate, beside which
   * a zero or a position past the last base is read as one (`formatLayout`).
   */
  readonly numbered: boolean;
  /** Set when a negative coordinate is written. */
  readonly seen: { negative: boolean };
}

/** A coordinate that may be zero or negative, noted when it is negative. */
function coordinate(value: number, w: Writing): string {
  if (value < 0) w.seen.negative = true;
  return String(value);
}

/** What `formatLeaf` knows about the segment an end is spelled on. */
interface LeafContext {
  readonly seg: Extract<Segment, { kind: 'range' }>;
  readonly seqLength: number;
  readonly topology: Topology;
  /** The segment still has the length it was read with. */
  readonly sameLength: boolean;
  readonly w: Writing;
}

/**
 * Whether an end's spelling still says something true of the segment. An
 * uncertain, unknown or inward-marked end needs the read length and no
 * `<`/`>` there; a trailing partial mark needs the mark; an end off the
 * record needs a linear sequence and the segment still partial at that edge;
 * a negative one needs a circular sequence, a negative end the segment as far
 * before the origin as it was (and `formatLeaf` checks that the segment
 * crosses the origin, or does not, as it did).
 */
function usable(
  spelling: EndSpelling | undefined,
  at: 'start' | 'end',
  ctx: LeafContext,
): EndSpelling | undefined {
  if (spelling === undefined) return undefined;
  const { seg, seqLength, topology, sameLength } = ctx;
  const partial = at === 'start' ? seg.partialStart : seg.partialEnd;
  let ok: boolean;
  switch (spelling.kind) {
    case 'between':
    case 'one-of':
    case 'unknown':
      ok = sameLength && !partial;
      break;
    case 'marker':
      ok = spelling.mark === (at === 'start' ? '<' : '>') ? partial : sameLength && !partial;
      break;
    case 'off-record':
      ok = at === 'start' ? seg.start === 0 : seg.end === seqLength;
      ok = ok && topology === 'linear' && partial && ctx.w.numbered;
      break;
    case 'negative':
      ok =
        topology === 'circular' &&
        ctx.w.numbered &&
        sameLength &&
        !partial &&
        (at === 'start' || seqLength - seg.end === spelling.offsets[0]);
      break;
  }
  return ok ? spelling : undefined;
}

/** One end as spelled; `n` is the plain 1-based coordinate the piece has there. */
function spellEnd(spelling: EndSpelling, at: 'start' | 'end', n: number, ctx: LeafContext): string {
  const { seg, seqLength } = ctx;
  switch (spelling.kind) {
    case 'marker':
      return spelling.trailing ? `${n}${spelling.mark}` : `${spelling.mark}${n}`;
    case 'off-record':
      return coordinate(
        at === 'start' ? 1 - spelling.offsets[0] : seqLength + spelling.offsets[0],
        ctx.w,
      );
    case 'negative':
      return coordinate((at === 'start' ? seg.start + 1 : seg.end) - seqLength, ctx.w);
    case 'between':
    case 'one-of':
    case 'unknown':
      return spell(
        spelling,
        spelling.offsets.map((o) =>
          wrapPosition(at === 'start' ? seg.start + 1 + o : seg.end - o, seqLength),
        ),
      );
  }
}

/**
 * A segment leaf's pieces: the segment as `formatSegment` writes it, with
 * each end spelled as read while `usable` says the spelling still holds. A
 * position spelled as a whole (`(5.10)`) is written so while the segment has
 * its read length, no `<`/`>` and does not cross the origin.
 */
function formatLeaf(leaf: SegmentLeaf, seg: Segment, w: Writing): string[] {
  const { seqLength, topology } = w;
  const plain = formatSegment(seg, seqLength, topology);
  if (seg.kind !== 'range') return plain;
  const ctx: LeafContext = {
    seg,
    seqLength,
    topology,
    sameLength: leaf.length === seg.end - seg.start,
    w,
  };
  if (leaf.whole !== undefined) {
    if (!ctx.sameLength || seg.partialStart || seg.partialEnd || plain.length !== 1) return plain;
    const values = leaf.whole.offsets.map((o) => wrapPosition(seg.start + 1 + o, seqLength));
    return [spell(leaf.whole, values)];
  }
  const pieces = rangePieces(seg, seqLength);
  const wraps = pieces.length > 1;
  let start = usable(leaf.start, 'start', ctx);
  let end = usable(leaf.end, 'end', ctx);
  // A negative start alone is a range across the origin written as one; with
  // a negative end it is a range that stops before the origin.
  const negative =
    start?.kind === 'negative' &&
    (leaf.end?.kind === 'negative' ? end?.kind === 'negative' && !wraps : wraps);
  if (!negative) {
    if (start?.kind === 'negative') start = undefined;
    if (end?.kind === 'negative') end = undefined;
  }
  if (start === undefined && end === undefined) return plain;
  if (negative && start !== undefined) {
    const last = wraps ? seg.end - seqLength : seg.end;
    const to =
      end === undefined ? `${seg.partialEnd ? '>' : ''}${last}` : spellEnd(end, 'end', last, ctx);
    return [`${spellEnd(start, 'start', seg.start + 1, ctx)}..${to}`];
  }
  if (
    seg.single === true &&
    seg.end - seg.start === 1 &&
    (start === undefined) !== (end === undefined)
  ) {
    // `5>` and `5<`: one base with its partial mark written after it.
    const mark = start ?? end;
    const own = start === undefined ? '>' : '<';
    if (mark?.kind === 'marker' && mark.trailing && mark.mark === own) return [`${seg.end}${own}`];
  }
  return pieces.map((piece, i) => {
    const first = i === 0;
    const last = i === pieces.length - 1;
    const from =
      first && start !== undefined ? spellEnd(start, 'start', piece.start + 1, ctx) : null;
    const to = last && end !== undefined ? spellEnd(end, 'end', piece.end, ctx) : null;
    if (from === null && to === null) return plain[i] ?? '';
    const a = from ?? `${first && seg.partialStart ? '<' : ''}${piece.start + 1}`;
    const b = to ?? `${last && seg.partialEnd ? '>' : ''}${piece.end}`;
    return `${a}..${b}`;
  });
}

/** A layout node's items: one, or a leaf's two pieces when its segment wraps the origin. */
function formatNode(node: LayoutNode, w: Writing): string[] {
  switch (node.kind) {
    case 'segment': {
      const seg = w.segments[node.index];
      return seg === undefined ? [] : formatLeaf(node, seg, w);
    }
    case 'verbatim':
      return [node.text];
    case 'off-record':
      return [
        node.side === 'before'
          ? `${coordinate(1 - node.far, w)}..${coordinate(1 - node.near, w)}`
          : `${w.seqLength + node.near}..${w.seqLength + node.far}`,
      ];
    case 'complement': {
      const inner = formatNode(node.inner, w);
      return [`complement(${inner.length === 1 ? (inner[0] ?? '') : `join(${inner.join(',')})`})`];
    }
    case 'list': {
      const items = node.parts.flatMap((p) => formatNode(p, w));
      return [`${node.operator}(${items.join(',')})`];
    }
  }
}

/**
 * The layout's text, or null when it does not describe the feature on this
 * sequence: it does not fit the segments, or it has a piece off the record
 * that cannot be written here.
 *
 * A zero, and on a linear sequence a position past the last base, are read
 * as coordinates only in a location that has a negative one
 * (`placeOffRecord`). So the layout is written once with everything it can
 * spell, and if no negative number came out, again with none of that: ends
 * that ran off the record or back across the origin written from the
 * segments, and no layout at all where a whole piece lay off the record.
 */
function formatLayout(
  feature: FeatureLocation,
  seqLength: number,
  topology: Topology,
): string[] | null {
  const layout = feature.layout;
  if (layout === undefined || !layoutFits(layout, feature)) return null;
  const pieces = someLayoutNode(layout.root, (n) => n.kind === 'off-record');
  // A piece off the record is one only while the record has ends.
  if (pieces && topology !== 'linear') return null;
  const seen = { negative: false };
  const w = { segments: feature.segments, seqLength, topology, seen };
  const items = formatNode(layout.root, { ...w, numbered: true });
  if (seen.negative || !hasChunkNumbering(layout)) return items;
  return pieces ? null : formatNode(layout.root, { ...w, numbered: false });
}

/**
 * Location string for a feature, using `join(...)` for multi-part and
 * origin-spanning locations, or `order(...)` for a feature whose `joining`
 * says so. An origin-spanning segment of an `order` is written as its two
 * pieces in the list, which `parseLocation` merges back into one. A feature
 * with a layout that fits it is written as the layout spells it (item 161).
 */
export function formatLocation(
  feature: FeatureLocation,
  seqLength: number,
  topology: Topology,
): string {
  const operator = feature.joining === 'order' ? 'order' : 'join';
  const items = formatLayout(feature, seqLength, topology);
  if (items !== null) {
    return items.length === 1 ? (items[0] ?? '') : `${operator}(${items.join(',')})`;
  }
  const pieces = feature.segments.flatMap((seg) => formatSegment(seg, seqLength, topology));
  const body = pieces.length === 1 ? (pieces[0] ?? '') : `${operator}(${pieces.join(',')})`;
  return feature.strand === 'reverse' ? `complement(${body})` : body;
}
