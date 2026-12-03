// @vitest-environment jsdom
import { act, render, renderHook, screen, waitFor } from '@testing-library/react';

import {
  type SecondaryQuery,
  SeqDocument,
  reverseComplement,
  scanSecondaryProducts,
  secondaryProducts,
} from '@/core';
import { randomDna, seededRandom } from '@/test/random';
import { analysisClient } from '@/workers/analysisClient';

import { SecondaryReport } from './SecondaryReport';
import {
  SECONDARY_INLINE_LIMIT,
  describeSecondary,
  unintendedProducts,
  useSecondaryProducts,
} from './secondaryProducts';

/**
 * The secondary-product check as the panels ask for it and word it (#364,
 * item 160): at once on a plasmid, in the analysis worker on a template too
 * long to scan within a frame.
 */

const rand = seededRandom(36420);
const SMALL = randomDna(rand, 3000);
const FWD = SMALL.slice(300, 322);
const REV = reverseComplement(SMALL.slice(800, 822));
/** The forward primer's last 14 bases on the other strand at `at`, nothing before them matching. */
function planted(text: string, at: number): string {
  const swap: Readonly<Record<string, string>> = { A: 'C', C: 'A', G: 'T', T: 'G' };
  const head = FWD.slice(0, 8)
    .split('')
    .map((b) => swap[b] ?? b)
    .join('');
  const copy = reverseComplement(head + FWD.slice(8));
  return text.slice(0, at) + copy + text.slice(at + copy.length);
}

const queries: SecondaryQuery[] = [
  {
    primers: [
      { name: 'Forward', sequence: FWD },
      { name: 'Reverse', sequence: REV },
    ],
  },
];
const intended = { forward: { start: 300, end: 322 }, reverse: { start: 800, end: 822 } };

describe('describeSecondary and unintendedProducts', () => {
  const text = planted(SMALL, 1500);
  const scan = secondaryProducts(text, 'circular', queries[0]?.primers ?? []);

  it('leaves the wanted product out and words the other with its two sites', () => {
    expect(scan.products).toHaveLength(2);
    const extra = unintendedProducts(scan, intended, text.length);
    expect(extra).toHaveLength(1);
    const [product] = extra;
    if (product === undefined) throw new Error('no product');
    expect(describeSecondary(product, text.length)).toMatch(
      /^1,222 bp: Forward → 301–322 \(22 of 22 nt, ΔG −\d+\.\d\) and Forward ← 1,501–1,514 \(14 of 22 nt, ΔG −\d+\.\d\)$/,
    );
    // A pair designed at other sites has no wanted product here: both are reported.
    expect(
      unintendedProducts(scan, { ...intended, forward: { start: 10, end: 32 } }, text.length),
    ).toHaveLength(2);
  });

  it('says how many mismatches a site holds', () => {
    // The fourth base from the 5′ end of the site changed: one mismatch in 22.
    const changed = `${text.slice(0, 303)}${text.charAt(303) === 'A' ? 'C' : 'A'}${text.slice(304)}`;
    const [product] = secondaryProducts(changed, 'circular', queries[0]?.primers ?? []).products;
    if (product === undefined) throw new Error('no product');
    expect(describeSecondary(product, changed.length)).toMatch(
      /Forward → 301–322 \(22 of 22 nt, 1 mismatch, ΔG/,
    );
  });
});

describe('useSecondaryProducts', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('scans a plasmid at once, without the worker', () => {
    const asked = vi.spyOn(analysisClient, 'secondaryProducts');
    const doc = SeqDocument.create({ sequence: planted(SMALL, 1500), topology: 'circular' });
    const { result } = renderHook(() => useSecondaryProducts(doc, queries));
    expect(result.current.failed).toBe(false);
    expect(result.current.scans?.[0]?.products.map((p) => p.length)).toEqual([522, 1222]);
    expect(asked).not.toHaveBeenCalled();
  });

  it('answers no queries with no scans, at once', () => {
    const doc = SeqDocument.create({ sequence: SMALL, topology: 'circular' });
    const { result } = renderHook(() => useSecondaryProducts(doc, []));
    expect(result.current).toEqual({ scans: [], failed: false });
  });

  it('asks the worker past the inline limit, pending until it answers, and again for other primers', async () => {
    const long = planted(SMALL + randomDna(rand, SECONDARY_INLINE_LIMIT), 1500);
    expect(long.length).toBeGreaterThan(SECONDARY_INLINE_LIMIT);
    const doc = SeqDocument.create({ sequence: long, topology: 'circular' });
    const asked = vi.spyOn(analysisClient, 'secondaryProducts');
    const { result, rerender } = renderHook(
      ({ q }: { q: readonly SecondaryQuery[] }) => useSecondaryProducts(doc, q),
      { initialProps: { q: queries } },
    );
    expect(result.current).toEqual({ scans: null, failed: false });
    await waitFor(() => {
      expect(result.current.scans).not.toBeNull();
    });
    expect(result.current.scans).toEqual(scanSecondaryProducts(long, 'circular', queries));
    expect(result.current.scans?.[0]?.products.map((p) => p.length)).toEqual([522, 1222]);
    expect(asked).toHaveBeenCalledTimes(1);

    // The same queries built anew ask nothing more.
    rerender({ q: [{ primers: [...(queries[0]?.primers ?? [])] }] });
    expect(result.current.scans).not.toBeNull();
    expect(asked).toHaveBeenCalledTimes(1);

    // Other primers: the old answer is not shown for them.
    const alone: SecondaryQuery[] = [{ primers: [{ name: 'Forward', sequence: FWD }] }];
    rerender({ q: alone });
    expect(result.current.scans).toBeNull();
    await waitFor(() => {
      expect(result.current.scans).not.toBeNull();
    });
    expect(result.current.scans?.[0]?.products.map((p) => p.length)).toEqual([1222]);
    expect(asked).toHaveBeenCalledTimes(2);
  });

  it('says so when the worker fails, and claims nothing', async () => {
    const doc = SeqDocument.create({
      sequence: SMALL + randomDna(rand, SECONDARY_INLINE_LIMIT),
      topology: 'linear',
    });
    vi.spyOn(analysisClient, 'secondaryProducts').mockRejectedValue(new Error('worker gone'));
    const { result } = renderHook(() => useSecondaryProducts(doc, queries));
    await waitFor(() => {
      expect(result.current.failed).toBe(true);
    });
    expect(result.current.scans).toBeNull();
  });

  it('drops the answer to a request it has left behind', async () => {
    const doc = SeqDocument.create({
      sequence: SMALL + randomDna(rand, SECONDARY_INLINE_LIMIT),
      topology: 'linear',
    });
    let finish: (() => void) | undefined;
    vi.spyOn(analysisClient, 'secondaryProducts').mockImplementation(
      () =>
        new Promise((resolve) => {
          finish = () => {
            resolve([]);
          };
        }),
    );
    const { result, unmount } = renderHook(() => useSecondaryProducts(doc, queries));
    expect(result.current.scans).toBeNull();
    unmount();
    // Answering after the panel has gone updates nothing and warns of nothing.
    await act(async () => {
      finish?.();
      await Promise.resolve();
    });
    expect(result.current.scans).toBeNull();
  });
});

