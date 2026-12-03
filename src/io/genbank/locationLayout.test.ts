import {
  extractRange,
  fragmentFromRange,
  fragmentToJSON,
  isUnplacedFeature,
  parseFragmentJSON,
} from '@/core';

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

const UNKNOWN_FEATURES = [
  '     misc_feature    1..?',
  '                     /note="unknown end"',
  '     misc_feature    ?..12',
  '     misc_feature    complement(20..?)',
  '     misc_feature    (25.30)',
  '     misc_feature    one-of(33,35,38)',
  '     misc_feature    join((41.43),50..?)',
  '     CDS             4..9',
  '                     /transl_except=(pos:?..6,aa:Sec)',
];

const UNKNOWN = [
  'LOCUS       U                         60 bp    DNA     linear   SYN 01-JAN-2000',
  'FEATURES             Location/Qualifiers',
  ...UNKNOWN_FEATURES,
  'ORIGIN',
  '        1 acgtacgtac gtacgtacgt acgtacgtac gtacgtacgt acgtacgtac gtacgtacgt',
  '//',
  '',
].join('\n');

describe('unknown ends and whole uncertain positions kept as read (#475)', () => {
  it('reads every one, warns how it is drawn, and writes the record back', () => {
    const result = parseGenBank(UNKNOWN);
    expect(result.warnings.map((w) => w.message)).toEqual([
      'misc_feature at 1..?: location with an unknown end (?): only its known end is drawn, saved as read',
      expect.stringMatching(/^misc_feature at \?\.\.12: location with an unknown end/),
      expect.stringMatching(
        /^misc_feature at complement\(20\.\.\?\): location with an unknown end/,
      ),
      'misc_feature at (25.30): a single position somewhere in a range: drawn as the whole range, saved as read',
      expect.stringMatching(/^misc_feature at one-of\(33,35,38\): a single position/),
      expect.stringMatching(/^misc_feature at join.*unknown end/),
      expect.stringMatching(/^misc_feature at join.*a single position/),
    ]);
    // Nothing was skipped, so the save has nothing to say.
    expect(result.warnings.every((w) => w.inexact === undefined)).toBe(true);
    const doc = only(UNKNOWN);
    expect(doc.features.size).toBe(7);
    expect(
      doc.features
        .all()
        .map((f) => f.segments.map((s) => (s.kind === 'range' ? [s.start, s.end] : []))),
    ).toEqual([
      [[0, 1]],
      [[11, 12]],
      [[19, 20]],
      [[24, 30]],
      [[32, 38]],
      [
        [40, 43],
        [49, 50],
      ],
      [[3, 9]],
    ]);
    const written = writeGenBank(doc);
    expect(locations(written)).toEqual(locations(UNKNOWN_FEATURES.join('\n')));
    expect(written).toContain('/transl_except=(pos:?..6,aa:Sec)');
    expect(writeGenBank(only(written))).toBe(written);
  });

  it('moves them with an edit upstream, and leaves a located qualifier it cannot read alone', () => {
    const written = writeGenBank(only(UNKNOWN).insert(0, 'TT'));
    expect(locations(written)).toEqual([
      'misc_feature 3..?',
      'misc_feature ?..14',
      'misc_feature complement(22..?)',
      'misc_feature (27.32)',
      'misc_feature one-of(35,37,40)',
      'misc_feature join((43.45),52..?)',
      'CDS 6..11',
    ]);
    // Not a location the editor can move: kept as it was rather than rewritten as base 6.
    expect(written).toContain('/transl_except=(pos:?..6,aa:Sec)');
  });

  it('writes plainly what an edit changed, and drops what it deleted', () => {
    // A base inside (25.30): the window is not the one that was read.
    const inside = only(UNKNOWN).insert(27, 'A');
    expect(locations(writeGenBank(inside))).toContain('misc_feature 25..31');
    expect(locations(writeGenBank(inside))).toContain('misc_feature one-of(34,36,39)');
    // The one known base of 1..? goes, and the feature with it.
    const gone = only(UNKNOWN).delete({ start: 0, end: 1 });
    expect(gone.features.size).toBe(6);
    expect(locations(writeGenBank(gone))[0]).toBe('misc_feature ?..11');
    // The known base of 50..? goes from the join: one part left, written plainly.
    const cut = only(UNKNOWN).delete({ start: 49, end: 50 });
    expect(locations(writeGenBank(cut))).toContain('misc_feature 41..43');
  });

  it('turns them over with the sequence and back', () => {
    const doc = only(UNKNOWN).reverseComplement();
    expect(locations(writeGenBank(doc))).toEqual([
      'misc_feature complement(?..60)',
      'misc_feature complement(49..?)',
      'misc_feature ?..41',
      'misc_feature complement((31.36))',
      'misc_feature complement(one-of(23,26,28))',
      'misc_feature complement(join(?..11,(18.20)))',
      'CDS complement(52..57)',
    ]);
    expect(locations(writeGenBank(doc.reverseComplement()))).toEqual(
      locations(UNKNOWN_FEATURES.join('\n')),
    );
  });

  it('keeps them on a copy, a whole extract and in stored history, not on a piece', () => {
    const doc = only(UNKNOWN);
    const fragment = fragmentFromRange(doc, { start: 0, end: 60 });
    expect(parseFragmentJSON(fragmentToJSON(fragment))).toEqual(fragment);
    const whole = extractRange(doc, { start: 20, end: 40 });
    expect(locations(writeGenBank(whole))).toEqual([
      'misc_feature (5.10)',
      'misc_feature one-of(13,15,18)',
    ]);
    const piece = extractRange(doc, { start: 26, end: 40 });
    expect(locations(writeGenBank(piece))[0]).toBe('misc_feature <1..4');
  });
});

