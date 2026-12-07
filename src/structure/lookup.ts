/**
 * Finding a UniProt accession for the Structure panel (#504, item 304). The
 * third request the app can make to a third party, made as the panel opens
 * for a CDS with a `/protein_id` (the identifier only): `https://rest.uniprot.org`, which answers a browser
 * directly (`Access-Control-Allow-Origin: *`, checked 2026-12-05). What is
 * sent is the CDS's `/protein_id` (the panel gives no gene or organism to
 * the lookup, though it can search by them) in the query string, never a sequence, no
 * cookies (`credentials: 'omit'`) and no referrer.
 *
 * A candidate is taken only if its UniProt sequence is the CDS's protein by
 * the same rules the panel highlights by (`matchModel`); otherwise nothing is
 * filled in.
 */

import { StructureError } from './alphafold';
import { normaliseAccession } from './accession';
import { matchModel } from './residues';

export const UNIPROT_ORIGIN = 'https://rest.uniprot.org';

/** Candidates asked for per query; a gene name shared by more is too ambiguous to trust. */
const PAGE_SIZE = 25;

/** What the record says about its protein; every field is optional. */
export interface LookupHints {
  /** `/protein_id` of the CDS, e.g. `NP_000198.2`. */
  readonly proteinId: string | null;
  /** `/gene` of the CDS. */
  readonly gene: string | null;
  /** The record's organism, e.g. `Homo sapiens`. */
  readonly organism: string | null;
}

export type LookupOutcome =
  | {
      readonly kind: 'found';
      readonly accession: string;
      readonly reviewed: boolean;
      readonly via: 'protein_id' | 'gene';
    }
  | { readonly kind: 'none'; readonly reason: string };

export interface LookupOptions {
  readonly signal?: AbortSignal;
  /** A stand-in for tests; the browser's own otherwise. */
  readonly fetch?: typeof globalThis.fetch;
  /** How long UniProt may take to answer; `UNIPROT_TIMEOUT_MS` otherwise. */
  readonly timeoutMs?: number;
}

/** A host that hangs would leave the panel on "Searching…" for minutes. */
export const UNIPROT_TIMEOUT_MS = 10_000;

interface Candidate {
  readonly accession: string;
  readonly reviewed: boolean;
  readonly sequence: string;
}

/** The identifier without its version (`NP_000198.2` -> `NP_000198`), or `null` if it is not one. */
export function proteinIdentifier(proteinId: string): string | null {
  const m = /^([A-Za-z]{1,4}_?\d{3,12})(?:\.\d+)?$/.exec(proteinId.trim());
  return m === null ? null : (m[1] ?? '').toUpperCase();
}

