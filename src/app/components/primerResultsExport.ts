import { type PrimerCriteria, type SeqDocument, describePrimerCriteria } from '@/core';
import { type XlsxSheet } from '@/io/xlsxWriter';

import { type ResultRow, type ResultsFilter, type ResultsSort } from './primerResults';

/**
 * The Results table as workbook sheets (#510): the rows as shown, in the
 * table's order, with the table's columns and units but the primers in full,
 * then one row per oligo for ordering, then a sheet that says what the design
 * was. A pure function, so what the file holds is tested without the page.
 */

export interface ResultsExportInput {
  readonly doc: SeqDocument;
  /** The target as the status bar writes it. */
  readonly designedFor: string;
  /** The rows as the table shows them: filtered and sorted. */
  readonly visible: readonly ResultRow[];
  /** How many pairs the design has before any filter. */
  readonly total: number;
  readonly sort: ResultsSort;
  readonly filter: ResultsFilter;
  /** The settings now in force; they may have moved since the design was made. */
  readonly criteria: PrimerCriteria;
}

const SORT_NAMES: Record<ResultsSort['key'], string> = {
  rank: 'rank',
  product: 'product length',
  dtm: 'ΔTm',
  fwd: 'forward primer',
  fwdTm: 'forward Tm',
  fwdGc: 'forward GC',
  rev: 'reverse primer',
  revTm: 'reverse Tm',
  revGc: 'reverse GC',
};

/** One decimal, as the table prints a Tm; a degenerate primer has none (NaN) and leaves the cell empty. */
function oneDecimal(x: number): number | null {
  return Number.isFinite(x) ? Math.round(x * 10) / 10 : null;
}

/** GC as the whole percent the table shows. */
function percent(fraction: number): number {
  return Math.round(fraction * 100);
}

/** The filter as a sentence, or `none`. */
export function describeFilter(filter: ResultsFilter): string {
  const parts = [
    filter.query.trim() === '' ? null : `text "${filter.query.trim()}"`,
    filter.closeTm ? 'ΔTm ≤ 1' : null,
    filter.clampBoth ? 'GC clamp both' : null,
    filter.noHairpin ? 'No hairpin' : null,
  ].filter((p): p is string => p !== null);
  return parts.length === 0 ? 'none' : parts.join(', ');
}

/** The file's name: the document's, made safe, then `-primer-results.xlsx`. */
export function resultsFileName(docName: string): string {
  const stem =
    docName
      .trim()
      .replace(/[\\/:*?"<>|]+/g, '_')
      .replace(/\s+/g, '_') || 'Untitled';
  return `${stem}-primer-results.xlsx`;
}

export function primerResultsSheets(input: ResultsExportInput): XlsxSheet[] {
  const { doc, visible, total, sort, filter } = input;
  const results: XlsxSheet = {
    name: 'Results',
    headerRow: true,
    widths: [6, 12, 8, 42, 8, 8, 42, 8, 8],
    rows: [
      [
        '#',
        'Product (bp)',
        'ΔTm (°C)',
        'Forward 5′→3′',
        'Forward Tm (°C)',
        'Forward GC (%)',
        'Reverse 5′→3′',
        'Reverse Tm (°C)',
        'Reverse GC (%)',
      ],
      ...visible.map(({ index, pair }) => [
        index + 1,
        pair.productLength,
        oneDecimal(pair.tmDifference),
        pair.forward.sequence,
        oneDecimal(pair.forward.tm),
        percent(pair.forward.gc),
        pair.reverse.sequence,
        oneDecimal(pair.reverse.tm),
        percent(pair.reverse.gc),
      ]),
    ],
  };
  const primers: XlsxSheet = {
    name: 'Primers',
    headerRow: true,
    widths: [26, 48, 8, 8, 8],
    rows: [
      ['Name', 'Sequence 5′→3′', 'Length (nt)', 'Tm (°C)', 'GC (%)'],
      ...visible.flatMap(({ index, pair }) =>
        (
          [
            ['fwd', pair.forward],
            ['rev', pair.reverse],
          ] as const
        ).map(([role, p]) => [
          `${doc.name} ${role} ${index + 1}`,
          p.sequence,
          p.sequence.length,
          oneDecimal(p.tm),
          percent(p.gc),
        ]),
      ),
    ],
  };
  const design: XlsxSheet = {
    name: 'Design',
    widths: [18, 80],
    rows: [
      ['Template', doc.name],
      ['Length (bp)', doc.length],
      ['Topology', doc.topology],
      ['Target', input.designedFor],
      ['Settings now', describePrimerCriteria(input.criteria)],
      ['Pairs in file', `${visible.length} of ${total}`],
      ['Sorted by', `${SORT_NAMES[sort.key]}, ${sort.dir === 'asc' ? 'ascending' : 'descending'}`],
      ['Filter', describeFilter(filter)],
      ['Made with', 'PlasmidPop'],
    ],
  };
  return [results, primers, design];
}
