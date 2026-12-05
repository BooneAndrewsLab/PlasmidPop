import {
  type Alphabet,
  type AssemblyPart,
  type CollectionPrimer,
  type Enzyme,
  type EnzymeSet,
  type FidelityTable,
  type MyPart,
  type CodonUsageTable,
  type OverhangStandard,
  type OverhangKind,
  type SeqDocument,
  type SequencingRead,
  cleanPrimer,
  describeEditOp,
  documentChecksum,
  isLineageNode,
  lineageParent,
} from '@/core';
import { parseGenBank, writeGenBank } from '@/io';

import {
  type DocumentKind,
  type PlasmidPopDb,
  type StoredCloneCheck,
  type StoredDocument,
  ENZYME_SET_ID,
  FIDELITY_TABLE_ID,
  SHELF_ID,
  getDb,
  summaryOf,
} from './db';
import {
  type HistoryToStore,
  type RestoredHistory,
  decodeHistory,
  encodeHistory,
} from './historyCodec';
import { type StoredHistory, isStoredHistory } from './historyFormat';
import { expiredScratch } from './scratch';
import { addTagTo, hasTag, removeTagFrom, renameTagIn } from './tags';

const LAST_DOCUMENT_KEY = 'plasmidpop.lastDocument';
const OPEN_DOCUMENTS_KEY = 'plasmidpop.openDocuments';
const PENDING_PREFIX = 'plasmidpop.pending.';
const REMOVING_KEY = 'plasmidpop.removing';
/** How long a removal waits for Undo before the document is deleted (item 111). */
export const REMOVAL_HOLD_MS = 10_000;
/**
 * The most text (UTF-16 units) the flush on leaving puts in localStorage for
 * one document (#290). A browser gives an origin some 5 million units in all,
 * and a stash that does not fit costs only the safety net, never the save.
 */
const MAX_PENDING_CHARS = 1_500_000;

/**
 * Where a document came from, as `save` takes it: the file it was forked
 * from, if any, and whether it has been forked off it. Kept out of the
 * document itself because it describes the tab's relationship to a file,
 * not the molecule.
 */
export interface DocumentProvenance {
  readonly origin: { readonly fileName: string; readonly doc: SeqDocument } | null;
  readonly derived: boolean;
  /**
   * `scratch` for a document the app made and the user has not yet kept
   * (item 110); absent reads as `file`. A stored row that is kept stays
   * kept whatever this says (`write`).
   */
  readonly kind?: DocumentKind;
  /**
   * What the clone check knew about the product (#327), kept on the row
   * beside the text and never in it. Stored only while its checksum is the
   * document's own, so a context an edit has outdated is dropped here
   * rather than carried to a molecule it does not describe.
   */
  readonly cloneCheck?: StoredCloneCheck | null;
}

const NO_PROVENANCE: DocumentProvenance = { origin: null, derived: false };

/**
 * What became of a stored undo history on the way back in: there was none,
 * it came back, or there was a row that could not be read (or did not end at
 * the stored document) and was left behind.
 */
export type HistoryStatus = 'none' | 'restored' | 'dropped';

interface PendingDocument {
  name: string;
  fileName: string | null;
  text: string;
  now: number;
  read?: SequencingRead;
  scratch?: true;
}

function isPendingDocument(v: unknown): v is PendingDocument {
  if (typeof v !== 'object' || v === null) return false;
  const o = v as Record<string, unknown>;
  return (
    typeof o['name'] === 'string' && typeof o['text'] === 'string' && typeof o['now'] === 'number'
  );
}

/** A stored document read back, with what is known about where it came from. */
export interface StoredLoad extends DocumentProvenance {
  readonly kind: DocumentKind;
  readonly doc: SeqDocument;
  readonly fileName: string | null;
  /**
   * Its undo history, whose present is `doc`, with the baselines that point
   * into it; null when there is none to give back (`historyStatus` says why).
   *
   * It is a thunk because rebuilding every state is the expensive part of
   * opening a stored document — 310 ms for a megabase with 200 steps, where
   * parsing the document itself is 38 ms (#83, `docs/perf-notes.md`) — and
   * the document is in hand without it. The caller opens the tab first and
   * calls this straight after, so the cost is off the path to the first
   * paint. Calling it twice gives the same answer; it is worked out once.
   */
  readonly history: () => RestoredHistory | null;
  /** What became of the stored history, known only once `history` is called. */
  readonly historyStatus: () => HistoryStatus;
}

export interface DocumentSummary {
  readonly id: string;
  readonly name: string;
  readonly fileName: string | null;
  readonly length: number;
  readonly topology: StoredDocument['topology'];
  readonly alphabet: Alphabet;
  readonly featureCount: number;
  readonly kind: DocumentKind;
  readonly updatedAt: number;
  /** What it was first made from (item 111), when it has a lineage; for grouping products. */
  readonly parentChecksum?: string;
  readonly parentName?: string;
  /** The tags it carries (#491, item 166), sorted; absent when Untagged. */
  readonly tags?: readonly string[];
}

/**
 * A stored document with its read put back. A read that no longer fits the
 * bases (it should not happen: an edit drops it) is left off rather than
 * losing the document.
 */
function withStoredRead(doc: SeqDocument, read: SequencingRead | undefined): SeqDocument;
function withStoredRead(
  doc: SeqDocument | undefined,
  read: SequencingRead | undefined,
): SeqDocument | undefined;
function withStoredRead(
  doc: SeqDocument | undefined,
  read: SequencingRead | undefined,
): SeqDocument | undefined {
  if (doc === undefined || read === undefined) return doc;
  try {
    return doc.setRead(read);
  } catch {
    return doc;
  }
}

