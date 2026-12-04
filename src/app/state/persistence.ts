import {
  type AssemblyPart,
  type CodonUsageTable,
  type Enzyme,
  type EnzymeSet,
  type OverhangStandard,
  type SeqDocument,
  BUNDLED_ENZYME_SET,
  BUNDLED_STANDARDS,
  CODON_USAGE_TABLES,
  parseCodonUsageText,
  parseStandardText,
  parseFidelityCsv,
  parseFidelityWorkbook,
} from '@/core';
import {
  type ParseWarning,
  type RebaseSkipped,
  parseRebaseWithRefM,
  readTableFile,
  writeGenBank,
  writeSnapGene,
} from '@/io';
import {
  type DocumentRepository,
  type DocumentSummary,
  type StoredLoad,
  REMOVAL_HOLD_MS,
  getRepository,
  historyRow,
  MAX_TAGS_PER_DOCUMENT,
  normalizeTagName,
  resolveTagName,
  sameTag,
  versionChecksums,
  pickOpenFiles,
  pickSaveFile,
  snapGeneSaveTypes,
  supportsFileSystemAccess,
  writeBytesToHandle,
  writeTextToHandle,
} from '@/storage';
import { featureColor } from '@/view/featureColors';

import { analysisClient } from '@/workers/analysisClient';
import { batchPool } from '@/workers/analysisPool';
import { saveClient } from '@/workers/saveClient';

import { analytics } from '../analytics';
import { inexactFeatures, inexactSaveMessage } from '../inexactFeatures';
import { cachedChecksum, namedStateByChecksum } from '../madeFrom';
import { recallCloneCheck, restoreStoredCloneCheck, storedCloneCheck } from '../cloneCheck';
import { downloadBlob, downloadText, fileNameFor, snapGeneFileName } from '../saveFile';
import { storedZip, storedZipFileName } from '../storedZip';
import { documentChecksumLater } from './documentChecksum';
import { type DocumentState, editorStore } from './editorStore';
import { inputQuiet } from './inputQuiet';
import { storageChoice } from './storageChoice';

/** What an import turned out to hold, for the Enzymes tab to report. */
export interface RebaseImportSummary {
  readonly label: string;
  readonly count: number;
  readonly released: string | null;
  readonly skipped: RebaseSkipped;
  /** Records read differently from how REBASE wrote them, or left out (#150). */
  readonly warnings: readonly string[];
}

/** What a fidelity import turned out to hold, for the panel to report (#68). */
export interface FidelityImportSummary {
  readonly label: string;
  readonly overhangs: number;
  readonly overhangLength: number;
  readonly events: number;
}

/**
 * What a download is called before the user says otherwise: the name it was
 * last written under, so writing it again offers the same file, and
 * otherwise a name made from the document's own.
 *
 * A working copy's `fileName` is still the file it was read from at this
 * point, and that name is the one thing never to offer: the original is what
 * the copy exists to leave alone.
 */
export function downloadNameFor(d: {
  readonly history: { readonly present: SeqDocument };
  readonly fileName: string | null;
  readonly origin: { readonly fileName: string } | null;
}): string {
  const own = d.fileName;
  if (own === null || own === d.origin?.fileName) return fileNameFor(d.history.present, 'genbank');
  return /\.(gb|gbk|genbank|gbff|ape)$/i.test(own)
    ? own
    : fileNameFor(d.history.present, 'genbank');
}

/**
 * What the last autosave wrote for a document, so an unchanged tab is not
 * written again. The history and the baselines are part of it: an undo, a
 * download or a jump changes what is stored without a new document.
 */
interface Autosaved {
  readonly doc: SeqDocument;
  readonly fileName: string | null;
  readonly scratch: boolean;
  readonly history: DocumentState['history'] | null;
  readonly savedDoc: SeqDocument | null;
  readonly openedDoc: SeqDocument | null;
}

function autosavedOf(d: DocumentState): Autosaved {
  return {
    doc: d.history.present,
    fileName: d.fileName,
    scratch: d.scratch,
    history: d.history,
    savedDoc: d.savedDoc,
    openedDoc: d.openedDoc,
  };
}

function isUnchanged(last: Autosaved | undefined, d: DocumentState): boolean {
  return (
    last?.doc === d.history.present &&
    last.fileName === d.fileName &&
    last.scratch === d.scratch &&
    last.history === d.history &&
    last.savedDoc === d.savedDoc &&
    last.openedDoc === d.openedDoc
  );
}

/**
 * What writes the autosave's GenBank text: the save worker (#272), or in a
 * test something that answers when the test says so.
 */
export interface GenBankWriter {
  genBank(docs: readonly SeqDocument[]): Promise<string[]>;
}

/**
 * How an autosave runs. An urgent one is the flush when the page is hidden
 * or left (`useFlushOnLeave`): it writes the latest state at once and on
 * this thread, waiting neither for an idle moment, nor for the worker's
 * checksum or text, nor for a save already under way, because a page being
 * left may not live to see any of them. Nobody is looking at the page then,
 * so its main-thread time costs nothing a user sees.
 */
export interface AutosaveOptions {
  readonly urgent?: boolean;
}

/**
 * Whether asking to keep storage is a question for the user rather than
 * for the browser. `prompt` is the only state that says so; `granted` and
 * `denied` are already decided, and a browser without the query (Safari)
 * has no dialog to warn about.
 */
async function wouldAskTheUser(): Promise<boolean> {
  const permissions = navigator.permissions as Permissions | undefined;
  if (permissions === undefined) return false;
  try {
    return (await permissions.query({ name: 'persistent-storage' })).state === 'prompt';
  } catch {
    return false;
  }
}

/**
 * Everything that touches disk or IndexedDB, kept out of the store so the
 * store stays synchronous and testable.
 */
/**
 * Stands in the last-document slot for the Bench, which has no document id
 * (item 49). No id `newId` makes looks like it.
 */
const BENCH_IN_FRONT = '<bench>';

/** A tag change's toast: a text, or one made from how many documents it really changed. */
export type TagMessage = string | ((changed: number) => string);

function tagMessageFor(message: TagMessage, changed: number): string {
  return typeof message === 'string' ? message : message(changed);
}

export class PersistenceService {
  private readonly autosaved = new Map<string, Autosaved>();
  /** The shelf as last written, so an unchanged one is not written again. */
  /** The imported REBASE set in use, or null for the bundled table. */
  private importedSet: (EnzymeSet & { fileName: string | null }) | null = null;
  /** The enzymes the user typed in (#217), over whichever set is in use. */
  private customEnzymes: readonly Enzyme[] = [];
  private savedShelf: readonly AssemblyPart[] | null = null;
  /** Whether the browser has been asked to keep this origin's storage. */
  private persistenceRequested = false;
  /**
   * Whether `restoreLastSession` has run. Until it has, an empty tab strip
   * is the page still loading, not the user having closed everything, and
   * must not be written down as the session to come back to.
   */
  restoreAttempted = false;

