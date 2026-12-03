import { extractRange, fragmentFromRange, fragmentToJSON, parseFragmentJSON } from '@/core';

import { parseGenBank } from './parseGenBank';
import { writeGenBank } from './writeGenBank';

/**
 * Locations only a layout spells (item 161, #466, #464) are read and written
 * back as they were. The records are written by hand from the INSDC syntax,
 * in the shape of a UniProt-derived GenPept record and a chloroplast genome.
 */

const PROTEIN_FEATURES = [
  '     Protein         1..60',
  '                     /product="test protein"',
  '     Bond            bond(24)',
  '                     /bond_type="xlink"',
  '     Bond            bond(16,46)',
  '                     /bond_type="disulfide"',
  '     Het             join(bond(8),bond(15),bond(18),bond(38))',
  '                     /heterogen="(FE, 1000 )"',
  '     Site            site(5)',
  '     Region          (10.12)..30',
  '                     /region_name="uncertain start"',
  '     Region          one-of(40,42)..50',
];

const PROTEIN = [
  'LOCUS       P1                        60 aa            linear   PRI 01-JAN-2000',
  'DEFINITION  Test protein.',
  'FEATURES             Location/Qualifiers',
  ...PROTEIN_FEATURES,
  'ORIGIN',
  '        1 meepqsdpsv epplsqetfs dlwkllpenn vlsplpsqam ddlmlspddi eqwftedpgp',
  '//',
  '',
].join('\n');

const DNA_FEATURES = [
  '     CDS             join(complement(5..10),20..30)',
  '                     /gene="rps12"',
  '                     /trans_splicing',
  '     gene            join(1..10,AF032048.1:67..345)',
  '                     /gene="remoteGene"',
  '     misc_feature    join(12..15,gap(10),40..45)',
  '     misc_feature    complement(join(30..40,J00194.1:100..202))',
  '     misc_feature    20..(25.28)',
];

const DNA = [
  'LOCUS       T                         60 bp    DNA     linear   SYN 01-JAN-2000',
  'FEATURES             Location/Qualifiers',
  ...DNA_FEATURES,
  'ORIGIN',
  '        1 acgtacgtac gtacgtacgt acgtacgtac gtacgtacgt acgtacgtac gtacgtacgt',
  '//',
  '',
].join('\n');

/** The feature key and location lines of a written record. */
function locations(text: string): string[] {
  return text
    .split('\n')
    .filter((l) => /^ {5}\S/.test(l))
    .map((l) => l.trim().replace(/\s+/, ' '));
}

function only(text: string): ReturnType<typeof parseGenBank>['documents'][number] {
  const doc = parseGenBank(text).documents[0];
  if (doc === undefined) throw new Error('no document');
  return doc;
}

describe('GenBank/GenPept locations kept as read (item 161)', () => {
  it('keeps every bond, site and uncertain end of a protein record', () => {
    const result = parseGenBank(PROTEIN);
    expect(result.warnings).toEqual([]);
    const doc = only(PROTEIN);
    expect(doc.features.size).toBe(7);
    const written = writeGenBank(doc);
    expect(locations(written)).toEqual(locations(PROTEIN_FEATURES.join('\n')));
  });

  it('keeps trans-spliced, remote, gap and uncertain locations of a DNA record', () => {
    const result = parseGenBank(DNA);
    expect(result.warnings.map((w) => w.message)).toEqual([
      expect.stringMatching(/^CDS at join\(complement.*saved as read/),
    ]);
    const doc = only(DNA);
    expect(doc.features.size).toBe(5);
    expect(locations(writeGenBank(doc))).toEqual(locations(DNA_FEATURES.join('\n')));
  });

  it('reads the written record back to the same text', () => {
    for (const text of [PROTEIN, DNA]) {
      const once = writeGenBank(only(text));
      expect(writeGenBank(only(once))).toBe(once);
    }
  });

  it('moves the location text with an edit upstream', () => {
    const doc = only(PROTEIN).insert(0, 'MK');
    expect(locations(writeGenBank(doc))).toEqual(
      expect.arrayContaining([
        'Bond bond(26)',
        'Bond bond(18,48)',
        'Het join(bond(10),bond(17),bond(20),bond(40))',
        'Site site(7)',
        'Region (12.14)..32',
        'Region one-of(42,44)..52',
      ]),
    );
  });

  it('falls back to the segments once an edit removes a bonded residue', () => {
    // Residue 24 goes: the single-residue bond goes with it; the Het keeps its
    // four residues, and the bond(16,46) its two, so they are still spelled.
    const doc = only(PROTEIN).delete({ start: 23, end: 24 });
    const lines = locations(writeGenBank(doc));
    expect(lines).not.toContain('Bond bond(24)');
    expect(lines).toContain('Bond bond(16,45)');
    // Residue 16 goes from the disulfide: one residue left, written plainly.
    const cut = only(PROTEIN).delete({ start: 15, end: 16 });
    expect(locations(writeGenBank(cut))).toContain('Bond 45');
  });

  it('drops a spelled end when an edit changes the uncertain range', () => {
    const doc = only(PROTEIN).delete({ start: 20, end: 22 });
    expect(locations(writeGenBank(doc))).toContain('Region 10..28');
  });

  it('turns the layouts over with the sequence', () => {
    const doc = only(DNA).reverseComplement();
    const lines = locations(writeGenBank(doc));
    expect(lines).toEqual(
      expect.arrayContaining([
        // Each part complemented where it stands: the same molecule.
        'CDS join(51..56,complement(31..41))',
        'gene join(complement(51..60),AF032048.1:67..345)',
        'misc_feature complement(join(16..21,gap(10),46..49))',
        'misc_feature complement(join(complement(21..31),J00194.1:100..202))',
        'misc_feature complement((33.36)..41)',
      ]),
    );
    expect(writeGenBank(doc.reverseComplement())).toBe(writeGenBank(only(DNA)));
  });

  it('leaves the layout behind on a piece cut from a feature', () => {
    // Bases 1..8 hold part of the remote gene's local part: the piece is not
    // the gene, so it does not claim the remote part.
    const piece = extractRange(only(DNA), { start: 0, end: 8 });
    const gene = piece.features.all().find((f) => f.type === 'gene');
    expect(gene?.layout).toBeUndefined();
    // The whole local part keeps it.
    const whole = extractRange(only(DNA), { start: 0, end: 10 });
    expect(locations(writeGenBank(whole))).toContain('gene join(1..10,AF032048.1:67..345)');
  });

  it('copies and pastes a feature with its layout', () => {
    const doc = only(DNA);
    const fragment = fragmentFromRange(doc, { start: 0, end: 60 });
    const back = parseFragmentJSON(fragmentToJSON(fragment));
    expect(back).toEqual(fragment);
    expect(fragment.features.filter((f) => f.layout !== undefined)).toHaveLength(5);
    const json = JSON.parse(fragmentToJSON(fragment)) as { features: { layout?: unknown }[] };
    const laid = json.features.find((f) => f.layout !== undefined);
    if (laid === undefined) throw new Error('no layout copied');
    laid.layout = { strand: 'sideways' };
    expect(parseFragmentJSON(JSON.stringify(json))).toBeNull();
  });
});
