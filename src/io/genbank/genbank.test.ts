import {
  SeqDocument as Doc,
  type SeqDocument,
  createFeature,
  createReference,
  documentChecksum,
  formatLocation,
  rangeSegment,
} from '@/core';
import { listFixtures, listLocalFixtures, readFixture } from '@/test/fixtures';

import { type ParseResult, FormatError } from '../types';
import { parseGenBank } from './parseGenBank';
import { writeGenBank } from './writeGenBank';

function only(result: ParseResult): SeqDocument {
  const doc = result.documents[0];
  if (doc === undefined) throw new Error('expected one document');
  return doc;
}

/** Everything that should survive a round-trip, minus random feature ids. */
function fingerprint(doc: SeqDocument) {
  return {
    name: doc.name,
    topology: doc.topology,
    sequence: doc.sequence.toString(),
    // A record without a division is written as SYN (see writeGenBank).
    metadata: { ...doc.metadata, division: doc.metadata.division || 'SYN' },
    ends: doc.ends,
    features: doc.features.all().map(({ id: _id, ...rest }) => rest),
  };
}

/** Feature locations of a GenBank text, with wrapped locations re-joined. */
function originalLocations(text: string): string[] {
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  const start = lines.findIndex((l) => l.startsWith('FEATURES'));
  const end = lines.findIndex((l) => l.startsWith('ORIGIN'));
  const out: string[] = [];
  let inLocation = false;
  for (const line of lines.slice(start + 1, end)) {
    const key = /^ {5}(\S+)\s+(\S.*)$/.exec(line);
    if (key !== null) {
      out.push((key[2] ?? '').trim());
      inLocation = true;
    } else if (line.trim().startsWith('/')) {
      inLocation = false;
    } else if (inLocation && out.length > 0) {
      out[out.length - 1] = (out[out.length - 1] ?? '') + line.trim();
    }
  }
  return out;
}

function expectRoundTrip(text: string, label: string): void {
  const first = parseGenBank(text);
  expect(first.documents.length, label).toBeGreaterThan(0);
  const written = first.documents.map(writeGenBank).join('');
  const second = parseGenBank(written);
  expect(second.documents.map(fingerprint), `${label}: semantic round-trip`).toEqual(
    first.documents.map(fingerprint),
  );
  const rewritten = second.documents.map(writeGenBank).join('');
  expect(rewritten, `${label}: writer is idempotent`).toBe(written);
  for (const line of written.split('\n')) {
    // A long LOCUS name may push that one line past 79 columns; NCBI allows it.
    if (line.length > 79 && !line.startsWith('LOCUS')) {
      // Only unbreakable words may overflow.
      expect(line.slice(21).includes(' '), `${label}: overlong line "${line}"`).toBe(false);
    }
  }
}

describe('GenBank fixtures from NCBI', () => {
  const fixtures = listFixtures();

  it('has the expected fixture set', () => {
    expect(fixtures).toEqual([
      'AF177870.gb',
      'AJ237582.gb',
      'J01749.gb',
      'L09137.gb',
      'NC_001136.10_57065-60605_minus.gb',
      'NC_001422.1.gb',
      'NM_000581.gb',
      'U49845.gb',
    ]);
  });

  for (const name of fixtures) {
    describe(name, () => {
      // Built in each test that needs it, not once while the file loads: work
      // done at load cannot be told apart per test by mutation testing (#77).
      const parsed = () => {
        const text = readFixture(name);
        const result = parseGenBank(text);
        const doc = result.documents[0];
        if (doc === undefined) throw new Error('no document');
        return { text, result, doc };
      };

      it('checks out against the reference SEGUID implementation', () => {
        const { doc } = parsed();
        // These are not our numbers: each was computed by the reference
        // JavaScript implementation (`seguid/seguid-javascript`) over the
        // same fixture, so they pin the whole path — parsing the ORIGIN
        // block, the topology off the LOCUS line, the strand and the
        // rotation — against somebody else's arithmetic on a real record,
        // where the published vectors are eight bases long.
        const expected: Readonly<Record<string, string>> = {
          'AF177870.gb': 'ldseguid=6W6l7BQluAQXJj6Svj_GGDX9aVQ',
          'AJ237582.gb': 'ldseguid=ZseyAgw6r3sfU0fqs2FIbjtghok',
          'J01749.gb': 'cdseguid=H-FY2ZzvKeazrRW2dNeSeMikjoc',
          'L09137.gb': 'cdseguid=mCC0B3UMZfgLyh3Pl574MVjm30U',
          'NC_001422.1.gb': 'cdseguid=QnQ29umcBWohNMhfcFbI9fv1zwA',
          // Added later and computed by a separate Python implementation of
          // the spec (hashlib), which reproduces the linear values above.
          'NM_000581.gb': 'ldseguid=kNDFGKxWhpOW_tBzh6GlnduF5UM',
          'U49845.gb': 'ldseguid=nNE7TwWKYuNXOHdAmChDxGK9QTg',
          // A stretch of a chromosome fetched by range (#299); computed by
          // the reference `seguid` Python package (pinned oracle venv).
          'NC_001136.10_57065-60605_minus.gb': 'ldseguid=46OfsKDmpkrQKofYM8K9OsBM2kU',
        };
        expect(documentChecksum(doc)?.text).toBe(expected[name]);
      });

      it('parses without warnings and with the LOCUS length', () => {
        const { text, result, doc } = parsed();
        expect(result.warnings).toEqual([]);
        expect(result.documents).toHaveLength(1);
        const locusLength = Number(/(\d+) bp/.exec(text)?.[1]);
        expect(doc.length).toBe(locusLength);
        expect(doc.features.size).toBeGreaterThan(0);
      });

      it('re-formats every feature location exactly as NCBI wrote it', () => {
        const { text, doc } = parsed();
        const originals = originalLocations(text);
        const ours = doc.features.all().map((f) => formatLocation(f, doc.length, doc.topology));
        expect(ours).toEqual(originals);
      });

      it('round-trips through the writer', () => {
        const { text } = parsed();
        expectRoundTrip(text, name);
      });
    });
  }

  it('reads pUC19 header fields', () => {
    const doc = parseGenBank(readFixture('L09137.gb')).documents[0];
    if (doc === undefined) throw new Error('no document');
    expect(doc.name).toBe('SYNPUC19CV');
    expect(doc.topology).toBe('circular');
    expect(doc.length).toBe(2686);
    expect(doc.metadata).toMatchObject({
      description: 'Cloning vector pUC19c, complete sequence.',
      accession: 'L09137 X02514',
      version: 'L09137.2',
      keywords: '',
      source: 'Cloning vector pUC19c',
      organism: 'Cloning vector pUC19c',
      taxonomy: 'other sequences; artificial sequences; vectors.',
      moleculeType: 'DNA',
      division: 'SYN',
      date: '22-MAY-2002',
    });
    expect(doc.metadata.references).toHaveLength(5);
    expect(doc.metadata.references[0]).toMatchObject({
      number: 1,
      location: '(bases 1 to 2686)',
      authors: 'Yanisch-Perron,C., Vieira,J. and Messing,J.',
    });
    expect(doc.metadata.comments[0]).toMatch(/^On Apr 11, 2002/);
  });

  it('merges phiX174 origin-spanning joins into single wrapped segments', () => {
    const doc = parseGenBank(readFixture('NC_001422.1.gb')).documents[0];
    if (doc === undefined) throw new Error('no document');
    expect(doc.topology).toBe('circular');
    const spanning = doc.features
      .all()
      .filter((f) => f.segments.some((s) => s.kind === 'range' && s.end > doc.length));
    expect(spanning.length).toBe(6);
    const geneA = spanning.find(
      (f) => f.type === 'gene' && f.segments[0]?.kind === 'range' && f.segments[0].start === 3980,
    );
    expect(geneA?.segments).toEqual([expect.objectContaining({ start: 3980, end: 5386 + 136 })]);
    expect(doc.featureSequence(geneA?.id ?? '')).toHaveLength(5386 - 3980 + 136);
  });

  it('keeps multi-exon and partial locations (AJ237582)', () => {
    const doc = parseGenBank(readFixture('AJ237582.gb')).documents[0];
    if (doc === undefined) throw new Error('no document');
    const mrna = doc.features.all().find((f) => f.type === 'mRNA');
    expect(mrna?.segments).toEqual([
      expect.objectContaining({ start: 0, end: 48, partialStart: true, partialEnd: false }),
      expect.objectContaining({ start: 142, end: 206, partialStart: false, partialEnd: true }),
    ]);
    const cds = doc.features.all().find((f) => f.type === 'CDS');
    expect(cds?.qualifiers.find((q) => q.name === 'translation')?.value).toMatch(/^[A-Z]+$/);
    expect(cds?.qualifiers.find((q) => q.name === 'codon_start')?.value).toBe('2');
  });

  it('reads reverse-strand features (U49845)', () => {
    const doc = parseGenBank(readFixture('U49845.gb')).documents[0];
    if (doc === undefined) throw new Error('no document');
    const rev = doc.features.all().filter((f) => f.strand === 'reverse');
    expect(rev.length).toBeGreaterThan(0);
    const first = doc.features.all().find((f) => f.type === 'CDS');
    expect(first?.segments[0]).toMatchObject({ start: 0, end: 206, partialStart: true });
    expect(first?.name).toBe('TCP1-beta');
  });
});