  /**
   * The ordinary autosaves, one after another (#272): each reads the tabs
   * when its turn comes, so with the text written in a worker, a second
   * save cannot start on a newer state while the first is still out.
   */
  private queue: Promise<void> = Promise.resolve();
  /**
   * The tab state each stored id was last read in by a save, newest read
   * last. Only a save of that state may write the id: an urgent flush that
   * overtakes an ordinary save still waiting on the worker has read a newer
   * state, and the older save finds out, inside its transaction, that it
   * was overtaken and writes nothing rather than put an older state over a
   * newer one. Two saves that read the same state may both write it.
   */
  private readonly lastRead = new Map<string, DocumentState>();
  /**
   * The saves of tabs being closed (#280), by stored id, with the state each
   * writes: the flush on leaving writes these too, and reopening or removing
   * the document waits for its save first.
   */
  private readonly closing = new Map<string, { state: DocumentState; done: Promise<void> }>();
  /** The ids `removeStored` is closing, whose tabs must not be saved on the way out. */
  private readonly removing = new Set<string>();

  constructor(
    private readonly repo: DocumentRepository = getRepository(),
    private readonly writer: GenBankWriter = saveClient,
    /**
     * What an ordinary save waits for before each of its main-thread
     * pieces: an idle moment with no input for a while (#278), or in a test
     * what the test says.
     */
    private readonly settle: () => Promise<void> = () => inputQuiet.whenQuiet(),
  ) {}

  /**
   * Writes every open document that changed since it was last written to
   * IndexedDB, and records which tabs are open (called debounced by
   * useAutosave). Going over all the tabs, not just the one in front, means
   * an edit followed at once by a switch to another tab is not lost. The
   * first save of a newly opened document reuses the entry of an identical
   * stored one, so reopening a file or the example does not pile up
   * duplicates in the recent list.
   */
  autosave(options: AutosaveOptions = {}): Promise<void> {
    if (options.urgent === true) return this.autosaveAll(true);
    const run = this.queue.then(() => this.autosaveAll(false));
    this.queue = run.catch(() => undefined);
    return run;
  }

  private async autosaveAll(urgent: boolean): Promise<void> {
    const ids = editorStore.getState().documents.map((d) => d.documentId);
    const openIds = new Set(ids);
    for (const id of this.autosaved.keys()) if (!openIds.has(id)) this.autosaved.delete(id);
    if (urgent) {
      // The page may be gone before the first await returns (#290): note the
      // tabs now, and begin every write at once rather than one after another.
      this.rememberSession();
      await Promise.all(
        ids.map(async (id) => {
          const d = editorStore.documentState(id);
          if (d !== null) await this.autosaveDocument(d, true);
        }),
      );
      for (const { state } of [...this.closing.values()]) {
        await this.autosaveDocument(state, true, true);
      }
      this.rememberSession();
      return;
    }
    // Each tab as it stands when its turn comes, not as it stood when the
    // save began: a tab closed meanwhile has been saved by its close (#280),
    // and an older state read here would overtake that save.
    for (const id of ids) {
      const d = editorStore.documentState(id);
      if (d !== null) await this.autosaveDocument(d, urgent);
    }
    this.rememberSession();
  }

  /**
   * Saves tabs as they close (#280): the debounced autosave only goes over
   * the open tabs, and an ordinary save may wait for quiet for seconds
   * (#278), so without this an edit followed by closing its tab was lost.
   * A tab unchanged since it was last written writes nothing. The save is
   * neither queued nor waits for quiet, and its text is written in the save
   * worker (design note 103): it claims the closed state at once, so an
   * ordinary save of an older state still out stands down, and so does one
   * of the same state, which is the reason for the copy.
   */
  saveClosed(closed: readonly DocumentState[]): Promise<void> {
    const runs: Promise<void>[] = [];
    for (const tab of closed) {
      const id = tab.documentId;
      if (this.removing.has(id) || isUnchanged(this.autosaved.get(id), tab)) continue;
      const state: DocumentState = { ...tab };
      const run = this.autosaveDocument(state, false, true).finally(() => {
        if (this.closing.get(id)?.state === state) this.closing.delete(id);
      });
      this.closing.set(id, { state, done: run.catch(() => undefined) });
      runs.push(run);
    }
    return Promise.all(runs).then(() => undefined);
  }

  /** Saves every tab the store closes from now on (`saveClosed`); returns the way to stop. */
  saveOnClose(onError: (e: unknown) => void = () => undefined): () => void {
    return editorStore.onTabsClosed((closed) => {
      this.saveClosed(closed).catch(onError);
    });
  }

  private isLatest(id: string, d: DocumentState): boolean {
    return this.lastRead.get(id) === d;
  }

  /** The GenBank text of each document: in the save worker, or here when urgent. */
  private async genBank(docs: readonly SeqDocument[], urgent: boolean): Promise<string[]> {
    if (urgent) return docs.map((d) => writeGenBank(d));
    return this.writer.genBank(docs);
  }

  /**
   * Asks the browser to keep this origin's storage instead of evicting it
   * when space runs short. Done once, when the first document is actually
   * written: there is something to protect by then, and the user is working
   * rather than staring at a freshly loaded page.
   *
   * Where the browser would put the question to the user (Firefox does;
   * Chromium answers `prompt` too but decides silently), it is not asked
   * straight away: the banner says what the question means and asks from a
   * click, so the browser's dialog follows something the user did. The
   * banner is shown once; after a `keep` the request is made silently each
   * session until granted, after a `no` never. A browser without the
   * Permissions API is simply asked, as before, and a no is fine either
   * way: storage then stays evictable as it was.
   */
  private async requestPersistentStorage(): Promise<void> {
    if (this.persistenceRequested) return;
    this.persistenceRequested = true;
    const storage = navigator.storage as StorageManager | undefined;
    try {
      if (storage === undefined || (await storage.persisted())) return;
      const choice = storageChoice();
      if (choice === 'no') return;
      if (choice === null && (await wouldAskTheUser())) {
        editorStore.noteStoragePrompt();
        return;
      }
      await storage.persist();
    } catch {
      // Not available (or refused): nothing to do about it either way.
    }
  }

