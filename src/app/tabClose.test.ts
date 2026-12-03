import { type TabInfo, dirtyAmong, tabsToClose } from './tabClose';

const tab = (id: string, unkept = false, dirty = false): TabInfo => ({ id, unkept, dirty });
const tabs = [tab('a'), tab('b', true), tab('c'), tab('d', true, true), tab('e', false, true)];

describe('tabsToClose (#490)', () => {
  it('closes the target alone for tab', () => {
    expect(tabsToClose('tab', tabs, 'c')).toEqual(['c']);
  });
  it('closes all but the target for others', () => {
    expect(tabsToClose('others', tabs, 'c')).toEqual(['a', 'b', 'd', 'e']);
  });
  it('closes the tabs after the target for right, none for the last', () => {
    expect(tabsToClose('right', tabs, 'b')).toEqual(['c', 'd', 'e']);
    expect(tabsToClose('right', tabs, 'e')).toEqual([]);
  });
  it('closes every tab for all, with or without a target', () => {
    expect(tabsToClose('all', tabs, null)).toEqual(['a', 'b', 'c', 'd', 'e']);
  });
  it('closes the unkept tabs, wherever the target is', () => {
    expect(tabsToClose('unkept', tabs, 'a')).toEqual(['b', 'd']);
    expect(tabsToClose('unkept', [tab('a')], null)).toEqual([]);
  });
  it('closes nothing target-bound without a known target', () => {
    for (const a of ['tab', 'others', 'right'] as const) {
      expect(tabsToClose(a, tabs, null)).toEqual([]);
      expect(tabsToClose(a, tabs, 'zz')).toEqual([]);
    }
  });
  it('handles no tabs', () => {
    expect(tabsToClose('all', [], null)).toEqual([]);
  });
});

describe('dirtyAmong', () => {
  it('counts only the closing tabs that hold edits not downloaded', () => {
    expect(dirtyAmong(tabs, ['a', 'b', 'd'])).toBe(1);
    expect(dirtyAmong(tabs, ['d', 'e'])).toBe(2);
    expect(dirtyAmong(tabs, ['a', 'c'])).toBe(0);
    expect(dirtyAmong(tabs, [])).toBe(0);
  });
});
