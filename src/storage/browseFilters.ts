import { type Alphabet } from '@/core';

/**
 * Filters of the browse panel beside its search, folder and sort (#491, stage
 * C): the molecule, the topology, how recently it changed, and the family of
 * documents made from one parent. Pure; the panel keeps the choices.
 *
 * Storage keeps no creation time in a document's summary (only `updatedAt`),
 * so the date filter is by last update. Nothing is tracked for it.
 */

/** The little a document's summary says that the filters read. */
export interface Filterable {
  readonly topology: 'linear' | 'circular';
  readonly alphabet: Alphabet;
  readonly updatedAt: number;
  readonly parentChecksum?: string;
  readonly parentName?: string;
}

export type MoleculeFilter = 'any' | 'dna' | 'protein';
export type TopologyFilter = 'any' | 'circular' | 'linear';
export type UpdatedFilter = 'any' | 'day' | 'week' | 'month' | 'older';

export interface BrowseFilters {
  readonly molecule: MoleculeFilter;
  /** A protein has no topology, so a circular or linear choice leaves proteins out. */
  readonly topology: TopologyFilter;
  readonly updated: UpdatedFilter;
  /** The `parentChecksum` of a made-from family, or null for every document. */
  readonly family: string | null;
}

export const NO_FILTERS: BrowseFilters = {
  molecule: 'any',
  topology: 'any',
  updated: 'any',
  family: null,
};

const DAY_MS = 24 * 60 * 60 * 1000;

/** The updated choices with the days they reach back; "older" is the rest past a month. */
export const UPDATED_DAYS: Readonly<Record<Exclude<UpdatedFilter, 'any' | 'older'>, number>> = {
  day: 1,
  week: 7,
  month: 30,
};

function updatedMatches(updatedAt: number, filter: UpdatedFilter, now: number): boolean {
  switch (filter) {
    case 'any':
      return true;
    case 'older':
      return updatedAt < now - UPDATED_DAYS.month * DAY_MS;
    case 'day':
    case 'week':
    case 'month':
      return updatedAt >= now - UPDATED_DAYS[filter] * DAY_MS;
  }
}

/** Whether `row` passes every choice of `filters`; `now` dates the updated choice. */
export function passesFilters(row: Filterable, filters: BrowseFilters, now: number): boolean {
  const protein = row.alphabet === 'protein';
  if (filters.molecule === 'dna' && protein) return false;
  if (filters.molecule === 'protein' && !protein) return false;
  if (filters.topology !== 'any' && (protein || row.topology !== filters.topology)) return false;
  if (filters.family !== null && row.parentChecksum !== filters.family) return false;
  return updatedMatches(row.updatedAt, filters.updated, now);
}

/** The rows that pass, in the order given. */
export function applyFilters<T extends Filterable>(
  rows: readonly T[],
  filters: BrowseFilters,
  now: number,
): T[] {
  return rows.filter((r) => passesFilters(r, filters, now));
}

/** How many of the choices are narrowing the list (the made-from family counts as one). */
export function activeFilterCount(filters: BrowseFilters): number {
  return (
    (filters.molecule === 'any' ? 0 : 1) +
    (filters.topology === 'any' ? 0 : 1) +
    (filters.updated === 'any' ? 0 : 1) +
    (filters.family === null ? 0 : 1)
  );
}

export interface Family {
  readonly parentChecksum: string;
  readonly parentName: string;
  readonly count: number;
}

/**
 * The made-from families among `rows`: documents that share the parent they
 * were first made from, two or more (one document alone is no family to
 * look at), by name, then the larger first. Kept and unkept alike, so a
 * family whose products were kept still shows as one.
 */
export function familiesOf(rows: readonly Filterable[]): Family[] {
  const found = new Map<string, { name: string; count: number }>();
  for (const r of rows) {
    if (r.parentChecksum === undefined) continue;
    const seen = found.get(r.parentChecksum);
    if (seen === undefined) {
      found.set(r.parentChecksum, { name: r.parentName ?? 'Untitled', count: 1 });
    } else {
      seen.count++;
      if (seen.name === 'Untitled' && r.parentName !== undefined) seen.name = r.parentName;
    }
  }
  return [...found]
    .filter(([, f]) => f.count >= 2)
    .map(([parentChecksum, f]) => ({ parentChecksum, parentName: f.name, count: f.count }))
    .sort(
      (a, b) =>
        a.parentName.localeCompare(b.parentName, undefined, {
          numeric: true,
          sensitivity: 'base',
        }) || b.count - a.count,
    );
}

/**
 * The family to filter by: the chosen one while it is still among the
 * families (its documents may have been removed), else none.
 */
export function effectiveFamily(chosen: string | null, families: readonly Family[]): string | null {
  return chosen !== null && families.some((f) => f.parentChecksum === chosen) ? chosen : null;
}