  /**
   * The banner's own request, made from its button. Resolves to whether the
   * browser agreed, which is the one thing the banner has to report: a
   * refusal here is silent in Chromium and a closed dialog in Firefox, and
   * both leave the documents evictable.
   */
  async keepStorage(): Promise<boolean> {
    try {
      const storage = navigator.storage as StorageManager | undefined;
      if (storage === undefined) return false;
      return (await storage.persisted()) || (await storage.persist());
    } catch {
      return false;
    }
  }

  private async autosaveDocument(
    tab: DocumentState,
    urgent: boolean,
    closed = false,
  ): Promise<void> {
    if (isUnchanged(this.autosaved.get(tab.documentId), tab)) return;
    const claims: [string, DocumentState][] = [];
    const claim = (id: string, d: DocumentState): void => {
      this.lastRead.set(id, d);
      claims.push([id, d]);
    };
    try {
      await this.writeDocument(tab, urgent, closed, claim);
    } finally {
      // Kept only while a save is out, so a closed tab's states are not held here.
      for (const [id, d] of claims) if (this.lastRead.get(id) === d) this.lastRead.delete(id);
    }
  }

  private async writeDocument(
    tab: DocumentState,
    urgent: boolean,
    closed: boolean,
    claim: (id: string, d: DocumentState) => void,
  ): Promise<void> {
    let d = tab;
    claim(d.documentId, d);
    let id = d.documentId;
    // An urgent save does not look the id up (#290): the lookup is a round
    // trip the page may not live to see, and a document this page has not
    // written yet is written under its own id, even if that leaves a
    // duplicate in the recent list for the next visit.
    const isNew = urgent ? !this.autosaved.has(id) : !(await this.repo.has(id));
    if (isNew) {
      const opened = d.history.present;
      // A new document nobody has typed into yet is not worth a recent-files entry.
      if (opened.length === 0 && opened.features.size === 0) return;
      const merged = urgent ? null : await this.mergeIntoIdentical(d, urgent, closed);
      if (merged === 'gone') return;
      if (merged !== null) {
        d = merged;
        id = merged.documentId;
        claim(id, d);
      }
    }
    const doc = d.history.present;
    if (!urgent) {
      // The stored row carries the checksum. A large document's is taken in
      // the worker (#270), and the status bar has usually had it back by now;
      // waiting for it here keeps the digest off the main thread either way.
      // An urgent save takes it inline if it is not known yet.
      await documentChecksumLater(doc);
      // Writing a genome down was some 0.2 s of main thread, and the
      // checksum it waits for lands as the worker hands over the restriction
      // scan, so without a wait the save ran just before the Enzymes list
      // could be drawn (#276). After an idle callback alone, what is left of
      // it (the request to the worker here, the put below) fell into the
      // first scroll after the open (#278): it waits for the input to have
      // been quiet a while too. A closed tab's save does not (#280): the
      // user has just let go of it and may reopen it at once.
      if (!closed) await this.settle();
      if (!this.isLatest(id, d)) return;
    }
    const now = Date.now();
    // The history goes with the document, in the same transaction: undo,
    // redo and the baselines come back after a reload (item 51). Its row is
    // worked out here, where the states are and their deltas remembered;
    // the GenBank text in the save worker (#272).
    const row = historyRow(
      id,
      doc,
      { history: d.history, opened: d.openedDoc, saved: d.savedDoc, origin: d.origin?.doc ?? null },
      now,
    );
    const versions = row == null ? [] : versionChecksums(d.history);
    const origin = d.origin;
    const [text, originText] = await this.genBank(
      origin === null ? [doc] : [doc, origin.doc],
      urgent,
    );
    if (text === undefined) throw new Error('The document could not be written out.');
    // The flush on leaving (#290): the write below is begun as the page goes
    // and may never commit, so the text is also put where a reload reads it
    // without waiting for anything. Its commit takes it away again.
    if (urgent && !closed) this.repo.stash(id, d.fileName, doc, text, now, d.scratch);
    if (!urgent && !closed) {
      // The put clones the text into IndexedDB on this thread, 33-46 ms at
      // 4.64 Mb (#278): not in the middle of a scroll that began meanwhile.
      await this.settle();
      if (!this.isLatest(id, d)) return;
    }
    const written = await this.repo.write(
      id,
      doc,
      d.fileName,
      {
        origin,
        derived: d.derived,
        kind: d.scratch ? 'scratch' : 'file',
        // The clone check's context for this very molecule, if it has one (#327).
        cloneCheck: storedCloneCheck(doc, recallCloneCheck(doc)),
      },
      { row, versions, text, originText: origin === null ? null : (originText ?? null), now },
      () => this.isLatest(id, d),
    );
    if (!written || !this.isLatest(id, d)) return;
    this.repo.unstash(tab.documentId);
    this.repo.unstash(id);
    this.autosaved.set(id, autosavedOf(d));
    void this.requestPersistentStorage();
  }

  /**
   * The first save of a newly opened document reuses the entry of an
   * identical stored one that is not open in a tab of its own, so reopening
   * a file does not pile up duplicates. That entry's undo history is kept
   * (#84): a tab with no steps of its own becomes the entry, history and
   * provenance, as reopening it from Recent files would, and a tab with steps of its own keeps
   * its own entry instead, so neither history is written over the other.
   * Gives the tab as merged, null when it keeps its own id, or `gone` when
   * it was closed while the entry was being looked up.
   *
   * A tab already closed (#280) has nothing left to re-key: with no steps
   * of its own the entry already holds it and nothing is written (`gone`),
   * with steps it keeps its own entry.
   */
  private async mergeIntoIdentical(
    d: DocumentState,
    urgent: boolean,
    closed: boolean,
  ): Promise<DocumentState | 'gone' | null> {
    const existing = await this.repo.findIdentical(
      d.history.present,
      d.fileName,
      async (doc) => (await this.genBank([doc], urgent))[0] ?? '',
    );
    if (existing === null || editorStore.documentState(existing) !== null) return null;
    if (closed) return d.history.size === 0 ? 'gone' : null;
    const stored = await this.repo.load(existing);
    const now = editorStore.documentState(d.documentId);
    if (now === null) return 'gone';
    const kept = stored?.history() ?? null;
    if (stored !== null && kept !== null && kept.history.size > 0) {
      if (now.history.size > 0 || now.history.present !== d.history.present) return null;
      editorStore.mergeIntoStored(d.documentId, existing, { ...stored, history: kept });
    } else {
      // Nothing stored worth keeping: an empty history, or none that reads.
      editorStore.setDocumentId(d.documentId, existing);
    }
    // The entry the tab becomes may be the user's already: it is not made
    // scratch by a tab that is (item 110). The other way round, a tab of the
    // user's writes its kind over a scratch entry.
    if (stored?.kind === 'file') editorStore.keepDocument(existing);
    this.autosaved.delete(d.documentId);
    return editorStore.documentState(existing) ?? 'gone';
  }

