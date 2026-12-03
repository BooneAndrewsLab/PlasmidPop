import { describe, expect, it, vi } from 'vitest';

import { type Strand } from '../features';
import { type Topology } from '../range';
import { reverseComplement } from '../sequence';
import { randomDna, randomInt, seededRandom } from '../../test/random';
import {
  type PartialSite,
  SECONDARY_DEFAULTS,
  type SecondaryOptions,
  findPartialSites,
  secondaryProducts,
} from './secondary';
import { dimerEnergy } from './structure';

// The oracle walks every window the slow way; on a loaded or slow CI runner a
// planted-template test passes 5 s. This is a timeout, not a timing assertion.
vi.setConfig({ testTimeout: 60_000 });

/**
 * The reference for the partial-site scan (#364, item 160). Primer3 has
 * nothing to compare with, so the oracle is the definition itself, written
 * the slow way and sharing no search code with `findPartialSites`: every
 * window of both strands is tried, the bottom strand by reading the reverse
 * complement of the whole template, positions by plain modular arithmetic,
 * pairing by its own table of the IUPAC codes. Only `dimerEnergy` is common
 * to both, which is the point: the model is item 124's and is not what is
 * under test here. The two must agree exactly, site for site.
 */

const CODES: Readonly<Record<string, string>> = {
  A: 'A',
  C: 'C',
  G: 'G',
  T: 'T',
  R: 'AG',
  Y: 'CT',
  S: 'CG',
  W: 'AT',
  K: 'GT',
  M: 'AC',
  B: 'CGT',
  D: 'AGT',
  H: 'ACT',
  V: 'ACG',
  N: 'ACGT',
};

/** A template base pairs under a primer code when every base it may be is one the code stands for. */
function pairs(templateBase: string, primerCode: string): boolean {
  const t = CODES[templateBase];
  const p = CODES[primerCode];
  if (t === undefined || p === undefined) return false;
  return t.split('').every((b) => p.includes(b));
}

interface Walk {
  readonly length: number;
  readonly mismatches: number;
}

/** The longest stretch from the 3′ end that ends on a pair within the bounds, or null. */
function walk(
  flags: readonly boolean[],
  exact: number,
  maxMismatches: number,
  minAnneal: number,
): Walk | null {
  if (flags.slice(0, exact).some((f) => !f)) return null;
  let length = 0;
  let counted = 0;
  let mismatches = 0;
  for (let i = 0; i < flags.length; i++) {
    if (flags[i] === true) {
      length = i + 1;
      counted = mismatches;
    } else if (++mismatches > maxMismatches) break;
  }
  return length >= minAnneal ? { length, mismatches: counted } : null;
}

type Found = Pick<PartialSite, 'strand' | 'annealLength' | 'mismatches' | 'dg' | 'standard'> & {
  readonly start: number;
};

function bruteForce(
  sequence: string,
  topology: Topology,
  primer: string,
  options: SecondaryOptions = {},
): Found[] {
  const opts = { ...SECONDARY_DEFAULTS, ...options };
  const top = sequence.toUpperCase();
  const L = top.length;
  const n = primer.length;
  const out: Found[] = [];
  for (const strand of ['forward', 'reverse'] as const satisfies readonly Strand[]) {
    // The strand the primer lies along, read 5′ to 3′ as the primer is.
    const along = strand === 'forward' ? top : reverseComplement(top);
    // `end`: the primer's 3′ base sits on along[end - 1].
    for (let end = 1; end <= L; end++) {
      const flags: boolean[] = [];
      const under: string[] = [];
      for (let i = 0; i < n; i++) {
        let at = end - 1 - i;
        if (at < 0) {
          if (topology === 'linear') break;
          at = ((at % L) + L) % L;
        }
        const base = along.charAt(at);
        under.push(base);
        flags.push(pairs(base, primer.charAt(n - 1 - i)));
      }
      const standard = n >= 15 ? walk(flags, 5, 2, 15) : null;
      const loose =
        n >= opts.minAnneal
          ? walk(flags, opts.exactThreePrime, opts.maxMismatches, opts.minAnneal)
          : null;
      const run = loose ?? standard;
      if (run === null) continue;
      // The primer's annealed part and what it would read if it matched, both 5′ to 3′.
      const target = under.slice(0, run.length).reverse().join('');
      const part = primer
        .slice(n - run.length)
        .split('')
        .map((code, i) => {
          const base = target.charAt(i);
          return 'ACGT'.includes(code) || !pairs(base, code) ? code : base;
        })
        .join('');
      const dg = dimerEnergy(part, reverseComplement(target));
      if (standard === null && dg > opts.maxDg) continue;
      // Back to forward coordinates: along[j] of the bottom strand is top[L - 1 - j].
      const first = end - run.length;
      const start = strand === 'forward' ? first : L - end;
      out.push({
        strand,
        start: ((start % L) + L) % L,
        annealLength: run.length,
        mismatches: run.mismatches,
        dg,
        standard: standard !== null,
      });
    }
  }
  return out.sort((a, b) => a.start - b.start || a.strand.localeCompare(b.strand));
}

