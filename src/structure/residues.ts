/**
 * Mapping residues of a document's protein onto an AlphaFold model (#363,
 * item 304). A residue is only ever highlighted when the model's sequence is
 * the document's protein (or differs from it by a few substitutions, which
 * are then named: a point mutant is what the panel is for). A different
 * length or a different protein is said to differ and nothing is
 * highlighted, so a residue is never marked at the wrong place.
 */

import type { CdsTranslation } from '../core/analysis/cdsTranslation';
import { type Range, rangePieces } from '../core/range';

import type { AlphaFoldModel } from './alphafold';
import { type IndelMap, mapIndel } from './indel';
import { allowedSubstitutions } from './limits';

export { allowedSubstitutions };

/** The protein as the model would know it: a trailing stop is not a residue. */
export function proteinOf(translation: CdsTranslation): string {
  return translation.protein.endsWith('*') ? translation.protein.slice(0, -1) : translation.protein;
}

export type ModelMatch =
  | {
      readonly kind: 'match';
      /** Residues (1-based, in the document's protein) that differ from the model; empty when identical. */
      readonly substitutions: readonly number[];
      /** Added to a document residue number to give the model's residue number. */
      readonly offset: number;
      /**
       * Present when an in-frame insertion or deletion changed the length
       * (#506): which residues still have a counterpart, and what has none.
       * Absent when the protein has the model's length.
       */
      readonly indel?: IndelMap;
    }
  | { readonly kind: 'mismatch'; readonly reason: string };

/** Compares a protein with a model's sequence. */
export function matchModel(
  protein: string,
  model: Pick<AlphaFoldModel, 'sequence' | 'uniprotStart'>,
): ModelMatch {
  const modelSeq = model.sequence;
  if (protein.length !== modelSeq.length) {
    return {
      kind: 'mismatch',
      reason: `This protein has ${String(protein.length)} residues and the model has ${String(modelSeq.length)}, so the residues cannot be matched.`,
    };
  }
  const substitutions: number[] = [];
  for (let i = 0; i < protein.length; i++) {
    if (protein[i] !== modelSeq[i]) substitutions.push(i + 1);
  }
  if (substitutions.length > allowedSubstitutions(protein.length)) {
    return {
      kind: 'mismatch',
      reason: `This protein differs from the model at ${String(substitutions.length)} residues, so it is not taken to be the same protein and nothing is highlighted.`,
    };
  }
  return { kind: 'match', substitutions, offset: model.uniprotStart - 1 };
}

/**
 * `matchModel`, and for a protein of another length the alignment of an
 * in-frame insertion or deletion (or a frameshift, followed as far as it
 * matches) to the model (#506). A protein that shares too little with the
 * model at its ends is still refused, with `matchModel`'s reason.
 */
export function matchModelWithIndels(
  protein: string,
  model: Pick<AlphaFoldModel, 'sequence' | 'uniprotStart'>,
): ModelMatch {
  const same = matchModel(protein, model);
  if (same.kind === 'match' || protein.length === model.sequence.length) return same;
  const mapping = mapIndel(protein, model.sequence);
  if (mapping === null) return same;
  return {
    kind: 'match',
    substitutions: mapping.substitutions,
    offset: model.uniprotStart - 1,
    indel: mapping.map,
  };
}

/** The model sequence's residue (1-based, before the offset) a protein residue sits against; `null` when none. */
function modelSequenceResidue(match: ModelMatch & { kind: 'match' }, own: number): number | null {
  if (match.indel === undefined) return own;
  const mapped = match.indel.toModel[own - 1];
  return mapped === undefined || mapped === 0 ? null : mapped;
}

/** A residue the document's protein has changed from the model's: `Ala78Val` reads from, number, to. */
export interface ChangedResidue {
  /** 1-based, in the document's protein. */
  readonly number: number;
  readonly from: string;
  readonly to: string;
}

/**
 * The substitutions of a matched protein against the model's sequence, with
 * the amino acid each side has. The model is taken as the unedited protein.
 * Residues an insertion or deletion left without a counterpart are not
 * substitutions: see `deletedResidues` and the match's `indel`.
 */
