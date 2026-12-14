/**
 * Mapping an edited protein onto an AlphaFold model when an in-frame
 * insertion or deletion has changed its length (#506, item 304). The residues
 * that still have a counterpart are mapped, and what cannot be mapped is
 * named, so a residue is never marked at the wrong place:
 *
 * - inserted residues have no position in the model;
 * - after a frameshift (or a stop codon the edit made) every later residue
 *   differs, so the protein is followed only as far as it matches;
 * - an insertion or deletion inside a repeat could sit at several places, and
 *   the residues it could move over are left unmapped.
 *
 * The common prefix and suffix settle a plain insertion or deletion. A
 * stretch that differs in both proteins, with a matching suffix after it, is
 * aligned with the core protein aligner (BLOSUM62) when it is small.
 */

import { AlignmentTooLargeError, alignPairwise } from '../core/alignment';

import { allowedSubstitutions } from './limits';

/** A run of residues, 1-based and inclusive at both ends. */
export interface Span {
  readonly from: number;
  readonly to: number;
}

/** Residues that could not be mapped, and why. */
export interface Unmatched {
  /** `tail`: the protein stops following the model (frameshift). `repeat`: the edit could sit at several places. `stretch`: too different to align. */
  readonly why: 'tail' | 'repeat' | 'stretch';
  /** The protein residues left out, in its own numbering. */
  readonly protein: Span;
  /** The model residues left out, in the model sequence's numbering (before a fragment's offset). */
  readonly model: Span;
}

export interface IndelMap {
  /**
   * For each residue of the protein (index is the number less one), the
   * model sequence's residue number (1-based, before a fragment's offset),
   * or 0 when it has no position in the model.
   */
  readonly toModel: readonly number[];
  /** Protein residues the edit inserted: no position in the model. */
  readonly inserted: readonly Span[];
  /** Model residues the edit deleted: no residue in the protein. */
  readonly deleted: readonly Span[];
  readonly unmatched: Unmatched | null;
}

export interface IndelMapping {
  /** Protein residues (1-based) that sit against a different amino acid, or, for a tail or stretch, start where the proteins first differ. */
  readonly substitutions: readonly number[];
  readonly map: IndelMap;
}

/** The ends the proteins must share for them to be taken as the same protein with an indel in it. */
export const MIN_SHARED = 10;
/** A suffix shorter than this after a changed stretch is a chance match, not an anchor. */
const MIN_SUFFIX = 3;
/** The stretch between prefix and suffix is aligned only up to this many cells, so it cannot stall the page. */
export const MAX_ALIGN_CELLS = 250_000;

function spansOf(numbers: readonly number[]): Span[] {
  const out: Span[] = [];
  for (const n of numbers) {
    const last = out.pop();
    if (last?.to === n - 1) out.push({ from: last.from, to: n });
    else {
      if (last !== undefined) out.push(last);
      out.push({ from: n, to: n });
    }
  }
  return out;
}

function commonPrefix(a: string, b: string): number {
  const limit = Math.min(a.length, b.length);
  let i = 0;
  while (i < limit && a[i] === b[i]) i++;
  return i;
}

function commonSuffix(a: string, b: string): number {
  const limit = Math.min(a.length, b.length);
  let i = 0;
  while (i < limit && a[a.length - 1 - i] === b[b.length - 1 - i]) i++;
  return i;
}

/**
 * Maps `protein` onto `model`, which have different lengths. `null` when they
 * share too little at their ends to be taken as the same protein.
 */
export function mapIndel(protein: string, model: string): IndelMapping | null {
  const n = protein.length;
  const m = model.length;
  const shorter = Math.min(n, m);
  const d = Math.abs(n - m);
  if (d === 0) return null;
  const prefix = commonPrefix(protein, model);
  const suffix = commonSuffix(protein, model);
  if (prefix + suffix >= shorter) return pureIndel(n, m, prefix, suffix, d);
  if (prefix + suffix < MIN_SHARED) return null;
  return suffix < MIN_SUFFIX
    ? tail(protein, model, prefix)
    : stretch(protein, model, prefix, suffix);
}

/** One side's insertion or deletion, the rest identical. */
function pureIndel(
  n: number,
  m: number,
  prefix: number,
  suffix: number,
  d: number,
): IndelMapping | null {
  const shorter = Math.min(n, m);
  if (shorter < MIN_SHARED) return null;
  // The change can sit anywhere from `lo` to `prefix` in the shorter sequence
  // (one place when `lo === prefix`); in the longer one the residues it could
  // cover run from `lo` to `prefix + d`.
  const lo = shorter - suffix;
  const hi = prefix + d;
  const ambiguous = prefix > lo;
  const shorterSpan: Span = { from: lo + 1, to: prefix };
  const insertion = n > m;
  const toModel: number[] = [];
  for (let j = 0; j < n; j++) {
    if (insertion) {
      toModel.push(j < lo ? j + 1 : j >= hi ? j - d + 1 : 0);
    } else {
      toModel.push(j < lo ? j + 1 : j >= prefix ? j + d + 1 : 0);
    }
  }
  const longerSpan: Span = { from: lo + 1, to: hi };
  if (!ambiguous) {
    return {
      substitutions: [],
      map: {
        toModel,
        inserted: insertion ? [longerSpan] : [],
        deleted: insertion ? [] : [longerSpan],
        unmatched: null,
      },
    };
  }
  return {
    substitutions: [],
    map: {
      toModel,
      inserted: [],
      deleted: [],
      unmatched: {
        why: 'repeat',
        protein: insertion ? longerSpan : shorterSpan,
        model: insertion ? shorterSpan : longerSpan,
      },
    },
  };
}

