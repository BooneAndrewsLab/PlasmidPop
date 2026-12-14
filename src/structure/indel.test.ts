import { translateCds } from '../core/analysis/cdsTranslation';
import { SeqDocument } from '../core/document';
import { createFeature, rangeSegment } from '../core/features';
import { reverseComplement } from '../core/sequence';

import { type IndelMap, describeIndels } from './indel';
import {
  changedResidues,
  deletedResidues,
  matchModel,
  matchModelWithIndels,
  proteinOf,
  proteinResidueOf,
  residuesInSelection,
  toModelResidues,
} from './residues';

// 30 residues; no residue next to a change below repeats it.
const MODEL = 'MKTAYIAKQRQISFVKSHFSRQLEERLGLI';
const model = { sequence: MODEL, uniprotStart: 1 };

function match(protein: string, against = model): ReturnType<typeof matchModelWithIndels> {
  return matchModelWithIndels(protein, against);
}

function must(
  m: ReturnType<typeof matchModelWithIndels>,
): Extract<ReturnType<typeof matchModelWithIndels>, { kind: 'match' }> {
  if (m.kind !== 'match') throw new Error(`expected a match, got: ${m.reason}`);
  return m;
}

function indelOf(m: ReturnType<typeof must>): IndelMap {
  if (m.indel === undefined) throw new Error('expected an indel map');
  return m.indel;
}

describe('an edited protein of the model’s length', () => {
  it('is matched exactly as matchModel does, with no indel map', () => {
    const edited = `${MODEL.slice(0, 8)}W${MODEL.slice(9)}`;
    expect(match(edited)).toEqual(matchModel(edited, model));
    expect(must(match(edited)).indel).toBeUndefined();
    expect(match(MODEL)).toEqual({ kind: 'match', substitutions: [], offset: 0 });
  });
  it('still refuses a different protein of the same length', () => {
    expect(match('W'.repeat(MODEL.length)).kind).toBe('mismatch');
  });
});

describe('an in-frame insertion', () => {
  const edited = `${MODEL.slice(0, 12)}WWW${MODEL.slice(12)}`;
  it('maps what has a counterpart and names the inserted residues', () => {
    const m = must(match(edited));
    expect(m.indel?.inserted).toEqual([{ from: 13, to: 15 }]);
    expect(m.indel?.deleted).toEqual([]);
    expect(m.indel?.unmatched).toBeNull();
    // Residues 5 and 20 sit against model 5 and 17; 14 is inserted and has no position.
    expect(toModelResidues(m, [5, 14, 20])).toEqual([5, 17]);
    expect(changedResidues(edited, m, model)).toEqual([]);
    expect(deletedResidues(m)).toEqual([]);
    expect(proteinResidueOf(m, 17)).toBe(20);
    expect(proteinResidueOf(m, 12)).toBe(12);
  });
  it('says plainly that inserted residues have no position in the model', () => {
    const m = must(match(edited));
    expect(describeIndels(indelOf(m), 0)).toEqual([
      '3 residues inserted (protein residues 13 to 15) have no position in the model, so they are not marked.',
    ]);
  });
  it('adds a fragment’s offset to model numbers', () => {
    const m = must(match(edited, { sequence: MODEL, uniprotStart: 101 }));
    expect(toModelResidues(m, [5, 20])).toEqual([105, 117]);
    expect(proteinResidueOf(m, 117)).toBe(20);
    expect(proteinResidueOf(m, 14)).toBeNull();
  });
});