function found(
  sequence: string,
  topology: Topology,
  primer: string,
  options: SecondaryOptions = {},
): Found[] {
  return findPartialSites(sequence, topology, primer, options)
    .map((s) => {
      expect(s.range.end - s.range.start).toBe(s.annealLength);
      expect(s.range.start).toBeGreaterThanOrEqual(0);
      expect(s.range.start).toBeLessThan(sequence.length);
      return {
        strand: s.strand,
        start: s.range.start,
        annealLength: s.annealLength,
        mismatches: s.mismatches,
        dg: s.dg,
        standard: s.standard,
      };
    })
    .sort((a, b) => a.start - b.start || a.strand.localeCompare(b.strand));
}

/** `bases` with `count` of them changed, never one of the last `keep`. */
function mutate(rand: () => number, bases: string, count: number, keep: number): string {
  const out = bases.split('');
  for (let c = 0; c < count; c++) {
    const at = randomInt(rand, 0, Math.max(1, out.length - keep));
    const was = out[at] ?? 'A';
    out[at] = 'ACGT'.replace(was, '').charAt(randomInt(rand, 0, 3));
  }
  return out.join('');
}

/**
 * A template with `primer` planted in it several times, each copy damaged
 * differently and on either strand, so that sites near every threshold
 * exist: chance alone gives almost none on a few kilobases.
 */
function planted(rand: () => number, length: number, primer: string, copies: number): string {
  let text = randomDna(rand, length);
  for (let c = 0; c < copies; c++) {
    // A short clean 3′ end, a long copy with a few mismatches, or one with many;
    // now and then a mismatch under the 3′ anchor, which is no site at all.
    const kind = randomInt(rand, 0, 3);
    const keep = kind === 0 ? randomInt(rand, 9, 17) : randomInt(rand, 14, primer.length + 1);
    const changes = kind === 0 ? randomInt(rand, 0, 2) : randomInt(rand, kind, kind * 3 + 1);
    let copy = mutate(
      rand,
      primer.slice(primer.length - keep),
      changes,
      rand() < 0.1 ? 0 : SECONDARY_DEFAULTS.exactThreePrime,
    );
    if (rand() < 0.5) copy = reverseComplement(copy);
    // Some copies over the origin, where a circle joins and a line ends.
    const at =
      rand() < 0.2
        ? (length - randomInt(rand, 1, copy.length)) % length
        : randomInt(rand, 0, length);
    const chars = text.split('');
    for (let i = 0; i < copy.length; i++) chars[(at + i) % length] = copy.charAt(i);
    text = chars.join('');
  }
  return text;
}

