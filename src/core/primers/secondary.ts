import { type Strand } from '../features';
import { type Range, type Topology, wrapPosition } from '../range';
import { reverseComplement } from '../sequence';
import {
  ANNEAL_DEFAULTS,
  type AnnealIndex,
  type AnnealingSite,
  buildAnnealIndex,
  cleanPrimer,
  findAnnealingSites,
  pairsWithCode,
} from './anneal';
import { dimerEnergy } from './structure';

/**
 * Secondary PCR products from partial annealing sites (#364, item 160).
 *
 * `pcr` primes wherever fifteen 3′ bases match with two mismatches at most
 * (`findAnnealingSites`), and the designers call a primer specific by the
 * same rule (#351). A primer is held down by less than that: a dozen G/C
 * -rich 3′ bases, or twenty with four mismatches. This scan finds those
 * sites, on both strands of the template, and pairs them into the products
 * a tube could give beside the wanted one.
 *
 * It is a check. It adds a report and changes no site, product or design
 * that `pcr`, `annealsElsewhere` or the designers give.
 *
 * **A partial site** is a gapless alignment of the primer's 3′ end:
 *
 * 1. the last `exactThreePrime` bases pair exactly, since a polymerase
 *    extends a paired 3′ end;
 * 2. walking back from there, the annealed part is the longest stretch
 *    that ends on a pair and holds no more than `maxMismatches` mismatches
 *    (`findAnnealingSites`' own walk, with looser bounds), at least
 *    `minAnneal` bases;
 * 3. the duplex of that part with the template strand under it is at or
 *    below `maxDg` kcal/mol by `dimerEnergy` (item 124), the model the
 *    dimer checks use; no other thermodynamics is introduced.
 *
 * A site `pcr` itself primes at is always kept and marked `standard`, so
 * the products are those of every site either rule finds.
 */

export interface SecondaryOptions {
  /** Bases at the 3′ end that must pair exactly. */
  readonly exactThreePrime?: number;
  /** Mismatches tolerated in the annealed part. */
  readonly maxMismatches?: number;
  /** Shortest annealed part worth scoring. */
  readonly minAnneal?: number;
  /** A partial site's duplex must be at or below this, kcal/mol. */
  readonly maxDg?: number;
  /** Longest product reported, primers and tails included. */
  readonly maxProduct?: number;
  /** How many products are built, strongest first. */
  readonly maxProducts?: number;
}

/**
 * The thresholds, measured and argued in `docs/design/160-secondary-products.md`.
 *
 * - `exactThreePrime` 5: `pcr`'s own anchor, so the two rules differ only
 *   in what holds the rest of the primer down.
 * - `maxMismatches` 4: a bound on the walk, not the test; ΔG is the test.
 * - `minAnneal` 10: a floor of its own. A G/C-only nonamer scores under
 *   `maxDg`, and nine bases are not taken to hold a primer.
 * - `maxDg` −11 kcal/mol: a perfect 3′ match of 13 or 14 bases of even
 *   composition, about half of what a designed primer has at its own site,
 *   and what chance gives a primer about once in 5 Mb of strand searched.
 * - `maxProduct` 5,000 bp: what a weakly primed product is taken to reach;
 *   a caller that knows a longer wanted product passes its length.
 */
export const SECONDARY_DEFAULTS: Required<SecondaryOptions> = {
  exactThreePrime: ANNEAL_DEFAULTS.exactThreePrime,
  maxMismatches: 4,
  minAnneal: 10,
  maxDg: -11,
  maxProduct: 5_000,
  maxProducts: 12,
};

/** Where a primer would anneal by its 3′ end, with the stability of the duplex there. */
export interface PartialSite {
  /** The whole primer, cleaned. */
  readonly primer: string;
  /** `forward` lies along the top strand and extends rightwards. */
  readonly strand: Strand;
  /** Template bases under the annealed 3′ part, unrolled forward coordinates, 0-based half-open. */
  readonly range: Range;
  /** How many 3′ bases anneal; `range` is this long. */
  readonly annealLength: number;
  /** Mismatches inside the annealed part. */
  readonly mismatches: number;
  /** ΔG of the annealed part on the template, kcal/mol, 0 or less (`dimerEnergy`). */
  readonly dg: number;
  /** Whether `pcr`'s own rule (`findAnnealingSites` defaults) primes here too. */
  readonly standard: boolean;
}

/**
 * Position of a site's 3′ end, the base a polymerase extends from, as a
 * boundary in forward coordinates wrapped onto the template: the end of a
 * forward site, the start of a reverse one.
 */
export function threePrimeEnd(
  site: { readonly range: Range; readonly strand: Strand },
  seqLength: number,
): number {
  const at = site.strand === 'forward' ? site.range.end : site.range.start;
  return seqLength > 0 ? wrapPosition(at, seqLength) : at;
}

const siteKey = (site: { readonly range: Range; readonly strand: Strand }, L: number): string =>
  `${site.strand}:${threePrimeEnd(site, L)}`;