/**
 * What `DocumentRepository.write` stores besides the document itself: the
 * history row (undefined leaves the stored one alone, null deletes it), the
 * GenBank text of the document and of the file a working copy came from,
 * and the time to date the rows with.
 */
export interface PreparedWrite {
  readonly row: StoredHistory | null | undefined;
  /**
   * The checksums of the history's named states (`versionChecksums`), stored
   * when `row` is: with a history left alone the stored ones stay, and with
   * one deleted they go.
   */
  readonly versions?: readonly string[];
  readonly text: string;
  readonly originText: string | null;
  readonly now: number;
}

/**
 * The `histories` row `save` writes for `history`: undefined when there is
 * none to write (the stored one is left alone), null when the stored one is
 * to go — a history whose present is not `doc`, or one too large to keep
 * any of (`encodeHistory`).
 */
export function historyRow(
  id: string,
  doc: SeqDocument,
  history: HistoryToStore | null | undefined,
  now: number,
): StoredHistory | null | undefined {
  if (history === undefined) return undefined;
  if (history?.history.present !== doc) return null;
  return encodeHistory(id, history, undefined, now);
}

const versionChecksumCache = new WeakMap<SeqDocument, string | null>();

/**
 * The checksums of a history's named states (item 162), each once: the named
 * steps, applied or undone, and the named states kept outside the steps.
 * What `StoredDocument.versions` holds. Worked out once per state: states
 * are immutable, and this runs on every autosave.
 */
export function versionChecksums(history: HistoryToStore['history']): string[] {
  const out = new Set<string>();
  const add = (state: SeqDocument): void => {
    let checksum = versionChecksumCache.get(state);
    if (checksum === undefined) {
      checksum = documentChecksum(state)?.text ?? null;
      versionChecksumCache.set(state, checksum);
    }
    if (checksum !== null) out.add(checksum);
  };
  for (const k of history.kept) add(k.state);
  for (const step of history.steps) if (step.name !== undefined) add(step.state);
  return [...out];
}

/**
 * Persistence for open documents. Every method takes the database as an
 * optional last argument so tests can use an isolated instance.
 */
export class DocumentRepository {
  constructor(private readonly db: PlasmidPopDb = getDb()) {}

  /**
   * Writes a document, and with `history` its undo history in the same
   * transaction, so the two can never be read back out of step. A history
   * whose present is not `doc`, or that is too large to keep any of
   * (`encodeHistory`), deletes the stored one; null deletes it too, and
   * leaving `history` out leaves whatever is stored alone.
   */
  async save(
    id: string,
    doc: SeqDocument,
    fileName: string | null,
    provenance: DocumentProvenance = NO_PROVENANCE,
    history?: HistoryToStore | null,
  ): Promise<void> {
    const now = Date.now();
    const origin = provenance.origin;
    // Worked out before the transaction: IndexedDB commits a transaction
    // that has nothing pending while other work runs.
    const row = historyRow(id, doc, history, now);
    const text = writeGenBank(doc);
    const originText = origin === null ? null : writeGenBank(origin.doc);
    const versions = row == null || history == null ? [] : versionChecksums(history.history);
    await this.write(id, doc, fileName, provenance, { row, versions, text, originText, now });
  }

  /**
   * The second half of `save`, for a caller that has worked out the history
   * row (`historyRow`) and written the texts itself — the autosave, which
   * has the GenBank text written in a worker (#272). What is stored is what
   * `save` would store for the same arguments.
   *
   * `isCurrent` is asked inside the transaction, just before anything is
   * written: a false answer writes nothing and gives false. Read-write
   * transactions over the same tables run in the order they were begun, so
   * a writer that has been overtaken by a newer one can find out here and
   * stand down rather than put an older document over a newer one.
   */
  async write(
    id: string,
    doc: SeqDocument,
    fileName: string | null,
    provenance: DocumentProvenance,
    prepared: PreparedWrite,
    isCurrent: () => boolean = () => true,
  ): Promise<boolean> {
    const { row, text, originText, now } = prepared;
    const preparedVersions = prepared.versions ?? [];
    return this.db.transaction(
      'rw',
      this.db.documents,
      this.db.summaries,
      this.db.histories,
      async () => {
        const existing = await this.db.documents.get(id);
        if (!isCurrent()) return false;
        // Kept is one way: a row that is kept (or from before kinds) is not
        // made scratch again by a tab that has not heard it was kept.
        const kind: DocumentKind =
          provenance.kind === 'scratch' && (existing === undefined || existing.kind === 'scratch')
            ? 'scratch'
            : 'file';
        const stored = this.documentRow(
          id,
          doc,
          fileName,
          { ...provenance, kind },
          text,
          originText,
          existing?.createdAt ?? now,
          now,
          // With the history: left alone, deleted, or written.
          row === undefined ? (existing?.versions ?? []) : row === null ? [] : preparedVersions,
          // Saving a document never takes its tags off.
          existing?.tags,
        );
        await this.db.documents.put(stored);
        await this.db.summaries.put(summaryOf(stored));
        if (row === null) await this.db.histories.delete(id);
        else if (row !== undefined) await this.db.histories.put(row);
        return true;
      },
    );
  }

