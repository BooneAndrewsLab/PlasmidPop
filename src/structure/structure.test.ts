import { translateCds } from '../core/analysis/cdsTranslation';
import { SeqDocument } from '../core/document';
import { type Feature, createFeature, rangeSegment } from '../core/features';
import { reverseComplement } from '../core/sequence';

import {
  ALPHAFOLD_ORIGIN,
  StructureError,
  fetchModelFile,
  fetchPrediction,
  isAlphaFoldFileUrl,
  parsePrediction,
  predictionUrl,
} from './alphafold';
import { isUniProtAccession, normaliseAccession, uniProtAccessionOf } from './accession';
import {
  allowedSubstitutions,
  changedResidues,
  codonRange,
  matchModel,
  proteinOf,
  residuesInProteinSelection,
  residuesInSelection,
  toModelResidues,
} from './residues';
import { structureTarget } from './target';

function withXrefs(...values: string[]): Feature {
  return createFeature({
    id: 'f',
    type: 'CDS',
    name: 'x',
    segments: [rangeSegment(0, 3)],
    qualifiers: values.map((value) => ({ name: 'db_xref', value })),
  });
}

describe('UniProt accessions', () => {
  it.each(['P69905', 'Q8N158', 'A0A024R4E5', 'O00000', 'A0A0B4J2F0'])('accepts %s', (a) => {
    expect(isUniProtAccession(a)).toBe(true);
  });
  it.each(['', 'p69905', 'P6990', 'P699055', 'NP_000509', '1ABC12', 'P69905-1', 'AAAAAA'])(
    'rejects %j',
    (a) => {
      expect(isUniProtAccession(a)).toBe(false);
    },
  );
  it('normalises typed text, dropping a canonical isoform suffix only', () => {
    expect(normaliseAccession('  p69905 ')).toBe('P69905');
    expect(normaliseAccession('P69905-1')).toBe('P69905');
    expect(normaliseAccession('P69905-2')).toBeNull();
    expect(normaliseAccession('hello')).toBeNull();
  });
  it('reads Swiss-Prot and TrEMBL db_xref values and skips the rest', () => {
    expect(uniProtAccessionOf(withXrefs('GeneID:3039', 'UniProtKB/Swiss-Prot:P69905'))).toBe(
      'P69905',
    );
    expect(uniProtAccessionOf(withXrefs('UniProtKB/TrEMBL:A0A024R4E5'))).toBe('A0A024R4E5');
    expect(
      uniProtAccessionOf(withXrefs('UniProtKB/Swiss-Prot:junk', 'UniProtKB/TrEMBL:Q8N158')),
    ).toBe('Q8N158');
    expect(uniProtAccessionOf(withXrefs('GeneID:3039', 'PDB:1A00'))).toBeNull();
    expect(uniProtAccessionOf(withXrefs('nocolon'))).toBeNull();
    expect(uniProtAccessionOf(withXrefs())).toBeNull();
  });
});

const PDB_URL = `${ALPHAFOLD_ORIGIN}/files/AF-P69905-F1-model_v6.pdb`;
const record = {
  entryId: 'AF-P69905-F1',
  sequence: 'MKG',
  sequenceStart: 1,
  pdbUrl: PDB_URL,
  uniprotDescription: 'Hemoglobin subunit alpha',
  organismScientificName: 'Homo sapiens',
};

function reply(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  const text = typeof body === 'string' ? body : JSON.stringify(body);
  return new Response(text, { status, headers });
}

