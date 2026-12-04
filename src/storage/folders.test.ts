import {
  ALL_FILES,
  MAX_FOLDER_NAME,
  UNFILED,
  filterByFolder,
  folderCounts,
  normalizeFolderName,
  resolveFolderName,
  sameFolder,
} from './folders';

const row = (id: string, folder?: string) => ({ id, ...(folder === undefined ? {} : { folder }) });

describe('normalizeFolderName', () => {
  it('trims and folds runs of white space into one space', () => {
    expect(normalizeFolderName('  Cloning \t series\n 2  ')).toBe('Cloning series 2');
  });

  it('gives null for nothing, blank, or not a string', () => {
    expect(normalizeFolderName('')).toBeNull();
    expect(normalizeFolderName('  \n ')).toBeNull();
    expect(normalizeFolderName(undefined)).toBeNull();
    expect(normalizeFolderName(null)).toBeNull();
    expect(normalizeFolderName(7)).toBeNull();
  });

  it('cuts a name past the limit, and trims the cut', () => {
    const long = 'a'.repeat(MAX_FOLDER_NAME + 20);
    expect(normalizeFolderName(long)).toBe('a'.repeat(MAX_FOLDER_NAME));
    // The cut falls on a space: it is not kept.
    expect(normalizeFolderName(`${'a'.repeat(MAX_FOLDER_NAME - 1)} b`)).toBe(
      'a'.repeat(MAX_FOLDER_NAME - 1),
    );
    expect(normalizeFolderName('a'.repeat(MAX_FOLDER_NAME))).toHaveLength(MAX_FOLDER_NAME);
  });
});

describe('same folder, whatever the case', () => {
  it('compares without case', () => {
    expect(sameFolder('Parts', 'parts')).toBe(true);
    expect(sameFolder('Parts', 'Part')).toBe(false);
  });

  it('resolves a typed name to the spelling already there', () => {
    expect(resolveFolderName(['Parts', 'Vectors'], ' parts ')).toBe('Parts');
    expect(resolveFolderName(['Parts'], 'Final constructs')).toBe('Final constructs');
    expect(resolveFolderName(['Parts'], '   ')).toBeNull();
  });
});

describe('filterByFolder', () => {
  const rows = [row('a', 'Parts'), row('b'), row('c', 'Vectors'), row('d', 'Parts')];

  it('lets all through, the unfiled, or one folder, in order', () => {
    expect(filterByFolder(rows, ALL_FILES).map((r) => r.id)).toEqual(['a', 'b', 'c', 'd']);
    expect(filterByFolder(rows, UNFILED).map((r) => r.id)).toEqual(['b']);
    expect(filterByFolder(rows, { kind: 'folder', name: 'Parts' }).map((r) => r.id)).toEqual([
      'a',
      'd',
    ]);
    expect(filterByFolder(rows, { kind: 'folder', name: 'parts' })).toEqual([]);
  });

  it('does not give back the array it was given', () => {
    expect(filterByFolder(rows, ALL_FILES)).not.toBe(rows);
  });
});

describe('folderCounts', () => {
  it('counts each folder and the unfiled, folders by name with numbers as numbers', () => {
    const rows = [row('a', 'Set 10'), row('b'), row('c', 'Set 2'), row('d', 'Set 10'), row('e')];
    expect(folderCounts(rows)).toEqual({
      folders: [
        { name: 'Set 2', count: 1 },
        { name: 'Set 10', count: 2 },
      ],
      unfiled: 2,
    });
  });

  it('has no folders and no unfiled for nothing', () => {
    expect(folderCounts([])).toEqual({ folders: [], unfiled: 0 });
  });
});