  /**
   * Writes the Cloning tab's fragment shelf, so fragments gathered for a
   * ligation are still there after a reload. It is kept apart from the
   * documents: the shelf outlives every tab being closed, which is the
   * point of it.
   */
  async saveShelf(): Promise<void> {
    const { shelf } = editorStore.getState();
    if (shelf === this.savedShelf) return;
    await this.repo.saveShelf(shelf);
    this.savedShelf = shelf;
  }

  /**
   * Installs an enzyme set everywhere it is needed: the core's active set and
   * the worker (through the client), and the store so the Enzymes tab
   * re-renders and every document's stale cut sites are dropped.
   */
  private applyEnzymeSet(set: (EnzymeSet & { fileName: string | null }) | null): void {
    this.importedSet = set;
    this.applyEffectiveSet();
  }

  /**
   * The imported (or bundled) set with the user's own enzymes (#217) on top:
   * one of the same name replaces the table's, so the user's definition wins.
   */
  private applyEffectiveSet(): void {
    const set = this.importedSet;
    const custom = this.customEnzymes;
    const names = new Set(custom.map((e) => e.name.toLowerCase()));
    const base = set ?? BUNDLED_ENZYME_SET;
    const merged: EnzymeSet | null =
      custom.length === 0
        ? set
        : {
            id: set?.id ?? 'custom',
            label: base.label,
            suppliers: base.suppliers,
            enzymes: [
              ...base.enzymes.filter((e) => !names.has(e.name.toLowerCase())),
              ...custom,
            ].sort((a, b) => a.name.localeCompare(b.name)),
          };
    analysisClient.useEnzymes(merged);
    batchPool.useEnzymes(merged);
    editorStore.setEnzymeSetInfo({
      label: base.label,
      count: (merged ?? BUNDLED_ENZYME_SET).enzymes.length,
      bundled: set === null,
      fileName: set?.fileName ?? null,
      suppliers: base.suppliers,
      custom,
    });
  }

  /**
   * Adds an enzyme the user typed in, or replaces their earlier one of that
   * name. Saved here, in this browser, and live at once everywhere enzymes
   * are used. Throws a sentence when the name is already an enzyme of the
   * table in use, so a typo cannot shadow EcoRI.
   */
  async addCustomEnzyme(enzyme: Enzyme): Promise<void> {
    const key = enzyme.name.toLowerCase();
    const base = this.importedSet ?? BUNDLED_ENZYME_SET;
    if (base.enzymes.some((e) => e.name.toLowerCase() === key)) {
      throw new Error(
        `${enzyme.name} is already an enzyme of the table in use; pick another name.`,
      );
    }
    const custom: Enzyme = { ...enzyme, custom: true };
    await this.repo.saveCustomEnzyme(custom);
    this.customEnzymes = [
      ...this.customEnzymes.filter((e) => e.name.toLowerCase() !== key),
      custom,
    ];
    this.applyEffectiveSet();
    analytics.track('enzymes', 'custom-add');
  }

  async removeCustomEnzyme(name: string): Promise<void> {
    await this.repo.deleteCustomEnzyme(name);
    this.customEnzymes = this.customEnzymes.filter(
      (e) => e.name.toLowerCase() !== name.toLowerCase(),
    );
    this.applyEffectiveSet();
    analytics.track('enzymes', 'custom-remove');
  }

  /** Reads back an enzyme set imported in an earlier session, if there is one. */
  async restoreEnzymeSet(): Promise<void> {
    const stored = await this.repo.loadEnzymeSet();
    // The user's own enzymes (#217) come back with it, in one install.
    this.customEnzymes = await this.repo.loadCustomEnzymes().catch(() => []);
    this.importedSet = stored;
    if (stored !== null || this.customEnzymes.length > 0) this.applyEffectiveSet();
  }

  /**
   * Reads a REBASE `withrefm` file the user downloaded and makes it the
   * active set. The file itself is not kept, only the parsed enzymes, and
   * only in this browser: we have no right to redistribute REBASE data and
   * no wish to hold it.
   */
  async importEnzymeFile(file: File): Promise<RebaseImportSummary> {
    const parsed = parseRebaseWithRefM(await file.text());
    const label = parsed.version === null ? 'Imported enzymes' : `REBASE ${parsed.version}`;
    const set = {
      id: 'rebase',
      label,
      enzymes: parsed.enzymes,
      suppliers: parsed.suppliers,
      fileName: file.name,
    };
    await this.repo.saveEnzymeSet(set);
    this.applyEnzymeSet(set);
    analytics.track('enzymes', 'import', parsed.version ?? 'unknown');
    return {
      label,
      count: parsed.enzymes.length,
      released: parsed.released,
      skipped: parsed.skipped,
      warnings: parsed.warnings,
    };
  }

  /** Reads back the overhang standards imported in earlier sessions (#214). */
  async restoreStandards(): Promise<void> {
    editorStore.setCustomStandards(await this.repo.loadOverhangStandards());
  }

  /** Reads a standard from a text file, keeps it in this browser, and returns it. */
  async importStandardFile(file: File): Promise<OverhangStandard> {
    const parsed = parseStandardText(await file.text(), file.name);
    if (!parsed.ok) throw new Error(parsed.error);
    if (BUNDLED_STANDARDS.some((s) => s.id === parsed.standard.id)) {
      throw new Error(`${parsed.standard.name} is already a standard of the app.`);
    }
    await this.repo.saveOverhangStandard(parsed.standard);
    const others = editorStore
      .getState()
      .customStandards.filter((s) => s.id !== parsed.standard.id);
    editorStore.setCustomStandards([...others, parsed.standard]);
    analytics.track('cloning', 'standard-import');
    return parsed.standard;
  }

  async removeStandard(id: string): Promise<void> {
    await this.repo.deleteOverhangStandard(id);
    editorStore.setCustomStandards(
      editorStore.getState().customStandards.filter((s) => s.id !== id),
    );
    analytics.track('cloning', 'standard-remove');
  }

  /** Reads back the codon usage tables imported in earlier sessions (#209). */
  async restoreCodonTables(): Promise<void> {
    editorStore.setCustomCodonTables(await this.repo.loadCodonTables());
  }

  /** Reads a codon usage table from a text file, keeps it in this browser, and returns it. */
  async importCodonTableFile(file: File): Promise<CodonUsageTable> {
    const parsed = parseCodonUsageText(await file.text(), file.name);
    if (!parsed.ok) throw new Error(parsed.error);
    if (CODON_USAGE_TABLES.some((t) => t.id === parsed.table.id)) {
      throw new Error(`${parsed.table.name} is already a table of the app.`);
    }
    await this.repo.saveCodonTable(parsed.table);
    const others = editorStore.getState().customCodonTables.filter((t) => t.id !== parsed.table.id);
    editorStore.setCustomCodonTables([...others, parsed.table]);
    analytics.track('recode', 'import');
    return parsed.table;
  }