describe('findPartialSites against a scan of every window', () => {
  it('agrees on random templates with damaged copies of the primer planted in them', () => {
    const rand = seededRandom(364);
    let sites = 0;
    let partial = 0;
    for (let round = 0; round < 200; round++) {
      const primer = randomDna(rand, randomInt(rand, 16, 31));
      const length = randomInt(rand, 40, 1500);
      const text = planted(rand, length, primer, randomInt(rand, 0, 12));
      for (const topology of ['linear', 'circular'] as const) {
        const want = bruteForce(text, topology, primer);
        expect(found(text, topology, primer)).toEqual(want);
        sites += want.length;
        partial += want.filter((s) => !s.standard).length;
      }
    }
    // The comparison is not of empty lists.
    expect(sites).toBeGreaterThan(500);
    expect(partial).toBeGreaterThan(100);
  });

  it('agrees for other bounds than the defaults', () => {
    const rand = seededRandom(3640);
    let sites = 0;
    for (let round = 0; round < 40; round++) {
      const primer = randomDna(rand, randomInt(rand, 12, 28));
      const text = planted(rand, randomInt(rand, 60, 800), primer, randomInt(rand, 2, 10));
      const options: SecondaryOptions = {
        exactThreePrime: randomInt(rand, 1, 8),
        maxMismatches: randomInt(rand, 0, 7),
        minAnneal: randomInt(rand, 6, 22),
        maxDg: -randomInt(rand, 4, 20),
      };
      for (const topology of ['linear', 'circular'] as const) {
        const want = bruteForce(text, topology, primer, options);
        expect(found(text, topology, primer, options)).toEqual(want);
        sites += want.length;
      }
    }
    expect(sites).toBeGreaterThan(100);
  });

  it('agrees on repeats, base runs and low-complexity templates', () => {
    const rand = seededRandom(36400);
    const cases: readonly (readonly [string, string])[] = [
      // A tandem repeat of the primer's own 3′ end.
      ['GATTACAGGCTAGCTAGGATCCGCGC'.repeat(6), 'ACAGGCTAGCTAGGATCCGCGC'],
      // Base runs: every window is a seed.
      ['G'.repeat(120), 'GGGGGGGGGGGGGGGGGGGG'],
      ['GC'.repeat(80), 'GCGCGCGCGCGCGCGCGCGC'],
      ['AT'.repeat(80), 'ATATATATATATATATATATATAT'],
      // A palindrome anneals to both strands at one place.
      [`${randomDna(rand, 50)}GGATCCGAATTCGGATCC${randomDna(rand, 50)}`, 'GGATCCGAATTCGGATCC'],
      // A template shorter than the primer, and one barely longer.
      ['ACGTGGCTAGCTAGG', 'TTTTTACGTGGCTAGCTAGG'],
      ['CACGTGGCTAGCTAGGA', 'ACGTGGCTAGCTAGG'],
      // The site ends exactly at each tip of a line.
      [`ACGTGGCTAGCTAGGCC${randomDna(rand, 80)}GGCCTAGCTAGCCACGT`, 'ACGTGGCTAGCTAGGCC'],
    ];
    let sites = 0;
    for (const [text, primer] of cases) {
      for (const topology of ['linear', 'circular'] as const) {
        const want = bruteForce(text, topology, primer);
        expect(found(text, topology, primer)).toEqual(want);
        sites += want.length;
      }
    }
    expect(sites).toBeGreaterThan(50);
  });

  it('agrees with ambiguity codes in the primer and in the template', () => {
    const rand = seededRandom(364000);
    let sites = 0;
    for (let round = 0; round < 30; round++) {
      const plain = randomDna(rand, randomInt(rand, 18, 26));
      // Codes in the 5′ part and, sometimes, under the 3′ anchor.
      const coded = plain.split('');
      for (let c = 0; c < randomInt(rand, 1, 4); c++) {
        coded[randomInt(rand, 0, coded.length)] = 'RYSWKMBDHVN'.charAt(randomInt(rand, 0, 11));
      }
      const primer = coded.join('');
      const chars = planted(rand, randomInt(rand, 80, 600), plain, randomInt(rand, 3, 9)).split('');
      for (let c = 0; c < randomInt(rand, 0, 6); c++) {
        chars[randomInt(rand, 0, chars.length)] = 'NRYN'.charAt(randomInt(rand, 0, 4));
      }
      const text = chars.join('');
      for (const topology of ['linear', 'circular'] as const) {
        const want = bruteForce(text, topology, primer);
        expect(found(text, topology, primer)).toEqual(want);
        sites += want.length;
      }
    }
    expect(sites).toBeGreaterThan(60);
  });

  it('reads the template in either case', () => {
    const rand = seededRandom(7);
    const primer = randomDna(rand, 22);
    const text = planted(rand, 400, primer, 6);
    expect(found(text.toLowerCase(), 'circular', primer)).toEqual(
      bruteForce(text, 'circular', primer),
    );
  });
});

/**
 * The products, the slow way: the circle is unrolled three times over, the
 * forward site put in the middle copy, and each copy of the reverse site
 * tried for the nearest one the forward primer runs into.
 */