describe('AlphaFold DB client', () => {
  it('builds the prediction URL from the accession alone', () => {
    expect(predictionUrl('P69905')).toBe('https://alphafold.ebi.ac.uk/api/prediction/P69905');
  });
  it('accepts file URLs only on the AlphaFold host', () => {
    expect(isAlphaFoldFileUrl(PDB_URL)).toBe(true);
    expect(isAlphaFoldFileUrl('https://evil.example/files/x.pdb')).toBe(false);
    expect(isAlphaFoldFileUrl('http://alphafold.ebi.ac.uk/files/x.pdb')).toBe(false);
    expect(isAlphaFoldFileUrl('https://alphafold.ebi.ac.uk/api/x')).toBe(false);
    expect(isAlphaFoldFileUrl('not a url')).toBe(false);
  });
  it('parses the first usable model of an answer', () => {
    const model = parsePrediction([{ nope: 1 }, record], 'P69905');
    expect(model).toEqual({
      accession: 'P69905',
      entryId: 'AF-P69905-F1',
      sequence: 'MKG',
      uniprotStart: 1,
      pdbUrl: PDB_URL,
      description: 'Hemoglobin subunit alpha',
      organism: 'Homo sapiens',
    });
  });
  it('refuses answers with no sequence, a foreign file URL, or the wrong shape', () => {
    expect(parsePrediction({}, 'P69905')).toBeNull();
    expect(parsePrediction([], 'P69905')).toBeNull();
    expect(parsePrediction([null, 3], 'P69905')).toBeNull();
    expect(parsePrediction([{ ...record, sequence: undefined }], 'P69905')).toBeNull();
    expect(
      parsePrediction([{ ...record, pdbUrl: 'https://evil.example/f.pdb' }], 'P69905'),
    ).toBeNull();
  });
  it('keeps a fragment start and falls back to the UniProt sequence', () => {
    const model = parsePrediction(
      [{ ...record, sequence: undefined, uniprotSequence: 'MKG', sequenceStart: 201 }],
      'P69905',
    );
    expect(model?.uniprotStart).toBe(201);
    expect(model?.sequence).toBe('MKG');
  });

  it('fetches a prediction with no credentials and no referrer', async () => {
    const calls: [string, RequestInit | undefined][] = [];
    const fetch = (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
      calls.push([typeof input === 'string' ? input : '(not a string)', init]);
      return Promise.resolve(reply([record]));
    };
    const model = await fetchPrediction('P69905', { fetch });
    expect(model.entryId).toBe('AF-P69905-F1');
    expect(calls).toHaveLength(1);
    expect(calls[0]?.[0]).toBe('https://alphafold.ebi.ac.uk/api/prediction/P69905');
    expect(calls[0]?.[1]).toMatchObject({ credentials: 'omit', referrerPolicy: 'no-referrer' });
  });
  it('says there is no model on a 404', async () => {
    await expect(
      fetchPrediction('P69905', { fetch: () => Promise.resolve(reply('', 404)) }),
    ).rejects.toMatchObject({ kind: 'no-model' });
  });
  it('says so on a server error, a non-JSON answer and an unusable one', async () => {
    await expect(
      fetchPrediction('P69905', { fetch: () => Promise.resolve(reply('', 500)) }),
    ).rejects.toMatchObject({ kind: 'server' });
    await expect(
      fetchPrediction('P69905', { fetch: () => Promise.resolve(reply('<html>')) }),
    ).rejects.toMatchObject({ kind: 'bad-answer' });
    await expect(
      fetchPrediction('P69905', { fetch: () => Promise.resolve(reply([])) }),
    ).rejects.toMatchObject({ kind: 'no-model' });
  });
  it('reports a network failure, as offline when the browser says so', async () => {
    const fail = (): Promise<Response> => Promise.reject(new TypeError('Failed to fetch'));
    await expect(fetchPrediction('P69905', { fetch: fail })).rejects.toMatchObject({
      kind: 'network',
    });
    vi.stubGlobal('navigator', { onLine: false });
    try {
      await expect(fetchPrediction('P69905', { fetch: fail })).rejects.toMatchObject({
        kind: 'offline',
      });
    } finally {
      vi.unstubAllGlobals();
    }
  });
  it('lets an abort through unchanged', async () => {
    const abort = (): Promise<Response> =>
      Promise.reject(new DOMException('aborted', 'AbortError'));
    await expect(fetchPrediction('P69905', { fetch: abort })).rejects.toMatchObject({
      name: 'AbortError',
    });
  });

  const model = parsePrediction([record], 'P69905');
  if (model === null) throw new Error('fixture');
  it('fetches the model file and checks it has atoms', async () => {
    const atoms = 'ATOM  1  N   MET A   1       0.0   0.0   0.0  1.00 98.00           N\nEND\n';
    await expect(
      fetchModelFile(model, { fetch: () => Promise.resolve(reply(atoms)) }),
    ).resolves.toBe(atoms);
    await expect(
      fetchModelFile(model, { fetch: () => Promise.resolve(reply('hello')) }),
    ).rejects.toMatchObject({ kind: 'bad-answer' });
    await expect(
      fetchModelFile(model, { fetch: () => Promise.resolve(reply('', 404)) }),
    ).rejects.toMatchObject({ kind: 'no-model' });
    await expect(
      fetchModelFile(model, { fetch: () => Promise.resolve(reply('', 503)) }),
    ).rejects.toBeInstanceOf(StructureError);
    await expect(
      fetchModelFile(model, {
        fetch: () => Promise.resolve(reply(atoms, 200, { 'content-length': '999999999' })),
      }),
    ).rejects.toMatchObject({ kind: 'too-large' });
  });
});