  async removeCodonTable(id: string): Promise<void> {
    await this.repo.deleteCodonTable(id);
    editorStore.setCustomCodonTables(
      editorStore.getState().customCodonTables.filter((t) => t.id !== id),
    );
  }

  /** Reads back a fidelity table imported in an earlier session (#68). */
  async restoreFidelityTable(): Promise<void> {
    const table = await this.repo.loadFidelityTable();
    if (table !== null) editorStore.setFidelityTable(table);
  }

  /**
   * Reads a ligation-fidelity matrix the user has got for themselves and
   * keeps it in this browser. As with REBASE, the data is not ours to
   * redistribute (see `docs/design/03-simulated-cloning.md`), so the app
   * ships the arithmetic and the user brings the numbers.
   */
  async importFidelityFile(file: File): Promise<FidelityImportSummary> {
    // By its bytes, not its name: the published tables are mostly Excel
    // workbooks, and a dropped file skips the picker's filter (#141).
    const read = await readTableFile(new Uint8Array(await file.arrayBuffer()));
    const parsed =
      read.kind === 'workbook'
        ? parseFidelityWorkbook(read.sheets, file.name)
        : parseFidelityCsv(read.text, file.name);
    await this.repo.saveFidelityTable(parsed.table);
    editorStore.setFidelityTable(parsed.table);
    analytics.track('cloning', 'fidelity-import');
    return {
      label: parsed.table.label,
      overhangs: parsed.overhangs,
      overhangLength: parsed.table.overhangLength,
      events: parsed.events,
    };
  }

  /** Forgets the imported fidelity table; the design rules stand alone again. */
  async forgetFidelityTable(): Promise<void> {
    await this.repo.saveFidelityTable(null);
    editorStore.setFidelityTable(null);
    analytics.track('cloning', 'fidelity-clear');
  }

  /** Goes back to the table that ships with the app and forgets the import. */
  async useBundledEnzymes(): Promise<void> {
    await this.repo.saveEnzymeSet(null);
    this.applyEnzymeSet(null);
    analytics.track('enzymes', 'import-clear');
  }

  /** Records which documents are open and which is in front, for `restoreLastSession`. */
  rememberSession(): void {
    const { documents, documentId, front } = editorStore.getState();
    this.repo.setOpenDocumentIds(documents.map((d) => d.documentId));
    this.repo.setLastDocumentId(front === 'bench' ? BENCH_IN_FRONT : documentId);
  }

  /**
   * Reopens the tabs that were open when the page was last closed, in the
   * same order and with the same one in front (or the file list or the
   * Bench, if that was showing). Documents no longer in storage are skipped.
   */
  async restoreLastSession(): Promise<boolean> {
    try {
      const shelf = await this.repo.loadShelf();
      editorStore.restoreShelf(shelf);
      this.savedShelf = editorStore.getState().shelf;
      const lastFront = this.repo.lastDocumentId();
      const bench = lastFront === BENCH_IN_FRONT;
      const last = bench ? null : lastFront;
      const ids = [...this.repo.openDocumentIds()];
      if (last !== null && !ids.includes(last)) ids.push(last);
      const opened: string[] = [];
      for (const id of ids) {
        const stored = await this.repo.load(id);
        // What the flush on leaving stashed (#290) when its write did not
        // commit, or the document was never written: it is newer than the
        // stored one, whose history it leaves behind, and is written again.
        const pending = await this.repo.loadPending(id);
        if (stored === null && pending === null) continue;
        if (pending !== null) {
          this.reopen(id, {
            origin: null,
            derived: false,
            ...stored,
            ...pending,
            history: () => null,
            historyStatus: () => 'none',
          });
          this.autosaved.delete(id);
        } else if (stored !== null) {
          this.reopen(id, stored);
        }
        opened.push(id);
      }
      this.repo.pruneStashes(new Set(opened));
      // The Bench comes back in front only with something to work with.
      if (bench && (opened.length > 0 || editorStore.getState().shelf.length > 0)) {
        editorStore.showBench();
      }
      if (opened.length === 0) return false;
      if (!bench) {
        editorStore.activateDocument(last !== null && opened.includes(last) ? last : null);
      }
      return true;
    } finally {
      this.restoreAttempted = true;
    }
  }

  /** Brings a stored document to the front, opening it in a new tab unless it already has one. */
  async openStored(id: string): Promise<void> {
    if (editorStore.documentState(id) !== null) {
      editorStore.activateDocument(id);
      return;
    }
    // A tab just closed is still being written (#280): reopen what it wrote.
    await this.closing.get(id)?.done;
    if (editorStore.documentState(id) !== null) {
      editorStore.activateDocument(id);
      return;
    }
    const stored = await this.repo.load(id);
    if (stored === null) {
      editorStore.fail('That document is no longer in local storage.');
      return;
    }
    this.reopen(id, stored);
    this.rememberSession();
  }

  /**
   * Opens a stored document in a tab with its undo history, when one came
   * back, and notes it as written so that opening it is not a change.
   */
  private reopen(id: string, stored: StoredLoad): void {
    editorStore.openDocument(stored.doc, stored.fileName, [], {
      id,
      origin: stored.origin,
      derived: stored.derived,
      scratch: stored.kind === 'scratch',
    });
    // The clone check's context stored with it, found again by checksum (#327).
    restoreStoredCloneCheck(stored.cloneCheck);
    const state = editorStore.documentState(id);
    if (state !== null) this.autosaved.set(id, autosavedOf(state));
    // Rebuilding the states is the expensive part of opening a stored
    // document and the document is already in the tab without them (#83),
    // so it waits until the tab is on screen. `restoreHistory` runs it
    // sooner if the user reaches for Undo first.
    editorStore.expectHistory(id, () => {
      const restored = stored.history();
      analytics.trackOnce('history', 'restore', stored.historyStatus());
      return restored;
    });
    // Straight after, not much later: the tab has its document and has
    // painted, and an idle callback would leave Undo empty for as long as
    // the user is reading. A timeout rather than a microtask, which would
    // run before the paint and save nothing.
    setTimeout(() => {
      const before = editorStore.documentState(id);
      editorStore.restoreHistory(id);
      const after = editorStore.documentState(id);
      // What came back is what is stored: unless the tab changed first, it
      // is no change to write, nor to write again when the tab closes (#280).
      if (
        before !== null &&
        after !== null &&
        after !== before &&
        isUnchanged(this.autosaved.get(id), before)
      ) {
        this.autosaved.set(id, autosavedOf(after));
      }
    }, 0);
  }

