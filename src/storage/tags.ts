/**
 * Tags (#491, item 166): names on a stored document, several per document, a
 * note about this browser's storage like the name in History. A document
 * with none is Untagged. This file is the pure part: names, the tags of one
 * document, counts and filtering. Nothing here is written to a file or a link.
 */

/** The longest tag name kept; a longer one is cut. */
export const MAX_TAG_NAME = 60;

/** The most tags one document carries; a document that has them all is left out of an Add tag. */
export const MAX_TAGS_PER_DOCUMENT = 20;

/**
 * A tag name as typed, made storable: runs of white space become one space,
 * the ends are trimmed, and a name past `MAX_TAG_NAME` is cut. Null for a
 * name with nothing in it (or no name at all).
 */
export function normalizeTagName(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const name = raw.replace(/\s+/g, ' ').trim().slice(0, MAX_TAG_NAME).trim();
  return name === '' ? null : name;
}

/** Whether two tag names are the same tag: the case is not told apart. */
export function sameTag(a: string, b: string): boolean {
  return a.toLowerCase() === b.toLowerCase();
}

/** The order tags are kept and listed in: by name, numbers in names as numbers. */
export function compareTags(a: string, b: string): number {
  return a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' });
}

/**
 * The name to store for a typed one: the spelling of the tag that is already
 * there when it differs only in case ("parts" joins "Parts"), else the
 * normalised name. Null for an empty name.
 */
export function resolveTagName(existing: readonly string[], typed: unknown): string | null {
  const name = normalizeTagName(typed);
  if (name === null) return null;
  return existing.find((e) => sameTag(e, name)) ?? name;
}

/** What a stored row (or a document in a listing) says about its tags. */
interface Tagged {
  readonly tags?: readonly string[] | undefined;
}

/**
 * The tags of one document, made storable: names normalised, two that differ
 * only in case kept once (the first), at most `MAX_TAGS_PER_DOCUMENT` (the
 * first ones given), and **sorted by name**, so the order does not depend on
 * when each was added. Anything that is not a list of names gives none.
 */
export function normalizeTags(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const kept: string[] = [];
  for (const item of raw as unknown[]) {
    const name = normalizeTagName(item);
    if (name === null || kept.some((k) => sameTag(k, name))) continue;
    kept.push(name);
    if (kept.length === MAX_TAGS_PER_DOCUMENT) break;
  }
  return kept.sort(compareTags);
}

/**
 * The tags of a stored row. A row from before tags may carry the single
 * `folder` the dev build gave it: that is one tag. `tags` wins when both are
 * there.
 */
export function tagsOfRow(row: { readonly tags?: unknown; readonly folder?: unknown }): string[] {
  if (row.tags !== undefined) return normalizeTags(row.tags);
  return normalizeTags([row.folder]);
}

/** Whether a document's tags include this one, whatever the case. */
export function hasTag(tags: readonly string[] | undefined, name: string): boolean {
  return (tags ?? []).some((t) => sameTag(t, name));
}

/**
 * The document's tags with one added. Unchanged when it has the tag already
 * (whatever the case) and when it is at `MAX_TAGS_PER_DOCUMENT`.
 */
export function addTagTo(tags: readonly string[] | undefined, name: string): string[] {
  const current = tags ?? [];
  const tag = normalizeTagName(name);
  if (tag === null || hasTag(current, tag) || current.length >= MAX_TAGS_PER_DOCUMENT) {
    return [...current];
  }
  return [...current, tag].sort(compareTags);
}

/** The document's tags without one (whatever the case). */
export function removeTagFrom(tags: readonly string[] | undefined, name: string): string[] {
  return (tags ?? []).filter((t) => !sameTag(t, name));
}

/**
 * The document's tags with one renamed. If it already carries the new name
 * the two become one tag.
 */
export function renameTagIn(
  tags: readonly string[] | undefined,
  from: string,
  to: string,
): string[] {
  const current = tags ?? [];
  if (!hasTag(current, from)) return [...current];
  return normalizeTags([...removeTagFrom(current, from), to]);
}

/**
 * What a listing is narrowed to by tag: nothing, the documents with no tag,
 * or those carrying every one of some tags (they combine with AND).
 */
export type TagFilter =
  | { readonly kind: 'all' }
  | { readonly kind: 'untagged' }
  | { readonly kind: 'tags'; readonly names: readonly string[] };

export const ALL_FILES: TagFilter = { kind: 'all' };
export const UNTAGGED: TagFilter = { kind: 'untagged' };

/** The rows a filter lets through, in the order given. */
export function filterByTags<T extends Tagged>(rows: readonly T[], filter: TagFilter): T[] {
  switch (filter.kind) {
    case 'all':
      return [...rows];
    case 'untagged':
      return rows.filter((r) => (r.tags ?? []).length === 0);
    case 'tags':
      return rows.filter((r) => filter.names.every((n) => hasTag(r.tags, n)));
  }
}

/** The filter after a click on a tag chip: the tag is added to those chosen, or taken off them; none left is All. */
export function toggleTagInFilter(filter: TagFilter, name: string): TagFilter {
  const names = filter.kind === 'tags' ? filter.names : [];
  const next = hasTag(names, name) ? removeTagFrom(names, name) : [...names, name];
  return next.length === 0 ? ALL_FILES : { kind: 'tags', names: next };
}

/** The filter after a click on Untagged: it replaces any tags chosen, and a second click is All. */
export function toggleUntaggedInFilter(filter: TagFilter): TagFilter {
  return filter.kind === 'untagged' ? ALL_FILES : UNTAGGED;
}

/**
 * The filter as far as it still means something: a chosen tag no document
 * carries any more (deleted, or its last document untagged) is left off, so
 * the rest still narrows and nothing is an empty list with no way back.
 */
export function effectiveTagFilter(filter: TagFilter, counts: readonly TagCount[]): TagFilter {
  if (filter.kind !== 'tags') return filter;
  const names = filter.names.flatMap((n) => {
    const found = counts.find((c) => sameTag(c.name, n));
    return found === undefined ? [] : [found.name];
  });
  return names.length === 0 ? ALL_FILES : { kind: 'tags', names };
}

export interface TagCount {
  readonly name: string;
  readonly count: number;
}

/**
 * The tags in use and how many documents carry each, by name (numbers in
 * names ordered as numbers), and how many documents have none. A tag exists
 * only while it is on a document. Two spellings that differ only in case
 * (a backup can bring them) are one tag, under the first spelling met.
 */
export function tagCounts(rows: readonly Tagged[]): {
  readonly tags: TagCount[];
  readonly untagged: number;
} {
  const counts = new Map<string, TagCount>();
  let untagged = 0;
  for (const r of rows) {
    const own = r.tags ?? [];
    if (own.length === 0) untagged++;
    const seen = new Set<string>();
    for (const t of own) {
      const key = t.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      const so = counts.get(key);
      counts.set(key, { name: so?.name ?? t, count: (so?.count ?? 0) + 1 });
    }
  }
  const tags = [...counts.values()].sort((a, b) => compareTags(a.name, b.name));
  return { tags, untagged };
}