const NESTED_FEATURES = [
  '     misc_feature    order(join(1..3,7..9),20..22)',
  '     misc_feature    join(order(30..33,36..39),42..45)',
  '     misc_feature    complement(order(join(48..50,52..54),58..60))',
];

const NESTED = [
  'LOCUS       N                         60 bp    DNA     linear   SYN 01-JAN-2000',
  'FEATURES             Location/Qualifiers',
  ...NESTED_FEATURES,
  'ORIGIN',
  '        1 acgtacgtac gtacgtacgt acgtacgtac gtacgtacgt acgtacgtac gtacgtacgt',
  '//',
  '',
].join('\n');

describe('a join inside an order, and the reverse, kept as read (#478)', () => {
  it('reads the same features as before and writes the nesting back', () => {
    const result = parseGenBank(NESTED);
    expect(result.warnings.map((w) => w.message)).toEqual([
      'misc_feature at order(join(1..3,7..9),20..22): join(...) inside order(...): handled as one order(...), saved as read',
      'misc_feature at join(order(30..33,36..39),42..45): order(...) inside join(...): handled as one join(...), saved as read',
      expect.stringMatching(/^misc_feature at complement\(order.*saved as read$/),
    ]);
    const doc = only(NESTED);
    expect(doc.features.all().map((f) => [f.strand, f.joining, f.segments.length])).toEqual([
      ['forward', 'order', 3],
      ['forward', undefined, 3],
      ['reverse', 'order', 3],
    ]);
    const written = writeGenBank(doc);
    expect(locations(written)).toEqual(locations(NESTED_FEATURES.join('\n')));
    expect(writeGenBank(only(written))).toBe(written);
  });

  it('follows an edit upstream and is written flat once a part is deleted', () => {
    expect(locations(writeGenBank(only(NESTED).insert(0, 'TT')))).toEqual([
      'misc_feature order(join(3..5,9..11),22..24)',
      'misc_feature join(order(32..35,38..41),44..47)',
      'misc_feature complement(order(join(50..52,54..56),60..62))',
    ]);
    const cut = only(NESTED).delete({ start: 0, end: 3 });
    expect(locations(writeGenBank(cut))[0]).toBe('misc_feature order(4..6,17..19)');
  });

  it('turns over with the sequence, reads back as the turned feature, and turns back', () => {
    const turned = only(NESTED).reverseComplement();
    const written = writeGenBank(turned);
    expect(locations(written)).toEqual([
      'misc_feature complement(order(39..41,join(52..54,58..60)))',
      'misc_feature complement(join(16..19,order(22..25,28..31)))',
      'misc_feature order(1..3,join(7..9,11..13))',
    ]);
    const reread = only(written);
    expect(reread.features.all().map((f) => [f.strand, f.joining, f.segments])).toEqual(
      turned.features.all().map((f) => [f.strand, f.joining, f.segments]),
    );
    expect(writeGenBank(turned.reverseComplement())).toBe(writeGenBank(only(NESTED)));
  });
});

const UNPLACED_FEATURES = [
  '     source          1..60',
  '     gene            AF032048.1:67..345',
  '                     /gene="remoteGene"',
  '                     /pseudo',
  '     misc_feature    10..20',
  '     assembly_gap    gap(100)',
  '     misc_feature    complement(join(J00194.1:100..202,gap(5)))',
  '     misc_feature    30..40',
  '     CDS             order(AB1.1:3..9,AB2.1:1..5)',
  '                     /product="elsewhere"',
];

function recordOf(features: readonly string[]): string {
  return [
    'LOCUS       R                         60 bp    DNA     linear   SYN 01-JAN-2000',
    'FEATURES             Location/Qualifiers',
    ...features,
    'ORIGIN',
    '        1 acgtacgtac gtacgtacgt acgtacgtac gtacgtacgt acgtacgtac gtacgtacgt',
    '//',
    '',
  ].join('\n');
}

const UNPLACED = recordOf(UNPLACED_FEATURES);

/** Every line of the feature table of a written record. */
function table(text: string): string[] {
  const lines = text.split('\n');
  return lines.slice(
    lines.indexOf('FEATURES             Location/Qualifiers') + 1,
    lines.indexOf('ORIGIN'),
  );
}

describe('features with no part on this sequence kept as read (#478)', () => {
  it('keeps them beside the features, in file order, and writes the table back', () => {
    const result = parseGenBank(UNPLACED);
    expect(result.warnings.map((w) => [w.line, w.message])).toEqual([
      [
        4,
        'gene at AF032048.1:67..345: no part on this sequence (only remote or gap parts): not drawn or listed, saved as read',
      ],
      [8, expect.stringMatching(/^assembly_gap at gap\(100\): no part on this sequence/)],
      [9, expect.stringMatching(/^misc_feature at complement\(join.*saved as read$/)],
      [11, expect.stringMatching(/^CDS at order.*saved as read$/)],
    ]);
    // Kept, so the save has nothing to say about them.
    expect(result.warnings.every((w) => w.inexact === undefined)).toBe(true);
    const doc = only(UNPLACED);
    // The map and the feature list have the three features that are on the sequence.
    expect(doc.features.all().map((f) => f.type)).toEqual([
      'source',
      'misc_feature',
      'misc_feature',
    ]);
    const unplaced = doc.metadata.unplaced ?? [];
    expect(unplaced.map((u) => [u.type, u.before])).toEqual([
      ['gene', 1],
      ['assembly_gap', 2],
      ['misc_feature', 2],
      ['CDS', 3],
    ]);
    expect(unplaced[0]?.qualifiers).toEqual([
      { name: 'gene', value: 'remoteGene' },
      { name: 'pseudo', value: null },
    ]);
    expect(unplaced.every(isUnplacedFeature)).toBe(true);
    const written = writeGenBank(doc);
    expect(table(written)).toEqual(UNPLACED_FEATURES);
    expect(writeGenBank(only(written))).toBe(written);
  });

  it('has no unplaced list for a record without them', () => {
    expect(only(NESTED).metadata.unplaced).toBeUndefined();
  });

  it('is not moved by edits, nor turned over with the sequence', () => {
    const doc = only(UNPLACED);
    const edited = doc.insert(0, 'TT').delete({ start: 30, end: 35 });
    expect(edited.metadata.unplaced).toBe(doc.metadata.unplaced);
    expect(locations(writeGenBank(edited))).toEqual([
      'source 3..57',
      'gene AF032048.1:67..345',
      'misc_feature 12..22',
      'assembly_gap gap(100)',
      'misc_feature complement(join(J00194.1:100..202,gap(5)))',
      'misc_feature 31..37',
      'CDS order(AB1.1:3..9,AB2.1:1..5)',
    ]);
    // The other record did not turn over.
    const turned = doc.reverseComplement();
    expect(locations(writeGenBank(turned))).toEqual([
      'source complement(1..60)',
      'gene AF032048.1:67..345',
      'misc_feature complement(41..51)',
      'assembly_gap gap(100)',
      'misc_feature complement(join(J00194.1:100..202,gap(5)))',
      'misc_feature complement(21..31)',
      'CDS order(AB1.1:3..9,AB2.1:1..5)',
    ]);
    expect(doc.setTopology('circular').setOrigin(10).metadata.unplaced).toBe(doc.metadata.unplaced);
  });

  it('stays in the table when the features around it are removed', () => {
    const doc = only(UNPLACED);
    const ids = doc.features.all().map((f) => f.id);
    expect(locations(writeGenBank(doc.removeFeatures(ids.slice(1))))).toEqual([
      'source 1..60',
      'gene AF032048.1:67..345',
      'assembly_gap gap(100)',
      'misc_feature complement(join(J00194.1:100..202,gap(5)))',
      'CDS order(AB1.1:3..9,AB2.1:1..5)',
    ]);
    expect(locations(writeGenBank(doc.removeFeatures(ids)))).toHaveLength(4);
  });

  it('belongs to the record, not to a stretch of it or a copy of its bases', () => {
    const doc = only(UNPLACED);
    const piece = extractRange(doc, { start: 0, end: 60 });
    expect(piece.metadata.unplaced).toBeUndefined();
    expect(locations(writeGenBank(piece))).toEqual([
      'source 1..60',
      'misc_feature 10..20',
      'misc_feature 30..40',
    ]);
    // A copy carries features of the bases copied, and these have none.
    const copied = fragmentFromRange(doc, { start: 0, end: 60 }).features.map((f) => f.type);
    expect(copied).toEqual(['misc_feature', 'misc_feature']);
  });

  it('lists the first five and counts the rest', () => {
    const many = Array.from({ length: 8 }, (_, i) => `     gene            AF032048.1:${i + 1}..9`);
    const result = parseGenBank(recordOf(['     source          1..60', ...many]));
    expect(result.documents[0]?.metadata.unplaced).toHaveLength(8);
    expect(result.warnings.map((w) => w.line)).toEqual([4, 5, 6, 7, 8, 9]);
    const messages = result.warnings.map((w) => w.message);
    for (const i of [1, 2, 3, 4, 5]) {
      expect(messages[i - 1]).toBe(
        `gene at AF032048.1:${i}..9: no part on this sequence (only remote or gap parts): not drawn or listed, saved as read`,
      );
    }
    expect(messages[5]).toBe(
      '3 more features (8 in all): no part on this sequence (only remote or gap parts): not drawn or listed, saved as read',
    );
    const six = parseGenBank(recordOf(many.slice(0, 6)));
    expect(six.warnings[5]?.message).toMatch(/^1 more feature \(6 in all\)/);
    expect(table(writeGenBank(only(recordOf(many))))).toEqual(many);
  });

  it('refuses stored data that is not one', () => {
    const [good] = only(UNPLACED).metadata.unplaced ?? [];
    if (good === undefined) throw new Error('none kept');
    expect(isUnplacedFeature(JSON.parse(JSON.stringify(good)))).toBe(true);
    expect(isUnplacedFeature(null)).toBe(false);
    expect(isUnplacedFeature('gene')).toBe(false);
    expect(isUnplacedFeature({ ...good, type: 3 })).toBe(false);
    expect(isUnplacedFeature({ ...good, qualifiers: 'none' })).toBe(false);
    expect(isUnplacedFeature({ ...good, qualifiers: [null] })).toBe(false);
    expect(isUnplacedFeature({ ...good, qualifiers: [{ name: 'gene', value: 3 }] })).toBe(false);
    expect(isUnplacedFeature({ ...good, qualifiers: [{ name: 3, value: null }] })).toBe(false);
    expect(isUnplacedFeature({ ...good, before: -1 })).toBe(false);
    expect(isUnplacedFeature({ ...good, before: 1.5 })).toBe(false);
    expect(isUnplacedFeature({ ...good, before: '1' })).toBe(false);
    expect(isUnplacedFeature({ ...good, layout: { strand: 'forward' } })).toBe(false);
    // A layout with a piece on the sequence is a feature's, not one of these.
    const placed = only(DNA)
      .features.all()
      .find((f) => f.type === 'gene')?.layout;
    expect(placed).toBeDefined();
    expect(isUnplacedFeature({ ...good, layout: placed })).toBe(false);
  });
});