/**
 * ΔG of the primer's annealed part on the template under `range`. The
 * partner handed to `dimerEnergy` is the template strand the primer lies
 * on, so mismatches cost what that model says an interior loop costs. A
 * degenerate code takes the template's base where it pairs (the molecule of
 * the mix that anneals there, as `findAnnealingSites` resolves it); a
 * template N pairs with nothing here.
 */
export function partialSiteEnergy(
  sequence: string,
  primer: string,
  strand: Strand,
  range: Range,
): number {
  const L = sequence.length;
  const length = range.end - range.start;
  if (L === 0 || length <= 0) return 0;
  let window = '';
  for (let i = range.start; i < range.end; i++) {
    window += sequence.charAt(wrapPosition(i, L)).toUpperCase();
  }
  // What the primer would read if it matched throughout, 5′ to 3′.
  const target = strand === 'forward' ? window : reverseComplement(window);
  const p = cleanPrimer(primer);
  const part = p.slice(Math.max(0, p.length - length));
  let resolved = '';
  for (let i = 0; i < part.length; i++) {
    const code = part.charAt(i);
    const base = target.charAt(target.length - part.length + i);
    resolved += /[ACGT]/.test(code) || !pairsWithCode(base, code) ? code : base;
  }
  return dimerEnergy(resolved, reverseComplement(target));
}

/** The last template indexed: a pair, or a table of pairs, asks about several primers on one. */
let indexed: AnnealIndex | null = null;

function annealIndex(sequence: string, topology: Topology, exact: number): AnnealIndex | null {
  if (
    indexed?.sequence !== sequence ||
    indexed.topology !== topology ||
    indexed.k !== Math.min(exact, 5)
  ) {
    indexed = buildAnnealIndex(sequence, topology, exact);
  }
  return indexed;
}

/**
 * Every place `primer` would anneal by its 3′ end on either strand, by the
 * partial rule above or by `pcr`'s. Only the places the 3′ anchor stands at
 * are tried (`buildAnnealIndex`); `secondary.oracle.test.ts` holds a scan
 * of every window that must agree with it exactly.
 */
export function findPartialSites(
  sequence: string,
  topology: Topology,
  primer: string,
  options: SecondaryOptions = {},
): PartialSite[] {
  const opts = { ...SECONDARY_DEFAULTS, ...options };
  const L = sequence.length;
  if (L === 0) return [];
  const p = cleanPrimer(primer);
  const index = annealIndex(sequence, topology, opts.exactThreePrime);
  const standard = new Map<string, AnnealingSite>();
  for (const s of findAnnealingSites(sequence, topology, p, {}, index)) {
    standard.set(siteKey(s, L), s);
  }
  const out: PartialSite[] = [];
  const seen = new Set<string>();
  const loose = findAnnealingSites(
    sequence,
    topology,
    p,
    {
      minAnneal: opts.minAnneal,
      maxMismatches: opts.maxMismatches,
      exactThreePrime: opts.exactThreePrime,
    },
    index,
  );
  const keep = (s: AnnealingSite, isStandard: boolean): void => {
    const dg = partialSiteEnergy(sequence, p, s.strand, s.range);
    if (!isStandard && dg > opts.maxDg) return;
    seen.add(siteKey(s, L));
    out.push({
      primer: p,
      strand: s.strand,
      range: s.range,
      annealLength: s.annealLength,
      mismatches: s.mismatches,
      dg,
      standard: isStandard,
    });
  };
  for (const s of loose) keep(s, standard.has(siteKey(s, L)));
  // A site only `pcr`'s rule finds (bounds tighter than its own were asked for) is still a site.
  for (const [key, s] of standard) if (!seen.has(key)) keep(s, true);
  out.sort((a, b) => a.range.start - b.range.start || a.strand.localeCompare(b.strand));
  return out;
}

/** One of the oligos in the tube. */
export interface SecondaryPrimer {
  readonly name: string;
  readonly sequence: string;
}

/** A partial site, and which primer made it. */
export interface SecondarySite extends PartialSite {
  readonly name: string;
}

/** A product two annealing sites would give. */
export interface SecondaryProduct {
  /** The site priming rightwards, and the one priming leftwards. */
  readonly forward: SecondarySite;
  readonly reverse: SecondarySite;
  /** Length of the product, the whole of both primers included. */
  readonly length: number;
  /**
   * The stretch of template copied, unrolled forward coordinates, from the
   * forward site's first annealed base to the reverse site's last; the
   * whole circle at most.
   */
  readonly templateRange: Range;
  /** ΔG of the weaker of its two sites, kcal/mol: what limits it. */
  readonly dg: number;
  /** Whether both sites are `pcr`'s own, so that `pcr` makes this product too. */
  readonly standard: boolean;
}

