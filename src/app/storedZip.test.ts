import { SeqDocument } from '@/core';
import { parseGenBank, readZip, writeGenBank } from '@/io';

import { uniqueFileNames } from './fileNames';
import { storedZip, storedZipEntries, storedZipFileName } from './storedZip';

describe('uniqueFileNames', () => {
  const gb = (name: string) => ({ name, extension: 'gb' });

  it('makes names safe for a path and gives repeats a number, case aside', () => {
    expect(uniqueFileNames(['a b', 'A B', 'x/y:z', '', 'a b'].map(gb), 'doc')).toEqual([
      'a_b.gb',
      'A_B_2.gb',
      'x_y_z.gb',
      'doc.gb',
      'a_b_3.gb',
    ]);
  });

  it('trims dots and underscores that would make a hidden or odd name', () => {
    expect(uniqueFileNames(['..hidden', '__x__', '/'].map(gb), 'doc')).toEqual([
      'hidden.gb',
      'x.gb',
      'doc.gb',
    ]);
  });

  it('keeps names that differ only in extension apart without a number', () => {
    expect(
      uniqueFileNames(
        [
          { name: 'p', extension: 'gb' },
          { name: 'p', extension: 'gp' },
          { name: 'p', extension: 'gb' },
        ],
        'doc',
      ),
    ).toEqual(['p.gb', 'p.gp', 'p_2.gb']);
  });
});

const dna = (name: string, seq: string) =>
  SeqDocument.create({ name, sequence: seq, topology: 'circular' });

describe('the ZIP of a selection', () => {
  const items = [
    {
      doc: { name: 'pUC19', alphabet: 'nucleotide' as const },
      text: writeGenBank(dna('pUC19', 'ACGTACGTAC')),
    },
    {
      doc: { name: 'pUC19', alphabet: 'nucleotide' as const },
      text: writeGenBank(dna('pUC19', 'GGGGCCCCAA')),
    },
    {
      doc: { name: 'my/odd name?', alphabet: 'nucleotide' as const },
      text: writeGenBank(dna('x', 'ATATATATAT')),
    },
  ];

  it('names one file per document, unique and safe', () => {
    expect(storedZipEntries(items).map((e) => e.path)).toEqual([
      'pUC19.gb',
      'pUC19_2.gb',
      'my_odd_name.gb',
    ]);
  });

  it('uses .gp for a protein', () => {
    const [entry] = storedZipEntries([{ doc: { name: 'p', alphabet: 'protein' }, text: 'x' }]);
    expect(entry?.path).toBe('p.gp');
  });

  it('is read back by the app own reader, every document with its bases', () => {
    const read = readZip(storedZip(items));
    expect(read.skipped).toEqual([]);
    expect(read.entries.map((e) => e.path)).toEqual(['pUC19.gb', 'pUC19_2.gb', 'my_odd_name.gb']);
    const sequences = read.entries.map((e) => {
      const parsed = parseGenBank(new TextDecoder().decode(e.data)).documents[0];
      return parsed?.sequence.toString();
    });
    expect(sequences).toEqual(['ACGTACGTAC', 'GGGGCCCCAA', 'ATATATATAT']);
  });

  it('is an empty archive for no documents', () => {
    expect(readZip(storedZip([])).entries).toEqual([]);
  });

  it('is named for the day', () => {
    expect(storedZipFileName(new Date(2026, 0, 5))).toBe('plasmidpop-files-2026-01-05.zip');
  });
});