describe('SecondaryReport', () => {
  const text = planted(SMALL, 1500);
  const scan = secondaryProducts(text, 'circular', queries[0]?.primers ?? []);
  const extra = unintendedProducts(scan, intended, text.length);

  it('lists the products as a warning and says what the check cannot see', () => {
    render(
      <SecondaryReport
        answer={{ scans: [scan], failed: false }}
        products={extra}
        seqLength={text.length}
      />,
    );
    expect(screen.getByText('A secondary product is predicted:')).toBeInTheDocument();
    expect(screen.getByRole('list', { name: 'Secondary products' })).toHaveTextContent(/1,222 bp/);
    expect(
      screen.getByText(/a genome or in other DNA in the tube need Primer-BLAST/),
    ).toBeInTheDocument();
  });

  it('counts several, and says when more were left out', () => {
    render(
      <SecondaryReport
        answer={{ scans: [scan], failed: false }}
        products={[...extra, ...extra]}
        hidden={3}
        seqLength={text.length}
        variant="panel"
      />,
    );
    expect(screen.getByText('2 or more secondary products are predicted:')).toBeInTheDocument();
    expect(screen.getByRole('list', { name: 'Secondary products' })).toHaveClass('panel__warnings');
  });

  it('says none, pending or failed in a line, and keeps quiet in a sidebar panel', () => {
    const { rerender, container } = render(
      <SecondaryReport answer={{ scans: [scan], failed: false }} products={[]} seqLength={3000} />,
    );
    expect(screen.getByRole('status')).toHaveTextContent(
      'No secondary product predicted on this document.',
    );
    rerender(
      <SecondaryReport answer={{ scans: null, failed: false }} products={[]} seqLength={3000} />,
    );
    expect(screen.getByRole('status')).toHaveTextContent('Checking for secondary products…');
    rerender(
      <SecondaryReport answer={{ scans: null, failed: true }} products={[]} seqLength={3000} />,
    );
    expect(screen.getByRole('status')).toHaveTextContent(
      'Secondary products could not be checked.',
    );
    rerender(
      <SecondaryReport
        answer={{ scans: [scan], failed: false }}
        products={[]}
        seqLength={3000}
        sayNone={false}
      />,
    );
    expect(container).toBeEmptyDOMElement();
    rerender(
      <SecondaryReport
        answer={{ scans: null, failed: false }}
        products={[]}
        seqLength={3000}
        sayNone={false}
      />,
    );
    expect(container).toBeEmptyDOMElement();
  });
});