  private documentRow(
    id: string,
    doc: SeqDocument,
    fileName: string | null,
    provenance: DocumentProvenance,
    text: string,
    originText: string | null,
    createdAt: number,
    now: number,
    versions: readonly string[],
    tags: readonly string[] | undefined,
  ): StoredDocument {
    const origin = provenance.origin;
    const checksum = documentChecksum(doc)?.text;
    const parent = lineageParent(doc.metadata.lineage);
    const cloneCheck = provenance.cloneCheck;
    return {
      id,
      name: doc.name,
      fileName,
      text,
      ...(checksum === undefined ? {} : { checksum }),
      ...(parent === null ? {} : { parentChecksum: parent.checksum, parentName: parent.name }),
      ...(doc.read === null ? {} : { read: doc.read }),
      length: doc.length,
      topology: doc.topology,
      ...(doc.isProtein ? { alphabet: 'protein' as const } : {}),
      featureCount: doc.features.size,
      kind: provenance.kind ?? 'file',
      createdAt,
      updatedAt: now,
      ...(origin === null || originText === null
        ? {}
        : {
            origin: {
              fileName: origin.fileName,
              text: originText,
              ...(origin.doc.read === null ? {} : { read: origin.doc.read }),
            },
          }),
      ...(provenance.derived ? { derived: true } : {}),
      ...(cloneCheck != null && cloneCheck.checksum === checksum ? { cloneCheck } : {}),
      ...(versions.length === 0 ? {} : { versions: [...versions] }),
      ...(tags === undefined || tags.length === 0 ? {} : { tags: [...tags] }),
    };
  }

  /**
   * Keeps a document's text in localStorage, which is written before the call
   * returns, for the flush on leaving the page (#290): an IndexedDB write
   * begun as the page goes may never commit, and this is what a reload then
   * reads instead (`loadPending`). Best effort: a document too large for
   * localStorage, or no room left in it, is simply not stashed.
   */
  stash(
    id: string,
    fileName: string | null,
    doc: SeqDocument,
    text: string,
    now: number,
    scratch = false,
  ): void {
    if (text.length > MAX_PENDING_CHARS) return;
    try {
      const pending: PendingDocument = { name: doc.name, fileName, text, now };
      if (doc.read !== null) pending.read = doc.read;
      if (scratch) pending.scratch = true;
      globalThis.localStorage.setItem(PENDING_PREFIX + id, JSON.stringify(pending));
    } catch {
      // Over quota, or no localStorage: IndexedDB alone, as before.
    }
  }

  /** Forgets a stash, once the document it holds has been written to IndexedDB. */
  unstash(id: string): void {
    try {
      globalThis.localStorage.removeItem(PENDING_PREFIX + id);
    } catch {
      // Nothing to forget.
    }
  }

  /** Whether a document has a stash (`stash`). */
  stashed(id: string): string | null {
    try {
      return globalThis.localStorage.getItem(PENDING_PREFIX + id);
    } catch {
      return null;
    }
  }

  /**
   * The stash of a document, as `stash` left it, unless IndexedDB has the
   * document written at the same time or later: a stash that outlived its
   * write (the page went before the write could say so) is no newer than it.
   * Gives the document and file name; the caller keeps the stored provenance.
   */
  async loadPending(
    id: string,
  ): Promise<{ doc: SeqDocument; fileName: string | null; kind: DocumentKind } | null> {
    const raw = this.stashed(id);
    if (raw === null) return null;
    try {
      const pending: unknown = JSON.parse(raw);
      if (!isPendingDocument(pending)) return null;
      const stored = await this.db.documents.get(id);
      if (stored !== undefined && stored.updatedAt >= pending.now) return null;
      const parsed = parseGenBank(pending.text).documents[0];
      if (parsed === undefined) return null;
      const doc = withStoredRead(parsed, pending.read);
      return {
        doc: doc.rename(pending.name),
        fileName: pending.fileName,
        kind: pending.scratch === true ? 'scratch' : 'file',
      };
    } catch {
      return null;
    }
  }

  /** Forgets every stash but those of `keep`: the leftovers of tabs that are no more. */
  pruneStashes(keep: ReadonlySet<string>): void {
    try {
      const storage = globalThis.localStorage;
      const stale: string[] = [];
      for (let i = 0; i < storage.length; i++) {
        const key = storage.key(i);
        if (
          key?.startsWith(PENDING_PREFIX) === true &&
          !keep.has(key.slice(PENDING_PREFIX.length))
        ) {
          stale.push(key);
        }
      }
      for (const key of stale) storage.removeItem(key);
    } catch {
      // Best effort, like the rest.
    }
  }

  async has(id: string): Promise<boolean> {
    return (await this.db.documents.where('id').equals(id).count()) > 0;
  }

  /**
   * Id of a stored document identical to `doc` (same GenBank text and file
   * name), so opening the same file or example twice does not add a second
   * entry to the recent list.
   */
  async findIdentical(
    doc: SeqDocument,
    fileName: string | null,
    write: (doc: SeqDocument) => string | Promise<string> = writeGenBank,
  ): Promise<string | null> {
    // A document waiting out its Undo is as good as gone: it must not be the
    // one a new open merges into, only to be deleted under it (item 111).
    const hidden = this.removing();
    const candidates = await this.db.documents
      .where('name')
      .equals(doc.name)
      .filter((d) => d.fileName === fileName && !hidden.has(d.id))
      .toArray();
    // The text is written only when there is a stored document to hold it
    // against: at 300 kb it is a 10 ms job on the main thread, and the first
    // save of a file just opened, which asks this, mostly finds nothing (#268).
    if (candidates.length === 0) return null;
    // The autosave has it written in the save worker (#272).
    const text = await write(doc);
    return candidates.find((d) => d.text === text)?.id ?? null;
  }

