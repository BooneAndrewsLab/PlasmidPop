/**
 * The AlphaFold DB (EBI) client (#363, item 304). The second third-party host
 * the app talks to, and only when asked: `https://alphafold.ebi.ac.uk`, which
 * answers a browser directly (`Access-Control-Allow-Origin: *`, checked
 * 2026-12-05 for `/api/prediction/{accession}` and `/files/…`). What goes is
 * a UniProt accession in the URL path and nothing else: no sequence, no
 * cookies (`credentials: 'omit'`), no referrer.
 */

export const ALPHAFOLD_ORIGIN = 'https://alphafold.ebi.ac.uk';

/** A model file larger than this is refused as it arrives. */
export const MAX_MODEL_BYTES = 32 * 1024 * 1024;

export type StructureErrorKind =
  'no-model' | 'offline' | 'network' | 'server' | 'bad-answer' | 'too-large';

/** Why nothing could be shown. The message is written for the user. */
export class StructureError extends Error {
  readonly kind: StructureErrorKind;

  constructor(kind: StructureErrorKind, message: string) {
    super(message);
    this.name = 'StructureError';
    this.kind = kind;
  }
}

/** The prediction record's URL for a (validated) accession. */
export function predictionUrl(accession: string): string {
  return `${ALPHAFOLD_ORIGIN}/api/prediction/${encodeURIComponent(accession)}`;
}

/** What the viewer and the residue mapping need from a prediction record. */
export interface AlphaFoldModel {
  readonly accession: string;
  readonly entryId: string;
  /** The modelled residues, one letter each. */
  readonly sequence: string;
  /** UniProt number of the first modelled residue (1 unless it is a fragment). */
  readonly uniprotStart: number;
  readonly pdbUrl: string;
  readonly description: string | null;
  readonly organism: string | null;
}

function text(value: unknown): string | null {
  return typeof value === 'string' && value !== '' ? value : null;
}

/** Whether `url` is a file on the AlphaFold DB's own host, over https. */
export function isAlphaFoldFileUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    return parsed.origin === ALPHAFOLD_ORIGIN && parsed.pathname.startsWith('/files/');
  } catch {
    return false;
  }
}

/**
 * The model in an `/api/prediction/{accession}` answer (a JSON array, one
 * entry per model), or `null` when it has none we can use. The file URL is
 * taken from the answer, but only when it is on the AlphaFold DB's host.
 */
export function parsePrediction(json: unknown, accession: string): AlphaFoldModel | null {
  if (!Array.isArray(json)) return null;
  for (const entry of json as unknown[]) {
    if (typeof entry !== 'object' || entry === null) continue;
    const e = entry as Record<string, unknown>;
    const sequence = text(e['sequence']) ?? text(e['uniprotSequence']);
    const pdbUrl = text(e['pdbUrl']);
    const entryId = text(e['entryId']) ?? text(e['modelEntityId']);
    if (sequence === null || pdbUrl === null || entryId === null) continue;
    if (!isAlphaFoldFileUrl(pdbUrl)) continue;
    const start = e['sequenceStart'];
    return {
      accession,
      entryId,
      sequence,
      uniprotStart: typeof start === 'number' && Number.isInteger(start) && start >= 1 ? start : 1,
      pdbUrl,
      description: text(e['uniprotDescription']),
      organism: text(e['organismScientificName']),
    };
  }
  return null;
}

export interface FetchOptions {
  readonly signal?: AbortSignal;
  /** A stand-in for tests; the browser's own otherwise. */
  readonly fetch?: typeof globalThis.fetch;
}

function isOffline(): boolean {
  return typeof navigator !== 'undefined' && (navigator.onLine as boolean | undefined) === false;
}

async function get(url: string, options: FetchOptions): Promise<Response> {
  const doFetch = options.fetch ?? globalThis.fetch.bind(globalThis);
  try {
    return await doFetch(url, {
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
      ...(options.signal === undefined ? {} : { signal: options.signal }),
    });
  } catch (e) {
    if (e instanceof DOMException && e.name === 'AbortError') throw e;
    throw isOffline()
      ? new StructureError('offline', 'You are offline, so the model cannot be fetched.')
      : new StructureError(
          'network',
          'The AlphaFold DB could not be reached. Check the connection and try again.',
        );
  }
}

/** The prediction record for `accession`; throws `StructureError`. */
export async function fetchPrediction(
  accession: string,
  options: FetchOptions = {},
): Promise<AlphaFoldModel> {
  const response = await get(predictionUrl(accession), options);
  if (response.status === 404) {
    throw new StructureError(
      'no-model',
      `The AlphaFold DB has no model for ${accession}. Check the accession.`,
    );
  }
  if (!response.ok) {
    throw new StructureError(
      'server',
      `The AlphaFold DB answered with an error (${String(response.status)}). Try again later.`,
    );
  }
  let json: unknown;
  try {
    json = await response.json();
  } catch {
    throw new StructureError('bad-answer', 'The AlphaFold DB sent an answer that is not JSON.');
  }
  const model = parsePrediction(json, accession);
  if (model === null) {
    throw new StructureError('no-model', `The AlphaFold DB has no usable model for ${accession}.`);
  }
  return model;
}

/** The model's PDB text (pLDDT in the B-factor column); throws `StructureError`. */
export async function fetchModelFile(
  model: AlphaFoldModel,
  options: FetchOptions = {},
): Promise<string> {
  const response = await get(model.pdbUrl, options);
  if (response.status === 404) {
    throw new StructureError('no-model', `The model file for ${model.accession} was not found.`);
  }
  if (!response.ok) {
    throw new StructureError(
      'server',
      `The AlphaFold DB answered with an error (${String(response.status)}). Try again later.`,
    );
  }
  const declared = Number(response.headers.get('content-length') ?? '0');
  if (declared > MAX_MODEL_BYTES) {
    throw new StructureError('too-large', 'The model file is larger than this viewer accepts.');
  }
  const body = await response.text();
  if (body.length > MAX_MODEL_BYTES) {
    throw new StructureError('too-large', 'The model file is larger than this viewer accepts.');
  }
  if (!/^ATOM {2}/m.test(body)) {
    throw new StructureError('bad-answer', 'The model file has no atoms in it.');
  }
  return body;
}
