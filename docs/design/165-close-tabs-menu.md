# 165. Closing tabs in bulk (#490)

Asked: after a cloning session the strip is full of products and versions,
and the only tidy-up was the x on each tab.

Built:

- `src/app/tabClose.ts`: a pure `tabsToClose(action, tabs, target)` says which
  tabs each of Close tab, Close other tabs, Close tabs to the right, Close all
  tabs and Close unkept tabs closes; `dirtyAmong` counts those with edits not
  downloaded. `editorStore.closeDocuments(ids)` closes them in one commit; if
  the front tab goes, the nearest survivor on its right (else left) comes
  forward, else the file list.
- Two entry points in `DocumentTabs`: a context menu at the pointer on a tab,
  and a small menu at the strip's end acting on the front tab. The context
  menu is `position: fixed`, not inside the strip, because the strip scrolls
  sideways and would clip it. A right click is not available on most phones,
  so the end menu is the phone route (the long press that raises
  `contextmenu` on Android also works).
- Closing only closes tabs: documents stay stored, and Recent files keeps its
  entries. A bulk close asks first only when a closing tab has the dirty dot,
  and says so. Close tab does not ask, as the x and Alt+W never did.
- No new key binding: Alt+W already closes the front tab, and a chord for
  Close other tabs was judged not worth it. `14-shortcuts.md` is unchanged.
