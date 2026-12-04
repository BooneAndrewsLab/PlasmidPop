import { type ZipEntry, writeZip } from '@/io';
import { type DocumentSummary } from '@/storage';

import { uniqueFileNames } from './fileNames';

/** A stored document and its GenBank text, as saved. */
export interface StoredText {
  readonly doc: Pick<DocumentSummary, 'name' | 'alphabet'>;
  readonly text: string;
}

/**
 * One GenBank file per document for the ZIP of a selection (#491, stage B):
 * named for the document, unique and safe for a path, `.gp` for a protein as
 * a download of it is. The text is what the document was saved as, written
 * by the GenBank writer.
 */
export function storedZipEntries(items: readonly StoredText[]): ZipEntry[] {
  const names = uniqueFileNames(
    items.map(({ doc }) => ({
      name: doc.name,
      extension: doc.alphabet === 'protein' ? 'gp' : 'gb',
    })),
    'document',
  );
  const encoder = new TextEncoder();
  return items.map(({ text }, i) => ({
    path: names[i] ?? `document_${String(i + 1)}.gb`,
    data: encoder.encode(text),
  }));
}

/** The ZIP of a selection, one GenBank file per document. */
export function storedZip(items: readonly StoredText[]): Uint8Array {
  return writeZip(storedZipEntries(items));
}

/** What the ZIP of a selection is called: the day it was made, so several do not overwrite each other. */
export function storedZipFileName(now = new Date()): string {
  const pad = (n: number): string => String(n).padStart(2, '0');
  return `plasmidpop-files-${String(now.getFullYear())}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}.zip`;
}