describe('matching a protein to a model', () => {
  const model = { sequence: 'MKGAVLPQ', uniprotStart: 1 };

  it('matches an identical protein with no substitutions', () => {
    expect(matchModel('MKGAVLPQ', model)).toEqual({ kind: 'match', substitutions: [], offset: 0 });
  });
  it('matches a point mutant and names the substituted residue', () => {
    expect(matchModel('MKGAVLPA', model)).toEqual({
      kind: 'match',
      substitutions: [8],
      offset: 0,
    });
  });
  it('refuses a different length, saying so', () => {
    const m = matchModel('MKGAVLP', model);
    expect(m.kind).toBe('mismatch');
    if (m.kind === 'mismatch') expect(m.reason).toContain('7 residues');
  });
  it('refuses a different protein of the same length', () => {
    const m = matchModel('WWWWWWWW', model);
    expect(m.kind).toBe('mismatch');
    if (m.kind === 'mismatch') expect(m.reason).toContain('nothing is highlighted');
  });
  it('allows 2 % of the length, and at least one residue', () => {
    expect(allowedSubstitutions(8)).toBe(1);
    expect(allowedSubstitutions(250)).toBe(5);
  });
  it('offsets a fragment by its start', () => {
    const m = matchModel('MKGAVLPQ', { sequence: 'MKGAVLPQ', uniprotStart: 201 });
    expect(toModelResidues(m, [1, 3])).toEqual([201, 203]);
  });
  it('maps nothing for a mismatch', () => {
    expect(toModelResidues({ kind: 'mismatch', reason: 'x' }, [1, 2])).toEqual([]);
  });
});

describe('residues an edit changed', () => {
  const model = { sequence: 'MKGAVLPQ', uniprotStart: 1 };

  it('names each substitution from the model’s amino acid to the protein’s', () => {
    const m = matchModel('MKGAVLPA', model);
    expect(changedResidues('MKGAVLPA', m, model)).toEqual([{ number: 8, from: 'Q', to: 'A' }]);
  });
  it('marks nothing for an identical protein, or when the length differs (an indel or frameshift)', () => {
    expect(changedResidues('MKGAVLPQ', matchModel('MKGAVLPQ', model), model)).toEqual([]);
    expect(changedResidues('MKGAVLP', matchModel('MKGAVLP', model), model)).toEqual([]);
  });
  it('finds the residue of an edited reverse-strand, multi-segment CDS through the translation', () => {
    const forward = 'ATGAAAGGGGCCGTGTTGCCCCAATGA';
    // A point mutant: GCC (Ala 4) to GTC (Val 4), then the CDS split in two segments on the reverse strand.
    const edited = forward.replace('GCC', 'GTC');
    const feature = (strand: 'forward' | 'reverse', seq: string): [SeqDocument, Feature] => {
      const f = createFeature({
        id: 'c',
        type: 'CDS',
        name: 'x',
        strand,
        segments: [rangeSegment(0, 9), rangeSegment(9, forward.length)],
      });
      return [SeqDocument.create({ sequence: seq, topology: 'linear', features: [f] }), f];
    };
    const [fwdDoc, fwdFeature] = feature('forward', edited);
    const unedited = proteinOf(translateCds(feature('forward', forward)[0], fwdFeature));
    const protein = proteinOf(translateCds(fwdDoc, fwdFeature));
    expect(
      changedResidues(protein, matchModel(protein, { sequence: unedited, uniprotStart: 1 }), {
        sequence: unedited,
      }),
    ).toEqual([{ number: 4, from: 'A', to: 'V' }]);
    // The same protein written on the other strand has the same changed residue.
    const [revDoc, revFeature] = feature('reverse', reverseComplement(edited));
    const revProtein = proteinOf(translateCds(revDoc, revFeature));
    expect(revProtein).toBe(protein);
    expect(structureTarget(revDoc, null, 'c')?.protein).toBe(protein);
  });
});

