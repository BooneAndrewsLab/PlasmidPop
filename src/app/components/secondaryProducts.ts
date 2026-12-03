import { useEffect, useMemo, useState } from 'react';

import {
  type IntendedSites,
  type SecondaryProduct,
  type SecondaryQuery,
  type SecondaryScan,
  type SecondarySite,
  type SeqDocument,
  type Topology,
  formatDg,
  formatSpan,
  isIntendedProduct,
  scanSecondaryProducts,
} from '@/core';
import { analysisClient } from '@/workers/analysisClient';

/**
 * The secondary-product check as the panels show it (#364, item 160): the
 * scan, the products that are not the wanted one, and the wording that
 * names them. Shared by the Results page, the Clone check page and the PCR
 * panel, so the three say it the same way.
 */

export interface SecondaryAnswer {
  /** One scan per query, or null while the worker has not answered for these very queries. */
  readonly scans: readonly SecondaryScan[] | null;
  /** Whether the worker failed, so that nothing is claimed either way. */
  readonly failed: boolean;
}

const PENDING: SecondaryAnswer = { scans: null, failed: false };

/**
 * The longest template scanned where it is asked for, in a memo, as `pcr`
 * is in its panel. Measured (docs/perf-notes.md): 2.6 ms for a pair at
 * 50 kb with the template's index built, 10 ms without, which is what `pcr`
 * costs there itself. Anything longer goes to the analysis worker, so the
 * main thread never waits on a scan it cannot do within a frame.
 */
export const SECONDARY_INLINE_LIMIT = 50_000;

/**
 * Scans `doc` for the partial annealing sites of each query's primers and
 * the products they give: at once for a template up to
 * `SECONDARY_INLINE_LIMIT`, in the analysis worker past it. The answer is
 * for the document and queries passed now: a change of either shows as
 * pending until its own scan is back.
 */
export function useSecondaryProducts(
  doc: SeqDocument,
  queries: readonly SecondaryQuery[],
): SecondaryAnswer {
  const sequence = useMemo(() => doc.sequence.toString(), [doc]);
  const { topology } = doc;
  // The queries by value: a caller builds the list anew on every render.
  const key = useMemo(() => JSON.stringify(queries), [queries]);
  const inline = sequence.length <= SECONDARY_INLINE_LIMIT;
  const now = useMemo<SecondaryAnswer | null>(() => {
    const asked = JSON.parse(key) as SecondaryQuery[];
    if (asked.length === 0) return { scans: [], failed: false };
    if (!inline) return null;
    return { scans: scanSecondaryProducts(sequence, topology, asked), failed: false };
  }, [inline, sequence, topology, key]);
  const [answer, setAnswer] = useState<
    | {
        readonly sequence: string;
        readonly topology: Topology;
        readonly key: string;
        readonly result: SecondaryAnswer;
      }
    | undefined
  >(undefined);

  useEffect(() => {
    if (now !== null) return;
    const controller = new AbortController();
    const settle = (result: SecondaryAnswer): void => {
      if (!controller.signal.aborted) setAnswer({ sequence, topology, key, result });
    };
    analysisClient
      .secondaryProducts(sequence, topology, JSON.parse(key) as SecondaryQuery[], {
        signal: controller.signal,
      })
      .then(
        (scans) => {
          settle({ scans, failed: false });
        },
        () => {
          settle({ scans: null, failed: true });
        },
      );
    return () => {
      controller.abort();
    };
  }, [now, sequence, topology, key]);

  if (now !== null) return now;
  return answer?.sequence === sequence && answer.topology === topology && answer.key === key
    ? answer.result
    : PENDING;
}

/** The products of a scan that are not the one the pair was designed to give. */
export function unintendedProducts(
  scan: SecondaryScan,
  intended: IntendedSites,
  seqLength: number,
): SecondaryProduct[] {
  return scan.products.filter((p) => !isIntendedProduct(p, intended, seqLength));
}

function describeSite(site: SecondarySite, seqLength: number): string {
  const arrow = site.strand === 'forward' ? '→' : '←';
  const mismatches =
    site.mismatches === 0
      ? ''
      : `, ${site.mismatches} mismatch${site.mismatches === 1 ? '' : 'es'}`;
  return `${site.name} ${arrow} ${formatSpan(site.range, seqLength)} (${site.annealLength} of ${site.primer.length} nt${mismatches}, ΔG ${formatDg(site.dg)})`;
}

/** "1,310 bp: Fwd → 597–620 (24 of 24 nt, ΔG −22.5) and Fwd ← 1,332–1,351 (20 of 24 nt, 4 mismatches, ΔG −10.0)". */
export function describeSecondary(product: SecondaryProduct, seqLength: number): string {
  return `${product.length.toLocaleString()} bp: ${describeSite(product.forward, seqLength)} and ${describeSite(product.reverse, seqLength)}`;
}

/** What the check cannot see, said wherever it reports. */
export const SECONDARY_LIMIT =
  'Only this document is searched. Sites in a genome or in other DNA in the tube need Primer-BLAST.';

export const SECONDARY_TIP =
  'Places where a primer’s 3′ end pairs stably enough to be extended (ΔG by the dimer model), paired into the products they would give. ' +
  SECONDARY_LIMIT;