export interface SecondaryScan {
  /** Every site of every primer, in template order. */
  readonly sites: readonly SecondarySite[];
  /** Every product within `maxProduct`, the most stably primed first. */
  readonly products: readonly SecondaryProduct[];
  /** Products past `maxProducts`, which are not listed. */
  readonly hidden: number;
}

/**
 * Every product the primers' sites would give on the template: a site
 * priming rightwards and one priming leftwards, facing each other within
 * `maxProduct` (one primer may make both, and prime itself). On a circle the
 * two always face each other one way round, so back-to-back sites give the
 * long product, as in `pcr`. Two sites lying on top of each other, each
 * 3′ end inside the other's annealed part, give nothing.
 *
 * The wanted product is in the list with the rest; `isIntendedProduct` tells
 * it apart, and `standard` marks what `pcr` draws already.
 */
export function secondaryProducts(
  sequence: string,
  topology: Topology,
  primers: readonly SecondaryPrimer[],
  options: SecondaryOptions = {},
): SecondaryScan {
  const opts = { ...SECONDARY_DEFAULTS, ...options };
  const L = sequence.length;
  const circular = topology === 'circular';
  const sites: SecondarySite[] = [];
  const asked = new Set<string>();
  for (const primer of primers) {
    // The same oligo under the same name twice is one primer.
    const key = `${primer.name}\n${cleanPrimer(primer.sequence)}`;
    if (asked.has(key)) continue;
    asked.add(key);
    for (const site of findPartialSites(sequence, topology, primer.sequence, opts)) {
      sites.push({ ...site, name: primer.name });
    }
  }
  sites.sort((a, b) => a.range.start - b.range.start || a.strand.localeCompare(b.strand));

  const products: SecondaryProduct[] = [];
  for (const f of sites) {
    if (f.strand !== 'forward') continue;
    for (const r of sites) {
      if (r.strand !== 'reverse') continue;
      // Template bases between the two 3′ ends, the stretch neither primer supplies.
      let gap = threePrimeEnd(r, L) - threePrimeEnd(f, L);
      if (circular) {
        // How far the forward 3′ end lies past the reverse one. Within both
        // annealed parts, the primers face each other on top of one another.
        const past = wrapPosition(-gap, L);
        if (past > 0 && past <= Math.min(f.annealLength, r.annealLength)) continue;
        gap = wrapPosition(gap, L);
      } else if (gap < 0) continue;
      const length = f.primer.length + r.primer.length + gap;
      if (length > opts.maxProduct) continue;
      const span = f.annealLength + gap + r.annealLength;
      products.push({
        forward: f,
        reverse: r,
        length,
        templateRange: { start: f.range.start, end: f.range.start + Math.min(span, L) },
        dg: Math.max(f.dg, r.dg),
        standard: f.standard && r.standard,
      });
    }
  }
  products.sort(
    (a, b) =>
      a.dg - b.dg ||
      a.length - b.length ||
      a.forward.range.start - b.forward.range.start ||
      a.reverse.range.start - b.reverse.range.start,
  );
  const kept = products.slice(0, opts.maxProducts);
  return { sites, products: kept, hidden: products.length - kept.length };
}

/** A designed pair's own two sites: where its product is meant to come from. */
export interface IntendedSites {
  readonly forward: Range;
  readonly reverse: Range;
}

/**
 * Whether `product` is primed from the two sites a pair was designed at:
 * its forward site's 3′ end is the forward range's end and its reverse
 * site's 3′ end the reverse range's start. Sites are told apart by the 3′
 * end, as `annealsElsewhere` tells them.
 */
export function isIntendedProduct(
  product: SecondaryProduct,
  intended: IntendedSites,
  seqLength: number,
): boolean {
  return (
    threePrimeEnd(product.forward, seqLength) ===
      threePrimeEnd({ range: intended.forward, strand: 'forward' }, seqLength) &&
    threePrimeEnd(product.reverse, seqLength) ===
      threePrimeEnd({ range: intended.reverse, strand: 'reverse' }, seqLength)
  );
}

/** One tube to predict: its primers, and the longest product worth reporting if not the default. */
export interface SecondaryQuery {
  readonly primers: readonly SecondaryPrimer[];
  readonly maxProduct?: number;
}

/**
 * The cap for a reaction whose wanted product is `wanted` bases long: the
 * default, or the wanted product's own length where that is longer, since
 * the extension time is set for it and anything shorter is copied as well.
 */
export function secondaryReach(wanted: number): number {
  return Math.max(SECONDARY_DEFAULTS.maxProduct, wanted);
}

/** `secondaryProducts` for several tubes on one template, as the analysis worker answers it. */
export function scanSecondaryProducts(
  sequence: string,
  topology: Topology,
  queries: readonly SecondaryQuery[],
): SecondaryScan[] {
  return queries.map((q) =>
    secondaryProducts(
      sequence,
      topology,
      q.primers,
      q.maxProduct === undefined ? {} : { maxProduct: q.maxProduct },
    ),
  );
}