  /**
   * Deletes a stored document, closing its tab first without saving it on
   * the way out (#280). A save of it still out stands down, and one of its
   * close is waited for, so neither writes it back after the delete.
   */
  async removeStored(id: string): Promise<void> {
    await this.detach(id);
    await this.repo.remove(id);
    this.autosaved.delete(id);
  }

  /** The tab of a stored document closed unsaved, and its pending save out of the way. */
  private async detach(id: string): Promise<void> {
    this.removing.add(id);
    try {
      editorStore.closeDocument(id);
    } finally {
      this.removing.delete(id);
    }
    this.lastRead.delete(id);
    const closing = this.closing.get(id);
    this.closing.delete(id);
    await closing?.done;
  }

  /**
   * The removals whose Undo is open (#322), by the key of their toast: the
   * documents of each and the timer that carries it out.
   */
  private held = new Map<
    number,
    {
      ids: readonly string[];
      timer: ReturnType<typeof setTimeout>;
      /** Set for a change of tags (#491), not a removal: what Undo does, and `ids` is empty. */
      revert?: () => Promise<unknown>;
    }
  >();
  private nextRemovalKey = 1;

  /**
   * Removes stored documents with an Undo (item 111). The tabs close at
   * once, the documents leave the listing, and `REMOVAL_HOLD_MS` later the
   * rows and their histories are deleted; nothing is deleted before then,
   * so Undo is only forgetting the mark. Removals made one after another
   * are held side by side (#322), each with its own toast, Undo and time;
   * the documents of one call are one Undo. Gives the removal's key (what
   * `undoRemoval` takes), null for no documents.
   */
  async removeStoredWithUndo(ids: readonly string[], message: string): Promise<number | null> {
    if (ids.length === 0) return null;
    // A document an earlier removal still holds (opened again, then removed
    // again) now belongs to this one: the earlier timer must not take it.
    const taken = new Set(ids);
    for (const [key, held] of this.held) {
      const left = held.ids.filter((id) => !taken.has(id));
      if (left.length === held.ids.length) continue;
      if (left.length > 0) {
        this.held.set(key, { ...held, ids: left });
        continue;
      }
      clearTimeout(held.timer);
      this.held.delete(key);
      editorStore.dismissRemovalNotice(key);
    }
    for (const id of ids) await this.detach(id);
    const at = Date.now();
    this.repo.hideForRemoval(ids, at + REMOVAL_HOLD_MS);
    const key = this.nextRemovalKey++;
    this.held.set(key, {
      ids,
      timer: setTimeout(() => void this.commitHeld(key), REMOVAL_HOLD_MS),
    });
    editorStore.noteRemoval(key, message, at);
    return key;
  }

  /**
   * Takes back one held removal, the latest when no key is given; false when
   * it is not held (its time ran out, or it was undone). The others are not
   * touched.
   */
  undoRemoval(key?: number): boolean {
    const which = key ?? [...this.held.keys()].at(-1);
    if (which === undefined) return false;
    const held = this.held.get(which);
    if (held === undefined) return false;
    clearTimeout(held.timer);
    this.held.delete(which);
    if (held.revert !== undefined) {
      // The toast stays until the tags are back, so the listing it
      // refreshes on going is the restored one.
      held
        .revert()
        .catch((e: unknown) => {
          editorStore.fail(e instanceof Error ? e.message : String(e));
        })
        .finally(() => {
          editorStore.dismissRemovalNotice(which);
        });
      return true;
    }
    this.repo.restoreRemoved(held.ids);
    editorStore.dismissRemovalNotice(which);
    return true;
  }

  /**
   * Adds a tag to stored documents, with an Undo beside those of removals
   * (#491, item 166). The change is made at once and written; Undo, for as
   * long as the removal hold, gives each document the tags it had. Gives the
   * toast's key, null when nothing was changed (no documents, a name with
   * nothing in it, or every document already has the tag). A document that
   * carries `MAX_TAGS_PER_DOCUMENT` tags is left out and the toast says so.
   * A tag is not part of the document: one open in a tab is tagged like any
   * other.
   */
  async tagStored(
    ids: readonly string[],
    tag: string,
    message: TagMessage,
  ): Promise<number | null> {
    const name = normalizeTagName(tag);
    if (ids.length === 0 || name === null) return null;
    const { changed, full } = await this.repo.addTag(ids, name);
    const had = new Set(ids).size - changed.size - full;
    const left =
      full === 0
        ? ''
        : ` ${full.toLocaleString()} ${full === 1 ? 'document has' : 'documents have'} ${MAX_TAGS_PER_DOCUMENT.toString()} tags already and ${full === 1 ? 'was' : 'were'} left out.`;
    // Documents that had the tag already are not counted as tagged.
    const already =
      had > 0 ? ` ${had.toLocaleString()} already ${had === 1 ? 'has' : 'have'} it.` : '';
    if (changed.size === 0) {
      if (full > 0) editorStore.fail(`Not tagged.${left}`);
      else if (ids.length > 0)
        editorStore.fail(
          `Not tagged: ${had === 1 ? 'the document has' : 'every document has'} "${name}" already.`,
        );
      return null;
    }
    return this.holdTagUndo(changed, `${tagMessageFor(message, changed.size)}${already}${left}`);
  }

  /**
   * Takes a tag off stored documents, with an Undo. The message counts only
   * the documents that had it. Null when none of them did.
   */
  async untagStored(
    ids: readonly string[],
    tag: string,
    message: TagMessage,
  ): Promise<number | null> {
    if (ids.length === 0) return null;
    const changed = await this.repo.removeTag(ids, tag);
    if (changed.size === 0) {
      editorStore.fail(`Nothing to take off: no selected document has "${tag}".`);
      return null;
    }
    return this.holdTagUndo(changed, tagMessageFor(message, changed.size));
  }

  /**
   * Deletes a tag from every document that has it: none is removed, and Undo
   * gives the tag back. Null when no document has it.
   */
  async deleteTag(tag: string, message: string): Promise<number | null> {
    return this.holdTagUndo(await this.repo.deleteTag(tag), message);
  }

  /**
   * Renames a tag on every document that has it, or joins it to the tag that
   * has the new name (the spelling already there is kept); gives how many
   * documents have it.
   */
  async renameTag(from: string, to: string): Promise<number> {
    const listed = await this.repo.list();
    const others = [...new Set(listed.flatMap((d) => d.tags ?? []))].filter(
      (t) => !sameTag(t, from),
    );
    const name = resolveTagName(others, to);
    return name === null ? 0 : this.repo.renameTag(from, name);
  }