  async load(id: string): Promise<StoredLoad | null> {
    const stored = await this.db.documents.get(id);
    if (stored === undefined) return null;
    const parsed = parseGenBank(stored.text).documents[0];
    if (parsed === undefined) return null;
    const doc = withStoredRead(parsed, stored.read);
    const storedOrigin = stored.origin;
    // A working copy whose origin will not parse is still a working copy:
    // it keeps `derived`, so the file it came from stays un-overwritable
    // even when we can no longer show what changed.
    const originDoc =
      storedOrigin === undefined
        ? undefined
        : withStoredRead(parseGenBank(storedOrigin.text).documents[0], storedOrigin.read);
    const origin =
      storedOrigin === undefined || originDoc === undefined
        ? null
        : { fileName: storedOrigin.fileName, doc: originDoc };
    // The row of the history is read here — it is the rebuilding that is
    // deferred, not the read, so the caller needs no storage of its own.
    let row: unknown;
    let read = true;
    try {
      row = await this.db.histories.get(id);
    } catch {
      read = false;
    }
    let decoded: { history: RestoredHistory | null; historyStatus: HistoryStatus } | null = null;
    const restore = (): { history: RestoredHistory | null; historyStatus: HistoryStatus } => {
      decoded ??= read
        ? this.decodeStoredHistory(id, stored, row, origin?.doc ?? null)
        : { history: null, historyStatus: 'dropped' };
      return decoded;
    };
    return {
      doc: doc.rename(stored.name),
      fileName: stored.fileName,
      kind: stored.kind ?? 'file',
      origin,
      derived: stored.derived ?? false,
      cloneCheck: stored.cloneCheck ?? null,
      history: () => restore().history,
      historyStatus: () => restore().historyStatus,
    };
  }

  /**
   * The undo history stored for a document, when there is one that reads
   * back and ends exactly at the stored document. Anything else — a row
   * from another build, a damaged one, one left out of step — costs the
   * history and never the document.
   */
  private decodeStoredHistory(
    id: string,
    stored: StoredDocument,
    row: unknown,
    origin: SeqDocument | null,
  ): { history: RestoredHistory | null; historyStatus: HistoryStatus } {
    if (row === undefined) return { history: null, historyStatus: 'none' };
    const decoded = decodeHistory(row, origin);
    const present = decoded?.history.present;
    const matches =
      decoded !== null &&
      present !== undefined &&
      isStoredHistory(row) &&
      row.id === id &&
      present.name === stored.name &&
      writeGenBank(present) === stored.text;
    return matches
      ? { history: decoded, historyStatus: 'restored' }
      : { history: null, historyStatus: 'dropped' };
  }

  /**
   * Renames a stored document in place; false when there is no such
   * document. The rename is a step of its history, as it would be in a tab.
   */
  async rename(id: string, name: string): Promise<boolean> {
    const stored = await this.load(id);
    if (stored === null) return false;
    const renamed = stored.doc.rename(name);
    // A rename is a step of the history, so here it is wanted in full.
    const kept = stored.history();
    await this.save(
      id,
      renamed,
      stored.fileName,
      // A rename is the user's own work on it: the document is kept.
      { origin: stored.origin, derived: stored.derived, kind: 'file' },
      kept === null
        ? null
        : {
            history: kept.history.seal().push(renamed, describeEditOp({ type: 'rename', name })),
            opened: kept.opened,
            saved: kept.saved,
            origin: stored.origin?.doc ?? null,
          },
    );
    return true;
  }

  /**
   * The stored documents holding each of `checksums`, as checksum → id, for
   * the nodes of a lineage (#67). One indexed lookup: no text is parsed. Of
   * two stored documents with one checksum, the one written last wins.
   */
  async findByChecksums(checksums: readonly string[]): Promise<Map<string, string>> {
    const found = new Map<string, string>();
    if (checksums.length === 0) return found;
    const rows = await this.db.documents
      .where('checksum')
      .anyOf([...checksums])
      .toArray();
    rows.sort((a, b) => a.updatedAt - b.updatedAt);
    for (const row of rows) if (row.checksum !== undefined) found.set(row.checksum, row.id);
    return found;
  }

  /**
   * The stored documents whose history has a named state that is each of
   * `checksums`, as checksum → document id (item 162). One indexed lookup;
   * no history is read. Of two documents, the one written last wins.
   */
  async findVersionsByChecksums(checksums: readonly string[]): Promise<Map<string, string>> {
    const found = new Map<string, string>();
    if (checksums.length === 0) return found;
    const wanted = new Set(checksums);
    const rows = await this.db.documents
      .where('versions')
      .anyOf([...checksums])
      .distinct()
      .toArray();
    rows.sort((a, b) => a.updatedAt - b.updatedAt);
    for (const row of rows) {
      for (const checksum of row.versions ?? []) {
        if (wanted.has(checksum)) found.set(checksum, row.id);
      }
    }
    return found;
  }

  /** Whether a document has a stored undo history row. */
  async hasHistory(id: string): Promise<boolean> {
    return (await this.db.histories.where('id').equals(id).count()) > 0;
  }

  /** The GenBank text of each stored document, as saved, by id; an id that is gone has none (#491). */
  async texts(ids: readonly string[]): Promise<Map<string, string>> {
    const rows = await this.db.documents.bulkGet([...ids]);
    const found = new Map<string, string>();
    for (const row of rows) if (row !== undefined) found.set(row.id, row.text);
    return found;
  }

  /**
   * Everything stored, newest first, from the summaries table: no text is
   * read (item 111). A document waiting out its Undo (`hideForRemoval`) is
   * not listed.
   */
  async list(): Promise<DocumentSummary[]> {
    const hidden = this.removing();
    const all = await this.db.summaries.orderBy('updatedAt').reverse().toArray();
    return all
      .filter((s) => !hidden.has(s.id))
      .map((s) => ({
        id: s.id,
        name: s.name,
        fileName: s.fileName,
        length: s.length,
        topology: s.topology,
        alphabet: s.alphabet ?? 'nucleotide',
        featureCount: s.featureCount,
        kind: s.kind,
        updatedAt: s.updatedAt,
        ...(s.parentChecksum === undefined ? {} : { parentChecksum: s.parentChecksum }),
        ...(s.parentName === undefined ? {} : { parentName: s.parentName }),
        ...(s.tags === undefined || s.tags.length === 0 ? {} : { tags: s.tags }),
      }));
  }

