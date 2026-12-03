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

const ORIGIN_FEATURES = [
  '     misc_feature    order(join(30..40,55..60),1..3)',
  '     misc_feature    join(>55..60,1..3)',
  '     misc_feature    complement(join(>55..60,1..3))',
  '     misc_feature    join(complement(order(1..3,55..60)),complement(30..40))',
  '     misc_feature    order(join(55..60,1..3),20..22)',
];

const ORIGIN_RECORD = recordOf(ORIGIN_FEATURES).replace(' linear ', ' circular ');

describe('a nesting whose pieces meet across the origin, kept as read (#492)', () => {
  it('writes every location back as read and warns that it is saved as read', () => {
    const result = parseGenBank(ORIGIN_RECORD);
    expect(result.warnings.every((w) => w.message.endsWith('saved as read'))).toBe(true);
    const doc = only(ORIGIN_RECORD);
    expect(doc.topology).toBe('circular');
    expect(doc.features.all().map((f) => f.segments.length)).toEqual([3, 2, 2, 3, 2]);
    const written = writeGenBank(doc);
    expect(locations(written)).toEqual(locations(ORIGIN_FEATURES.join('\n')));
    expect(writeGenBank(only(written))).toBe(written);
  });

  it('is unchanged on a linear record', () => {
    const linear = recordOf(ORIGIN_FEATURES);
    expect(locations(writeGenBank(only(linear)))).toEqual(locations(ORIGIN_FEATURES.join('\n')));
  });

  it('follows an insertion and a new origin, and turns over and back', () => {
    const doc = only(ORIGIN_RECORD);
    expect(locations(writeGenBank(doc.insert(0, 'TT')))[0]).toBe(
      'misc_feature order(join(32..42,57..62),3..5)',
    );
    const turned = doc.reverseComplement();
    const written = writeGenBank(turned);
    expect(locations(written)[0]).toBe('misc_feature complement(order(58..60,join(1..6,21..31)))');
    // Turned back, each is as read; a transcript-order spelling comes back
    // as the equivalent complement(join(...)), as it does on a linear record.
    const back = locations(writeGenBank(turned.reverseComplement()));
    expect(back.filter((_, i) => i !== 3)).toEqual(
      locations(ORIGIN_FEATURES.join('\n')).filter((_, i) => i !== 3),
    );
    expect(back[3]).toBe('misc_feature complement(join(30..40,order(1..3,55..60)))');
    const reread = only(written);
    // (Not the transcript-order one: its inner order is listed the other way
    // round once turned, on a linear record too.)
    const geometry = (d: typeof doc) =>
      d.features
        .all()
        .filter((_, i) => i !== 3)
        .map((f) => [f.strand, f.joining, f.segments]);
    expect(geometry(reread)).toEqual(geometry(turned));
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

function record(locus: string, features: readonly string[]): string {
  return [
    locus,
    'FEATURES             Location/Qualifiers',
    ...features,
    'ORIGIN',
    '        1 acgtacgtac gtacgtacgt acgtacgtac gtacgtacgt acgtacgtac gtacgtacgt',
    '//',
    '',
  ].join('\n');
}

// The forms of BioPerl's testfuzzy.genbank and NC_001284.gbk that are a "<"
// or ">" beside a plain end of a range.
const MARKER_FEATURES = [
  '     misc_feature    <5..12',
  '     misc_feature    5>..12',
  '     misc_feature    5..<12',
  '     misc_feature    5..12>',
  '     misc_feature    <5..12>',
  '     misc_feature    >20..25',
  '     misc_feature    30>',
  '     mRNA            complement(join(34..<40,45..50))',
  '     intron          complement(52..<58)',
  '     CDS             4..9',
  '                     /transl_except=(pos:4..6>,aa:Sec)',
];

const MARKERS = record(
  'LOCUS       M                         60 bp    DNA     linear   SYN 01-JAN-2000',
  MARKER_FEATURES,
);

describe('"<" and ">" in the old places kept as read (#476)', () => {
  it('reads every one, warns where an end lies inside the range, and writes the record back', () => {
    const result = parseGenBank(MARKERS);
    const inside = /: an end marked as lying inside the written range .* saved as read$/;
    expect(result.warnings.map((w) => w.message)).toEqual([
      expect.stringMatching(inside),
      expect.stringMatching(inside),
      expect.stringMatching(inside),
      expect.stringMatching(inside),
      expect.stringMatching(inside),
    ]);
    expect(result.warnings.map((w) => w.message.split(':')[0])).toEqual([
      'misc_feature at 5>..12',
      'misc_feature at 5..<12',
      'misc_feature at >20..25',
      'mRNA at complement(join(34..<40,45..50))',
      'intron at complement(52..<58)',
    ]);
    expect(result.warnings.every((w) => w.inexact === undefined)).toBe(true);
    const doc = only(MARKERS);
    expect(doc.features.size).toBe(10);
    expect(
      doc.features
        .all()
        .map((f) =>
          f.segments.map((s) =>
            s.kind === 'range'
              ? `${s.partialStart ? '<' : ''}${s.start}-${s.end}${s.partialEnd ? '>' : ''}`
              : '',
          ),
        ),
    ).toEqual([
      ['<4-12'],
      ['4-12'],
      ['4-12'],
      ['4-12>'],
      ['<4-12>'],
      ['19-25'],
      ['29-30>'],
      ['33-40', '44-50'],
      ['51-58'],
      ['3-9'],
    ]);
    const written = writeGenBank(doc);
    expect(locations(written)).toEqual(locations(MARKER_FEATURES.join('\n')));
    expect(writeGenBank(only(written))).toBe(written);
  });

  it('moves them with an edit upstream', () => {
    const written = writeGenBank(only(MARKERS).insert(0, 'TT'));
    expect(locations(written)).toEqual([
      'misc_feature <7..14',
      'misc_feature 7>..14',
      'misc_feature 7..<14',
      'misc_feature 7..14>',
      'misc_feature <7..14>',
      'misc_feature >22..27',
      'misc_feature 32>',
      'mRNA complement(join(36..<42,47..52))',
      'intron complement(54..<60)',
      'CDS 6..11',
    ]);
    // A located qualifier is moved as its bases and written the plain way.
    expect(written).toContain('/transl_except=(pos:6..>8,aa:Sec)');
  });

  it('writes plainly an end inside a range that an edit changed', () => {
    // A base put inside 20..25: ">20" no longer says where its start may lie.
    const inside = locations(writeGenBank(only(MARKERS).insert(22, 'A')));
    expect(inside).toContain('misc_feature 20..26');
    // A trailing partial mark is the segment's own: it stays.
    const grown = locations(writeGenBank(only(MARKERS).insert(8, 'A')));
    expect(grown).toContain('misc_feature 5..13>');
    expect(grown).toContain('misc_feature <5..13>');
    expect(grown).toContain('misc_feature 5..13');
    expect(grown).not.toContain('misc_feature 5..<13');
  });

  it('turns them over with the sequence and back', () => {
    const doc = only(MARKERS).reverseComplement();
    expect(locations(writeGenBank(doc))).toEqual([
      'misc_feature complement(49..>56)',
      'misc_feature complement(49..56<)',
      'misc_feature complement(>49..56)',
      'misc_feature complement(49<..56)',
      'misc_feature complement(49<..>56)',
      'misc_feature complement(36..<41)',
      'misc_feature complement(31<)',
      'mRNA join(11..16,>21..27)',
      'intron >3..9',
      'CDS complement(52..57)',
    ]);
    const turned = writeGenBank(doc);
    expect(writeGenBank(only(turned))).toBe(turned);
    expect(locations(writeGenBank(doc.reverseComplement()))).toEqual(
      locations(MARKER_FEATURES.join('\n')),
    );
  });

  it('follows the origin of a circle, and a copy onto another sequence', () => {
    const circular = only(MARKERS).setTopology('circular').setOrigin(8);
    const lines = locations(writeGenBank(circular));
    expect(lines).toContain('misc_feature join(57>..60,1..4)');
    expect(lines).toContain('misc_feature join(57..60,1..<4)');
    expect(lines).toContain('misc_feature join(57..60,1..4>)');
    expect(locations(writeGenBank(circular.setOrigin(52)))).toEqual(
      locations(MARKER_FEATURES.join('\n')),
    );
    const whole = extractRange(only(MARKERS), { start: 18, end: 31 });
    expect(locations(writeGenBank(whole))).toEqual(['misc_feature >2..7', 'misc_feature 12..12>']);
    const piece = extractRange(only(MARKERS), { start: 21, end: 31 });
    expect(locations(writeGenBank(piece))[0]).toBe('misc_feature <1..4');
    const fragment = fragmentFromRange(only(MARKERS), { start: 0, end: 60 });
    expect(parseFragmentJSON(fragmentToJSON(fragment))).toEqual(fragment);
  });
});

// The shape of BioPerl's dmel_2Lchunk.gb (a chunk of a chromosome arm,
// numbered from the chunk's first base) and Biopython's negative_location.gb.
const CHUNK_FEATURES = [
  '     gene            complement(-4163..7373)',
  '                     /gene="l(2)gl"',
  '     mRNA            complement(-4163..45)',
  '     CDS             complement(join(-2781..-2655,-316..8,14..22,86..94))',
  '                     /gene="l(2)gl"',
  '     CDS             complement(-2..49)',
  '     misc_feature    30..40',
];

const CHUNK = record(
  'LOCUS       C                         60 bp    DNA     linear   SYN 01-JAN-2000',
  CHUNK_FEATURES,
);

const WRAPPED_FEATURES = [
  '     gene            complement(-4..7)',
  '     misc_feature    -9..-3',
  '     misc_feature    join(-2..3,20..25)',
  '     misc_feature    30..40',
];

const WRAPPED = record(
  'LOCUS       W                         60 bp    DNA     circular SYN 01-JAN-2000',
  WRAPPED_FEATURES,
);

describe('coordinates off a linear record kept as read (#477)', () => {
  it('reads the part on the record as a partial feature, warns, and writes the record back', () => {
    const result = parseGenBank(CHUNK);
    const off = /: coordinates before the first base or past the last one: .* saved as read$/;
    expect(result.warnings.map((w) => w.message)).toEqual([
      expect.stringMatching(off),
      expect.stringMatching(off),
      expect.stringMatching(off),
      expect.stringMatching(off),
    ]);
    expect(result.warnings.every((w) => w.inexact === undefined)).toBe(true);
    const doc = only(CHUNK);
    expect(
      doc.features
        .all()
        .map((f) =>
          f.segments.map((s) =>
            s.kind === 'range'
              ? `${s.partialStart ? '<' : ''}${s.start}-${s.end}${s.partialEnd ? '>' : ''}`
              : '',
          ),
        ),
    ).toEqual([['<0-60>'], ['<0-45'], ['<0-8', '13-22'], ['<0-49'], ['29-40']]);
    expect(doc.features.all().map((f) => f.strand)).toEqual([
      'reverse',
      'reverse',
      'reverse',
      'reverse',
      'forward',
    ]);
    const written = writeGenBank(doc);
    expect(locations(written)).toEqual(locations(CHUNK_FEATURES.join('\n')));
    expect(writeGenBank(only(written))).toBe(written);
  });

  it('keeps what is off the record through an edit inside it, and never a stale number', () => {
    // Two bases put in at 10: inside the gene and both mRNA and CDS ranges
    // that reach the start; before the second on-record exon.
    const inside = locations(writeGenBank(only(CHUNK).insert(10, 'TT')));
    expect(inside).toEqual([
      'gene complement(-4163..7375)',
      'mRNA complement(-4163..47)',
      'CDS complement(join(-2781..-2655,-316..8,16..24,88..96))',
      'CDS complement(-2..51)',
      'misc_feature 32..42',
    ]);
    // Bases put before everything: no feature runs off the start any more.
    // A position past the last base is written only beside a negative one,
    // which the first CDS still has in its exon before the record.
    const before = locations(writeGenBank(only(CHUNK).insert(0, 'TT')));
    expect(before).toEqual([
      'gene complement(<3..>62)',
      'mRNA complement(<3..47)',
      'CDS complement(join(-2781..-2655,<3..10,16..24,88..96))',
      'CDS complement(<3..51)',
      'misc_feature 32..42',
    ]);
    // Whatever is written reads back to the same features.
    for (const doc of [only(CHUNK).insert(10, 'TT'), only(CHUNK).insert(0, 'TT')]) {
      const text = writeGenBank(doc);
      expect(writeGenBank(only(text))).toBe(text);
    }
    // The first bases deleted: the feature still starts as far before the record.
    const cut = locations(writeGenBank(only(CHUNK).delete({ start: 0, end: 5 })));
    expect(cut[1]).toBe('mRNA complement(-4163..40)');
    // The on-record part of an exon deleted: the layout no longer fits.
    const gone = locations(writeGenBank(only(CHUNK).delete({ start: 13, end: 22 })));
    expect(gone[2]).toBe('CDS complement(<1..>8)');
  });

  it('turns over with the sequence, and writes the segments once it is closed or the feature leaves it', () => {
    // Turned over, what ran off the start runs off the end. A position past
    // the last base is read back only beside a negative one, so the two
    // features left without one are written from their segments.
    const turned = only(CHUNK).reverseComplement();
    expect(locations(writeGenBank(turned))).toEqual([
      'gene -7312..4224',
      'mRNA 16..>60',
      'CDS join(-33..-25,39..47,53..377,2716..2842)',
      'CDS 12..>60',
      'misc_feature complement(21..31)',
    ]);
    const text = writeGenBank(turned);
    expect(writeGenBank(only(text))).toBe(text);
    expect(locations(writeGenBank(turned.reverseComplement()))).toEqual(
      locations(CHUNK_FEATURES.join('\n')),
    );
    const closed = locations(writeGenBank(only(CHUNK).setTopology('circular')));
    expect(closed).toEqual([
      'gene complement(<1..>60)',
      'mRNA complement(<1..45)',
      'CDS complement(join(<1..8,14..22))',
      'CDS complement(<1..49)',
      'misc_feature 30..40',
    ]);
    // Opened again nothing was lost: the layout was only not used.
    expect(
      locations(writeGenBank(only(CHUNK).setTopology('circular').setTopology('linear'))),
    ).toEqual(locations(CHUNK_FEATURES.join('\n')));
    // A whole extract and a paste are other sequences: nothing is measured
    // from this record's ends there.
    const whole = extractRange(only(CHUNK), { start: 0, end: 50 });
    expect(locations(writeGenBank(whole))).toEqual([
      'gene complement(<1..>50)',
      'mRNA complement(<1..45)',
      'CDS complement(join(<1..8,14..22))',
      'CDS complement(<1..49)',
      'misc_feature 30..40',
    ]);
    const fragment = fragmentFromRange(only(CHUNK), { start: 0, end: 60 });
    expect(fragment.features.every((f) => f.layout === undefined)).toBe(true);
    const pasted = only(MARKERS).insertFragment({ start: 0, end: 0 }, fragment);
    expect(locations(writeGenBank(pasted))).toEqual(
      expect.arrayContaining(['gene complement(<1..>60)', 'mRNA complement(<1..45)']),
    );
  });

  it('leaves a located qualifier with such a location as written', () => {
    const text = record(
      'LOCUS       Q                         60 bp    DNA     linear   SYN 01-JAN-2000',
      [
        '     CDS             complement(-2..49)',
        '                     /transl_except=(pos:-2..1,aa:Sec)',
      ],
    );
    const written = writeGenBank(only(text).insert(20, 'TT'));
    expect(written).toContain('/transl_except=(pos:-2..1,aa:Sec)');
  });

  it('still skips a location wholly off the record, by name', () => {
    const text = record(
      'LOCUS       S                         60 bp    DNA     linear   SYN 01-JAN-2000',
      ['     misc_feature    complement(join(-27..-26,-5..-1))', '     misc_feature    1..3'],
    );
    const result = parseGenBank(text);
    expect(result.documents[0]?.features.size).toBe(1);
    expect(result.documents[0]?.metadata.unplaced).toBeUndefined();
    expect(result.warnings.map((w) => w.message)).toEqual([
      expect.stringMatching(
        /^Skipped misc_feature feature: a negative coordinate is supported only/,
      ),
    ]);
  });
});

describe('negative coordinates on a circular record kept as read (#477)', () => {
  it('reads them back across the origin, warns, and writes the record back', () => {
    const result = parseGenBank(WRAPPED);
    const back = /: zero or negative coordinates counted back across the origin .* saved as read$/;
    expect(result.warnings.map((w) => w.message)).toEqual([
      expect.stringMatching(back),
      expect.stringMatching(back),
      expect.stringMatching(back),
    ]);
    const doc = only(WRAPPED);
    expect(
      doc.features
        .all()
        .map((f) => f.segments.map((s) => (s.kind === 'range' ? [s.start, s.end] : []))),
    ).toEqual([
      [[55, 67]],
      [[50, 57]],
      [
        [57, 63],
        [19, 25],
      ],
      [[29, 40]],
    ]);
    const written = writeGenBank(doc);
    expect(locations(written)).toEqual(locations(WRAPPED_FEATURES.join('\n')));
    expect(writeGenBank(only(written))).toBe(written);
  });

  it('follows the origin, and is written plainly once the feature is clear of it', () => {
    const doc = only(WRAPPED);
    expect(locations(writeGenBank(doc.setOrigin(58)))).toEqual([
      'gene complement(-2..9)',
      'misc_feature 53..59',
      // A zero is read as a position only beside a negative one.
      'misc_feature join(60,1..5,22..27)',
      'misc_feature 32..42',
    ]);
    const clear = locations(writeGenBank(doc.setOrigin(45)));
    expect(clear).toEqual([
      'gene complement(11..22)',
      'misc_feature 6..12',
      'misc_feature join(13..18,35..40)',
      'misc_feature 45..55',
    ]);
    for (const moved of [doc.setOrigin(58), doc.setOrigin(45), doc.setOrigin(53)]) {
      const text = writeGenBank(moved);
      expect(writeGenBank(only(text))).toBe(text);
    }
    // Back where it was, it is spelled as it was read.
    expect(locations(writeGenBank(doc.setOrigin(45).setOrigin(15)))).toEqual(
      locations(WRAPPED_FEATURES.join('\n')),
    );
  });

  it('follows an insertion, turns over with the sequence, and opens into a line', () => {
    const doc = only(WRAPPED);
    // Upstream of everything but the wrapped parts.
    expect(locations(writeGenBank(doc.insert(10, 'TT')))).toEqual([
      'gene complement(-4..7)',
      'misc_feature -9..-3',
      'misc_feature join(-2..3,22..27)',
      'misc_feature 32..42',
    ]);
    // Inside the gene: not the range that was read.
    expect(locations(writeGenBank(doc.insert(2, 'TT')))[0]).toBe(
      'gene complement(join(58..62,1..9))',
    );
    const turned = doc.reverseComplement();
    expect(locations(writeGenBank(turned))).toEqual([
      'gene -6..5',
      'misc_feature complement(4..10)',
      'misc_feature complement(join(36..41,-2..3))',
      'misc_feature complement(21..31)',
    ]);
    const text = writeGenBank(turned);
    expect(writeGenBank(only(text))).toBe(text);
    expect(locations(writeGenBank(turned.reverseComplement()))[0]).toBe('gene complement(-4..7)');
    expect(locations(writeGenBank(doc.setTopology('linear')))).toEqual([
      'gene complement(join(56..60,1..7))',
      'misc_feature 51..57',
      'misc_feature join(58..60,1..3,20..25)',
      'misc_feature 30..40',
    ]);
  });
});
