/**
 * Where the draggable boundaries sit. The panes used to be fixed ratios in
 * CSS, which left a user who wanted the map at half the screen with no way
 * to say so; these are what the splitters move, remembered with the other
 * view preferences.
 */
export interface LayoutSizes {
  /** The map's share of the Both view, side by side. */
  readonly viewsSplit: number;
  /**
   * The map's share of the Both view stacked. A second number rather than
   * the same one, because the two layouts divide different axes and a ratio
   * chosen for a wide window is the wrong one on top of the sequence.
   */
  readonly viewsSplitStacked: number;
  /** The sidebar's width in px, tab rail included. */
  readonly sidebarWidth: number;
  /**
   * The sidebar's height in px on a window too narrow for it beside the
   * editor, where it is a row under it (#36).
   */
  readonly sidebarHeightStacked: number;
  /**
   * The workspace column's width in px (items 107 and 129): the primer or
   * the Align workspace takes the sidebar's column, widened, while it is
   * open, and has a splitter of its own. One width for both: a user who
   * widened the column widened it.
   */
  readonly workspaceWidth: number;
}

/** The ratios the stylesheet had before the splitters: 2fr/3fr and 1fr/1.4fr. */
export const DEFAULT_LAYOUT: LayoutSizes = {
  viewsSplit: 2 / 5,
  viewsSplitStacked: 1 / 2.4,
  sidebarWidth: 330,
  sidebarHeightStacked: 200,
  workspaceWidth: 900,
};

/**
 * The breakpoints in `styles.css` where the Both view stacks and where the
 * sidebar moves under the editor. They are here as well as there because the
 * splitters have to know which axis they are dividing.
 */
export const VIEWS_STACKED_QUERY = '(max-width: 1000px)';
export const SIDEBAR_STACKED_QUERY = '(max-width: 720px)';
/**
 * Where the app stops being an editor with panes and becomes the phone
 * reader: one pane at a time behind a bar of three tabs (`PhoneShell`), a
 * toolbar cut down to the name and the File menu, and no splitters at all.
 * 600px takes in every phone in portrait and none of the tablets, whose
 * landscape widths are the desktop layout and whose portrait ones are the
 * stacked layout above.
 */
export const PHONE_QUERY = '(max-width: 600px)';

/**
 * A window too short for a toolbar of several rows: a phone on its side
 * (about 800 x 400, wider than `PHONE_QUERY`) or a laptop window dragged
 * short and narrow (#296). The width cap keeps a wide, short window, whose
 * toolbar fits on one row anyway, as it is. `styles.css` repeats it, with a
 * 601 px floor so the phone's own rules are left alone, to draw the
 * toolbar compact.
 */
export const SHORT_WINDOW_QUERY = '(max-width: 1000px) and (max-height: 500px)';
/**
 * Where the toolbar's Complement, Translations and Cut sites toggles do not
 * fit and are items in the Format menu instead: under the stacked layout's
 * width (where they were simply hidden until #296) and on a short window.
 */
export const SHOW_IN_FORMAT_QUERY = `${SIDEBAR_STACKED_QUERY}, ${SHORT_WINDOW_QUERY}`;

/**
 * Where the toolbar's Sequence / Map / Both switch is one menu button, which
 * shows the view in front, instead of the three-way control (#495): about
 * 120 px less beside the name, which at these widths is what keeps the
 * buttons on the logo's row. `styles.css` has no rule on it; the toolbar
 * renders one control or the other. The phone (`PHONE_QUERY`) has its own
 * tabs and never shows either.
 */
export const VIEW_MENU_QUERY = '(max-width: 899px)';

/** Floors, in px, for what a pane is still usable at. */
export const MIN_MAP_PX = 200;
/** Gutters plus a few columns of bases; the view itself fits 10 to a row. */
export const MIN_SEQUENCE_PX = 260;
/** The same floor stacked, where the sequence view is divided by height. */
export const MIN_SEQUENCE_HEIGHT_PX = 160;
export const MIN_SIDEBAR_PX = 240;
export const MIN_EDITOR_PX = 360;
/** Stacked, the sidebar keeps its tabs and a few lines of panel; the editor a toolbar and a view. */
export const MIN_SIDEBAR_HEIGHT_PX = 120;
export const MIN_EDITOR_HEIGHT_PX = 200;
/**
 * A workspace beside a live map (items 107 and 129): the workspace needs
 * its results table, the map the user's view of the target.
 */
export const MIN_WORKSPACE_PX = 560;
export const MIN_WORKSPACE_MAP_PX = 280;
export const MAX_WORKSPACE_PX = 1400;

export function clampFraction(f: number): number {
  if (!Number.isFinite(f)) return DEFAULT_LAYOUT.viewsSplit;
  return Math.min(0.95, Math.max(0.05, f));
}

export function clampSidebarWidth(px: number): number {
  if (!Number.isFinite(px)) return DEFAULT_LAYOUT.sidebarWidth;
  return Math.min(900, Math.max(MIN_SIDEBAR_PX, Math.round(px)));
}

export function clampSidebarHeight(px: number): number {
  if (!Number.isFinite(px)) return DEFAULT_LAYOUT.sidebarHeightStacked;
  return Math.min(900, Math.max(MIN_SIDEBAR_HEIGHT_PX, Math.round(px)));
}

export function clampWorkspaceWidth(px: number): number {
  if (!Number.isFinite(px)) return DEFAULT_LAYOUT.workspaceWidth;
  return Math.min(MAX_WORKSPACE_PX, Math.max(MIN_WORKSPACE_PX, Math.round(px)));
}

/** Sanity-checks a patch on its way into the store or out of storage. */
export function clampLayout(patch: Partial<LayoutSizes>): Partial<LayoutSizes> {
  const next: { -readonly [K in keyof LayoutSizes]?: LayoutSizes[K] } = {};
  if (patch.viewsSplit !== undefined) next.viewsSplit = clampFraction(patch.viewsSplit);
  if (patch.viewsSplitStacked !== undefined) {
    next.viewsSplitStacked = clampFraction(patch.viewsSplitStacked);
  }
  if (patch.sidebarWidth !== undefined) next.sidebarWidth = clampSidebarWidth(patch.sidebarWidth);
  if (patch.sidebarHeightStacked !== undefined) {
    next.sidebarHeightStacked = clampSidebarHeight(patch.sidebarHeightStacked);
  }
  if (patch.workspaceWidth !== undefined) {
    next.workspaceWidth = clampWorkspaceWidth(patch.workspaceWidth);
  }
  return next;
}

/** Whether two layouts put every boundary in the same place. */
export function sameLayout(a: LayoutSizes, b: LayoutSizes): boolean {
  return (
    a.viewsSplit === b.viewsSplit &&
    a.viewsSplitStacked === b.viewsSplitStacked &&
    a.sidebarWidth === b.sidebarWidth &&
    a.sidebarHeightStacked === b.sidebarHeightStacked &&
    a.workspaceWidth === b.workspaceWidth
  );
}