  /** Keeps scratch documents (item 110), without touching their times; gives how many rows there were to keep. */
  async keep(ids: readonly string[]): Promise<number> {
    let kept = 0;
    await this.db.transaction('rw', this.db.documents, this.db.summaries, async () => {
      for (const id of ids) {
        kept += await this.db.documents.update(id, { kind: 'file' });
        await this.db.summaries.update(id, { kind: 'file' });
      }
    });
    return kept;
  }

  /**
   * Changes the tags of documents, each by `change` from the tags it has,
   * without touching their times (#491, item 166): a tag is a note about
   * storage, not an edit, so "Last updated" does not move. Gives each document
   * whose tags changed with the tags it had, which is what puts it back
   * (`assignTags`). A document with no tags has no field on either row.
   */
  async changeTags(
    ids: readonly string[],
    change: (tags: readonly string[], id: string) => string[],
  ): Promise<Map<string, readonly string[]>> {
    const previous = new Map<string, readonly string[]>();
    await this.db.transaction('rw', this.db.documents, this.db.summaries, async () => {
      for (const id of ids) {
        const summary = await this.db.summaries.get(id);
        if (summary === undefined || previous.has(id)) continue;
        const was = summary.tags ?? [];
        const next = change(was, id);
        if (next.length === was.length && next.every((t, i) => t === was[i])) continue;
        previous.set(id, was);
        // `undefined` takes the field off the row: Untagged has no field.
        const update = { tags: next.length === 0 ? undefined : next };
        await this.db.documents.update(id, update);
        await this.db.summaries.update(id, update);
      }
    });
    return previous;
  }

  /** Gives each document the tags paired with it: what an Undo does with what `changeTags` gave back. */
  async assignTags(assignments: readonly (readonly [string, readonly string[]])[]): Promise<void> {
    const wanted = new Map(assignments);
    await this.changeTags([...wanted.keys()], (_, id) => [...(wanted.get(id) ?? [])]);
  }

  /**
   * Adds a tag (a name already normalised) to documents. Gives the documents
   * that changed with the tags they had, and how many were left out because
   * they carry `MAX_TAGS_PER_DOCUMENT` tags already.
   */
  async addTag(
    ids: readonly string[],
    tag: string,
  ): Promise<{ readonly changed: Map<string, readonly string[]>; readonly full: number }> {
    let full = 0;
    const changed = await this.changeTags(ids, (tags) => {
      const next = addTagTo(tags, tag);
      if (next.length === tags.length && !hasTag(tags, tag)) full++;
      return next;
    });
    return { changed, full };
  }

  /** Takes a tag off documents; gives the documents that had it, with the tags they had. */
  async removeTag(ids: readonly string[], tag: string): Promise<Map<string, readonly string[]>> {
    return this.changeTags(ids, (tags) => removeTagFrom(tags, tag));
  }

  /** The ids of the documents carrying a tag (the case is not told apart), from the index. */
  async withTag(tag: string): Promise<string[]> {
    const ids = await this.db.summaries.where('tags').equalsIgnoreCase(tag).primaryKeys();
    return [...new Set(ids)];
  }

  /**
   * Renames a tag on every document that has it (a name that is also there
   * joins it: a document with both has one). Gives how many documents have it.
   */
  async renameTag(from: string, to: string): Promise<number> {
    if (from === to) return 0;
    const ids = await this.withTag(from);
    await this.changeTags(ids, (tags) => renameTagIn(tags, from, to));
    return ids.length;
  }

  /**
   * Deletes a tag from every document that has it; no document is removed.
   * Gives what each had, so that Undo can put them back.
   */
  async deleteTag(tag: string): Promise<Map<string, readonly string[]>> {
    return this.removeTag(await this.withTag(tag), tag);
  }

  /**
   * Removes the scratch documents that have outlived `SCRATCH_LIFETIME_DAYS`
   * (item 110), except those in `openIds`, and gives how many went. Kept
   * rows are never looked at beyond their kind.
   */
  async pruneScratch(openIds: ReadonlySet<string>, now: number = Date.now()): Promise<number> {
    const expired = expiredScratch(await this.list(), now, openIds);
    for (const id of expired) await this.remove(id);
    return expired.length;
  }

  /** Deletes a document and its undo history; closing a tab deletes neither. */
  async remove(id: string): Promise<void> {
    await this.db.transaction(
      'rw',
      this.db.documents,
      this.db.summaries,
      this.db.histories,
      async () => {
        await this.db.documents.delete(id);
        await this.db.summaries.delete(id);
        await this.db.histories.delete(id);
      },
    );
    if (this.lastDocumentId() === id) this.setLastDocumentId(null);
    this.setOpenDocumentIds(this.openDocumentIds().filter((open) => open !== id));
  }

  /**
   * Hides documents from the listing until `until` (ms) while their Undo is
   * open (item 111). Nothing is deleted: the row and its history stay, so
   * `restoreRemoved` is only forgetting the mark. The mark is in localStorage,
   * written before this returns, so a reload cannot lose a removal that was
   * asked for (`settleRemovals` carries it out) nor delete a document that
   * was not marked.
   */
  hideForRemoval(ids: readonly string[], until: number): void {
    const marks = this.removing();
    for (const id of ids) marks.set(id, until);
    this.setRemoving(marks);
  }

  /** Takes the marks off: the documents are listed again. */
  restoreRemoved(ids: readonly string[]): void {
    const marks = this.removing();
    for (const id of ids) marks.delete(id);
    this.setRemoving(marks);
  }

