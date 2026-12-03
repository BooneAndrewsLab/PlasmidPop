import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { beforeAll, describe, expect, it } from 'vitest';

import {
  BUNDLED_ENZYME_SET,
  type DigestFragment,
  SeqDocument,
  cuttableSites,
  designPrimers,
  digest,
  findCutSites,
  getEnzyme,
  ligate,
  pcr,
  setActiveEnzymeSet,
} from '@/core';
import L09137 from '@/io/fixtures/L09137.gb?raw';
import { parseGenBank } from '@/io/genbank/parseGenBank';

import { reverseComplement } from '../sequence';
import { ANNEAL_DEFAULTS, findAnnealingSites } from './anneal';
import {
  SECONDARY_DEFAULTS,
  type SecondaryProduct,
  type SecondaryScan,
  findPartialSites,
  isIntendedProduct,
  partialSiteEnergy,
  secondaryProducts,
  threePrimeEnd,
} from './secondary';

/**
 * The secondary-product check (#364, item 160) on cases whose answer is
 * known: the pair of #351 on the ligation tutorial's clone, pUC19 with a
 * partial site planted in it, and designed pairs that must stay quiet.
 * `secondary.oracle.test.ts` holds the scan-of-every-window comparison.
 */

const DIR = join(__dirname, '../../../docs/tutorials/files');

function parse(text: string, name: string): SeqDocument {
  const doc = parseGenBank(text).documents[0];
  if (doc === undefined) throw new Error(`${name} has no record`);
  return doc;
}

const tut = (name: string): SeqDocument =>
  parse(readFileSync(join(DIR, `${name}.gb`), 'utf8'), name);

function cut(doc: SeqDocument, names: readonly string[]): DigestFragment {
  const text = doc.sequence.toString();
  const enzymes = names.map((n) => {
    const e = getEnzyme(n);
    if (e === undefined) throw new Error(`no enzyme ${n}`);
    return e;
  });
  const sites = cuttableSites(
    text,
    doc.topology,
    doc.methylation,
    findCutSites(text, doc.topology, enzymes),
    (n) => getEnzyme(n)?.site.length ?? 0,
  );
  const longest = [...digest(doc, sites)].sort((a, b) => b.sequence.length - a.sequence.length)[0];
  if (longest === undefined) throw new Error('no fragments');
  return longest;
}

const pair = (
  forward: string,
  reverse: string,
): readonly [{ name: string; sequence: string }, { name: string; sequence: string }] => [
  { name: 'F', sequence: forward },
  { name: 'R', sequence: reverse },
];

const lengths = (products: readonly { readonly length: number }[]): number[] =>
  products.map((p) => p.length).sort((a, b) => a - b);

const first = (scan: SecondaryScan): SecondaryProduct => {
  const p = scan.products[0];
  if (p === undefined) throw new Error('no product');
  return p;
};

const who = (p: SecondaryProduct): string => `${p.forward.name}+${p.reverse.name}`;

beforeAll(() => {
  setActiveEnzymeSet(BUNDLED_ENZYME_SET);
});

describe('the thresholds', () => {
  it('are the ones item 160 argues for', () => {
    expect(SECONDARY_DEFAULTS).toEqual({
      exactThreePrime: 5,
      maxMismatches: 4,
      minAnneal: 10,
      maxDg: -11,
      maxProduct: 5000,
      maxProducts: 12,
    });
    // The anchor is pcr's own, so the rules differ only in what holds the rest down.
    expect(SECONDARY_DEFAULTS.exactThreePrime).toBe(ANNEAL_DEFAULTS.exactThreePrime);
  });
});