describe('an in-frame deletion', () => {
  const edited = MODEL.slice(0, 12) + MODEL.slice(15);
  it('maps the rest and marks the deleted model residues', () => {
    const m = must(match(edited));
    expect(m.indel?.deleted).toEqual([{ from: 13, to: 15 }]);
    expect(m.indel?.inserted).toEqual([]);
    expect(deletedResidues(m)).toEqual([13, 14, 15]);
    expect(toModelResidues(m, [12, 13])).toEqual([12, 16]);
    expect(changedResidues(edited, m, model)).toEqual([]);
    // A deleted model residue has no residue in the protein.
    expect(proteinResidueOf(m, 14)).toBeNull();
    expect(proteinResidueOf(m, 16)).toBe(13);
  });
  it('names the deleted model residues, with a fragment’s offset', () => {
    const m = must(match(edited, { sequence: MODEL, uniprotStart: 101 }));
    expect(deletedResidues(m)).toEqual([113, 114, 115]);
    expect(describeIndels(indelOf(m), 100)).toEqual([
      'Deleted from the protein (green): model residues 113 to 115.',
    ]);
  });
});

describe('an indel at the first or last residue', () => {
  it('maps a deleted first residue', () => {
    const m = must(match(MODEL.slice(1)));
    expect(deletedResidues(m)).toEqual([1]);
    expect(toModelResidues(m, [1, 29])).toEqual([2, 30]);
  });
  it('maps an inserted first residue', () => {
    const m = must(match(`W${MODEL}`));
    expect(m.indel?.inserted).toEqual([{ from: 1, to: 1 }]);
    expect(toModelResidues(m, [1, 2, 31])).toEqual([1, 30]);
  });
  it('maps a deleted last residue', () => {
    const m = must(match(MODEL.slice(0, 29)));
    expect(deletedResidues(m)).toEqual([30]);
    expect(toModelResidues(m, [29])).toEqual([29]);
  });
  it('maps an inserted last residue', () => {
    const m = must(match(`${MODEL}W`));
    expect(m.indel?.inserted).toEqual([{ from: 31, to: 31 }]);
    expect(toModelResidues(m, [30, 31])).toEqual([30]);
  });
});

describe('an insertion or deletion in a repeat', () => {
  const repeat = 'MKTAYIAAAKQRQISFVKSHF';
  it('leaves the residues it could move over unmapped and says so', () => {
    const edited = 'MKTAYIAAAAKQRQISFVKSHF';
    const m = must(match(edited, { sequence: repeat, uniprotStart: 1 }));
    expect(m.indel?.unmatched).toEqual({
      why: 'repeat',
      protein: { from: 7, to: 10 },
      model: { from: 7, to: 9 },
    });
    expect(m.indel?.inserted).toEqual([]);
    expect(toModelResidues(m, [3, 8, 12])).toEqual([3, 11]);
    expect(describeIndels(indelOf(m), 0)[0]).toContain('in a repeat');
  });
  it('does the same for a deletion', () => {
    const edited = 'MKTAYIAAKQRQISFVKSHF';
    const m = must(match(edited, { sequence: repeat, uniprotStart: 1 }));
    expect(m.indel?.unmatched?.why).toBe('repeat');
    expect(deletedResidues(m)).toEqual([]);
    expect(toModelResidues(m, [3, 12])).toEqual([3, 13]);
  });
});

describe('a frameshift', () => {
  const edited = `${MODEL.slice(0, 20)}WWPPGGHH`;
  it('follows the protein as far as it matches and leaves the tail unmapped', () => {
    const m = must(match(edited));
    expect(m.indel?.unmatched).toEqual({
      why: 'tail',
      protein: { from: 22, to: 28 },
      model: { from: 22, to: 30 },
    });
    expect(toModelResidues(m, [3, 20, 21, 22, 28])).toEqual([3, 20, 21]);
    // The first residue that differs is named; later ones are not compared.
    expect(changedResidues(edited, m, model)).toEqual([{ number: 21, from: 'R', to: 'W' }]);
    expect(describeIndels(indelOf(m), 0)[0]).toBe(
      'After residue 21 the protein no longer follows the model, as after a frameshift or a new stop codon: protein residues 22 to 28 (model residues 22 to 30) cannot be matched and are not marked.',
    );
  });
  it('treats a protein cut short by a stop codon as a deletion at the end', () => {
    const m = must(match(MODEL.slice(0, 22)));
    expect(deletedResidues(m)).toEqual([23, 24, 25, 26, 27, 28, 29, 30]);
  });
  it('names a changed last residue and the residues only one side has', () => {
    const m = must(match(`${MODEL.slice(0, 25)}W`));
    expect(changedResidues(`${MODEL.slice(0, 25)}W`, m, model)).toEqual([
      { number: 26, from: 'R', to: 'W' },
    ]);
    expect(deletedResidues(m)).toEqual([27, 28, 29, 30]);
    const longer = must(match(`${MODEL.slice(0, 29)}WWWW`));
    expect(longer.indel?.inserted).toEqual([{ from: 31, to: 33 }]);
    expect(longer.substitutions).toEqual([30]);
  });
});