describe('residues of a selection', () => {
  //                  0         1         2
  //                  012345678901234567890123456789
  const forward = 'ATGAAAGGGTGACCCAAATTTCCCGGGTTT';
  const doc = SeqDocument.create({ sequence: forward, topology: 'linear' });
  const feature = (segments: Feature['segments']): Feature =>
    createFeature({ id: 'c', type: 'CDS', name: 'orf', segments });

  it('numbers the codons a selection touches, and not the stop', () => {
    const t = translateCds(doc, feature([rangeSegment(0, 12)]));
    expect(proteinOf(t)).toBe('MKG');
    expect(residuesInSelection(t, { start: 4, end: 7 }, doc.length)).toEqual([2, 3]);
    expect(residuesInSelection(t, { start: 9, end: 12 }, doc.length)).toEqual([]);
    expect(residuesInSelection(t, { start: 20, end: 25 }, doc.length)).toEqual([]);
  });
  it('follows a reverse-strand CDS', () => {
    const reverse = SeqDocument.create({
      sequence: reverseComplement(forward),
      topology: 'linear',
    });
    const f = createFeature({
      id: 'c',
      type: 'CDS',
      name: 'orf',
      strand: 'reverse',
      segments: [rangeSegment(18, 30)],
    });
    const t = translateCds(reverse, f);
    expect(proteinOf(t)).toBe('MKG');
    // The first codon (M) sits at the far end of the forward strand.
    expect(residuesInSelection(t, { start: 27, end: 30 }, reverse.length)).toEqual([1]);
    expect(residuesInSelection(t, { start: 18, end: 21 }, reverse.length)).toEqual([]);
  });
  it('follows a multi-segment CDS across the gap', () => {
    // ATG AAA | (gap CCC) | GGG TGA
    const joined = SeqDocument.create({ sequence: 'ATGAAACCCGGGTGA', topology: 'linear' });
    const f = feature([rangeSegment(0, 6), rangeSegment(9, 15)]);
    const t = translateCds(joined, f);
    expect(proteinOf(t)).toBe('MKG');
    expect(residuesInSelection(t, { start: 6, end: 9 }, joined.length)).toEqual([]);
    expect(residuesInSelection(t, { start: 3, end: 11 }, joined.length)).toEqual([2, 3]);
  });
  it('follows a CDS across the origin of a circular sequence', () => {
    const wrap = SeqDocument.create({ sequence: 'AAAGGGTGAATG', topology: 'circular' });
    const f = feature([rangeSegment(9, 12), rangeSegment(0, 9)]);
    const t = translateCds(wrap, f);
    expect(proteinOf(t)).toBe('MKG');
    expect(residuesInSelection(t, { start: 10, end: 14 }, wrap.length)).toEqual([1, 2]);
  });
  it('gives the bases of a residue, the inverse of the selection mapping', () => {
    const t = translateCds(doc, feature([rangeSegment(0, 12)]));
    expect(codonRange(t, 1, doc.length)).toEqual({ start: 0, end: 3 });
    expect(codonRange(t, 3, doc.length)).toEqual({ start: 6, end: 9 });
    // The stop is not a residue, and neither is 0 or past the end.
    expect(codonRange(t, 4, doc.length)).toBeNull();
    expect(codonRange(t, 0, doc.length)).toBeNull();
    const reverse = SeqDocument.create({
      sequence: reverseComplement(forward),
      topology: 'linear',
    });
    const r = translateCds(
      reverse,
      createFeature({
        id: 'c',
        type: 'CDS',
        name: 'orf',
        strand: 'reverse',
        segments: [rangeSegment(18, 30)],
      }),
    );
    expect(codonRange(r, 1, reverse.length)).toEqual({ start: 27, end: 30 });
    expect(codonRange(r, 3, reverse.length)).toEqual({ start: 21, end: 24 });
  });
  it('gives a codon that straddles the origin as a wrapping range', () => {
    const wrap = SeqDocument.create({ sequence: 'GAAAAAAAAAAT', topology: 'circular' });
    const t = translateCds(wrap, feature([rangeSegment(10, 12), rangeSegment(0, 10)]));
    expect(proteinOf(t).startsWith('MK')).toBe(true);
    expect(codonRange(t, 1, wrap.length)).toEqual({ start: 10, end: 13 });
    expect(codonRange(t, 2, wrap.length)).toEqual({ start: 1, end: 4 });
  });
  it('gives no range for a codon a join splits', () => {
    // AT | (gap CCC) | G AAA GGG: the first codon is A T G across the gap.
    const joined = SeqDocument.create({ sequence: 'ATCCCGAAAGGGTGA', topology: 'linear' });
    const t = translateCds(joined, feature([rangeSegment(0, 2), rangeSegment(5, 15)]));
    expect(proteinOf(t).startsWith('MKG')).toBe(true);
    expect(codonRange(t, 1, joined.length)).toBeNull();
    expect(codonRange(t, 2, joined.length)).toEqual({ start: 6, end: 9 });
  });
  it('numbers the residues of a protein document selection', () => {
    expect(residuesInProteinSelection({ start: 2, end: 5 }, 10)).toEqual([3, 4, 5]);
    expect(residuesInProteinSelection({ start: 8, end: 20 }, 10)).toEqual([9, 10]);
    expect(residuesInProteinSelection({ start: 3, end: 3 }, 10)).toEqual([]);
  });
});