/**
 * The protein follows the model for `prefix` residues, then reads differently
 * to its end. The first residue that differs is set against the model's, as
 * the edit's site; what follows is not compared.
 */
function tail(protein: string, model: string, prefix: number): IndelMapping {
  const toModel = Array.from({ length: protein.length }, (_, j) => (j <= prefix ? j + 1 : 0));
  const restProtein = protein.length - prefix - 1;
  const restModel = model.length - prefix - 1;
  const rest = (count: number): readonly Span[] =>
    count > 0 ? [{ from: prefix + 2, to: prefix + 1 + count }] : [];
  if (restProtein === 0 || restModel === 0) {
    // A change in the last residue of one of them: a substitution, then residues only one has.
    return {
      substitutions: [prefix + 1],
      map: { toModel, inserted: rest(restProtein), deleted: rest(restModel), unmatched: null },
    };
  }
  return {
    substitutions: [prefix + 1],
    map: {
      toModel,
      inserted: [],
      deleted: [],
      unmatched: {
        why: 'tail',
        protein: { from: prefix + 2, to: protein.length },
        model: { from: prefix + 2, to: model.length },
      },
    },
  };
}

/** Prefix and suffix match, the stretch between them differs in both. */
function stretch(protein: string, model: string, prefix: number, suffix: number): IndelMapping {
  const p = protein.slice(prefix, protein.length - suffix);
  const mo = model.slice(prefix, model.length - suffix);
  const unmatched = (): IndelMapping => {
    const toModel = Array.from({ length: protein.length }, (_, j) =>
      j < prefix ? j + 1 : j >= protein.length - suffix ? j - protein.length + model.length + 1 : 0,
    );
    return {
      substitutions: [],
      map: {
        toModel,
        inserted: [],
        deleted: [],
        unmatched: {
          why: 'stretch',
          protein: { from: prefix + 1, to: protein.length - suffix },
          model: { from: prefix + 1, to: model.length - suffix },
        },
      },
    };
  };
  if ((p.length + 1) * (mo.length + 1) > MAX_ALIGN_CELLS) return unmatched();
  let aligned;
  try {
    aligned = alignPairwise(p, mo, {
      mode: 'global',
      alphabet: 'protein',
      maxCells: MAX_ALIGN_CELLS,
    });
  } catch (e) {
    if (e instanceof AlignmentTooLargeError) return unmatched();
    throw e;
  }
  const toModel: number[] = Array.from({ length: prefix }, (_, j) => j + 1);
  const substitutions: number[] = [];
  const inserted: number[] = [];
  const deleted: number[] = [];
  let pi = prefix;
  let mi = prefix;
  for (let c = 0; c < aligned.alignedA.length; c++) {
    const x = aligned.alignedA.charAt(c);
    const y = aligned.alignedB.charAt(c);
    if (x !== '-' && y !== '-') {
      toModel.push(mi + 1);
      if (x !== y) substitutions.push(pi + 1);
      pi++;
      mi++;
    } else if (x === '-') {
      deleted.push(mi + 1);
      mi++;
    } else {
      toModel.push(0);
      inserted.push(pi + 1);
      pi++;
    }
  }
  if (substitutions.length > allowedSubstitutions(model.length)) return unmatched();
  for (let j = protein.length - suffix; j < protein.length; j++) {
    toModel.push(j - protein.length + model.length + 1);
  }
  return {
    substitutions,
    map: { toModel, inserted: spansOf(inserted), deleted: spansOf(deleted), unmatched: null },
  };
}

function spanText(span: Span): string {
  return span.from === span.to ? String(span.from) : `${String(span.from)} to ${String(span.to)}`;
}

function shift(span: Span, offset: number): Span {
  return { from: span.from + offset, to: span.to + offset };
}

function residues(count: number): string {
  return count === 1 ? '1 residue' : `${String(count)} residues`;
}

/**
 * What the map could not place, in plain words, for the status line. Model
 * numbers are shown with a fragment's `offset` added, as the view numbers
 * them.
 */
export function describeIndels(map: IndelMap, offset: number): string[] {
  const out: string[] = [];
  for (const span of map.inserted) {
    out.push(
      `${residues(span.to - span.from + 1)} inserted (protein residues ${spanText(span)}) ${
        span.to === span.from ? 'has' : 'have'
      } no position in the model, so ${span.to === span.from ? 'it is' : 'they are'} not marked.`,
    );
  }
  if (map.deleted.length > 0) {
    const where = map.deleted.map((s) => spanText(shift(s, offset))).join(', ');
    out.push(`Deleted from the protein (green): model residues ${where}.`);
  }
  const u = map.unmatched;
  if (u !== null) {
    const own = `protein residues ${spanText(u.protein)} (model residues ${spanText(shift(u.model, offset))})`;
    if (u.why === 'tail') {
      out.push(
        `After residue ${String(u.protein.from - 1)} the protein no longer follows the model, as after a frameshift or a new stop codon: ${own} cannot be matched and are not marked.`,
      );
    } else if (u.why === 'repeat') {
      out.push(
        `The edit is in a repeat, so where residues were inserted or deleted cannot be told: ${own} are not marked.`,
      );
    } else {
      out.push(`The stretch at ${own} differs too much to be matched, so it is not marked.`);
    }
  }
  return out;
}