describe('the pair of #351 on the ligation tutorial clone', () => {
  const forward = 'TTTCAGTGCCGTTCTTCTCCAGAC';
  const reverse = 'TAAATGCATCAGATGGGGCCAGAC';
  const clone = ligate(
    [
      cut(tut('pLig-Vector'), ['EcoRI', 'BamHI']),
      cut(tut('Insert-EcoRI-BamHI'), ['EcoRI', 'BamHI']),
    ],
    { name: 'clone', circular: true },
  );
  const text = clone.sequence.toString();
  const scan = secondaryProducts(text, clone.topology, pair(forward, reverse), {
    maxProduct: 20_000,
  });

  it('reports the second band the forward primer makes by priming itself', () => {
    const own = text.toUpperCase().indexOf(forward);
    const ownReverse = text.toUpperCase().indexOf(reverseComplement(reverse));
    expect(own).toBeGreaterThanOrEqual(0);
    expect(ownReverse).toBeGreaterThanOrEqual(0);
    const intended = {
      forward: { start: own, end: own + forward.length },
      reverse: { start: ownReverse, end: ownReverse + reverse.length },
    };
    const wanted = scan.products.filter((p) => isIntendedProduct(p, intended, clone.length));
    expect(wanted).toHaveLength(1);
    expect(wanted[0]?.forward.mismatches).toBe(0);
    expect(wanted[0]?.reverse.mismatches).toBe(0);
    const extra = scan.products.filter((p) => !isIntendedProduct(p, intended, clone.length));
    const second = extra.find((p) => p.length === 1310);
    expect(second).toBeDefined();
    expect(second === undefined ? '' : who(second)).toBe('F+F');
    // The second site is the forward primer on the other strand, mismatched.
    expect(second?.reverse.mismatches).toBeGreaterThan(0);
    expect(second?.reverse.dg).toBeGreaterThan(second?.forward.dg ?? 0);
    expect(second?.dg).toBe(second?.reverse.dg);
  });

  it('marks as standard exactly the products pcr draws', () => {
    const drawn = pcr(clone, pair(forward, reverse));
    expect(drawn.products.length).toBeGreaterThan(1);
    expect(lengths(scan.products.filter((p) => p.standard))).toEqual(lengths(drawn.products));
    // Every site pcr primes at is a site here, at the same 3′ end.
    const ends = new Set(scan.sites.map((s) => `${s.strand}:${threePrimeEnd(s, clone.length)}`));
    for (const site of drawn.sites) {
      expect(ends.has(`${site.strand}:${threePrimeEnd(site, clone.length)}`)).toBe(true);
    }
  });
});