/** A name safe to put inside a double-quoted query term, or `null` when nothing is left. */
function quotable(text: string): string | null {
  const cleaned = text
    .replace(/[^\p{L}\p{N} ._\-/']/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return cleaned === '' ? null : cleaned;
}

/** The genus and species of an organism name (`Homo sapiens (human)` -> `Homo sapiens`). */
export function speciesOf(organism: string): string | null {
  const cleaned = quotable(organism.replace(/\(.*?\)/g, ' '));
  if (cleaned === null) return null;
  return cleaned.split(' ').slice(0, 2).join(' ');
}

/** The search query for an identifier, or `null`. Exposed for tests. */
export function identifierQuery(proteinId: string): string | null {
  const id = proteinIdentifier(proteinId);
  return id === null ? null : `xref:refseq-${id} OR xref:embl-${id}`;
}

/** The search query for a gene in an organism, or `null` when either is missing. */
export function geneQuery(gene: string, organism: string): string | null {
  const name = quotable(gene);
  const species = speciesOf(organism);
  if (name === null || species === null) return null;
  return `(gene_exact:"${name}") AND (organism_name:"${species}")`;
}

export function searchUrl(query: string): string {
  const params = new URLSearchParams({
    query,
    fields: 'accession,sequence,reviewed',
    format: 'json',
    size: String(PAGE_SIZE),
  });
  return `${UNIPROT_ORIGIN}/uniprotkb/search?${params.toString()}`;
}

function isOffline(): boolean {
  return typeof navigator !== 'undefined' && (navigator.onLine as boolean | undefined) === false;
}

/** The usable entries of a search answer. */
export function parseSearch(json: unknown): Candidate[] {
  if (typeof json !== 'object' || json === null) return [];
  const results = (json as Record<string, unknown>)['results'];
  if (!Array.isArray(results)) return [];
  const out: Candidate[] = [];
  for (const entry of results as unknown[]) {
    if (typeof entry !== 'object' || entry === null) continue;
    const e = entry as Record<string, unknown>;
    const accession = typeof e['primaryAccession'] === 'string' ? e['primaryAccession'] : '';
    const seq = e['sequence'];
    const sequence =
      typeof seq === 'object' && seq !== null
        ? (seq as Record<string, unknown>)['value']
        : undefined;
    if (normaliseAccession(accession) !== accession || typeof sequence !== 'string') continue;
    const type = typeof e['entryType'] === 'string' ? e['entryType'] : '';
    out.push({ accession, reviewed: type.includes('reviewed (Swiss-Prot)'), sequence });
  }
  return out;
}

async function getJson(
  url: string,
  doFetch: typeof globalThis.fetch,
  signal: AbortSignal | undefined,
  timeoutMs: number = UNIPROT_TIMEOUT_MS,
): Promise<unknown> {
  const timer = AbortSignal.timeout(timeoutMs);
  let response: Response;
  try {
    response = await doFetch(url, {
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
      signal: signal === undefined ? timer : AbortSignal.any([signal, timer]),
    });
  } catch (e) {
    // The user's own abort (a newer keystroke, a closed panel) stays silent;
    // the timeout is an answer of its own.
    if (signal?.aborted === true) throw e;
    if (timer.aborted) {
      throw new StructureError(
        'network',
        'UniProt did not answer in time. Try again later, or type the accession.',
      );
    }
    if (e instanceof DOMException && e.name === 'AbortError') throw e;
    throw isOffline()
      ? new StructureError('offline', 'You are offline, so UniProt cannot be searched.')
      : new StructureError(
          'network',
          'UniProt could not be reached. Check the connection and try again.',
        );
  }
  if (!response.ok) {
    throw new StructureError(
      'server',
      `UniProt answered with an error (${String(response.status)}). Try again later.`,
    );
  }
  try {
    return await response.json();
  } catch {
    throw new StructureError('bad-answer', 'UniProt sent an answer that is not JSON.');
  }
}

async function search(query: string, options: LookupOptions): Promise<Candidate[]> {
  const doFetch = options.fetch ?? globalThis.fetch.bind(globalThis);
  return parseSearch(await getJson(searchUrl(query), doFetch, options.signal, options.timeoutMs));
}

/**
 * The accession of the one candidate that is this protein: among those whose
 * sequence matches, the reviewed (Swiss-Prot) ones if any, else the
 * unreviewed (TrEMBL) ones; and only if exactly one is left in that tier.
 */
export function pickCandidate(
  protein: string,
  candidates: readonly Candidate[],
): { readonly accession: string; readonly reviewed: boolean } | 'ambiguous' | null {
  const matching = candidates.filter(
    (c) => matchModel(protein, { sequence: c.sequence, uniprotStart: 1 }).kind === 'match',
  );
  const reviewed = matching.filter((c) => c.reviewed);
  const tier = reviewed.length > 0 ? reviewed : matching;
  if (tier.length === 0) return null;
  const first = tier[0];
  if (tier.length > 1 || first === undefined) return 'ambiguous';
  return { accession: first.accession, reviewed: first.reviewed };
}

/**
 * Looks for the protein's accession by `/protein_id`, else by `/gene` and
 * organism; throws `StructureError` when UniProt cannot be asked or does not
 * answer sensibly, and answers `none` (with the reason) when no candidate is
 * confidently this protein.
 */
export async function lookupAccession(
  protein: string,
  hints: LookupHints,
  options: LookupOptions = {},
): Promise<LookupOutcome> {
  const queries: { via: 'protein_id' | 'gene'; query: string }[] = [];
  const byId = hints.proteinId === null ? null : identifierQuery(hints.proteinId);
  if (byId !== null) queries.push({ via: 'protein_id', query: byId });
  const byGene =
    hints.gene === null || hints.organism === null ? null : geneQuery(hints.gene, hints.organism);
  if (byGene !== null) queries.push({ via: 'gene', query: byGene });
  if (queries.length === 0) {
    return {
      kind: 'none',
      reason:
        'The feature has no /protein_id, and no /gene with the record’s organism, to look up.',
    };
  }
  let ambiguous = false;
  for (const { via, query } of queries) {
    const picked = pickCandidate(protein, await search(query, options));
    if (picked === 'ambiguous') ambiguous = true;
    else if (picked !== null) return { kind: 'found', ...picked, via };
  }
  return {
    kind: 'none',
    reason: ambiguous
      ? 'No confident match: several UniProt entries have this protein’s sequence. Type the accession.'
      : 'No confident match: UniProt has no entry whose sequence is this protein. Type the accession if you know it.',
  };
}

/** Suggestions are asked for from this many typed characters (#504). */
export const MIN_SUGGEST_QUERY = 3;
/** The pause after the last keystroke before a search is sent. */
export const SUGGEST_DEBOUNCE_MS = 400;
const SUGGESTIONS_SHOWN = 8;

export interface SuggestOptions extends LookupOptions {
  /** The CDS's protein length: entries of exactly this length are asked for first. */
  readonly length?: number;
  /**
   * More text of the record's own (its `/product`), searched as well while
   * the box still holds the feature's prefilled name.
   */
  readonly alsoText?: string | null;
}

/** One entry offered while the user types a gene or protein name. */
export interface Suggestion {
  readonly accession: string;
  readonly reviewed: boolean;
  readonly proteinName: string;
  readonly gene: string;
  readonly organism: string;
  readonly length: number;
}

/**
 * The search query for typed text: each word (letters, digits, `_` and `-`
 * only) must start a gene name or a protein name word. `null` below
 * `MIN_SUGGEST_QUERY` characters, or when nothing searchable is typed. An
 * accession needs no search, so a typed accession gives `null` too.
 */
export function suggestQuery(typed: string, alsoText: string | null = null): string | null {
  const text = typed.trim();
  if (text.length < MIN_SUGGEST_QUERY || normaliseAccession(text) !== null) return null;
  const words = text
    .split(/\s+/)
    .map((w) => w.replace(/[^\p{L}\p{N}_-]/gu, ''))
    .filter((w) => w !== '');
  if (words.length === 0 || words.join('').length < MIN_SUGGEST_QUERY) return null;
  const own = words.map((w) => `(gene:${w}* OR protein_name:${w}*)`).join(' AND ');
  const extra = alsoText === null ? null : suggestQuery(alsoText);
  return extra === null ? own : `(${own}) OR (${extra})`;
}

/** The same query restricted to proteins of exactly `length` residues. */
export function exactLengthQuery(query: string, length: number): string {
  return `(${query}) AND length:[${String(length)} TO ${String(length)}]`;
}

function suggestUrl(query: string): string {
  const params = new URLSearchParams({
    query,
    fields: 'accession,protein_name,gene_primary,organism_name,length,reviewed',
    format: 'json',
    size: String(PAGE_SIZE),
  });
  return `${UNIPROT_ORIGIN}/uniprotkb/search?${params.toString()}`;
}

function nameOf(description: unknown): string {
  if (typeof description !== 'object' || description === null) return '';
  const d = description as Record<string, unknown>;
  const holder: unknown =
    d['recommendedName'] ??
    (Array.isArray(d['submissionNames']) ? (d['submissionNames'] as unknown[])[0] : undefined);
  if (typeof holder !== 'object' || holder === null) return '';
  const full = (holder as Record<string, unknown>)['fullName'];
  const value =
    typeof full === 'object' && full !== null
      ? (full as Record<string, unknown>)['value']
      : undefined;
  return typeof value === 'string' ? value : '';
}

/** The usable entries of a suggestion answer. */
export function parseSuggestions(json: unknown): Suggestion[] {
  if (typeof json !== 'object' || json === null) return [];
  const results = (json as Record<string, unknown>)['results'];
  if (!Array.isArray(results)) return [];
  const out: Suggestion[] = [];
  for (const entry of results as unknown[]) {
    if (typeof entry !== 'object' || entry === null) continue;
    const e = entry as Record<string, unknown>;
    const accession = typeof e['primaryAccession'] === 'string' ? e['primaryAccession'] : '';
    if (normaliseAccession(accession) !== accession) continue;
    const genes = e['genes'];
    const first: unknown = Array.isArray(genes) ? genes[0] : undefined;
    const geneName =
      typeof first === 'object' && first !== null
        ? (first as Record<string, unknown>)['geneName']
        : undefined;
    const gene =
      typeof geneName === 'object' && geneName !== null
        ? (geneName as Record<string, unknown>)['value']
        : undefined;
    const organism = e['organism'];
    const sci =
      typeof organism === 'object' && organism !== null
        ? (organism as Record<string, unknown>)['scientificName']
        : undefined;
    const seq = e['sequence'];
    const length =
      typeof seq === 'object' && seq !== null
        ? (seq as Record<string, unknown>)['length']
        : undefined;
    const type = typeof e['entryType'] === 'string' ? e['entryType'] : '';
    out.push({
      accession,
      reviewed: type.includes('reviewed (Swiss-Prot)'),
      proteinName: nameOf(e['proteinDescription']),
      gene: typeof gene === 'string' ? gene : '',
      organism: typeof sci === 'string' ? sci : '',
      length: typeof length === 'number' ? length : 0,
    });
  }
  return out;
}

/**
 * Entries whose length is the protein's first (the strongest sign), then
 * reviewed before unreviewed, then those of the record's organism (compared
 * here in the browser: the organism is not sent), keeping UniProt's own order
 * otherwise; the first few.
 */
/** Whether the entry's gene is the typed word, or its protein name holds the typed or product text. */
function nameMatches(
  s: Suggestion,
  names: { readonly text: string; readonly product: string | null } | null,
): boolean {
  if (names === null) return false;
  const text = names.text.trim().toLowerCase();
  const product = names.product?.trim().toLowerCase() ?? '';
  const name = s.proteinName.toLowerCase();
  return (
    (text !== '' &&
      (s.gene.toLowerCase() === text || name.split(/[^\p{L}\p{N}]+/u).includes(text))) ||
    (product !== '' && name.includes(product))
  );
}

export function rankSuggestions(
  all: readonly Suggestion[],
  organism: string | null,
  length: number | null = null,
  names: { readonly text: string; readonly product: string | null } | null = null,
): Suggestion[] {
  const species = organism === null ? null : (speciesOf(organism)?.toLowerCase() ?? null);
  const score = (s: Suggestion): number =>
    (length !== null && s.length === length ? 8 : 0) +
    (nameMatches(s, names) ? 4 : 0) +
    (s.reviewed ? 2 : 0) +
    (species !== null && s.organism.toLowerCase() === species ? 1 : 0);
  return all
    .map((s, i) => ({ s, i }))
    .sort((a, b) => score(b.s) - score(a.s) || a.i - b.i)
    .slice(0, SUGGESTIONS_SHOWN)
    .map((x) => x.s);
}

/**
 * Entries for what the user typed, for the dropdown. Only the typed words go
 * out; `[]` (and no request) for text that is too short or is an accession.
 * Throws `StructureError` as `lookupAccession` does.
 */
export async function suggestAccessions(
  typed: string,
  options: SuggestOptions = {},
): Promise<Suggestion[]> {
  const query = suggestQuery(typed, options.alsoText ?? null);
  if (query === null) return [];
  const doFetch = options.fetch ?? globalThis.fetch.bind(globalThis);
  const ask = async (q: string): Promise<Suggestion[]> =>
    parseSuggestions(await getJson(suggestUrl(q), doFetch, options.signal, options.timeoutMs));
  const { length } = options;
  if (length === undefined || length <= 0) return ask(query);
  // The protein's own length is the strongest signal: those entries first,
  // then the rest of what the text matches.
  const exact = await ask(exactLengthQuery(query, length));
  if (exact.length >= SUGGESTIONS_SHOWN) return exact;
  const rest = await ask(query);
  const seen = new Set(exact.map((s) => s.accession));
  return [...exact, ...rest.filter((s) => !seen.has(s.accession))];
}