function bruteProducts(
  sequence: string,
  topology: Topology,
  primers: readonly string[],
  maxProduct: number,
): { readonly length: number; readonly dg: number; readonly standard: boolean }[] {
  const L = sequence.length;
  const sites = primers.flatMap((primer) =>
    bruteForce(sequence, topology, primer).map((s) => ({ ...s, n: primer.length })),
  );
  const out: { length: number; dg: number; standard: boolean }[] = [];
  for (const f of sites.filter((s) => s.strand === 'forward')) {
    // Half-open footprint of the annealed part, the forward one in the middle copy.
    const fStart = f.start + L;
    const fEnd = fStart + f.annealLength;
    for (const r of sites.filter((s) => s.strand === 'reverse')) {
      const copies = topology === 'circular' ? [0, 1, 2] : [1];
      let best: number | null = null;
      for (const copy of copies) {
        const rStart = r.start + copy * L;
        const rEnd = rStart + r.annealLength;
        // Each primer's 3′ base under the other's annealed part: on top of one another.
        const onTop = fEnd - 1 >= rStart && fEnd - 1 < rEnd && rStart >= fStart && rStart < fEnd;
        if (onTop) {
          best = null;
          break;
        }
        const gap = rStart - fEnd;
        if (gap >= 0 && (best === null || gap < best)) best = gap;
      }
      if (best === null) continue;
      const length = f.n + r.n + best;
      if (length > maxProduct) continue;
      out.push({ length, dg: Math.max(f.dg, r.dg), standard: f.standard && r.standard });
    }
  }
  return out.sort((a, b) => a.dg - b.dg || a.length - b.length);
}

describe('secondaryProducts against products built the slow way', () => {
  it('gives the same lengths, strengths and marks on planted templates', () => {
    const rand = seededRandom(3641);
    let products = 0;
    for (let round = 0; round < 150; round++) {
      const a = randomDna(rand, randomInt(rand, 17, 26));
      const b = randomDna(rand, randomInt(rand, 17, 26));
      const length = randomInt(rand, 60, 1200);
      let text = planted(rand, length, a, randomInt(rand, 3, 10));
      // The second primer's copies go into the same template.
      const withB = planted(rand, length, b, randomInt(rand, 3, 10));
      const half = randomInt(rand, 0, length);
      text = text.slice(0, half) + withB.slice(half);
      const maxProduct = randomInt(rand, 200, 2000);
      for (const topology of ['linear', 'circular'] as const) {
        const want = bruteProducts(text, topology, [a, b], maxProduct);
        const scan = secondaryProducts(
          text,
          topology,
          [
            { name: 'a', sequence: a },
            { name: 'b', sequence: b },
          ],
          { maxProduct, maxProducts: 10_000 },
        );
        expect(scan.hidden).toBe(0);
        expect(
          scan.products.map((p) => ({ length: p.length, dg: p.dg, standard: p.standard })),
        ).toEqual(want);
        products += want.length;
      }
    }
    expect(products).toBeGreaterThan(100);
  });

  it('agrees as two sites slide over each other on a small circle', () => {
    // The forward primer stays put and the reverse one is moved leftwards a
    // base at a time: apart, 3′ ends overlapping, on top of one another,
    // then past each other and back to back.
    const rand = seededRandom(36411);
    let refused = 0;
    let made = 0;
    for (const [fLen, rLen] of [
      [18, 24],
      [24, 18],
      [20, 20],
    ] as const) {
      const text = randomDna(rand, 140);
      const forward = text.slice(60, 60 + fLen);
      for (let shift = 0; shift <= fLen + rLen + 4; shift++) {
        const rStart = 60 + fLen + 2 - shift;
        const reverse = reverseComplement(text.slice(rStart, rStart + rLen));
        for (const topology of ['linear', 'circular'] as const) {
          const want = bruteProducts(text, topology, [forward, reverse], 1000);
          const scan = secondaryProducts(
            text,
            topology,
            [
              { name: 'f', sequence: forward },
              { name: 'r', sequence: reverse },
            ],
            { maxProduct: 1000 },
          );
          expect(
            scan.products.map((p) => ({ length: p.length, dg: p.dg, standard: p.standard })),
          ).toEqual(want);
          if (want.length === 0) refused++;
          else made++;
        }
      }
    }
    expect(refused).toBeGreaterThan(20);
    expect(made).toBeGreaterThan(20);
  });
});