  /** The toast and the timer of a change of tags: the tags each document had go back on Undo. */
  private holdTagUndo(
    previous: ReadonlyMap<string, readonly string[]>,
    message: string,
  ): number | null {
    if (previous.size === 0) return null;
    const changed = [...previous];
    const key = this.nextRemovalKey++;
    const at = Date.now();
    this.held.set(key, {
      ids: [],
      timer: setTimeout(() => {
        this.held.delete(key);
        editorStore.dismissRemovalNotice(key);
      }, REMOVAL_HOLD_MS),
      revert: () => this.repo.assignTags(changed),
    });
    editorStore.noteRemoval(key, message, at);
    return key;
  }

  /** Carries out one held removal, now. */
  private async commitHeld(key: number): Promise<void> {
    const held = this.held.get(key);
    if (held === undefined) return;
    clearTimeout(held.timer);
    this.held.delete(key);
    editorStore.dismissRemovalNotice(key);
    await this.carryOut(held.ids);
  }

  /**
   * Deletes marked documents, but never one open in a tab (opened again
   * since it was removed): that one only loses its mark.
   */
  private async carryOut(ids: readonly string[]): Promise<void> {
    const open = new Set(editorStore.getState().documents.map((d) => d.documentId));
    const [spared, doomed] = [ids.filter((id) => open.has(id)), ids.filter((id) => !open.has(id))];
    this.repo.restoreRemoved(spared);
    await this.repo.commitRemoved(doomed);
    for (const id of doomed) this.autosaved.delete(id);
  }

  /**
   * Carries out removals a closed page left marked (item 111), run when the
   * app starts: one whose time ran out is deleted now, one still within its
   * hold is deleted when it is due. There is no Undo for them: the toast
   * went with the page. Every mark is settled by its own due time, however
   * many there are (#322). A document that is not marked is never touched.
   */
  async settleRemovals(now: number = Date.now()): Promise<void> {
    const marks = this.repo.pendingRemovals();
    const held = new Set([...this.held.values()].flatMap((h) => h.ids));
    const due = [...marks].filter(([id, until]) => until <= now && !held.has(id));
    await this.carryOut(due.map(([id]) => id));
    for (const [id, until] of marks) {
      if (until <= now || held.has(id)) continue;
      setTimeout(() => void this.carryOut([id]), until - now);
    }
  }

  /**
   * Removes the scratch documents past their lifetime (item 110), run when
   * the app starts and when the Files page loads, not continuously. A
   * document in a tab, or one of the tabs to come back on the next load, is
   * never taken, nor one whose tab is still being written. Gives how many.
   */
  async pruneScratch(now: number = Date.now()): Promise<number> {
    const keep = new Set<string>([
      ...editorStore.getState().documents.map((d) => d.documentId),
      ...this.repo.openDocumentIds(),
      ...this.closing.keys(),
    ]);
    return this.repo.pruneScratch(keep, now);
  }

  /**
   * Keeps scratch documents by id (item 110). One in a tab is kept through
   * the store, so its next write does not make it scratch again.
   */
  async keepStored(ids: readonly string[]): Promise<void> {
    for (const id of ids) editorStore.keepDocument(id);
    await this.repo.keep(ids);
  }

  /**
   * Downloads the documents as one ZIP of GenBank files (#491). A document
   * open in a tab goes as it is now, the others as they were saved; nothing
   * leaves the browser but the download. Gives the file's name, or null when
   * none of the documents is stored any more.
   */
  async downloadStoredZip(docs: readonly DocumentSummary[]): Promise<string | null> {
    const saved = await this.repo.texts(docs.map((d) => d.id));
    const items = docs.flatMap((doc) => {
      const live = editorStore.documentState(doc.id)?.history.present;
      const text = live === undefined ? saved.get(doc.id) : writeGenBank(live);
      return text === undefined ? [] : [{ doc, text }];
    });
    if (items.length === 0) {
      editorStore.fail('Those documents are no longer in local storage.');
      return null;
    }
    const fileName = storedZipFileName();
    downloadBlob(fileName, new Blob([storedZip(items).slice()], { type: 'application/zip' }));
    return fileName;
  }

  /**
   * Opens each of the documents in a tab, in the order given, and brings
   * the first to the front (#491). The caller caps how many.
   */
  async openStoredMany(ids: readonly string[]): Promise<void> {
    for (const id of ids) await this.openStored(id);
    const first = ids[0];
    if (first !== undefined && editorStore.documentState(first) !== null) {
      editorStore.activateDocument(first);
    }
  }

  /** Renames a stored document; an open one goes through the store so the change is undoable. */
  async renameStored(id: string, name: string): Promise<void> {
    if (editorStore.documentState(id) !== null) {
      editorStore.apply({ type: 'rename', name }, undefined, id);
      return;
    }
    if (!(await this.repo.rename(id, name))) {
      editorStore.fail('That document is no longer in local storage.');
    }
  }

  listStored() {
    return this.repo.list();
  }

  /**
   * The stored documents with a named history state that is each checksum,
   * as checksum → document id (item 162); empty when storage fails.
   */
  async findStoredVersionsByChecksums(checksums: readonly string[]): Promise<Map<string, string>> {
    try {
      return await this.repo.findVersionsByChecksums(checksums);
    } catch {
      return new Map();
    }
  }

  /**
   * Opens the named state of document `id`'s history that is the molecule
   * `checksum`, as a document of its own (item 162); false, with a message,
   * when there is none any more. The document itself is not opened or
   * moved: from a tab's history when it has a tab, else from the stored one.
   */
  async openVersion(id: string, checksum: string): Promise<boolean> {
    let history = editorStore.documentState(id)?.history ?? null;
    if (history === null) {
      try {
        history = (await this.repo.load(id))?.history()?.history ?? null;
      } catch {
        history = null;
      }
    }
    const found = history === null ? null : namedStateByChecksum(history, checksum);
    if (found === null) {
      editorStore.fail(
        'That named state is no longer in the history kept in this browser, so it cannot be opened.',
      );
      return false;
    }
    editorStore.openHistoryState(found.state, found.name, true);
    return true;
  }

