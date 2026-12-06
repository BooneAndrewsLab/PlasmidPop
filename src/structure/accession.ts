/**
 * UniProt accessions for the structure panel (#363, item 304). The one thing
 * that may be sent to the AlphaFold DB is an accession, either typed by the
 * user or read from a `db_xref` the feature already carries. Nothing is
 * looked up from a sequence.
 */

import { type Feature, qualifierValues } from '../core/features';

/**
 * UniProt's documented accession syntax: a six-character form
 * (`[OPQ][0-9][A-Z0-9]{3}[0-9]`, or `[A-NR-Z][0-9]([A-Z][A-Z0-9]{2}[0-9]){1,2}`
 * for the longer ten-character one, where the six-character form is the
 * `{1}` case).
 */
const UNIPROT_ACCESSION =
  /^(?:[OPQ][0-9][A-Z0-9]{3}[0-9]|[A-NR-Z][0-9](?:[A-Z][A-Z0-9]{2}[0-9]){1,2})$/;

/** Whether `text` is, exactly, a UniProt accession (no isoform suffix, upper case). */
export function isUniProtAccession(text: string): boolean {
  return UNIPROT_ACCESSION.test(text);
}

/**
 * The accession in what a user typed: trimmed and upper-cased, with a
 * canonical-isoform suffix (`-1`) dropped, or `null` when it is not one.
 * AlphaFold DB models the canonical sequence only, so other isoforms are
 * refused rather than silently answered with the canonical model.
 */
export function normaliseAccession(typed: string): string | null {
  const text = typed.trim().toUpperCase();
  const accession = text.endsWith('-1') ? text.slice(0, -2) : text;
  return isUniProtAccession(accession) ? accession : null;
}

const UNIPROT_DATABASES = ['UniProtKB/Swiss-Prot', 'UniProtKB/TrEMBL'];

/**
 * The first UniProt accession in a feature's `db_xref` qualifiers
 * (`UniProtKB/Swiss-Prot:P69905`, `UniProtKB/TrEMBL:A0A024R4E5`), or `null`.
 * A value that does not parse as an accession is skipped, not trusted.
 */
export function uniProtAccessionOf(feature: Feature): string | null {
  for (const value of qualifierValues(feature, 'db_xref')) {
    const colon = value.indexOf(':');
    if (colon < 0) continue;
    const database = value.slice(0, colon).trim();
    if (!UNIPROT_DATABASES.some((d) => d.toLowerCase() === database.toLowerCase())) continue;
    const accession = normaliseAccession(value.slice(colon + 1));
    if (accession !== null) return accession;
  }
  return null;
}
