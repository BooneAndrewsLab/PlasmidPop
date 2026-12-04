/**
 * File names for the entries of an archive, safe for a path and each its
 * own (#491 stage B, taken out of the cloning zip's naming). Pure.
 */

export interface NamedFile {
  /** What the file is about: a document's or a row's name, as the user sees it. */
  readonly name: string;
  /** Without the dot: `gb`, `gp`. */
  readonly extension: string;
}

/**
 * The name each entry is written under: its name with anything a path does
 * not like turned to `_`, no leading or trailing dots or underscores, the
 * `fallback` for a name with nothing left, and `_2`, `_3`… added to a name
 * another entry already has (case aside, since a Windows or macOS extract
 * would otherwise merge them).
 */
export function uniqueFileNames(files: readonly NamedFile[], fallback: string): string[] {
  const used = new Set<string>();
  return files.map(({ name, extension }) => {
    const stem = name.replace(/[^\w.+-]+/g, '_').replace(/^[._]+|[._]+$/g, '') || fallback;
    let candidate = stem;
    for (let n = 2; used.has(`${candidate}.${extension}`.toLowerCase()); n++) {
      candidate = `${stem}_${String(n)}`;
    }
    used.add(`${candidate}.${extension}`.toLowerCase());
    return `${candidate}.${extension}`;
  });
}
