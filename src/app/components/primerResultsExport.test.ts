import { DEFAULT_PRIMER_CRITERIA, type PrimerPair, type PrimerReport, SeqDocument } from '@/core';
import { type Sheet, readTableFile } from '@/io/spreadsheet';
import { writeXlsx } from '@/io/xlsxWriter';

import {
  DEFAULT_RESULTS_SORT,
  NO_RESULTS_FILTER,
  type ResultRow,
  filterRows,
  sortRows,
} from './primerResults';
import { describeFilter, primerResultsSheets, resultsFileName } from './primerResultsExport';

function report(sequence: string, tm: number, gc: number): PrimerReport {
  return {
    sequence,
    length: sequence.length,
    tm,
    gc,
    homopolymer: 2,
    selfDimerDg: 0,
    hairpinDg: 0,
    hairpinTm: 0,
    threePrimeSelf: 1,
    gcClamp: /[GC]$/.test(sequence),
    degenerate: 0,
    molecules: 1,
    tmRange: null,
    gcRange: { min: gc, max: gc },
    warnings: [],
  };
}

function pair(fwd: string, rev: string, product: number, tmF: number, tmR: number): PrimerPair {
  return {
    forward: report(fwd, tmF, 0.55),
    reverse: report(rev, tmR, 0.45),
    forwardSite: { start: 0, end: fwd.length },
    reverseSite: { start: product - rev.length, end: product },
    productLength: product,
    tmDifference: Math.abs(tmF - tmR),
    crossDimer: 2,
    crossDimerDg: -1,
    penalty: 1,
  };
}

// Primers longer than the table would show them, to prove nothing is cut.
const LONG = 'ACGTACGTAC'.repeat(6);
const rows: ResultRow[] = [
  { index: 0, pair: pair(LONG, 'TTGCAAGGCCTTGGAACCTC', 400, 60.04, 58.6) },
  { index: 1, pair: pair('GGCCAATTGGCCAATTGGCA', 'CCGGTTAACCGGTTAACCGT', 300, 62, 60.4) },
  { index: 2, pair: pair('TTAACCGGTTAACCGGTTAC', 'AAGGCCTTAAGGCCTTAAGG', 500, 61, 61) },
];
const doc = SeqDocument.create({ name: 'pUC & "test"', sequence: 'A'.repeat(900) });

function sheets(visible: readonly ResultRow[], over = {}) {
  return primerResultsSheets({
    doc,
    designedFor: '100–400',
    visible,
    total: 3,
    sort: DEFAULT_RESULTS_SORT,
    filter: NO_RESULTS_FILTER,
    criteria: DEFAULT_PRIMER_CRITERIA,
    ...over,
  });
}

async function roundTrip(visible: readonly ResultRow[]): Promise<readonly Sheet[]> {
  const file = await readTableFile(writeXlsx(sheets(visible)));
  if (file.kind !== 'workbook') throw new Error('not a workbook');
  return file.sheets;
}

describe('the Results export (#510)', () => {
  it('writes Results, Primers and Design sheets, in that order', () => {
    expect(sheets(rows).map((s) => s.name)).toEqual(['Results', 'Primers', 'Design']);
  });

  it('has one row per pair with the table columns, rounded as the table rounds', async () => {
    const [results] = await roundTrip(rows);
    expect(results?.rows[0]).toEqual([
      '#',
      'Product (bp)',
      'ΔTm (°C)',
      'Forward 5′→3′',
      'Forward Tm (°C)',
      'Forward GC (%)',
      'Reverse 5′→3′',
      'Reverse Tm (°C)',
      'Reverse GC (%)',
    ]);
    expect(results?.rows[1]).toEqual([
      '1',
      '400',
      '1.4',
      LONG,
      '60',
      '55',
      'TTGCAAGGCCTTGGAACCTC',
      '58.6',
      '45',
    ]);
    expect(results?.rows.length).toBe(4);
  });

  it('keeps the full primer sequences', async () => {
    const [results] = await roundTrip(rows);
    expect(results?.rows[1]?.[3]).toHaveLength(60);
  });

  it('follows the table: the sort and the filter, keeping each pair its own rank', async () => {
    const shown = sortRows(
      filterRows(rows, { ...NO_RESULTS_FILTER, query: 'TTAACC' }, doc.length),
      {
        key: 'product',
        dir: 'desc',
      },
    );
    const [results, primers] = await roundTrip(shown);
    expect(shown.map((r) => r.index + 1)).toEqual([3, 2]);
    expect(results?.rows.slice(1).map((r) => r[0])).toEqual(['3', '2']);
    expect(primers?.rows.slice(1).map((r) => r[0])).toEqual([
      'pUC & "test" fwd 3',
      'pUC & "test" rev 3',
      'pUC & "test" fwd 2',
      'pUC & "test" rev 2',
    ]);
  });

  it('lists each oligo once with name, bases, length, Tm and GC for ordering', async () => {
    const [, primers] = await roundTrip(rows.slice(0, 1));
    expect(primers?.rows).toEqual([
      ['Name', 'Sequence 5′→3′', 'Length (nt)', 'Tm (°C)', 'GC (%)'],
      ['pUC & "test" fwd 1', LONG, '60', '60', '55'],
      ['pUC & "test" rev 1', 'TTGCAAGGCCTTGGAACCTC', '20', '58.6', '45'],
    ]);
  });

  it('leaves a degenerate primer’s Tm empty rather than writing NaN', async () => {
    const [results] = await roundTrip([{ index: 0, pair: pair('ACGT', 'TTGG', 100, NaN, 60) }]);
    expect(results?.rows[1]?.[4]).toBe('');
    expect(results?.rows[1]?.[7]).toBe('60');
  });

  it('exports an empty selection as headers only', async () => {
    const [results, primers] = await roundTrip([]);
    expect(results?.rows).toHaveLength(1);
    expect(primers?.rows).toHaveLength(1);
  });

  it('names the template, target, settings, count, sort and filter on the Design sheet', async () => {
    const file = await readTableFile(
      writeXlsx(
        sheets(rows.slice(0, 2), {
          sort: { key: 'dtm', dir: 'desc' },
          filter: { ...NO_RESULTS_FILTER, query: 'ACGT', noHairpin: true },
        }),
      ),
    );
    if (file.kind !== 'workbook') throw new Error('not a workbook');
    const design = new Map(file.sheets[2]?.rows.map((r) => [r[0], r[1]]));
    expect(design.get('Template')).toBe('pUC & "test"');
    expect(design.get('Length (bp)')).toBe('900');
    expect(design.get('Topology')).toBe('linear');
    expect(design.get('Target')).toBe('100–400');
    expect(design.get('Settings now')).toContain('Tm ');
    expect(design.get('Pairs in file')).toBe('2 of 3');
    expect(design.get('Sorted by')).toBe('ΔTm, descending');
    expect(design.get('Filter')).toBe('text "ACGT", No hairpin');
  });
});

describe('describeFilter and resultsFileName', () => {
  it('says none for no filter and names each one set', () => {
    expect(describeFilter(NO_RESULTS_FILTER)).toBe('none');
    expect(describeFilter({ query: ' x ', closeTm: true, clampBoth: true, noHairpin: false })).toBe(
      'text "x", ΔTm ≤ 1, GC clamp both',
    );
  });

  it('makes a file-system-safe name from the document’s', () => {
    expect(resultsFileName(' my plasmid/1 ')).toBe('my_plasmid_1-primer-results.xlsx');
    expect(resultsFileName('')).toBe('Untitled-primer-results.xlsx');
  });
});