  /** The documents marked for removal, with the time each is due (ms). */
  pendingRemovals(): ReadonlyMap<string, number> {
    return this.removing();
  }

  /** Deletes marked documents and their histories, and forgets the marks (only after the delete: a crash between leaves the mark, which deletes nothing). */
  async commitRemoved(ids: readonly string[]): Promise<void> {
    for (const id of ids) await this.remove(id);
    this.restoreRemoved(ids);
  }

  private memoryRemoving = new Map<string, number>();

  private removing(): Map<string, number> {
    try {
      const raw = globalThis.localStorage.getItem(REMOVING_KEY);
      const marks = new Map<string, number>();
      if (raw !== null) {
        const parsed: unknown = JSON.parse(raw);
        if (typeof parsed === 'object' && parsed !== null) {
          for (const [id, until] of Object.entries(parsed)) {
            if (typeof until === 'number') marks.set(id, until);
          }
        }
      }
      return marks;
    } catch {
      return new Map(this.memoryRemoving);
    }
  }

  private setRemoving(marks: ReadonlyMap<string, number>): void {
    this.memoryRemoving = new Map(marks);
    try {
      if (marks.size === 0) globalThis.localStorage.removeItem(REMOVING_KEY);
      else globalThis.localStorage.setItem(REMOVING_KEY, JSON.stringify(Object.fromEntries(marks)));
    } catch {
      // Best effort: the marks held in memory still hide the rows for this page.
    }
  }

  /** The document that was in front when the page was last left, or null for the file list. */
  lastDocumentId(): string | null {
    try {
      return globalThis.localStorage.getItem(LAST_DOCUMENT_KEY);
    } catch {
      return null;
    }
  }

  /** Ids of the documents that were open in tabs, in tab order, when the page was last left. */
  openDocumentIds(): readonly string[] {
    try {
      const raw = globalThis.localStorage.getItem(OPEN_DOCUMENTS_KEY);
      if (raw === null) return [];
      const parsed: unknown = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed.filter((v): v is string => typeof v === 'string') : [];
    } catch {
      return [];
    }
  }

  setOpenDocumentIds(ids: readonly string[]): void {
    try {
      if (ids.length === 0) globalThis.localStorage.removeItem(OPEN_DOCUMENTS_KEY);
      else globalThis.localStorage.setItem(OPEN_DOCUMENTS_KEY, JSON.stringify(ids));
    } catch {
      // Best effort, like `setLastDocumentId`.
    }
  }

  /**
   * The Cloning tab's assembly shelf. Stored parts are checked on the way in
   * rather than trusted: a row written by an older build, or one that has
   * gone bad, should cost the user a fragment, not the Cloning tab.
   */
  async loadShelf(): Promise<AssemblyPart[]> {
    const stored = await this.db.shelf.get(SHELF_ID);
    if (stored === undefined) return [];
    return stored.parts.filter((p): p is AssemblyPart => isAssemblyPart(p)).map(withUsableLineage);
  }

  /** Writes the shelf, removing the row altogether when it is empty. */
  async saveShelf(parts: readonly AssemblyPart[]): Promise<void> {
    if (parts.length === 0) {
      await this.db.shelf.delete(SHELF_ID);
      return;
    }
    await this.db.shelf.put({ id: SHELF_ID, parts, updatedAt: Date.now() });
  }

  /**
   * The imported enzyme set, checked on the way in like the shelf: a row from
   * an older build should cost the user an import, not the Enzymes tab.
   * Returns null when nothing was imported or nothing survived the check.
   */
  async loadEnzymeSet(): Promise<(EnzymeSet & { fileName: string | null }) | null> {
    const stored = await this.db.enzymeSets.get(ENZYME_SET_ID);
    if (stored === undefined) return null;
    const enzymes = (stored.enzymes as readonly unknown[]).filter((e): e is Enzyme => isEnzyme(e));
    if (enzymes.length === 0) return null;
    const suppliers = (stored.suppliers as readonly unknown[]).filter(
      (v): v is { code: string; name: string } =>
        isObject(v) && isString(v['code']) && isString(v['name']),
    );
    return {
      id: 'rebase',
      label: isString(stored.label) ? stored.label : 'Imported enzymes',
      enzymes,
      suppliers,
      fileName: isString(stored.fileName) ? stored.fileName : null,
    };
  }

  /** Writes the imported set, removing the row when given null. */
  async saveEnzymeSet(set: (EnzymeSet & { fileName: string | null }) | null): Promise<void> {
    if (set === null) {
      await this.db.enzymeSets.delete(ENZYME_SET_ID);
      return;
    }
    await this.db.enzymeSets.put({
      id: ENZYME_SET_ID,
      label: set.label,
      enzymes: set.enzymes,
      suppliers: set.suppliers,
      fileName: set.fileName,
      importedAt: Date.now(),
    });
  }

  /** The enzymes the user typed in (#217), checked like the imported set, oldest first. */
  async loadCustomEnzymes(): Promise<Enzyme[]> {
    const rows = await this.db.customEnzymes.toArray();
    return rows
      .filter((r) => isEnzyme(r.enzyme))
      .sort((a, b) => a.addedAt - b.addedAt)
      .map((r) => ({ ...r.enzyme, custom: true }));
  }

  /** Adds an enzyme, or replaces the one of the same name (any case). */
  async saveCustomEnzyme(enzyme: Enzyme): Promise<void> {
    await this.db.customEnzymes.put({
      id: enzyme.name.toLowerCase(),
      enzyme,
      addedAt: Date.now(),
    });
  }

  async deleteCustomEnzyme(name: string): Promise<void> {
    await this.db.customEnzymes.delete(name.toLowerCase());
  }

