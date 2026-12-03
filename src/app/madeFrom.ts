import {
  type History,
  type LineageNode,
  type SeqDocument,
  lineageChecksum,
  lineageChecksums,
} from '@/core';

/**
 * Where the browser holds a molecule a lineage names (#67): an open tab, or
 * a document in local storage whose tab is closed.
 */
export type HeldVersion =
  | { readonly kind: 'tab'; readonly id: string }
  | { readonly kind: 'stored'; readonly id: string }
  /** A named state of the history of document `id`, open or stored (item 162). */
  | { readonly kind: 'version'; readonly id: string };

const checksums = new WeakMap<SeqDocument, string | null>();

/**
 * A document's checksum, worked out once per document object. Documents are
 * immutable, so the answer cannot go stale, and the open tabs are looked up
 * on every render of the tree.
 */
export function cachedChecksum(doc: SeqDocument): string | null {
  if (checksums.has(doc)) return checksums.get(doc) ?? null;
  const checksum = lineageChecksum(doc);
  checksums.set(doc, checksum);
  return checksum;
}

/** The checksums a lineage's tree names below its root: the ones worth looking for. */
export function ancestorChecksums(lineage: LineageNode): string[] {
  const own = lineage.checksum;
  return lineageChecksums(lineage).filter((c) => c !== own);
}

/**
 * The open tabs holding each of `wanted`, as checksum → tab, leaving out the
 * document the tree belongs to: its own tab is where you are. The first tab
 * in the strip wins a tie.
 */
export function heldInTabs(
  tabs: readonly { readonly documentId: string; readonly doc: SeqDocument }[],
  wanted: readonly string[],
  exceptId: string | null,
): Map<string, HeldVersion> {
  const want = new Set(wanted);
  const out = new Map<string, HeldVersion>();
  for (const tab of tabs) {
    if (tab.documentId === exceptId) continue;
    const checksum = cachedChecksum(tab.doc);
    if (checksum !== null && want.has(checksum) && !out.has(checksum)) {
      out.set(checksum, { kind: 'tab', id: tab.documentId });
    }
  }
  return out;
}

/**
 * The tabs' answers, then storage's for what no tab holds, never the tree's
 * own document; then, for what neither holds as a document, a named state
 * of some history (item 162): a tab's (`tabVersions`) before a stored one's.
 * The tree's own document may hold such a state: an earlier version of
 * itself is not where you are.
 */
export function mergeHeld(
  inTabs: ReadonlyMap<string, HeldVersion>,
  stored: ReadonlyMap<string, string>,
  exceptId: string | null,
  tabVersions: ReadonlyMap<string, HeldVersion> = new Map(),
  storedVersions: ReadonlyMap<string, string> = new Map(),
): Map<string, HeldVersion> {
  const out = new Map(inTabs);
  for (const [checksum, id] of stored) {
    if (id !== exceptId && !out.has(checksum)) out.set(checksum, { kind: 'stored', id });
  }
  for (const [checksum, held] of tabVersions) if (!out.has(checksum)) out.set(checksum, held);
  for (const [checksum, id] of storedVersions) {
    if (!out.has(checksum)) out.set(checksum, { kind: 'version', id });
  }
  return out;
}

/** The named states of a history, those kept outside the steps first, then the named steps. */
export function namedStates(
  history: History<SeqDocument>,
): { readonly name: string; readonly state: SeqDocument }[] {
  return [
    ...history.kept.map((k) => ({ name: k.name, state: k.state })),
    ...history.steps.flatMap((step) =>
      step.name === undefined ? [] : [{ name: step.name, state: step.state }],
    ),
  ];
}

/** The named state of `history` that is the molecule `checksum`, or null. */
export function namedStateByChecksum(
  history: History<SeqDocument>,
  checksum: string,
): { readonly name: string; readonly state: SeqDocument } | null {
  return namedStates(history).find((n) => cachedChecksum(n.state) === checksum) ?? null;
}

/**
 * The open tabs with a named history state that is each of `wanted`, as
 * checksum → that tab's document (item 162). A tab's present is not looked
 * at here (`heldInTabs` has it). The first tab in the strip wins a tie.
 */
