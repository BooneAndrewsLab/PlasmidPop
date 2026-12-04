import { type ListEntry, type ListedRow } from './summaries';

/**
 * Selecting documents in the browse panel at scale (#491, stage B). Pure:
 * the panel decides which rows it is showing and in what order, and these
 * answer with the ids to tick.
 */

/** "Not opened in" days for the age selection; the same span an unkept document lasts. */
export const STALE_DAYS = 30;

const DAY_MS = 24 * 60 * 60 * 1000;

/** The ids in the order a list shows them: a group's rows come where the group is. */
export function displayOrder<T extends ListedRow>(entries: readonly ListEntry<T>[]): string[] {
  return entries.flatMap((e) => (e.type === 'row' ? [e.row.id] : e.rows.map((r) => r.id)));
}

/**
 * The ids from `anchor` to `target` in `order`, both included, whichever
 * comes first (Shift-click). With no anchor in the order (nothing clicked
 * yet, or the row has gone from view) it is the target alone; with no target
 * in it, nothing.
 */
export function idsBetween(
  order: readonly string[],
  anchor: string | null,
  target: string,
): string[] {
  const to = order.indexOf(target);
  if (to < 0) return [];
  const from = anchor === null ? -1 : order.indexOf(anchor);
  if (from < 0) return [target];
  return order.slice(Math.min(from, to), Math.max(from, to) + 1);
}

/** The selection with what `order` shows flipped: ticked rows off, the others on. Ids outside `order` are left as they were. */
export function invertWithin(order: readonly string[], selected: ReadonlySet<string>): Set<string> {
  const shown = new Set(order);
  const next = new Set([...selected].filter((id) => !shown.has(id)));
  for (const id of order) if (!selected.has(id)) next.add(id);
  return next;
}

/** The unkept (scratch) documents among `rows`. */
export function unkeptIds(rows: readonly ListedRow[]): string[] {
  return rows.filter((r) => r.kind === 'scratch').map((r) => r.id);
}

/**
 * The documents last updated `days` or more before `now`. Storage keeps no
 * record of opening a document, only of its last change, so this is "not
 * updated", not "not opened".
 */
export function staleIds(rows: readonly ListedRow[], now: number, days = STALE_DAYS): string[] {
  return rows.filter((r) => r.updatedAt <= now - days * DAY_MS).map((r) => r.id);
}

/** At most `limit` of the documents, in the order given, and whether some were left out. */
export function capOpen<T>(items: readonly T[], limit: number): { open: T[]; left: number } {
  return { open: items.slice(0, limit), left: Math.max(0, items.length - limit) };
}