  /**
   * The primer collection, in the order the primers were added. Rows are
   * checked on the way in like the shelf's: one written wrong costs that
   * primer, not the list.
   */
  async loadPrimers(): Promise<CollectionPrimer[]> {
    const rows = (await this.db.primers.orderBy('addedAt').toArray()) as readonly unknown[];
    const out: CollectionPrimer[] = [];
    for (const row of rows) {
      if (!isObject(row)) continue;
      const { id, name, sequence, notes } = row;
      if (typeof id !== 'string' || typeof name !== 'string' || typeof sequence !== 'string') {
        continue;
      }
      const bases = cleanPrimer(sequence);
      if (bases === '') continue;
      out.push({ id, name, sequence: bases, notes: typeof notes === 'string' ? notes : '' });
    }
    return out;
  }

  /**
   * Writes primers of the collection, new or edited, keeping the time each
   * was first added so an edit does not move it down the list.
   */
  async putPrimers(primers: readonly CollectionPrimer[]): Promise<void> {
    if (primers.length === 0) return;
    const now = Date.now();
    await this.db.transaction('rw', this.db.primers, async () => {
      const before = await this.db.primers.bulkGet(primers.map((p) => p.id));
      await this.db.primers.bulkPut(
        primers.map((p, i) => ({
          id: p.id,
          name: p.name,
          sequence: p.sequence,
          notes: p.notes,
          // Distinct times for a batch, so the order it was pasted in holds.
          addedAt: before[i]?.addedAt ?? now + i / 1000,
          updatedAt: now,
        })),
      );
    });
  }

  async deletePrimers(ids: readonly string[]): Promise<void> {
    await this.db.primers.bulkDelete([...ids]);
  }

  /**
   * The user's own parts (#210), in the order they were added. Rows are
   * checked on the way in: one written wrong costs that part, not the list.
   */
  async loadMyParts(): Promise<MyPart[]> {
    const rows = (await this.db.myParts.orderBy('addedAt').toArray()) as readonly unknown[];
    const out: MyPart[] = [];
    for (const row of rows) {
      if (!isObject(row)) continue;
      const { id, name, type, sequence, protein, notes, origin } = row;
      if (
        typeof id !== 'string' ||
        typeof name !== 'string' ||
        typeof type !== 'string' ||
        typeof sequence !== 'string' ||
        !/^[ACGT]*$/.test(sequence)
      ) {
        continue;
      }
      const residues =
        typeof protein === 'string' && /^[A-Z]+$/.test(protein) ? protein : undefined;
      if (sequence === '' && residues === undefined) continue;
      out.push({
        id,
        name,
        type,
        sequence,
        ...(residues === undefined ? {} : { protein: residues }),
        notes: typeof notes === 'string' ? notes : '',
        origin: typeof origin === 'string' && origin !== '' ? origin : 'My parts',
      });
    }
    return out;
  }

  /** Writes parts, new or edited, keeping the time each was first added. */
  async putMyParts(parts: readonly MyPart[]): Promise<void> {
    if (parts.length === 0) return;
    const now = Date.now();
    await this.db.transaction('rw', this.db.myParts, async () => {
      const before = await this.db.myParts.bulkGet(parts.map((p) => p.id));
      await this.db.myParts.bulkPut(
        parts.map((p, i) => ({ ...p, addedAt: before[i]?.addedAt ?? now + i / 1000 })),
      );
    });
  }

  async deleteMyParts(ids: readonly string[]): Promise<void> {
    await this.db.myParts.bulkDelete([...ids]);
  }

  /** The overhang standards the user imported (#214), oldest first; rows are checked on the way in. */
  async loadOverhangStandards(): Promise<OverhangStandard[]> {
    const rows = await this.db.overhangStandards.toArray();
    const out: OverhangStandard[] = [];
    for (const r of rows.sort((a, b) => a.importedAt - b.importedAt)) {
      if (!isString(r.id) || !isString(r.name) || !Array.isArray(r.positions)) continue;
      const positions = (r.positions as readonly unknown[]).flatMap((p) => {
        const q = p as { name?: unknown; left?: unknown; right?: unknown } | null;
        return q !== null &&
          typeof q === 'object' &&
          isString(q.name) &&
          isString(q.left) &&
          isString(q.right)
          ? [{ name: q.name, left: q.left, right: q.right }]
          : [];
      });
      if (positions.length === 0) continue;
      out.push({
        id: r.id,
        name: r.name,
        citation: '',
        enzyme: isString(r.enzyme) ? r.enzyme : '',
        positions,
        bundled: false,
      });
    }
    return out;
  }

  /** Adds an imported standard, or replaces the one of the same id. */
  async saveOverhangStandard(standard: OverhangStandard): Promise<void> {
    await this.db.overhangStandards.put({
      id: standard.id,
      name: standard.name,
      enzyme: standard.enzyme,
      positions: standard.positions.map((p) => ({ name: p.name, left: p.left, right: p.right })),
      importedAt: Date.now(),
    });
  }

  async deleteOverhangStandard(id: string): Promise<void> {
    await this.db.overhangStandards.delete(id);
  }

  /** The codon usage tables the user imported (#209), oldest first; rows are checked on the way in. */
  async loadCodonTables(): Promise<CodonUsageTable[]> {
    const rows = await this.db.codonTables.toArray();
    const out: CodonUsageTable[] = [];
    for (const r of rows.sort((a, b) => a.importedAt - b.importedAt)) {
      if (!isString(r.id) || !isString(r.name) || !Array.isArray(r.counts)) continue;
      const counts = r.counts as readonly unknown[];
      if (counts.length !== 64 || !counts.every((n) => typeof n === 'number' && n >= 0)) continue;
      out.push({
        id: r.id,
        name: r.name,
        organism: r.name,
        taxon: 0,
        cds: 0,
        counts: counts as readonly number[],
      });
    }
    return out;
  }