describe('a stretch that differs in both proteins', () => {
  // 120 residues from a fixed generator, so the test has no chance in it.
  let state = 7;
  const letters = 'ACDEFGHIKLMNPQRSTVWY';
  const long = Array.from({ length: 120 }, () => {
    state = (state * 1103515245 + 12345) % 2147483648;
    return letters.charAt(Math.floor(state / 65536) % 20);
  }).join('');
  const big = { sequence: long, uniprotStart: 1 };

  it('aligns a deletion beside a substitution and names both', () => {
    // Model residues 41 to 43 deleted, and 45 (index 44) changed.
    const sub = long.charAt(44) === 'W' ? 'Y' : 'W';
    const edited = long.slice(0, 40) + long.slice(43, 44) + sub + long.slice(45);
    const m = must(match(edited, big));
    expect(m.indel?.unmatched).toBeNull();
    expect(deletedResidues(m)).toHaveLength(3);
    expect(m.substitutions).toHaveLength(1);
    expect(changedResidues(edited, m, big)).toEqual([
      { number: m.substitutions[0], from: long.charAt(44), to: sub },
    ]);
    // Everything after the stretch is three residues earlier than in the model.
    expect(toModelResidues(m, [60, 117])).toEqual([63, 120]);
    expect(toModelResidues(m, [10])).toEqual([10]);
  });
  it('leaves a stretch too different to align unmapped, but keeps its ends', () => {
    const other = 'W'.repeat(25);
    const edited = long.slice(0, 40) + other + long.slice(70);
    const m = must(match(edited, big));
    expect(m.indel?.unmatched).toMatchObject({
      why: 'stretch',
      protein: { from: 41, to: 64 },
      model: { from: 41, to: 69 },
    });
    // Its ends map; the stretch does not; the last residue is the model's last.
    expect(toModelResidues(m, [10, 50, 115])).toEqual([10, 120]);
    expect(m.substitutions).toEqual([]);
    expect(describeIndels(indelOf(m), 0)[0]).toContain('differs too much to be matched');
  });
  it('does not align a stretch too large to align on the page', () => {
    const huge = Array.from({ length: 900 }, (_, i) => letters.charAt((i * 7 + 3) % 20)).join('');
    const edited = huge.slice(0, 50) + 'W'.repeat(520) + huge.slice(600);
    const m = must(match(edited, { sequence: huge, uniprotStart: 1 }));
    expect(m.indel?.unmatched?.why).toBe('stretch');
  });
});

describe('a protein that cannot be matched', () => {
  it('is refused with the length reason when it shares too little at its ends', () => {
    const m = match(`MKTAY${'W'.repeat(20)}`);
    expect(m.kind).toBe('mismatch');
    if (m.kind === 'mismatch') expect(m.reason).toContain('25 residues and the model has 30');
  });
  it('is refused when it is an unrelated protein', () => {
    expect(match('W'.repeat(40)).kind).toBe('mismatch');
  });
  it('is refused when too short to say it is the same protein', () => {
    const m = matchModelWithIndels('MKGAVLP', { sequence: 'MKGAVLPQ', uniprotStart: 1 });
    expect(m.kind).toBe('mismatch');
    if (m.kind === 'mismatch') expect(m.reason).toContain('7 residues');
  });
  it('maps nothing, and has no deleted residues', () => {
    const m = match('W'.repeat(40));
    expect(toModelResidues(m, [1])).toEqual([]);
    expect(deletedResidues(m)).toEqual([]);
    expect(proteinResidueOf(m, 1)).toBeNull();
  });
});