export function changedResidues(
  protein: string,
  match: ModelMatch,
  model: Pick<AlphaFoldModel, 'sequence'>,
): ChangedResidue[] {
  if (match.kind !== 'match') return [];
  const out: ChangedResidue[] = [];
  for (const n of match.substitutions) {
    const modelResidue = modelSequenceResidue(match, n);
    if (modelResidue === null) continue;
    out.push({
      number: n,
      from: model.sequence.charAt(modelResidue - 1),
      to: protein.charAt(n - 1),
    });
  }
  return out;
}

/** Model residues (1-based, in the model's own numbering) an edit deleted, ascending. */
export function deletedResidues(match: ModelMatch): number[] {
  if (match.kind !== 'match' || match.indel === undefined) return [];
  const out: number[] = [];
  for (const span of match.indel.deleted) {
    for (let r = span.from; r <= span.to; r++) out.push(r + match.offset);
  }
  return out;
}

/**
 * The residues (1-based, ascending) of a CDS translation whose codons have a
 * base inside `selection`, a forward-strand range of a sequence of
 * `seqLength` bases. Reverse-strand, multi-segment and origin-spanning CDSs
 * are handled by the translation's own codon positions. A stop codon is not
 * a residue.
 */
export function residuesInSelection(
  translation: CdsTranslation,
  selection: Range,
  seqLength: number,
): number[] {
  const pieces = rangePieces(selection, seqLength);
  const proteinLength = proteinOf(translation).length;
  const out: number[] = [];
  for (const codon of translation.codons) {
    if (codon.index >= proteinLength) continue;
    const hit = codon.positions.some((p) =>
      pieces.some((piece) => p >= piece.start && p < piece.end),
    );
    if (hit) out.push(codon.index + 1);
  }
  return out;
}

/** The residues of a protein document covered by `selection` (1-based, ascending). */
export function residuesInProteinSelection(selection: Range, length: number): number[] {
  const out: number[] = [];
  for (let i = Math.max(0, selection.start); i < Math.min(selection.end, length); i++) {
    out.push(i + 1);
  }
  return out;
}

/**
 * Document residue numbers as model residue numbers, for a `match`. A residue
 * with no position in the model (inserted, or past a frameshift) is left out.
 */
export function toModelResidues(match: ModelMatch, residues: readonly number[]): number[] {
  if (match.kind !== 'match') return [];
  const out: number[] = [];
  for (const r of residues) {
    const mapped = modelSequenceResidue(match, r);
    if (mapped !== null) out.push(mapped + match.offset);
  }
  return out;
}

/**
 * The protein's residue (1-based) a model residue (the model's own numbering)
 * stands for, or `null` when it has none or the proteins do not match.
 */
export function proteinResidueOf(match: ModelMatch, modelResidue: number): number | null {
  if (match.kind !== 'match') return null;
  const seq = modelResidue - match.offset;
  if (match.indel === undefined) return seq >= 1 ? seq : null;
  const at = match.indel.toModel.indexOf(seq);
  return seq >= 1 && at >= 0 ? at + 1 : null;
}

/**
 * The bases of residue `residue` (1-based, in the document's protein) as a
 * forward-strand range, for selecting it in the sequence view. Reverse-strand
 * codons and codons across the origin of a circular sequence give the range
 * their three bases span. `null` when the codon's bases are not next to each
 * other (a join splits it, so a range would take in what lies between) or
 * the residue is not in the protein.
 */
export function codonRange(
  translation: CdsTranslation,
  residue: number,
  seqLength: number,
): Range | null {
  if (residue < 1 || residue > proteinOf(translation).length) return null;
  const codon = translation.codons.find((c) => c.index === residue - 1);
  if (codon === undefined) return null;
  const sorted = [...codon.positions].sort((a, b) => a - b);
  const first = sorted[0];
  const last = sorted[sorted.length - 1];
  if (first === undefined || last === undefined) return null;
  if (last - first === sorted.length - 1) return { start: first, end: last + 1 };
  // Across the origin: the bases are the end of the sequence then its start.
  const split = sorted.findIndex((p) => p >= seqLength / 2);
  const head = sorted.slice(0, split);
  const tail = sorted.slice(split);
  const tailFirst = tail[0];
  const headLast = head[head.length - 1];
  if (
    split > 0 &&
    tailFirst !== undefined &&
    headLast !== undefined &&
    head[0] === 0 &&
    tail[tail.length - 1] === seqLength - 1 &&
    headLast - 0 === head.length - 1 &&
    seqLength - tailFirst === tail.length
  ) {
    return { start: tailFirst, end: seqLength + head.length };
  }
  return null;
}