  /** Adds an imported codon usage table, or replaces the one of the same id. */
  async saveCodonTable(table: CodonUsageTable): Promise<void> {
    await this.db.codonTables.put({
      id: table.id,
      name: table.name,
      counts: [...table.counts],
      importedAt: Date.now(),
    });
  }

  async deleteCodonTable(id: string): Promise<void> {
    await this.db.codonTables.delete(id);
  }

  /** The imported ligation-fidelity table (#68), or null when there is none. */
  async loadFidelityTable(): Promise<FidelityTable | null> {
    const stored = await this.db.fidelityTables.get(FIDELITY_TABLE_ID);
    if (stored === undefined) return null;
    const rows = stored.counts as readonly unknown[];
    const counts = new Map<string, Map<string, number>>();
    for (const row of rows) {
      if (!Array.isArray(row)) continue;
      const [overhang, pairs] = row as [unknown, unknown];
      if (!isString(overhang) || !Array.isArray(pairs)) continue;
      const values = new Map<string, number>();
      for (const pair of pairs as readonly unknown[]) {
        if (!Array.isArray(pair)) continue;
        const [partner, count] = pair as [unknown, unknown];
        if (!isString(partner) || typeof count !== 'number' || !Number.isFinite(count)) continue;
        values.set(partner, count);
      }
      counts.set(overhang, values);
    }
    if (counts.size === 0) return null;
    return {
      label: isString(stored.label) ? stored.label : 'Imported table',
      fileName: isString(stored.fileName) ? stored.fileName : null,
      overhangLength: typeof stored.overhangLength === 'number' ? stored.overhangLength : 4,
      counts,
    };
  }

  /** Keeps the imported fidelity table, or forgets it when given null. */
  async saveFidelityTable(table: FidelityTable | null): Promise<void> {
    if (table === null) {
      await this.db.fidelityTables.delete(FIDELITY_TABLE_ID);
      return;
    }
    await this.db.fidelityTables.put({
      id: FIDELITY_TABLE_ID,
      label: table.label,
      fileName: table.fileName,
      overhangLength: table.overhangLength,
      counts: [...table.counts].map(([overhang, pairs]) => [overhang, [...pairs]] as const),
      importedAt: Date.now(),
    });
  }

  setLastDocumentId(id: string | null): void {
    try {
      if (id === null) globalThis.localStorage.removeItem(LAST_DOCUMENT_KEY);
      else globalThis.localStorage.setItem(LAST_DOCUMENT_KEY, id);
    } catch {
      // Storage may be unavailable (private mode, quota); persistence is best effort.
    }
  }
}

function isEnzyme(v: unknown): v is Enzyme {
  return (
    isObject(v) &&
    isString(v['name']) &&
    isString(v['site']) &&
    typeof v['cutTop'] === 'number' &&
    typeof v['cutBottom'] === 'number' &&
    typeof v['palindromic'] === 'boolean'
  );
}

const OVERHANG_KINDS: ReadonlySet<string> = new Set<OverhangKind>(['blunt', "5'", "3'"]);

function isObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null;
}

function isString(v: unknown): v is string {
  return typeof v === 'string';
}

function isStrandEnd(v: unknown): boolean {
  if (!isObject(v)) return false;
  const kind: unknown = v['kind'];
  return (
    typeof kind === 'string' &&
    OVERHANG_KINDS.has(kind) &&
    isString(v['overhang']) &&
    (v['enzyme'] === null || isString(v['enzyme']))
  );
}

function isRange(v: unknown): boolean {
  return isObject(v) && typeof v['start'] === 'number' && typeof v['end'] === 'number';
}

/** Enough of a feature to place and to draw; the rest is the parser's business. */
function isFeature(v: unknown): boolean {
  return (
    isObject(v) &&
    isString(v['id']) &&
    isString(v['type']) &&
    isString(v['name']) &&
    (v['strand'] === 'forward' || v['strand'] === 'reverse') &&
    Array.isArray(v['segments']) &&
    v['segments'].length > 0 &&
    Array.isArray(v['qualifiers'])
  );
}

function isAssemblyPart(v: unknown): boolean {
  if (!isObject(v) || !isString(v['id']) || typeof v['flipped'] !== 'boolean') return false;
  const f: unknown = v['fragment'];
  return (
    isObject(f) &&
    isString(f['sequence']) &&
    isString(f['source']) &&
    isRange(f['range']) &&
    isStrandEnd(f['left']) &&
    isStrandEnd(f['right']) &&
    Array.isArray(f['features']) &&
    f['features'].every(isFeature) &&
    (f['dephosphorylated'] === undefined || typeof f['dephosphorylated'] === 'boolean') &&
    (f['methylation'] === undefined || isMethylation(f['methylation']))
  );
}

/** A host methylation state as a fragment stores it: two booleans. */
function isMethylation(v: unknown): boolean {
  return isObject(v) && typeof v['dam'] === 'boolean' && typeof v['dcm'] === 'boolean';
}

/**
 * A stored part whose lineage (#67) does not read back loses the lineage
 * rather than the part: the fragment is still good, and a product made from
 * it names it without its history.
 */
function withUsableLineage(part: AssemblyPart): AssemblyPart {
  const lineage: unknown = part.fragment.lineage;
  if (lineage === undefined || isLineageNode(lineage)) return part;
  const { lineage: _dropped, ...fragment } = part.fragment;
  return { ...part, fragment };
}

let shared: DocumentRepository | null = null;

export function getRepository(): DocumentRepository {
  shared ??= new DocumentRepository();
  return shared;
}