  /**
   * The stored molecules that are each of `checksums`, read into documents
   * (item 162): a stored document, else a named state of a stored history.
   * For a route protocol's stages, which need the bases and not a tab. One
   * that does not read, or is not the molecule the index said, is left out.
   */
  async loadHeld(checksums: readonly string[]): Promise<Map<string, SeqDocument>> {
    const out = new Map<string, SeqDocument>();
    try {
      const documents = await this.repo.findByChecksums(checksums);
      const versions = await this.repo.findVersionsByChecksums(
        checksums.filter((c) => !documents.has(c)),
      );
      for (const [checksum, id] of documents) {
        const doc = (await this.repo.load(id))?.doc;
        if (doc !== undefined && cachedChecksum(doc) === checksum) out.set(checksum, doc);
      }
      for (const [checksum, id] of versions) {
        const history = (await this.repo.load(id))?.history()?.history;
        const state = history == null ? null : namedStateByChecksum(history, checksum);
        if (state !== null) out.set(checksum, state.state);
      }
    } catch {
      // Storage that fails holds nothing: the stages say so.
    }
    return out;
  }

  /** The stored documents holding each checksum, as checksum → id (#67); empty when storage fails. */
  async findStoredByChecksums(checksums: readonly string[]): Promise<Map<string, string>> {
    try {
      return await this.repo.findByChecksums(checksums);
    } catch {
      return new Map();
    }
  }

  /**
   * Picks a file with the native picker when available — a better dialog
   * than an <input type="file">, and that is all it is for now that nothing
   * writes back — and hands it to `use`, which opens it or compares against
   * it. Returns false when the caller should fall back to the input, true
   * when the picker did its job (including when the user cancelled).
   */
  async openWithPicker(
    handle: (files: File[]) => Promise<unknown>,
    multiple = false,
  ): Promise<boolean> {
    if (!supportsFileSystemAccess()) return false;
    const files = await pickOpenFiles(multiple);
    if (files.length === 0) return true; // cancelled
    await handle(files);
    return true;
  }

  /**
   * Writes the document in front out as a GenBank file. Nothing PlasmidPop
   * holds is a file on disk — a document lives in this browser until the
   * user asks for a copy of it — so this is the one way sequence leaves the
   * app, and a working copy shows what it changed about the file it came
   * from before it goes: the dialog's own button then calls `write`, which
   * is also the user gesture the save dialog needs.
   */
  async download(): Promise<void> {
    const target = editorStore.documentState();
    if (target === null) return;
    const { documentId, origin, derived } = target;
    if (origin !== null && derived) {
      editorStore.requestSaveReview(documentId, origin.fileName);
      return;
    }
    await this.write(documentId);
  }

  /**
   * Writes the document in front out as a SnapGene file (#204): `.dna`, or
   * `.prot` for a protein. What the file cannot hold is listed first, in the
   * same dialog a working copy's changes are, and the download waits for the
   * user to have read it; a document SnapGene can hold whole is written at
   * once.
   */
  async downloadSnapGene(): Promise<void> {
    const target = editorStore.documentState();
    if (target === null) return;
    const { documentId, origin, derived } = target;
    const { extension, losses } = writeSnapGene(target.history.present, SNAPGENE_OPTIONS);
    if (losses.length > 0 || (origin !== null && derived)) {
      editorStore.requestSaveReview(documentId, origin !== null && derived ? origin.fileName : '', {
        extension,
        losses,
      });
      return;
    }
    await this.write(documentId, 'snapgene');
  }

  /** The user has read the review of their changes and wants the file written. */
  async confirmSaveReview(): Promise<void> {
    const { documentId: id, saveReview } = editorStore.getState();
    editorStore.dismissSaveReview();
    if (id !== null)
      await this.write(id, saveReview?.snapGene === undefined ? 'genbank' : 'snapgene');
  }

  /**
   * Writes a document out, through the browser's save dialog where there is
   * one and as an ordinary download where there is not. The handle the
   * dialog returns is used for this one write and then dropped: a document
   * is never bound to a file, so no later edit can reach back into one.
   *
   * The tab is named rather than taken from the front, because the user may
   * switch tabs while the dialog is up.
   */
  private async write(
    documentId: string,
    format: 'genbank' | 'snapgene' = 'genbank',
  ): Promise<void> {
    const target = editorStore.documentState(documentId);
    if (target === null) return;
    if (format === 'snapgene') return this.writeSnapGeneFile(documentId);
    const suggested = downloadNameFor(target);
    // GenBank has nowhere for a read's qualities and trace; they stay here.
    if (target.history.present.read !== null) editorStore.noteReadLeftBehind('downloaded');
    if (!supportsFileSystemAccess()) {
      downloadText(suggested, writeGenBank(target.history.present));
      editorStore.markDownloaded(documentId, suggested);
      // The browser owns the file from here: it decides where it lands and
      // numbers the next one rather than replacing this one. Say so.
      editorStore.noteDownload(suggested);
      this.noteInexact(target.warnings);
      return;
    }
    const handle = await pickSaveFile(suggested);
    if (handle === null) return; // cancelled
    // The document as it is now, not as it was when the dialog opened.
    const current = editorStore.documentState(documentId)?.history.present;
    if (current === undefined) return; // the tab was closed while the dialog was up
    await writeTextToHandle(handle, writeGenBank(current));
    editorStore.markDownloaded(documentId, handle.name);
    this.noteInexact(target.warnings);
  }

  /** After a GenBank write: names the features it could not write as read (#464). */
  private noteInexact(warnings: readonly ParseWarning[]): void {
    const message = inexactSaveMessage(inexactFeatures(warnings));
    if (message !== null) editorStore.noteInexactSave(message);
  }

  /** `write`'s other half: the same download, as the bytes of a SnapGene file. */
  private async writeSnapGeneFile(documentId: string): Promise<void> {
    const target = editorStore.documentState(documentId);
    if (target === null) return;
    const first = writeSnapGene(target.history.present, SNAPGENE_OPTIONS);
    const suggested = snapGeneFileName(target.history.present, first.extension);
    if (target.history.present.read !== null) editorStore.noteReadLeftBehind('downloaded');
    if (!supportsFileSystemAccess()) {
      downloadBlob(
        suggested,
        new Blob([first.bytes as BlobPart], { type: 'application/octet-stream' }),
      );
      editorStore.markDownloaded(documentId, suggested);
      editorStore.noteDownload(suggested);
      return;
    }
    const handle = await pickSaveFile(suggested, snapGeneSaveTypes(first.extension));
    if (handle === null) return; // cancelled
    const current = editorStore.documentState(documentId)?.history.present;
    if (current === undefined) return; // the tab was closed while the dialog was up
    await writeBytesToHandle(handle, writeSnapGene(current, SNAPGENE_OPTIONS).bytes);
    editorStore.markDownloaded(documentId, handle.name);
  }
}

/** Features with no colour of their own go out in the colour the app draws them in. */
const SNAPGENE_OPTIONS = { colorOf: featureColor } as const;

export const persistence = new PersistenceService();