describe('structureTarget', () => {
  const cdsFeature = createFeature({
    id: 'c',
    type: 'CDS',
    name: 'hba',
    segments: [rangeSegment(0, 12)],
    qualifiers: [{ name: 'db_xref', value: 'UniProtKB/Swiss-Prot:P69905' }],
  });
  const dna = SeqDocument.create({
    name: 'p',
    sequence: 'ATGAAAGGGTGACCCAAATTT',
    topology: 'linear',
    features: [cdsFeature],
  });

  it('takes the selected CDS, its accession and the residues selected inside it', () => {
    const t = structureTarget(dna, { start: 3, end: 6 }, 'c');
    expect(t).toEqual({
      kind: 'cds',
      featureId: 'c',
      label: 'hba',
      protein: 'MKG',
      accession: 'P69905',
      residues: [2],
      hints: { proteinId: null, gene: null, organism: null },
      searchText: 'hba',
      product: null,
    });
  });
  it('carries protein_id, gene and the record’s organism as lookup hints', () => {
    const hinted = SeqDocument.create({
      name: 'd',
      sequence: 'ATGAAAGGGTGACCC',
      topology: 'linear',
      features: [
        createFeature({
          id: 's',
          type: 'source',
          name: 's',
          segments: [rangeSegment(0, 15)],
          qualifiers: [{ name: 'organism', value: 'Homo sapiens' }],
        }),
        createFeature({
          id: 'c',
          type: 'CDS',
          name: 'x',
          segments: [rangeSegment(0, 12)],
          qualifiers: [
            { name: 'protein_id', value: 'NP_000198.2' },
            { name: 'gene', value: 'INS' },
          ],
        }),
      ],
    });
    expect(structureTarget(hinted, null, 'c')?.searchText).toBe('INS');
    // 'synthetic construct' names no species: no organism hint from it.
    const synth = SeqDocument.create({
      name: 'd',
      sequence: 'ATGAAAGGGTGACCC',
      topology: 'linear',
      metadata: { organism: 'synthetic construct' },
      features: hinted.features.all(),
    });
    expect(structureTarget(synth, null, 'c')?.hints.organism).toBe('Homo sapiens');
    expect(structureTarget(hinted, null, 'c')?.hints).toEqual({
      proteinId: 'NP_000198.2',
      gene: 'INS',
      organism: 'Homo sapiens',
    });
  });
  it('marks nothing when the whole CDS is selected', () => {
    expect(structureTarget(dna, { start: 0, end: 12 }, 'c')?.residues).toEqual([]);
  });
  it('finds the CDS under a selection when no feature was picked', () => {
    expect(structureTarget(dna, { start: 7, end: 8 }, null)?.residues).toEqual([3]);
  });
  it('has no target for DNA outside any CDS, or with no selection', () => {
    expect(structureTarget(dna, { start: 15, end: 18 }, null)).toBeNull();
    expect(structureTarget(dna, null, null)).toBeNull();
  });
  it('takes a protein document whole, its accession from any feature, and its selection', () => {
    const prot = SeqDocument.create({
      name: 'HBA',
      sequence: 'MKGAV',
      alphabet: 'protein',
      topology: 'linear',
      features: [
        createFeature({
          id: 'p',
          type: 'Protein',
          name: 'HBA',
          segments: [rangeSegment(0, 5)],
          qualifiers: [{ name: 'db_xref', value: 'UniProtKB/TrEMBL:A0A024R4E5' }],
        }),
      ],
    });
    expect(structureTarget(prot, { start: 1, end: 3 }, null)).toEqual({
      kind: 'protein',
      featureId: null,
      label: 'HBA',
      protein: 'MKGAV',
      accession: 'A0A024R4E5',
      residues: [2, 3],
      hints: { proteinId: null, gene: null, organism: null },
      searchText: 'HBA',
      product: null,
    });
  });
});
