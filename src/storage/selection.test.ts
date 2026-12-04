import {
  STALE_DAYS,
  capOpen,
  displayOrder,
  idsBetween,
  invertWithin,
  staleIds,
  unkeptIds,
} from './selection';
import { type ListEntry, type ListedRow, groupByParent } from './summaries';

const DAY = 24 * 60 * 60 * 1000;
const row = (id: string, over: Partial<ListedRow> = {}): ListedRow => ({
  id,
  name: id,
  fileName: null,
  length: 10,
  kind: 'file',
  updatedAt: 0,
  ...over,
});

describe('displayOrder', () => {
  it('lists the rows as shown, a group where its first product is', () => {
    const rows = [
      row('a'),
      row('p1', { kind: 'scratch', parentChecksum: 'x', parentName: 'X' }),
      row('b'),
      row('p2', { kind: 'scratch', parentChecksum: 'x', parentName: 'X' }),
    ];
    expect(displayOrder(groupByParent(rows))).toEqual(['a', 'p1', 'p2', 'b']);
  });

  it('is empty for no entries', () => {
    expect(displayOrder([] as ListEntry<ListedRow>[])).toEqual([]);
  });
});

describe('idsBetween', () => {
  const order = ['a', 'b', 'c', 'd', 'e'];

  it('includes both ends, whichever is first', () => {
    expect(idsBetween(order, 'b', 'd')).toEqual(['b', 'c', 'd']);
    expect(idsBetween(order, 'd', 'b')).toEqual(['b', 'c', 'd']);
  });

  it('is the one row when anchor and target are the same', () => {
    expect(idsBetween(order, 'c', 'c')).toEqual(['c']);
  });

  it('is the target alone with no anchor, or an anchor no longer in view', () => {
    expect(idsBetween(order, null, 'c')).toEqual(['c']);
    expect(idsBetween(order, 'gone', 'c')).toEqual(['c']);
  });

  it('is nothing for a target that is not in view', () => {
    expect(idsBetween(order, 'a', 'gone')).toEqual([]);
  });

  it('reaches the ends of the list', () => {
    expect(idsBetween(order, 'a', 'e')).toEqual(order);
  });
});

describe('invertWithin', () => {
  it('flips what is shown and leaves what is not', () => {
    const next = invertWithin(['a', 'b', 'c'], new Set(['a', 'hidden']));
    expect([...next].sort()).toEqual(['b', 'c', 'hidden']);
  });

  it('inverting twice is the identity', () => {
    const start = new Set(['b']);
    const order = ['a', 'b', 'c'];
    expect([...invertWithin(order, invertWithin(order, start))]).toEqual(['b']);
  });

  it('selects all of an empty selection and none of a full one', () => {
    expect([...invertWithin(['a', 'b'], new Set())].sort()).toEqual(['a', 'b']);
    expect([...invertWithin(['a', 'b'], new Set(['a', 'b']))]).toEqual([]);
  });
});

describe('unkeptIds', () => {
  it('is the scratch documents', () => {
    expect(unkeptIds([row('a'), row('b', { kind: 'scratch' }), row('c')])).toEqual(['b']);
  });
});

describe('staleIds', () => {
  const now = 100 * DAY;

  it('takes documents last updated the span ago or longer ago', () => {
    const rows = [
      row('old', { updatedAt: now - 31 * DAY }),
      row('edge', { updatedAt: now - STALE_DAYS * DAY }),
      row('fresh', { updatedAt: now - 29 * DAY }),
    ];
    expect(staleIds(rows, now)).toEqual(['old', 'edge']);
  });

  it('takes another span when asked', () => {
    expect(staleIds([row('a', { updatedAt: now - 8 * DAY })], now, 7)).toEqual(['a']);
  });
});

describe('capOpen', () => {
  it('keeps the first of them and says how many are left out', () => {
    expect(capOpen([1, 2, 3, 4], 3)).toEqual({ open: [1, 2, 3], left: 1 });
  });

  it('leaves none out at or under the limit', () => {
    expect(capOpen([1, 2, 3], 3)).toEqual({ open: [1, 2, 3], left: 0 });
    expect(capOpen([], 3)).toEqual({ open: [], left: 0 });
  });
});