export function versionsInTabs(
  tabs: readonly { readonly documentId: string; readonly history: History<SeqDocument> }[],
  wanted: readonly string[],
): Map<string, HeldVersion> {
  const want = new Set(wanted);
  const out = new Map<string, HeldVersion>();
  if (want.size === 0) return out;
  for (const tab of tabs) {
    for (const named of namedStates(tab.history)) {
      const checksum = cachedChecksum(named.state);
      if (checksum !== null && want.has(checksum) && !out.has(checksum)) {
        out.set(checksum, { kind: 'version', id: tab.documentId });
      }
    }
  }
  return out;
}

/** A checksum's short form, as the status bar shows one: its kind and six characters. */
export function shortChecksum(checksum: string): string {
  const eq = checksum.indexOf('=');
  return eq < 0
    ? checksum.slice(0, 6)
    : `${checksum.slice(0, eq)} ${checksum.slice(eq + 1, eq + 7)}`;
}

/** Most bases hashed looking through a history's unnamed steps for one molecule. */
export const AS_MADE_SEARCH_BASES = 4_000_000;

/** A state of a history found to be a molecule looked for, and what the list calls it. */
export interface FoundState {
  readonly state: SeqDocument;
  readonly title: string;
}

/**
 * The state of `history` that is the molecule `made` names — the product as
 * it was made, for a document that reads "edited since" (item 162) — or null
 * when the history does not hold it any more.
 *
 * Named states are looked at first, those kept outside the steps and those
 * on them, then the start and the steps from the oldest: a product opens as
 * made, so it is usually the start, or the first step for a mutagenesis.
 * Only a state of the molecule's length and topology can be it, so only
 * those are hashed, and the unnamed ones only until `budget` bases have
 * been: a megabase document checks its named states and a few steps rather
 * than two hundred. The answer does not depend on what was cached before.
 */
export function findAsMade(
  history: History<SeqDocument>,
  made: LineageNode,
  budget: number = AS_MADE_SEARCH_BASES,
): FoundState | null {
  const wanted = made.checksum;
  if (wanted === null) return null;
  const fits = (doc: SeqDocument): boolean =>
    doc.length === made.length && doc.topology === made.topology;
  const is = (doc: SeqDocument): boolean => fits(doc) && cachedChecksum(doc) === wanted;
  for (const k of history.kept) if (is(k.state)) return { state: k.state, title: `“${k.name}”` };
  const steps = history.steps;
  for (const step of steps) {
    if (step.name !== undefined && is(step.state)) {
      return { state: step.state, title: `“${step.name}”` };
    }
  }
  let left = budget;
  const start = history.stateAt(0);
  const unnamed: FoundState[] = [
    ...(start === undefined ? [] : [{ state: start, title: 'where the list starts' }]),
    ...steps
      .filter((step) => step.name === undefined)
      .map((step) => ({ state: step.state, title: `step ${step.position.toLocaleString()}` })),
  ];
  for (const candidate of unnamed) {
    if (!fits(candidate.state)) continue;
    if (left < candidate.state.length) return null;
    left -= candidate.state.length;
    if (cachedChecksum(candidate.state) === wanted) return candidate;
  }
  return null;
}

/**
 * The documents the open tabs hold for each of `wanted`, as checksum →
 * document: a tab's present first, then a named state of a tab's history
 * (item 162). What a route protocol works a stage's check out from.
 */
export function documentsInTabs(
  tabs: readonly { readonly history: History<SeqDocument> }[],
  wanted: readonly string[],
): Map<string, SeqDocument> {
  const want = new Set(wanted);
  const out = new Map<string, SeqDocument>();
  if (want.size === 0) return out;
  const offer = (doc: SeqDocument): void => {
    const checksum = cachedChecksum(doc);
    if (checksum !== null && want.has(checksum) && !out.has(checksum)) out.set(checksum, doc);
  };
  for (const tab of tabs) offer(tab.history.present);
  for (const tab of tabs) for (const named of namedStates(tab.history)) offer(named.state);
  return out;
}
