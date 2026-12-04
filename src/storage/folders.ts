/**
 * Folders (#491, item 166): a name on a stored document, one per document, a
 * note about this browser's storage like the name in History. A document with
 * none is Unfiled. This file is the pure part: names, counts and filtering.
 * Nothing here is written to a file or a link.
 */

/** The longest folder name kept; a longer one is cut. */
export const MAX_FOLDER_NAME = 60;

/**
 * A folder name as typed, made storable: runs of white space become one
 * space, the ends are trimmed, and a name past `MAX_FOLDER_NAME` is cut.
 * Null for a name with nothing in it (or no name at all).
 */
export function normalizeFolderName(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const name = raw.replace(/\s+/g, ' ').trim().slice(0, MAX_FOLDER_NAME).trim();
  return name === '' ? null : name;
}

/** Whether two folder names are the same folder: the case is not told apart. */
export function sameFolder(a: string, b: string): boolean {
  return a.toLowerCase() === b.toLowerCase();
}

/**
 * The name to store for a typed one: the spelling of the folder that is
 * already there when it differs only in case ("parts" joins "Parts"), else
 * the normalised name. Null for an empty name.
 */
export function resolveFolderName(existing: readonly string[], typed: unknown): string | null {
  const name = normalizeFolderName(typed);
  if (name === null) return null;
  return existing.find((e) => sameFolder(e, name)) ?? name;
}

/** What a listing is narrowed to by folder. */
export type FolderFilter =
  | { readonly kind: 'all' }
  | { readonly kind: 'unfiled' }
  | { readonly kind: 'folder'; readonly name: string };

export const ALL_FILES: FolderFilter = { kind: 'all' };
export const UNFILED: FolderFilter = { kind: 'unfiled' };

interface Filed {
  readonly folder?: string | undefined;
}

/** The rows a filter lets through, in the order given. */
export function filterByFolder<T extends Filed>(rows: readonly T[], filter: FolderFilter): T[] {
  switch (filter.kind) {
    case 'all':
      return [...rows];
    case 'unfiled':
      return rows.filter((r) => r.folder === undefined);
    case 'folder':
      return rows.filter((r) => r.folder === filter.name);
  }
}

export interface FolderCount {
  readonly name: string;
  readonly count: number;
}

/**
 * The folders in use and how many documents each holds, by name (numbers in
 * names ordered as numbers), and how many documents are Unfiled. A folder
 * exists only while it holds a document.
 */
export function folderCounts(rows: readonly Filed[]): {
  readonly folders: FolderCount[];
  readonly unfiled: number;
} {
  const counts = new Map<string, number>();
  let unfiled = 0;
  for (const r of rows) {
    if (r.folder === undefined) unfiled++;
    else counts.set(r.folder, (counts.get(r.folder) ?? 0) + 1);
  }
  const folders = [...counts]
    .map(([name, count]) => ({ name, count }))
    .sort((a, b) =>
      a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }),
    );
  return { folders, unfiled };
}
