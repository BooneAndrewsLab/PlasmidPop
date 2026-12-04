import {
  type BrowseFilters,
  type Filterable,
  NO_FILTERS,
  UPDATED_DAYS,
  activeFilterCount,
  applyFilters,
  effectiveFamily,
  familiesOf,
  passesFilters,
} from './browseFilters';

const DAY = 24 * 60 * 60 * 1000;
const NOW = 1_000 * DAY;

const doc = (over: Partial<Filterable> = {}): Filterable => ({
  topology: 'circular',
  alphabet: 'nucleotide',
  updatedAt: NOW,
  ...over,
});
const only = (over: Partial<BrowseFilters>): BrowseFilters => ({ ...NO_FILTERS, ...over });

describe('passesFilters', () => {
  it('lets everything through with no filters', () => {
    expect(passesFilters(doc(), NO_FILTERS, NOW)).toBe(true);
    expect(passesFilters(doc({ alphabet: 'protein' }), NO_FILTERS, NOW)).toBe(true);
    expect(passesFilters(doc({ updatedAt: 0 }), NO_FILTERS, NOW)).toBe(true);
  });

  it('tells DNA from protein', () => {
    const dna = doc();
    const protein = doc({ alphabet: 'protein', topology: 'linear' });
    expect(passesFilters(dna, only({ molecule: 'dna' }), NOW)).toBe(true);
    expect(passesFilters(protein, only({ molecule: 'dna' }), NOW)).toBe(false);
    expect(passesFilters(dna, only({ molecule: 'protein' }), NOW)).toBe(false);
    expect(passesFilters(protein, only({ molecule: 'protein' }), NOW)).toBe(true);
  });

  it('filters by topology and leaves proteins out of either choice', () => {
    const circular = doc();
    const linear = doc({ topology: 'linear' });
    const protein = doc({ alphabet: 'protein', topology: 'linear' });
    expect(passesFilters(circular, only({ topology: 'circular' }), NOW)).toBe(true);
    expect(passesFilters(linear, only({ topology: 'circular' }), NOW)).toBe(false);
    expect(passesFilters(linear, only({ topology: 'linear' }), NOW)).toBe(true);
    expect(passesFilters(circular, only({ topology: 'linear' }), NOW)).toBe(false);
    expect(passesFilters(protein, only({ topology: 'linear' }), NOW)).toBe(false);
    expect(passesFilters(protein, only({ topology: 'circular' }), NOW)).toBe(false);
  });

  it('puts the edges of the updated ranges on the side the label says', () => {
    const at = (days: number): Filterable => doc({ updatedAt: NOW - days * DAY });
    // "Past day" etc. reach back that many days, the boundary included.
    expect(passesFilters(at(1), only({ updated: 'day' }), NOW)).toBe(true);
    expect(passesFilters(doc({ updatedAt: NOW - DAY - 1 }), only({ updated: 'day' }), NOW)).toBe(
      false,
    );
    expect(passesFilters(at(UPDATED_DAYS.week), only({ updated: 'week' }), NOW)).toBe(true);
    expect(passesFilters(at(8), only({ updated: 'week' }), NOW)).toBe(false);
    expect(passesFilters(at(30), only({ updated: 'month' }), NOW)).toBe(true);
    expect(passesFilters(at(31), only({ updated: 'month' }), NOW)).toBe(false);
    // "Older" is strictly past a month, so a document is in "month" or "older", never both.
    expect(passesFilters(at(30), only({ updated: 'older' }), NOW)).toBe(false);
    expect(passesFilters(at(31), only({ updated: 'older' }), NOW)).toBe(true);
  });

  it('keeps the members of one family', () => {
    const a = doc({ parentChecksum: 'A' });
    const b = doc({ parentChecksum: 'B' });
    const none = doc();
    const f = only({ family: 'A' });
    expect(passesFilters(a, f, NOW)).toBe(true);
    expect(passesFilters(b, f, NOW)).toBe(false);
    expect(passesFilters(none, f, NOW)).toBe(false);
  });

  it('needs every choice to hold', () => {
    const f = only({ molecule: 'dna', topology: 'circular', updated: 'week', family: 'A' });
    const ok = doc({ parentChecksum: 'A', updatedAt: NOW - DAY });
    expect(passesFilters(ok, f, NOW)).toBe(true);
    expect(passesFilters({ ...ok, topology: 'linear' }, f, NOW)).toBe(false);
    expect(passesFilters({ ...ok, updatedAt: NOW - 9 * DAY }, f, NOW)).toBe(false);
    expect(passesFilters({ ...ok, parentChecksum: 'B' }, f, NOW)).toBe(false);
    expect(passesFilters({ ...ok, alphabet: 'protein' }, f, NOW)).toBe(false);
  });
});

describe('applyFilters', () => {
  it('keeps the order given and does not touch its input', () => {
    const rows = [
      { ...doc({ topology: 'linear' }), id: 1 },
      { ...doc(), id: 2 },
      { ...doc({ topology: 'linear' }), id: 3 },
    ];
    const copy = [...rows];
    expect(applyFilters(rows, only({ topology: 'linear' }), NOW).map((r) => r.id)).toEqual([1, 3]);
    expect(rows).toEqual(copy);
  });
});

describe('activeFilterCount', () => {
  it('counts the choices that narrow', () => {
    expect(activeFilterCount(NO_FILTERS)).toBe(0);
    expect(activeFilterCount(only({ molecule: 'protein' }))).toBe(1);
    expect(activeFilterCount(only({ topology: 'linear', family: 'A' }))).toBe(2);
    expect(
      activeFilterCount({ molecule: 'dna', topology: 'circular', updated: 'older', family: 'A' }),
    ).toBe(4);
  });
});

describe('familiesOf', () => {
  const child = (checksum: string, name: string | undefined): Filterable =>
    doc({
      parentChecksum: checksum,
      ...(name === undefined ? {} : { parentName: name }),
    });

  it('lists the parents with two or more documents, by name, with their counts', () => {
    const rows = [
      child('z', 'pZ'),
      child('z', 'pZ'),
      child('a', 'pA10'),
      child('a', 'pA10'),
      child('a', 'pA10'),
      child('b', 'pA2'),
      child('b', 'pA2'),
      child('lone', 'pLone'),
      doc(),
    ];
    expect(familiesOf(rows)).toEqual([
      { parentChecksum: 'b', parentName: 'pA2', count: 2 },
      { parentChecksum: 'a', parentName: 'pA10', count: 3 },
      { parentChecksum: 'z', parentName: 'pZ', count: 2 },
    ]);
  });

  it('takes the name from whichever member has one, else Untitled', () => {
    expect(familiesOf([child('x', undefined), child('x', 'pX')])).toEqual([
      { parentChecksum: 'x', parentName: 'pX', count: 2 },
    ]);
    expect(familiesOf([child('x', undefined), child('x', undefined)])[0]?.parentName).toBe(
      'Untitled',
    );
  });

  it('is empty when nothing has a parent', () => {
    expect(familiesOf([doc(), doc()])).toEqual([]);
  });
});

describe('effectiveFamily', () => {
  const families = [{ parentChecksum: 'a', parentName: 'A', count: 2 }];
  it('keeps a family still listed and drops one that has gone', () => {
    expect(effectiveFamily('a', families)).toBe('a');
    expect(effectiveFamily('gone', families)).toBeNull();
    expect(effectiveFamily(null, families)).toBeNull();
  });
});
