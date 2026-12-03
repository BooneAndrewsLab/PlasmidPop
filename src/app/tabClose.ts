/** What the tab strip's close menu can do (#490). */
export type TabCloseAction = 'tab' | 'others' | 'right' | 'all' | 'unkept';

/** The part of an open document the choice depends on. */
export interface TabInfo {
  readonly id: string;
  /** An unkept document (item 110). */
  readonly unkept: boolean;
  /** Changed since the last download (the dot after the tab's name). */
  readonly dirty: boolean;
}

/**
 * The ids of the tabs an action closes, in strip order. `target` is the tab
 * the menu was opened on (the one in front, for the menu at the strip's
 * end); an unknown target closes nothing for the actions that depend on it.
 * Only tabs are named here: the documents stay stored whatever is closed.
 */
export function tabsToClose(
  action: TabCloseAction,
  tabs: readonly TabInfo[],
  target: string | null,
): readonly string[] {
  const at = tabs.findIndex((t) => t.id === target);
  switch (action) {
    case 'all':
      return tabs.map((t) => t.id);
    case 'unkept':
      return tabs.filter((t) => t.unkept).map((t) => t.id);
    case 'tab':
      return tabs.filter((_, i) => i === at).map((t) => t.id);
    case 'others':
      return at < 0 ? [] : tabs.filter((_, i) => i !== at).map((t) => t.id);
    case 'right':
      return at < 0 ? [] : tabs.slice(at + 1).map((t) => t.id);
  }
}

/** How many of the tabs with these ids hold edits not downloaded. */
export function dirtyAmong(tabs: readonly TabInfo[], ids: readonly string[]): number {
  const closing = new Set(ids);
  return tabs.filter((t) => closing.has(t.id) && t.dirty).length;
}
