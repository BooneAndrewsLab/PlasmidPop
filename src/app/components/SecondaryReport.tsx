import { type SecondaryProduct } from '@/core';

import {
  SECONDARY_LIMIT,
  SECONDARY_TIP,
  type SecondaryAnswer,
  describeSecondary,
} from './secondaryProducts';

interface ReportProps {
  readonly answer: SecondaryAnswer;
  /** The products to warn about, from the answer's scan; ignored while it is pending. */
  readonly products: readonly SecondaryProduct[];
  /** Products the scan left out as too many. */
  readonly hidden?: number;
  readonly seqLength: number;
  /** The list's class: the detail panes' `warns`, the sidebar's `panel__warnings`. */
  readonly variant?: 'detail' | 'panel';
  /** Whether to say so when nothing is predicted; a sidebar panel keeps quiet. */
  readonly sayNone?: boolean;
}

/**
 * The warning on a primer pair: each secondary product with its size and
 * the two sites that make it, or a line saying none is predicted.
 */
export function SecondaryReport({
  answer,
  products,
  hidden = 0,
  seqLength,
  variant = 'detail',
  sayNone = true,
}: ReportProps) {
  if (answer.failed) {
    return (
      <p className="panel__note panel__note--quiet" role="status">
        Secondary products could not be checked.
      </p>
    );
  }
  if (answer.scans === null) {
    return sayNone ? (
      <p className="panel__note panel__note--quiet" role="status">
        Checking for secondary products…
      </p>
    ) : null;
  }
  if (products.length === 0) {
    return sayNone ? (
      <p className="panel__note panel__note--quiet" role="status" data-tip={SECONDARY_TIP}>
        No secondary product predicted on this document.
      </p>
    ) : null;
  }
  return (
    <div className="secondary" role="status">
      <p className="secondary__head" data-tip={SECONDARY_TIP}>
        {products.length === 1
          ? 'A secondary product is predicted:'
          : `${products.length}${hidden > 0 ? ' or more' : ''} secondary products are predicted:`}
      </p>
      <ul
        className={variant === 'detail' ? 'warns' : 'panel__warnings'}
        aria-label="Secondary products"
      >
        {products.map((p, i) => (
          <li key={i} className={variant === 'detail' ? 'warns__warn' : undefined}>
            {describeSecondary(p, seqLength)}
          </li>
        ))}
      </ul>
      <p className="panel__note panel__note--quiet">{SECONDARY_LIMIT}</p>
    </div>
  );
}