describe('an edited CDS on either strand, in a join, or across the origin', () => {
  // Codons for MKGAVLPQTYIDCHFN, then a stop.
  const codons = [
    'ATG',
    'AAA',
    'GGG',
    'GCC',
    'GTG',
    'TTG',
    'CCC',
    'CAA',
    'ACC',
    'TAC',
    'ATC',
    'GAC',
    'TGC',
    'CAC',
    'TTC',
    'AAC',
  ];
  const unedited = `${codons.join('')}TAA`;
  const deleted = `${codons.filter((_, i) => i !== 5).join('')}TAA`;
  const modelOf = (): string => {
    const doc = SeqDocument.create({ sequence: unedited, topology: 'linear' });
    const f = createFeature({
      id: 'c',
      type: 'CDS',
      name: 'x',
      segments: [rangeSegment(0, unedited.length)],
    });
    return proteinOf(translateCds(doc, f));
  };

  it('maps a selection through a deleted codon, forward, reverse and joined', () => {
    const sequence = modelOf();
    expect(sequence).toBe('MKGAVLPQTYIDCHFN');
    const forward = SeqDocument.create({ sequence: deleted, topology: 'linear' });
    const reverse = SeqDocument.create({
      sequence: reverseComplement(deleted),
      topology: 'linear',
    });
    const l = deleted.length;
    const cases = [
      createFeature({ id: 'c', type: 'CDS', name: 'x', segments: [rangeSegment(0, l)] }),
      createFeature({
        id: 'c',
        type: 'CDS',
        name: 'x',
        segments: [rangeSegment(0, 9), rangeSegment(9, l)],
      }),
    ];
    const reverseFeature = createFeature({
      id: 'c',
      type: 'CDS',
      name: 'x',
      strand: 'reverse',
      segments: [rangeSegment(0, l)],
    });
    // Residue 7 of the edited protein is Gln, bases 18 to 20 forward.
    const check = (
      doc: SeqDocument,
      f: (typeof cases)[number],
      selection: { start: number; end: number },
    ) => {
      const t = translateCds(doc, f);
      expect(proteinOf(t)).toBe('MKGAVPQTYIDCHFN');
      const m = must(matchModelWithIndels(proteinOf(t), { sequence, uniprotStart: 1 }));
      expect(deletedResidues(m)).toEqual([6]);
      return toModelResidues(m, residuesInSelection(t, selection, doc.length));
    };
    for (const f of cases) expect(check(forward, f, { start: 18, end: 21 })).toEqual([8]);
    expect(check(reverse, reverseFeature, { start: l - 21, end: l - 18 })).toEqual([8]);
  });

  it('maps a selection across the origin of a circular document through a deletion', () => {
    const sequence = modelOf();
    const l = deleted.length; // 48
    const k = 30; // the origin falls 30 bases into the CDS
    const rotated = deleted.slice(k) + deleted.slice(0, k);
    const circle = SeqDocument.create({ sequence: rotated, topology: 'circular' });
    const f = createFeature({
      id: 'c',
      type: 'CDS',
      name: 'x',
      segments: [rangeSegment(l - k, l), rangeSegment(0, l - k)],
    });
    const t = translateCds(circle, f);
    expect(proteinOf(t)).toBe('MKGAVPQTYIDCHFN');
    const m = must(matchModelWithIndels(proteinOf(t), { sequence, uniprotStart: 1 }));
    // Residues 10 and 11 (Ile, Asp) straddle the origin: model 11 and 12.
    const residues = residuesInSelection(t, { start: l - 3, end: l + 3 }, l);
    expect(residues).toEqual([10, 11]);
    expect(toModelResidues(m, residues)).toEqual([11, 12]);
  });
});