describe('a partial site planted in pUC19', () => {
  const pUC19 = parse(L09137, 'pUC19');
  const base = pUC19.sequence.toString().toUpperCase();
  const forward = base.slice(400, 422);
  const reverse = reverseComplement(base.slice(900, 924));
  const intended = { forward: { start: 400, end: 422 }, reverse: { start: 900, end: 924 } };

  /**
   * pUC19 with the forward primer written at 1500 on the other strand, its
   * last `bases` bases as they are and every base before them changed, so
   * the match is that long and no longer.
   */
  function plantedAt(bases: number): string {
    const swap: Readonly<Record<string, string>> = { A: 'C', C: 'A', G: 'T', T: 'G' };
    const head = forward
      .slice(0, forward.length - bases)
      .split('')
      .map((b) => swap[b] ?? b)
      .join('');
    const copy = reverseComplement(head + forward.slice(forward.length - bases));
    return base.slice(0, 1500) + copy + base.slice(1500 + copy.length);
  }

  it('is quiet on pUC19 itself', () => {
    const scan = secondaryProducts(base, 'circular', pair(forward, reverse));
    expect(scan.products).toHaveLength(1);
    expect(scan.products[0]?.length).toBe(524);
    expect(scan.products[0]?.standard).toBe(true);
    expect(isIntendedProduct(first(scan), intended, base.length)).toBe(true);
  });

  it('a 14-base 3′ match pcr does not prime at gives a second band of the predicted size', () => {
    const text = plantedAt(14);
    const doc = SeqDocument.create({ name: 'pUC19 planted', sequence: text, topology: 'circular' });
    // pcr's rule wants fifteen bases: one band.
    expect(pcr(doc, pair(forward, reverse)).products).toHaveLength(1);
    expect(findAnnealingSites(text, 'circular', forward)).toHaveLength(1);

    const sites = findPartialSites(text, 'circular', forward);
    expect(sites).toHaveLength(2);
    const partial = sites.find((s) => !s.standard);
    expect(partial).toMatchObject({
      strand: 'reverse',
      range: { start: 1500, end: 1514 },
      annealLength: 14,
      mismatches: 0,
    });
    expect(partial?.dg).toBeLessThanOrEqual(SECONDARY_DEFAULTS.maxDg);
    expect(partial?.dg).toBe(
      partialSiteEnergy(text, forward, 'reverse', { start: 1500, end: 1514 }),
    );

    const scan = secondaryProducts(text, 'circular', pair(forward, reverse));
    const extra = scan.products.filter((p) => !isIntendedProduct(p, intended, text.length));
    expect(extra).toHaveLength(1);
    // From the forward primer's first base at 400 to the planted site's last at 1514,
    // and the primer's other eight bases as a tail.
    expect(extra[0]?.length).toBe(1514 - 400 + (forward.length - 14));
    expect(extra[0] === undefined ? '' : who(extra[0])).toBe('F+F');
    expect(extra[0]?.standard).toBe(false);
    expect(extra[0]?.templateRange).toEqual({ start: 400, end: 1514 });
    // The wanted product is listed first: it is the more stably primed.
    expect(isIntendedProduct(first(scan), intended, text.length)).toBe(true);
  });

  it('a 9-base match is no site, whatever its bases', () => {
    const text = plantedAt(9);
    expect(findPartialSites(text, 'circular', forward)).toHaveLength(1);
    expect(secondaryProducts(text, 'circular', pair(forward, reverse)).products).toHaveLength(1);
  });

  it('a weak site is kept or dropped by maxDg alone', () => {
    const text = plantedAt(12);
    const dg = partialSiteEnergy(text, forward, 'reverse', { start: 1500, end: 1512 });
    expect(dg).toBeLessThan(0);
    expect(findPartialSites(text, 'circular', forward, { maxDg: dg })).toHaveLength(2);
    expect(findPartialSites(text, 'circular', forward, { maxDg: dg - 0.01 })).toHaveLength(1);
  });

  it('leaves out a product longer than maxProduct, and counts those past maxProducts', () => {
    const text = plantedAt(14);
    const scan = secondaryProducts(text, 'circular', pair(forward, reverse), { maxProduct: 1000 });
    expect(lengths(scan.products)).toEqual([524]);
    expect(scan.sites).toHaveLength(3);
    const capped = secondaryProducts(text, 'circular', pair(forward, reverse), { maxProducts: 1 });
    expect(capped.products).toHaveLength(1);
    expect(capped.hidden).toBe(1);
  });

  it('gives the same products wherever the circle is numbered from', () => {
    const text = plantedAt(14);
    const want = lengths(secondaryProducts(text, 'circular', pair(forward, reverse)).products);
    // Origins inside the forward site, inside the planted site and between them.
    for (const origin of [410, 1507, 700, 2600]) {
      const turned = text.slice(origin) + text.slice(0, origin);
      const scan = secondaryProducts(turned, 'circular', pair(forward, reverse));
      expect(lengths(scan.products)).toEqual(want);
      for (const p of scan.products) {
        expect(p.templateRange.start).toBeGreaterThanOrEqual(0);
        expect(p.templateRange.start).toBeLessThan(text.length);
        expect(p.templateRange.end - p.templateRange.start).toBeLessThanOrEqual(text.length);
      }
    }
  });

  it('on a line, the product over the origin is gone and the others stay', () => {
    const text = plantedAt(14);
    const turned = text.slice(700) + text.slice(0, 700);
    // The line starts between the forward site and the planted one.
    const scan = secondaryProducts(turned, 'linear', pair(forward, reverse));
    expect(scan.products).toHaveLength(0);
    expect(scan.sites).toHaveLength(3);
  });

  it('counts one oligo given twice under one name once, and a primer alone', () => {
    const text = plantedAt(14);
    const twice = secondaryProducts(text, 'circular', [
      { name: 'F', sequence: forward },
      { name: 'F', sequence: forward.toLowerCase() },
    ]);
    expect(twice.sites).toHaveLength(2);
    expect(lengths(twice.products)).toEqual([1514 - 400 + 8]);
    expect(secondaryProducts(text, 'circular', []).products).toEqual([]);
    expect(secondaryProducts('', 'circular', pair(forward, reverse)).sites).toEqual([]);
  });
});

describe('designed pairs stay quiet', () => {
  // A slice of the measurement in item 160 (305 pairs on twelve plasmids, none lit).
  it.each([
    ['pUC19', (): SeqDocument => parse(L09137, 'pUC19'), 1300],
    ['pLig-Vector', (): SeqDocument => tut('pLig-Vector'), 600],
  ] as const)(
    'on %s only the wanted product is predicted',
    (_name, load, start) => {
      const doc = load();
      const text = doc.sequence.toString();
      const pairs = designPrimers(text, doc.topology, { start, end: start + 300 }, { maxPairs: 5 });
      expect(pairs.length).toBeGreaterThan(0);
      for (const p of pairs) {
        const scan = secondaryProducts(
          text,
          doc.topology,
          pair(p.forward.sequence, p.reverse.sequence),
        );
        expect(lengths(scan.products)).toEqual([p.productLength]);
        expect(
          isIntendedProduct(
            first(scan),
            { forward: p.forwardSite, reverse: p.reverseSite },
            doc.length,
          ),
        ).toBe(true);
      }
    },
    60_000,
  );
});