const localFixtures = listLocalFixtures();

// Skipped where the private fixtures are absent (CI); Vitest fails a suite with no tests.
describe.skipIf(localFixtures.length === 0)(
  'local GenBank fixtures (fixtures/local, not committed)',
  () => {
    const local = localFixtures;
    it.each(local.map((f) => [f.name, f.text] as const))(
      '%s parses and round-trips',
      (name, text) => {
        const result = parseGenBank(text);
        expect(result.documents).toHaveLength(1);
        const doc = result.documents[0];
        if (doc === undefined) throw new Error('no document');
        expect(doc.length).toBeGreaterThan(0);
        expect(doc.features.size).toBeGreaterThan(0);
        for (const f of doc.features) expect(f.name).not.toBe('');
        expectRoundTrip(text, name);
      },
    );
  },
);

describe('GenBank parser edge cases', () => {
  const seq = 'ACGTACGTACGTACGTACGT'; // 20 bp
  const originLines = `ORIGIN\n        1 ${seq.slice(0, 10)} ${seq.slice(10)}\n//\n`;
  const record = (locus: string, features: string, extraHeader = ''): string =>
    `${locus}\n${extraHeader}FEATURES             Location/Qualifiers\n${features}${originLines}`;

  it('handles SnapGene, ApE and spaced LOCUS lines', () => {
    const snap = parseGenBank(
      record('LOCUS       Exported                  20 bp DNA     circular SYN 01-JAN-2020', ''),
    ).documents[0];
    expect(snap).toMatchObject({ name: 'Exported', topology: 'circular' });
    expect(snap?.metadata).toMatchObject({
      moleculeType: 'DNA',
      division: 'SYN',
      date: '01-JAN-2020',
    });

    const ape = parseGenBank(
      record('LOCUS       pMy(1)                  20 bp ds-DNA     linear       25-FEB-2026', ''),
    ).documents[0];
    expect(ape).toMatchObject({ name: 'pMy(1)', topology: 'linear' });
    expect(ape?.metadata).toMatchObject({
      moleculeType: 'ds-DNA',
      division: '',
      date: '25-FEB-2026',
    });

    const spaced = parseGenBank(record('LOCUS       my plasmid 20 bp DNA circular', ''))
      .documents[0];
    expect(spaced?.name).toBe('my plasmid');

    const bare = parseGenBank(record('LOCUS       NAME', '')).documents[0];
    expect(bare).toMatchObject({ name: 'NAME', topology: 'linear', length: 20 });
  });

  it('writes a line break in a qualifier as a space, so the table stays whole (#95)', () => {
    // SnapGene's notes carry line breaks; written as they were, the text after
    // one started a line of its own and every feature after it was lost.
    const doc = Doc.create({
      name: 'breaks',
      sequence: 'ACGTACGTACGT',
      features: [
        createFeature({
          type: 'misc_feature',
          segments: [rangeSegment(0, 4)],
          qualifiers: [
            { name: 'note', value: 'G -> S (in Ref. 6; AA\nsequence).\r\n/evidence=x.' },
          ],
        }),
        createFeature({ type: 'misc_feature', name: 'after', segments: [rangeSegment(5, 8)] }),
      ],
    });
    const written = writeGenBank(doc);
    expect(written).not.toMatch(/^\/evidence/m);
    const back = only(parseGenBank(written));
    expect(back.features.size).toBe(2);
    expect(back.features.all()[0]?.qualifiers).toContainEqual({
      name: 'note',
      value: 'G -> S (in Ref. 6; AA sequence). /evidence=x.',
    });
  });

  it('closes a value with an unescaped quote instead of swallowing what follows (#139)', () => {
    // Biopython's Tests/GenBank/qualifier_escaping_read.gb: the odd quote kept
    // the /note open and every later feature went into it. Expected values
    // are Biopython 1.85's (.venv-oracle) for the same lines.
    const text = record(
      'LOCUS       X 20 bp DNA linear',
      [
        '     Protein         1..9',
        '                     /product="interferon beta, fibroblast"',
        '                     /note="One missing ""quotation mark" here"',
        '     sig_peptide     1..5',
        '                     /note="End not properly "escaped""',
        '     misc_feature    1..9',
        '                     /note="Again one ""missing" here"',
        '                     /gene="lacZ"',
        '     misc_feature    2..5',
        '                     /note="say ""hi""',
        '                     /path/to"',
        '                     /label=second',
        '     mobile_element  3..4',
        '                     /note="open "x',
        '     misc_feature    4..6',
        '                     /label=after',
        '',
      ].join('\n'),
    );
    const result = parseGenBank(text);
    const features = only(result).features.all();
    expect(features.map((f) => f.type)).toEqual([
      'Protein',
      'sig_peptide',
      'misc_feature',
      'misc_feature',
      'mobile_element',
      'misc_feature',
    ]);
    const quals = features.map((f) => f.qualifiers);
    expect(quals[0]).toContainEqual({ name: 'note', value: 'One missing "quotation mark" here' });
    expect(quals[1]).toEqual([{ name: 'note', value: 'End not properly "escaped"' }]);
    // A qualifier after a line that ends as a closed value does is a qualifier.
    expect(quals[2]).toEqual([
      { name: 'note', value: 'Again one "missing" here' },
      { name: 'gene', value: 'lacZ' },
    ]);
    // An escaped quote that wrapped (an even run) keeps the value open, where
    // Biopython closes it and reads /path/to" as a qualifier.
    expect(quals[3]).toEqual([
      { name: 'note', value: 'say "hi" /path/to' },
      { name: 'label', value: 'second' },
    ]);
    // Biopython refuses this record; the next feature still closes the value.
    expect(quals[4]).toEqual([{ name: 'note', value: 'open "x' }]);
    expect(features[5]?.name).toBe('after');
    expect(result.warnings.map((w) => w.message)).toEqual([
      'Quoted value for /note has an unescaped quote; closed it at the next feature (sig_peptide)',
      'Quoted value for /note has an unescaped quote; closed it at the next qualifier (/gene)',
      'Quoted value for /note has an unescaped quote; closed it at the next feature (misc_feature)',
    ]);
  });

  it('keeps a continuation line in an open quote that is not laid out as a feature key', () => {
    const text = record(
      'LOCUS       X 20 bp DNA linear',
      [
        '     misc_feature    1..9',
        '                     /note="one ""two',
        '     three four"',
        '     misc_feature    4..6',
        // An even count that does not end in a quote is still open.
        '                     /note="a "b',
        '                     c d"',
        '                     /label=x',
        '',
      ].join('\n'),
    );
    const result = parseGenBank(text);
    const features = only(result).features.all();
    expect(features).toHaveLength(2);
    expect(features[0]?.qualifiers).toEqual([{ name: 'note', value: 'one "two three four' }]);
    // Biopython 1.85 reads the same: a "b c d, then /label.
    expect(features[1]?.qualifiers).toEqual([
      { name: 'note', value: 'a "b c d' },
      { name: 'label', value: 'x' },
    ]);
    expect(result.warnings.map((w) => w.message)).toEqual([
      'Quoted value for /note has an unescaped quote; closed it at the next qualifier (/label)',
    ]);
  });

  it('parses qualifier values: escaped quotes, wrapping, translation, flags, numbers', () => {
    const text = record(
      'LOCUS       X 20 bp DNA linear',
      [
        '     CDS             1..9',
        '                     /gene="lacZ"',
        '                     /note="say ""hi"" and',
        '                     keep going /not-a-qualifier',
        '                     end"',
        '                     /translation="MKV',
        '                     LLA"',
        '                     /pseudo',
        '                     /codon_start=1',
        '                     /citation=[1]',
        '                     /product="beta-galactosidase"',
        '',
      ].join('\n'),
    );
    const result = parseGenBank(text);
    expect(result.warnings).toEqual([]);
    const f = result.documents[0]?.features.all()[0];
    // A CDS is named by its /product, not the /gene it belongs to.
    expect(f?.name).toBe('beta-galactosidase');
    expect(f?.qualifiers).toEqual([
      { name: 'gene', value: 'lacZ' },
      { name: 'note', value: 'say "hi" and keep going /not-a-qualifier end' },
      { name: 'translation', value: 'MKVLLA' },
      { name: 'pseudo', value: null },
      { name: 'codon_start', value: '1' },
      { name: 'citation', value: '[1]' },
      { name: 'product', value: 'beta-galactosidase' },
    ]);
    const written = writeGenBank(only(result));
    expect(written).toContain('/note="say ""hi"" and keep going /not-a-qualifier end"');
    expect(written).toContain('/pseudo\n');
    expect(written).toContain('/codon_start=1\n');
    expect(written).toContain('/citation=[1]\n');
    expect(written).not.toContain('/label=');
  });

  it('takes /gene as a name only on a gene and its products', () => {
    const text = record(
      'LOCUS       X 20 bp DNA linear',
      [
        '     gene            1..9',
        '                     /gene="tet"',
        '     CDS             1..9',
        '                     /gene="tet"',
        '                     /product="tetracycline resistance protein"',
        '     mRNA            1..9',
        '                     /gene="tet"',
        '     misc_binding    11..14',
        '                     /gene="tet"',
        '     misc_feature    16..17',
        '                     /gene="tet"',
        '                     /label="a name of its own"',
        '     CDS             18..20',
        '                     /locus_tag="b0001"',
        '',
      ].join('\n'),
    );
    const doc = only(parseGenBank(text));
    expect(doc.features.all().map((f) => f.name)).toEqual([
      'tet',
      'tetracycline resistance protein',
      'tet',
      '',
      'a name of its own',
      'b0001',
    ]);
    // The names survive a round trip, and nothing gains a /label it did not
    // have: every one of them is derived from a qualifier already there.
    const written = writeGenBank(doc);
    expect(written.match(/\/label=/g)).toHaveLength(1);
    expect(
      only(parseGenBank(written))
        .features.all()
        .map((f) => f.name),
    ).toEqual(doc.features.all().map((f) => f.name));
  });

  it('writes a /label when the name is not what reading back would derive', () => {
    const text = record(
      'LOCUS       X 20 bp DNA linear',
      ['     CDS             1..9', '                     /product="P"', ''].join('\n'),
    );
    const doc = only(parseGenBank(text));
    const id = doc.features.all()[0]?.id ?? '';
    expect(doc.features.all()[0]?.name).toBe('P');
    // Renaming it away from /product has to be written down, or the name is
    // lost to the next read.
    const renamed = doc.updateFeature(id, { name: 'My CDS' });
    const written = writeGenBank(renamed);
    expect(written).toContain('/label="My CDS"');
    expect(only(parseGenBank(written)).features.all()[0]?.name).toBe('My CDS');
  });

  it('derives names by priority and writes /label only when needed', () => {
    const text = record(
      'LOCUS       X 20 bp DNA linear',
      [
        '     gene            1..3',
        '                     /product="P"',
        '                     /gene="G"',
        '                     /label="L"',
        '     misc_feature    5..7',
        '                     /note="nothing to name it by"',
        '',
      ].join('\n'),
    );
    const doc = only(parseGenBank(text));
    expect(doc.features.all().map((f) => f.name)).toEqual(['L', '']);
    const renamed = doc.updateFeature(doc.features.all()[1]?.id ?? '', { name: 'My site' });
    const written = writeGenBank(renamed);
    expect(written.match(/\/label=/g)).toHaveLength(2);
    expect(written).toContain('     misc_feature    5..7\n                     /label="My site"\n');
  });

  it('reports unparseable locations as warnings and keeps the rest', () => {
    const text = record(
      'LOCUS       X 20 bp DNA linear',
      [
        '     misc_feature    15..5',
        '     misc_feature    J00194.1:1..3',
        '     misc_feature    0..3',
        '     misc_feature    1..3',
        '',
      ].join('\n'),
    );
    const result = parseGenBank(text);
    expect(result.documents[0]?.features.size).toBe(1);
    expect(result.warnings.map((w) => w.message)).toEqual([
      expect.stringMatching(/spans the origin of a linear/),
      expect.stringMatching(/remote/),
      expect.stringMatching(/outside the sequence/),
    ]);
    expect(result.warnings[0]?.line).toBe(3);
  });

  it('names the unsupported syntax of a skipped feature, line numbered', () => {
    const text = record(
      'LOCUS       X 20 bp DNA linear',
      [
        '     misc_feature    ?..?',
        '     misc_feature    complement(-9..-4)',
        '     misc_feature    1..3',
        '',
      ].join('\n'),
    );
    const result = parseGenBank(text);
    expect(result.documents[0]?.features.size).toBe(1);
    expect(result.warnings.map((w) => w.message)).toEqual([
      expect.stringMatching(/^Skipped misc_feature feature: an unknown position \(\?\)/),
      expect.stringMatching(
        /^Skipped misc_feature feature: a negative coordinate is supported only/,
      ),
    ]);
    expect(result.warnings.map((w) => w.line)).toEqual([3, 4]);
  });

  it('summarises many features skipped for the same syntax', () => {
    const skipped = Array.from(
      { length: 8 },
      (_, i) => `     misc_feature    -${i + 5}..-${i + 1}`,
    );
    const text = record(
      'LOCUS       X 20 bp DNA linear',
      [...skipped, '     misc_feature    1..3', ''].join('\n'),
    );
    const result = parseGenBank(text);
    expect(result.documents[0]?.features.size).toBe(1);
    const messages = result.warnings.map((w) => w.message);
    expect(messages).toHaveLength(6);
    expect(messages[5]).toMatch(/^3 more features skipped \(8 in all\): a negative coordinate/);
    expect(result.warnings[5]?.line).toBe(8);
  });

  it('wraps long locations and long notes, and re-reads them', () => {
    const parts = Array.from({ length: 12 }, (_, i) => `${i * 10 + 1}..${i * 10 + 5}`).join(',');
    const note = Array.from({ length: 30 }, (_, i) => `word${i}`).join(' ');
    const long = 'ACGTTGCA'.repeat(20); // 160 bp
    const text =
      `LOCUS       X 160 bp DNA linear 01-JAN-2020\nFEATURES             Location/Qualifiers\n` +
      `     misc_feature    join(${parts})\n                     /note="${note}"\nORIGIN\n        1 ${long}\n//\n`;
    const doc = only(parseGenBank(text));
    const written = writeGenBank(doc);
    const featureLines = written
      .split('\n')
      .filter((l) => l.startsWith('     misc_feature') || l.startsWith(' '.repeat(21)));
    expect(featureLines.length).toBeGreaterThan(3);
    for (const l of featureLines) expect(l.length).toBeLessThanOrEqual(79);
    const again = only(parseGenBank(written));
    expect(fingerprint(again)).toEqual(fingerprint(doc));
  });

  it('handles CRLF, multiple records, missing sections and length mismatch', () => {
    const two =
      `${record('LOCUS       A 20 bp DNA linear', '')}${record('LOCUS       B 20 bp DNA circular', '')}`.replace(
        /\n/g,
        '\r\n',
      );
    const result = parseGenBank(two);
    expect(result.documents.map((d) => d.name)).toEqual(['A', 'B']);
    expect(result.documents[1]?.topology).toBe('circular');

    const noFeatures = parseGenBank(`LOCUS       C 20 bp DNA linear\n${originLines}`);
    expect(noFeatures.documents[0]?.features.size).toBe(0);
    expect(noFeatures.documents[0]?.length).toBe(20);

    const mismatch = parseGenBank(record('LOCUS       D 99 bp DNA linear', ''));
    expect(mismatch.documents[0]?.length).toBe(20);
    expect(mismatch.warnings[0]?.message).toMatch(/LOCUS says 99 bp/);

    const noOrigin = parseGenBank(
      'LOCUS       E 0 bp DNA linear\nFEATURES             Location/Qualifiers\n//\n',
    );
    expect(noOrigin.documents[0]?.length).toBe(0);
  });

  it('strips gaps with a warning and rejects non-nucleotide sequences', () => {
    const gapped = parseGenBank('LOCUS       G 6 bp DNA linear\nORIGIN\n        1 ac-gt-a\n//\n');
    expect(gapped.documents[0]?.sequence.toString()).toBe('acgta');
    expect(gapped.warnings.map((w) => w.message)).toEqual([
      expect.stringMatching(/Gap characters/),
      expect.stringMatching(/LOCUS says 6 bp/),
    ]);
    expect(() =>
      parseGenBank('LOCUS       P 3 bp DNA linear\nORIGIN\n        1 MKV*\n//\n'),
    ).toThrow(FormatError);
    // A record counted in residues is a protein, and its letters are residues (#66).
    const protein = parseGenBank('LOCUS       P 3 aa PROTEIN linear\nORIGIN\n        1 MKV\n//\n');
    expect(protein.documents[0]?.alphabet).toBe('protein');
    expect(() => parseGenBank('LOCUS       P 3 aa linear\nORIGIN\n        1 MK1V#\n//\n')).toThrow(
      /amino-acid alphabet: "#"/,
    );
    expect(() => parseGenBank('just some text')).toThrow(/No LOCUS/);
  });

  it('preserves unknown header keywords and comments', () => {
    const text = record(
      'LOCUS       H 20 bp DNA circular SYN 01-JAN-2020',
      '',
      [
        'DEFINITION  A plasmid with a rather long definition line that will need to be',
        '            wrapped when written back out again by the writer.',
        'DBLINK      BioProject: PRJNA1',
        '            BioSample: SAMN1',
        'SOURCE      synthetic DNA construct',
        '  ORGANISM  synthetic DNA construct',
        '            other sequences; artificial sequences.',
        'REFERENCE   1  (bases 1 to 20)',
        '  AUTHORS   Doe,J.',
        '  TITLE     Direct Submission',
        '  JOURNAL   Submitted (01-JAN-2020)',
        '   PUBMED   12345',
        'COMMENT     First comment line.',
        '            Second line, indented   oddly.',
        'PRIMARY     REFSEQ_SPAN  PRIMARY_IDENTIFIER',
        '            1-20         X00001.1',
        '',
      ].join('\n'),
    );
    const doc = only(parseGenBank(text));
    expect(doc.metadata).toMatchObject({
      description:
        'A plasmid with a rather long definition line that will need to be wrapped when written back out again by the writer.',
      dbLinks: ['BioProject: PRJNA1', 'BioSample: SAMN1'],
      organism: 'synthetic DNA construct',
      taxonomy: 'other sequences; artificial sequences.',
      comments: ['First comment line.\nSecond line, indented   oddly.'],
      extraHeaders: [
        { keyword: 'PRIMARY', value: 'REFSEQ_SPAN  PRIMARY_IDENTIFIER\n1-20         X00001.1' },
      ],
    });
    expect(doc.metadata.references[0]).toMatchObject({
      pubmed: '12345',
      title: 'Direct Submission',
    });
    expectRoundTrip(text, 'header fixture');
  });

  it('writes a malformed REFERENCE line as one Biopython reads (#146)', () => {
    // Biopython's bad_origin_wrap_CDS.gb has "REFERENCE   ." with no number.
    // Written back as "REFERENCE   2 ." it made Biopython 1.85 assert; it
    // reads "REFERENCE   2" (checked with .venv-oracle).
    const text = record(
      'LOCUS       R 20 bp DNA linear SYN 01-JAN-2020',
      '',
      [
        'REFERENCE   1  (bases 1 to 20)',
        '  AUTHORS   .',
        '  TITLE     .',
        '  JOURNAL   .',
        'REFERENCE   .',
        '  AUTHORS   .',
        '  TITLE     Direct Submission',
        '  JOURNAL   .',
        'REFERENCE   3  ad hoc',
        '  TITLE     Loose text',
        '  REMARK    kept',
        '',
      ].join('\n'),
    );
    const result = parseGenBank(text);
    const refs = only(result).metadata.references;
    expect(refs.map((r) => [r.number, r.location, r.remark])).toEqual([
      [1, '(bases 1 to 20)', ''],
      [2, '', ''],
      [3, '', 'ad hoc kept'],
    ]);
    expect(result.warnings.map((w) => w.message)).toEqual([
      'REFERENCE text "ad hoc" is not a location; kept in REMARK',
    ]);
    const written = writeGenBank(only(result));
    expect(written).toMatch(/^REFERENCE {3}2\n {2}AUTHORS/m);
    expect(written).toMatch(/^REFERENCE {3}3\n/m);
    expect(written).not.toMatch(/^REFERENCE {3}\d+ +[^ (]/m);
    expectRoundTrip(text, 'malformed REFERENCE');
  });

  it('never writes loose text after a reference number', () => {
    const doc = only(parseGenBank(record('LOCUS       R 20 bp DNA linear', '')));
    const withRefs = Doc.create({
      name: 'R',
      sequence: doc.sequence.toString(),
      metadata: {
        references: [
          createReference({ number: 1, location: '.' }),
          createReference({ number: 2, location: 'sites', remark: 'r' }),
        ],
      },
    });
    const written = writeGenBank(withRefs);
    expect(written).toContain('REFERENCE   1\n');
    expect(written).toContain('REFERENCE   2\n  REMARK    sites r\n');
  });

  it('writes a LOCUS line in NCBI layout with sensible defaults', () => {
    const doc = only(parseGenBank(record('LOCUS       X 20 bp DNA linear', '')));
    const locus = writeGenBank(doc.rename('my plasmid')).split('\n')[0] ?? '';
    expect(locus).toMatch(
      /^LOCUS {7}my_plasmid +20 bp {4}DNA {5}linear {3}SYN \d{2}-[A-Z]{3}-\d{4}$/,
    );
    // NCBI layout: name starts at column 13, length is right-aligned to end at column 40.
    expect(locus.indexOf('my_plasmid')).toBe(12);
    expect(locus.indexOf('bp')).toBe(41);
    // The division is required (Biopython refuses a line without one), and
    // the date starts at column 69.
    expect(locus.slice(64, 68)).toBe('SYN ');
    const withDivision = writeGenBank(
      doc.setMetadata({ division: 'PLN', date: '01-JAN-2020' }),
    ).split('\n')[0];
    expect(withDivision).toMatch(/ linear {3}PLN 01-JAN-2020$/);
  });
});

describe('sticky ends', () => {
  const seq = 'AATTCGGGCCCGGGTTTAAA'; // 20 bp, starting with an EcoRI overhang
  const record = (extraHeader = ''): string =>
    `LOCUS       X 20 bp DNA linear\n${extraHeader}FEATURES             Location/Qualifiers\n` +
    `ORIGIN\n        1 ${seq.slice(0, 10)} ${seq.slice(10)}\n//\n`;
  const sticky = (): SeqDocument =>
    only(parseGenBank(record())).setEnds({
      left: { kind: "5'", overhang: 'AATT', enzyme: 'EcoRI' },
      right: { kind: 'blunt', overhang: '', enzyme: 'SmaI' },
    });

  it('writes the ends as a comment and reads them back', () => {
    const text = writeGenBank(sticky());
    expect(text).toContain("COMMENT     PlasmidPop-ends: left=5' AATT/EcoRI; right=blunt/SmaI");
    const reparsed = only(parseGenBank(text));
    expect(reparsed.ends).toEqual(sticky().ends);
    // The line is the document's ends, not one of its comments, so writing it
    // again produces the same file rather than a second copy.
    expect(reparsed.metadata.comments).toEqual([]);
    expect(writeGenBank(reparsed)).toBe(text);
    expectRoundTrip(text, 'sticky ends');
  });

  it('leaves an ordinary linear record alone', () => {
    const plain = only(parseGenBank(record()));
    expect(plain.ends).toBeNull();
    expect(writeGenBank(plain)).not.toContain('PlasmidPop-ends');
  });

  it('ignores a damaged ends comment, keeping it as a comment', () => {
    const parsed = only(
      parseGenBank(record('COMMENT     PlasmidPop-ends: left=sideways; right=blunt\n')),
    );
    expect(parsed.ends).toBeNull();
    expect(parsed.metadata.comments).toEqual(['PlasmidPop-ends: left=sideways; right=blunt']);
  });
});

describe('where a document came from', () => {
  const record = (extraHeader = ''): string =>
    `LOCUS       X 20 bp DNA linear\n${extraHeader}FEATURES             Location/Qualifiers\n` +
    `ORIGIN\n        1 AATTCGGGCC CGGGTTTAAA\n//\n`;
  const derivedFrom = {
    checksum: 'cdseguid=dUxN7YQyVInv3oDcvz8ByupL44A',
    fileName: 'pBR322.gb',
  };

  it('writes the provenance as a comment and reads it back', () => {
    const doc = only(parseGenBank(record())).setMetadata({ derivedFrom });
    const text = writeGenBank(doc);
    expect(text).toContain(
      'COMMENT     PlasmidPop-derived-from: cdseguid=dUxN7YQyVInv3oDcvz8ByupL44A pBR322.gb',
    );
    const reparsed = only(parseGenBank(text));
    expect(reparsed.metadata.derivedFrom).toEqual(derivedFrom);
    // The line is the document's provenance, not one of its comments, so
    // writing it again produces the same file rather than a second copy.
    expect(reparsed.metadata.comments).toEqual([]);
    expect(writeGenBank(reparsed)).toBe(text);
  });

  it('leaves a record that came from nowhere alone', () => {
    const plain = only(parseGenBank(record()));
    expect(plain.metadata.derivedFrom).toBeNull();
    expect(writeGenBank(plain)).not.toContain('PlasmidPop-derived-from');
  });

  it('keeps a file name with spaces in it', () => {
    const doc = only(parseGenBank(record())).setMetadata({
      derivedFrom: { ...derivedFrom, fileName: 'my plasmid v2.gb' },
    });
    expect(only(parseGenBank(writeGenBank(doc))).metadata.derivedFrom?.fileName).toBe(
      'my plasmid v2.gb',
    );
  });

  it('writes a checksum with no file name behind it', () => {
    const doc = only(parseGenBank(record())).setMetadata({
      derivedFrom: { ...derivedFrom, fileName: '' },
    });
    const reparsed = only(parseGenBank(writeGenBank(doc)));
    expect(reparsed.metadata.derivedFrom).toEqual({ ...derivedFrom, fileName: '' });
  });

  it('ignores a damaged line, keeping it as a comment', () => {
    const parsed = only(
      parseGenBank(record('COMMENT     PlasmidPop-derived-from: not-a-checksum\n')),
    );
    expect(parsed.metadata.derivedFrom).toBeNull();
    expect(parsed.metadata.comments).toEqual(['PlasmidPop-derived-from: not-a-checksum']);
  });
});

describe('WGS/TSA/TLS master record (#254)', () => {
  const text = [
    'LOCUS       KBUV01000000            3714 rc    DNA     linear   ENV 26-FEB-2018',
    'DEFINITION  Test master record.',
    'ACCESSION   KBUV01000000',
    'FEATURES             Location/Qualifiers',
    '     source          1..3714',
    '                     /organism="x"',
    'CONTIG      join(AAAA01000001.1:1..3714)',
    '//',
    '',
  ].join('\n');

  it('reads rc as the unit: molecule type DNA, division ENV, with a warning', () => {
    const result = parseGenBank(text);
    const doc = only(result);
    expect(doc.metadata.moleculeType).toBe('DNA');
    expect(doc.metadata.division).toBe('ENV');
    expect(result.warnings.some((w) => w.message.includes('no sequence'))).toBe(true);
    expect(result.warnings.some((w) => w.message.includes('LOCUS says'))).toBe(false);
  });

  it('writes a valid LOCUS line', () => {
    const out = writeGenBank(only(parseGenBank(text)));
    expect(out.split('\n')[0]).toMatch(
      /^LOCUS {7}KBUV01000000 +0 bp {4}DNA {5}linear {3}ENV 26-FEB-2018$/,
    );
  });
});

describe('CON (contig) records (#460)', () => {
  const con = (name: string) =>
    [
      `LOCUS       ${name}                 40 bp    DNA     linear   CON 12-NOV-2026`,
      'DEFINITION  Test contig record.',
      `ACCESSION   ${name}`,
      'FEATURES             Location/Qualifiers',
      '     source          1..40',
      '                     /organism="x"',
      '                     /chromosome="21"',
      '     gene            5..20',
      '                     /gene="g1"',
      'CONTIG      join(gap(10),NT_187300.1:1..20,gap(10),',
      '            NT_187301.1:1..5)',
      '//',
      '',
    ].join('\n');
  const normal = [
    'LOCUS       GOOD                      12 bp    DNA     linear   UNA 01-JAN-2000',
    'FEATURES             Location/Qualifiers',
    '     gene            2..8',
    '                     /gene="ok"',
    'ORIGIN',
    '        1 acgtacgtac gt',
    '//',
    '',
  ].join('\n');

  it('refuses a lone CON record with one reason and one message, no warnings', () => {
    let error: unknown;
    try {
      parseGenBank(con('CON1'));
    } catch (e) {
      error = e;
    }
    expect(error).toBeInstanceOf(FormatError);
    const fe = error as FormatError;
    expect(fe.reason).toBe('unsupported');
    expect(fe.message).toContain('contig (CON) record');
    expect(fe.message).toContain('NCBI box');
  });

  it('does not feed the CONTIG lines into the last qualifier of a master record', () => {
    const master = [
      'LOCUS       KBUV01000000            3714 rc    DNA     linear   ENV 26-FEB-2018',
      'FEATURES             Location/Qualifiers',
      '     source          1..3714',
      '                     /chromosome="21"',
      'CONTIG      join(AAAA01000001.1:1..3714,',
      '            AAAA01000002.1:1..10)',
      '//',
      '',
    ].join('\n');
    const result = parseGenBank(master);
    expect(result.warnings.some((w) => /unterminated/i.test(w.message))).toBe(false);
  });

  it('leaves a CON record out of a multi-record file, with a warning', () => {
    const result = parseGenBank(con('CON1') + normal);
    expect(result.documents).toHaveLength(1);
    expect(result.documents[0]?.name).toBe('GOOD');
    expect(result.documents[0]?.features.size).toBe(1);
    expect(result.warnings.filter((w) => w.message.includes('contig (CON)'))).toHaveLength(1);
    expect(result.warnings.some((w) => w.message.includes('outside the sequence'))).toBe(false);
  });

  it('refuses a file of only CON records', () => {
    expect(() => parseGenBank(con('A') + con('B'))).toThrow(/contig \(CON\) record/);
  });

  it('keeps a record that has features, CONTIG and a real ORIGIN', () => {
    const both = [
      'LOCUS       BOTH                      12 bp    DNA     linear   CON 01-JAN-2000',
      'FEATURES             Location/Qualifiers',
      '     source          1..12',
      '                     /chromosome="21"',
      '     gene            2..8',
      '                     /gene="ok"',
      'CONTIG      join(AB000001.1:1..12)',
      'ORIGIN',
      '        1 acgtacgtac gt',
      '//',
      '',
    ].join('\n');
    const doc = only(parseGenBank(both));
    expect(doc.length).toBe(12);
    const feats = [...doc.features];
    expect(feats).toHaveLength(2);
    expect(feats[0]?.qualifiers.find((q) => q.name === 'chromosome')?.value).toBe('21');
    const after = both
      .replace('CONTIG      join(AB000001.1:1..12)\nORIGIN\n', 'ORIGIN\n')
      .replace('//', 'CONTIG      join(AB000001.1:1..6,\n            AB000002.1:1..6)\n//');
    const doc2 = only(parseGenBank(after));
    expect(doc2.length).toBe(12);
  });
});

describe('single fuzzy base locations (#255)', () => {
  const text = [
    'LOCUS       FUZZ                      40 bp    DNA     linear   UNA 01-JAN-2000',
    'FEATURES             Location/Qualifiers',
    '     mRNA            complement(<23)',
    '     mRNA            >30',
    '     mRNA            join(<5,10..20)',
    'ORIGIN',
    '        1 acgtacgtac gtacgtacgt acgtacgtac gtacgtacgt',
    '//',
    '',
  ].join('\n');

  it('writes each location back in the form it came in', () => {
    const out = writeGenBank(only(parseGenBank(text)));
    expect(out).toContain('mRNA            complement(<23)\n');
    expect(out).toContain('mRNA            >30\n');
    expect(out).toContain('mRNA            join(<5,10..20)\n');
  });
});

describe('a qualifier with a run of spaces (#256)', () => {
  const gb = (note: string): string =>
    [
      'LOCUS       T                         20 bp    DNA     linear   SYN 01-JAN-2000',
      'FEATURES             Location/Qualifiers',
      '     misc_feature    1..10',
      `                     /note="${note}"`,
      'ORIGIN',
      '        1 acgtacgtac gtacgtacgt',
      '//',
      '',
    ].join('\n');
  const save = (text: string): string => writeGenBank(only(parseGenBank(text)));

  it('is a fixed point after the first save and keeps every word and space', () => {
    for (const run of [3, 30, 70, 78, 79, 80, 200]) {
      const note = `alpha beta gamma delta epsilon zeta eta theta${' '.repeat(run)}iota kappa lambda mu nu xi omicron pi rho sigma`;
      const first = save(gb(note));
      const second = save(first);
      expect(second).toBe(first);
      const value = only(parseGenBank(first))
        .features.all()
        .flatMap((f) => f.qualifiers)
        .find((q) => q.name === 'note')?.value;
      expect(value).toBe(note);
    }
  });
});

describe('malformed layouts lose nothing silently (#461)', () => {
  const SEQ = '        1 atgaaaaaaa aaaaaaaaaa aaaaaaaaaa aaaaaaaaaa';
  const record = (lines: string[]) => lines.join('\n') + '\n';
  const full = (decorate: (line: string) => string = (l) => l) =>
    record(
      [
        'LOCUS       TST                       40 bp    DNA     circular SYN 01-JAN-2020',
        'DEFINITION  Test.',
        'ACCESSION   TST',
        'FEATURES             Location/Qualifiers',
        '     source          1..40',
        '                     /organism="x"',
        '     CDS             1..30',
        '                     /gene="g1"',
        'ORIGIN',
        SEQ,
        '//',
      ].map((l, i) => (i === 0 ? l : decorate(l))),
    );
  const featureTypes = (r: ParseResult) => [...only(r).features].map((f) => f.type);

  describe('tab-indented feature keys', () => {
    const tabbed = record([
      'LOCUS       TST                       40 bp    DNA     circular SYN 01-JAN-2020',
      'FEATURES             Location/Qualifiers',
      '     source          1..40',
      '                     /organism="x"',
      '\tCDS             1..30',
      '                     /gene="g1"',
      '\tgene\tcomplement(2..9)',
      '\t\t\t/gene="g2"',
      'ORIGIN',
      SEQ,
      '//',
    ]);

    it('reads a tab-indented key as its own feature', () => {
      const result = parseGenBank(tabbed);
      expect(featureTypes(result)).toEqual(['source', 'CDS', 'gene']);
      const source = [...only(result).features][0];
      expect(source?.qualifiers.map((q) => q.name)).toEqual(['organism']);
      expect(result.warnings).toEqual([]);
    });

    it('keeps the CDS as its own feature through open and save', () => {
      const saved = writeGenBank(only(parseGenBank(tabbed)));
      const again = parseGenBank(saved);
      expect(featureTypes(again)).toEqual(['source', 'CDS', 'gene']);
      expect(again.warnings).toEqual([]);
    });

    it('reads tab-indented qualifiers', () => {
      const gene = [...only(parseGenBank(tabbed)).features][2];
      expect(gene?.qualifiers.map((q) => q.name)).toEqual(['gene']);
    });

    it('does not take a tab-indented value line for a key', () => {
      const text = record([
        'LOCUS       TST                       40 bp    DNA     circular SYN 01-JAN-2020',
        'FEATURES             Location/Qualifiers',
        '     CDS             1..30',
        '                     /note="first',
        '\tword and more"',
        'ORIGIN',
        SEQ,
        '//',
      ]);
      const result = parseGenBank(text);
      expect(featureTypes(result)).toEqual(['CDS']);
      expect(result.warnings).toEqual([]);
    });
  });

  describe('indented records', () => {
    it('reads a fully indented record', () => {
      const result = parseGenBank(full((l) => '    ' + l).replace('TST ', '    TST '));
      expect(only(result).length).toBe(40);
      expect(featureTypes(result)).toEqual(['source', 'CDS']);
      expect(result.warnings).toEqual([]);
    });

    it('reads a record with only LOCUS at column 0', () => {
      const indented = full((l) => '      ' + l);
      const result = parseGenBank(
        indented +
          record([
            'LOCUS       TWO                       8 bp    DNA     linear   SYN 01-JAN-2020',
            'ORIGIN',
            '        1 acgtacgt',
            '//',
          ]),
      );
      expect(result.documents.map((d) => d.length)).toEqual([40, 8]);
      expect(featureTypes(result)).toEqual(['source', 'CDS']);
      expect(result.warnings).toEqual([]);
    });

    it('leaves a normal record alone when a comment line says ORIGIN', () => {
      const text = record([
        'LOCUS       TST                       40 bp    DNA     circular SYN 01-JAN-2020',
        'COMMENT     Notes.',
        '            ORIGIN of this plasmid is unknown.',
        'FEATURES             Location/Qualifiers',
        '     CDS             1..30',
        'ORIGIN',
        SEQ,
        '//',
      ]);
      const result = parseGenBank(text);
      expect(only(result).length).toBe(40);
      expect(only(result).metadata.comments).toEqual([
        'Notes.\nORIGIN of this plasmid is unknown.',
      ]);
    });

    it('does not end a record at a wrapped value that is a bare //', () => {
      const text = record([
        'LOCUS       TST                       40 bp    DNA     circular SYN 01-JAN-2020',
        'FEATURES             Location/Qualifiers',
        '     CDS             1..30',
        '                     /note="see http:',
        '                     //',
        '                     example"',
        'ORIGIN',
        SEQ,
        '//',
      ]);
      expect(only(parseGenBank(text)).length).toBe(40);
    });
  });

  describe('FEATURES and the other keywords', () => {
    it('reads a lowercase features line, origin line and locus line', () => {
      const text = full()
        .replace('FEATURES', 'features')
        .replace('ORIGIN', 'origin')
        .replace('LOCUS', 'locus');
      const result = parseGenBank(text);
      expect(featureTypes(result)).toEqual(['source', 'CDS']);
      expect(only(result).length).toBe(40);
      expect(result.warnings).toEqual([]);
    });

    it('warns, naming the feature table, when features have no FEATURES line', () => {
      const text = full().replace('FEATURES             Location/Qualifiers\n', '');
      const result = parseGenBank(text);
      expect(featureTypes(result)).toEqual([]);
      const warning = result.warnings.find((w) => w.message.startsWith('Feature table'));
      expect(warning?.message).toContain('no FEATURES line');
      expect(warning?.line).toBe(4);
      // The lines are not swallowed into the header either.
      expect(only(result).metadata.accession).toBe('TST');
    });

    it('warns once for lines in the table that are not laid out as features', () => {
      const text = record([
        'LOCUS       TST                       40 bp    DNA     circular SYN 01-JAN-2020',
        'FEATURES             Location/Qualifiers',
        '     restriction_site3..8',
        '                     /label="x"',
        '     restriction_site9..12',
        'ORIGIN',
        SEQ,
        '//',
      ]);
      const warnings = parseGenBank(text).warnings.filter((w) =>
        w.message.startsWith('Feature table'),
      );
      expect(warnings).toHaveLength(1);
      expect(warnings[0]?.message).toContain('3 lines');
      expect(warnings[0]?.line).toBe(3);
    });

    it('does not warn about BASE COUNT or a WGS line after the table', () => {
      const text = record([
        'LOCUS       TST                       40 bp    DNA     circular SYN 01-JAN-2020',
        'FEATURES             Location/Qualifiers',
        '     CDS             1..30',
        'BASE COUNT       30 a      0 c      0 g      0 t',
        'WGS         AAAA01000001-AAAA01000009',
        'ORIGIN',
        SEQ,
        '//',
      ]);
      expect(parseGenBank(text).warnings).toEqual([]);
    });
  });

  describe('truncated records', () => {
    it('warns that a LOCUS-only record has no feature table and no sequence', () => {
      const result = parseGenBank('LOCUS       foo\n');
      expect(only(result).length).toBe(0);
      expect(result.warnings).toHaveLength(1);
      expect(result.warnings[0]?.message).toContain('Feature table and sequence');
      expect(result.warnings[0]?.message).toContain('ORIGIN');
      expect(result.warnings[0]?.line).toBe(1);
    });

    it('warns that the sequence is missing when ORIGIN is, naming the section', () => {
      const text = full().split('ORIGIN')[0] ?? '';
      const result = parseGenBank(text);
      expect(result.warnings[0]?.message).toMatch(/^Sequence: no ORIGIN line/);
    });

    it('says a master record has no sequence rather than that the file is cut short', () => {
      const result = parseGenBank(
        record([
          'LOCUS       KBUV01000000            3714 rc    DNA     linear   ENV 26-FEB-2018',
          'FEATURES             Location/Qualifiers',
          '//',
        ]),
      );
      expect(result.warnings.map((w) => w.message)).toEqual([
        'Sequence: a master record (counted in rc) has no sequence; it opens empty',
      ]);
    });

    it('does not warn about a record with a sequence and no features', () => {
      const result = parseGenBank(
        record([
          'LOCUS       TST                       8 bp    DNA     linear   SYN 01-JAN-2020',
          'ORIGIN',
          '        1 acgtacgt',
          '//',
        ]),
      );
      expect(result.warnings).toEqual([]);
    });
  });
});
