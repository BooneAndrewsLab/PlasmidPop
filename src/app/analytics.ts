/**
 * Usage statistics via a self-hosted Matomo instance.
 *
 * Nothing is sent unless the instance URL and site id were set at build time
 * (`VITE_MATOMO_URL`, `VITE_MATOMO_SITE_ID`), the browser sends neither a
 * Do-Not-Track nor a Global Privacy Control signal, and the user has not
 * switched statistics off in Help (#205; remembered in localStorage). Events carry only coarse actions ("opened genbank",
 * "ran ligation"); never sequence content, file names or other scientific
 * data. The tracker runs cookieless; IP anonymisation is an instance setting.
 *
 * The page URL is reported without its fragment, deliberately and with a
 * test: a share link carries the whole document after the `#`, and Matomo
 * sends `window.location.href` whole unless it is told otherwise. Both the
 * belt (`setCustomUrl` for this page view) and the braces
 * (`discardHashTag`, which covers any later one) are set.
 *
 * What may be sent is `EVENTS`, below, and nothing else: `track` accepts a
 * category and action only from it. The list is also what "unused" is read
 * against — a feature that never shows up in the Events report is on it and
 * was not used (item 38, `docs/design/38-usage-events.md`).
 */

import { type EditOp } from '@/core';
import type { Enzyme } from '@/core/analysis/restriction';
import type { OpenFailureReason } from '@/io';

export interface AnalyticsConfig {
  /** Matomo instance URL, with trailing slash. */
  readonly url: string;
  readonly siteId: string;
}

interface Env {
  readonly VITE_MATOMO_URL?: string;
  readonly VITE_MATOMO_SITE_ID?: string;
}

/** Reads the build-time config; `null` when unset, so the tracker is a no-op. */
export function readConfig(env: Env = import.meta.env): AnalyticsConfig | null {
  const url = env.VITE_MATOMO_URL?.trim() ?? '';
  const siteId = env.VITE_MATOMO_SITE_ID?.trim() ?? '';
  if (url === '' || siteId === '') return null;
  return { url: url.endsWith('/') ? url : `${url}/`, siteId };
}

/** True when the browser asks not to be tracked; nothing is sent then. */
export function doNotTrack(nav: Partial<Navigator> = globalThis.navigator): boolean {
  const flag = nav.doNotTrack ?? (globalThis as { doNotTrack?: string }).doNotTrack;
  return flag === '1' || flag === 'yes';
}

/**
 * True when the browser sends Global Privacy Control (`navigator.
 * globalPrivacyControl`), the signal that replaced Do-Not-Track; nothing is
 * sent then either, and the Help switch cannot override it.
 */
export function globalPrivacyControl(nav: Partial<Navigator> = globalThis.navigator): boolean {
  return (nav as { globalPrivacyControl?: unknown }).globalPrivacyControl === true;
}

/** Either browser privacy signal. */
export function privacySignal(nav: Partial<Navigator> = globalThis.navigator): boolean {
  return doNotTrack(nav) || globalPrivacyControl(nav);
}

const OPT_OUT_KEY = 'plasmidpop.statsOptOut';

/** True when the user switched statistics off in Help; best effort storage. */
export function readOptOut(): boolean {
  try {
    return globalThis.localStorage.getItem(OPT_OUT_KEY) === '1';
  } catch {
    return false;
  }
}

function writeOptOut(optedOut: boolean): void {
  try {
    if (optedOut) globalThis.localStorage.setItem(OPT_OUT_KEY, '1');
    else globalThis.localStorage.removeItem(OPT_OUT_KEY);
  } catch {
    // Storage unavailable: the choice holds for this page load only.
  }
}

/** Every kind of edit, by the name `EditOp` gives it; exhaustive by `Record`. */
const EDIT_OPS: Readonly<Record<EditOp['type'], true>> = {
  insert: true,
  delete: true,
  replace: true,
  insertFragment: true,
  reverseComplement: true,
  setOrigin: true,
  setTopology: true,
  setEnds: true,
  bluntEnds: true,
  setMethylation: true,
  styleBases: true,
  changeCase: true,
  rename: true,
  setMetadata: true,
  addFeature: true,
  addFeatures: true,
  updateFeature: true,
  removeFeature: true,
  removeFeatures: true,
  removeUnplaced: true,
};

/**
 * Everything the app may report, as category → actions. The event name,
 * where there is one, is a fixed label: a file format, a panel, a view, a
 * key binding, a guide page, the app version. Never anything the user typed
 * or anything read from a document.
 */
export const EVENTS = {
  /** Once per visit: `start` (the version), `layout` (desktop/phone), `display` (browser/standalone). */
  app: ['start', 'layout', 'display'],
  /**
   * `export` is named by what was exported: `map-svg`, `map-png` (#212),
   * `map-pdf-vector`, `map-pdf-raster`, `sequence-svg`, `selection-svg`,
   * `sequence-svg-zip` (A4 pages as one ZIP, #30, #242), `sequence-png`,
   * `sequence-png-zip` (#236), `sequence-pdf-vector`, `sequence-pdf-raster`
   * (a PDF of every page, #242; all from the one Export figure dialog, #240),
   * `fasta`, `fastq`, `selection-genbank`, `selection-fasta`, and the
   * protein FASTA (#451, item 149): `protein-fasta` (every CDS, from the File
   * menu), `cds-protein-fasta` (one feature), `gene-protein-fasta` (the CDS
   * inside a selected gene or mRNA, #452) and `orf-protein-fasta` (an ORF
   * or the selection, from the ORFs tab).
   * `open-ncbi` is File ▸ Open from NCBI… fetching at least one record
   * (#65, item 58) — unnamed for an accession list, `region` for a range
   * of one record and `gene` for a gene looked up by name (#299) — and
   * `open-ncbi-failed` one that fetched none, named by why (`not-found`,
   * `offline`, `network`, `rate-limit`, `too-large`, `server`,
   * `not-genbank`): never the accession, the gene name or the organism,
   * nor how many. `open-failed` is named `<format>:<reason>` (#447): the
   * format guessed from the extension and one of `OPEN_FAILURE_REASONS`.
   * `open-topology` is the answer to "this file says linear, but features run
   * across its end" (#462): `circular`, `linear` or `cancel`, never a count.
   */
  file: [
    'open',
    'open-failed',
    'open-topology',
    'new',
    'download',
    'compare',
    'export',
    'open-ncbi',
    'open-ncbi-failed',
    'backup',
    'restore',
  ],
  /**
   * Compare with…: `target` is what it was pointed at (`tab` or `file`),
   * `mark-in-views` made it the edit marks' baseline, `open-other` opened
   * the file or went to the tab from the dialog (`file`/`tab`).
   */
  compare: ['target', 'mark-in-views', 'open-other'],
  /**
   * `copy` is a link copied, named by what it carries (`document` or
   * `selection`, #39); `without-references` is one that fitted only with
   * its references and comments left out; `open` is a link opened.
   */
  share: ['copy', 'open', 'without-references'],
  /**
   * Which sidebar tab the user opened; also `primer-workspace`,
   * `align-workspace`, `enzyme-workspace` and `crispr-workspace` (items 107, 129 and 133), and `msa-window`, the multiple
   * alignment window that needs no document (#369).
   */
  panel: ['open'],
  /** The view switcher, the toolbar toggles and the Format menu options. */
  view: ['mode', 'toggle', 'format'],
  find: ['open'],
  /** The kind of edit only: never where, how long, or what bases. */
  edit: [...(Object.keys(EDIT_OPS) as EditOp['type'][]), 'undo', 'redo'],
  /**
   * The Edits menu: which baseline was chosen, and Next or Previous change.
   * `map-click` is a change clicked on the editor's map and `review-click`
   * one clicked on a review's map, named by kind (`mark`, `deletion`,
   * `removed`); `review-point` is a removed feature's line in a review
   * pointing at its ghost.
   */
  edits: ['baseline', 'next', 'prev', 'map-click', 'review-click', 'review-point'],
  /**
   * `jump` is a click in the History list; `restore` is a stored document
   * reopened, named by what became of its undo history (`restored`, `none`,
   * `dropped` when a stored one could not be read), once per visit each.
   * `name` is a state named (`set`) or its name cleared (`clear`), never the
   * name; `what-changed` opened one step's review, `mark-since` made a state
   * the edit marks' baseline, `bring-back` made a named state the limit had
   * dropped the present again (#4). `made-from` is the Made from tree
   * opened (once per visit), `made-from-open` one of its molecules opened,
   * named by where it was held (`tab`, `stored`, or `version` for a named
   * state of another document's history), never which (#67). `open-state`
   * is a state opened as a document of its own and `compare-now` one
   * reviewed against the present, each named `named` or `step` by whether
   * the state had a name, never the name; `made-from-changed` is the review
   * of a product against itself as made, named `found` or `missing` by
   * whether its history still held that state (item 162).
   */
  history: [
    'jump',
    'restore',
    'name',
    'what-changed',
    'mark-since',
    'bring-back',
    'made-from',
    'made-from-open',
    'open-state',
    'compare-now',
    'made-from-changed',
  ],
  enzymes: ['show', 'import', 'import-clear', 'custom-add', 'custom-remove'],
  /**
   * Detect features (item 59): `run` is a search, named by what started it
   * (`command` for the button, `open` for the setting that runs it on a file
   * opened with no features); `add` is hits added to the document, named
   * `all` when every one offered was kept and `picked` when some were
   * unticked, never which or how many; `setting` is the run-on-open setting
   * turned `on` or `off`.
   */
  detect: ['run', 'add', 'setting'],
  /**
   * The Features tab's filter by type (item 150): `filter` is a type chip
   * switched, once per visit, never which type, how many or of what.
   */
  features: ['filter'],
  /**
   * The CRISPR guide finder (item 74, #206): `scan` named by the nuclease
   * (`spcas9`, `sacas9`, `ascas12a`, `custom`), never the PAM typed in;
   * `region` when a scan was narrowed to the selection; `background` when
   * the other open documents were searched too; `add` a guide annotated as
   * a feature; `oligos` the cloning oligos saved to My primers, named by
   * the overhang scheme (`px330`, `none`).
   */
  crispr: [
    'scan',
    'region',
    'background',
    'add',
    'addAll',
    'oligos',
    'baseEditor',
    'pegrna',
    'nickPairs',
  ],
  /**
   * Recoding a CDS and back-translating a protein (#209): `recode` and
   * `backTranslate` named by the host (`ecoli`, `human`, … or `custom`),
   * never the sequence; `import` is a codon usage table brought in.
   */
  recode: ['recode', 'backTranslate', 'import'],
  /**
   * My parts for Detect features (#210): `add` named by where the parts came
   * from (`feature`, `file`, `plannotate`), never how many or which;
   * `export` is My parts downloaded as GenBank; `detect` is a search that
   * included some of them.
   */
  parts: ['add', 'export', 'detect'],
  /**
   * The primer collection (#64): `collection-add` named by where the
   * primers came from (`design`, `check`, `feature`, `paste`, `file`,
   * `form`, `document`), never how many or which; `collection-export` by
   * format (`csv`, `fasta`); `find-mine` is Find my primers turned on;
   * `to-pcr` a primer put in a PCR slot; `design-cloning` a restriction-
   * cloning design and `simulate-cloning` its product opened (#303), never
   * the enzymes, the insert or the vector; `design-golden-gate` a Golden
   * Gate part designed in the same mode and `simulate-golden-gate` its
   * assembly opened (#310), never the overhangs chosen; `design-homology`
   * and `simulate-homology` the same for homology ends (#403), never the
   * kit; `check-open` the
   * clone check opened from a reaction, named by the method (`ligation`,
   * `golden-gate`…), and `design-check` a set of colony-PCR pairs designed
   * (#311), named `reuse` when one primer was reused, never the primers,
   * the product or the vector; `batch` is a Batch design run (#358), named
   * by the kind of table (`region`, `recipe` for one with a change column,
   * `scan` for rows the scan helper made) or, for a cloning batch (#360), by
   * the recipe (`restriction`, `golden-gate`, `homology`), never the rows,
   * names or sizes; `order-sheet` is the Batch page's order sheet downloaded
   * (#358), with no label: not the names, sequences, scale or how many;
   * `batch-constructs` is the constructs ZIP downloaded (#360), with no
   * label, and `batch-protocol` the batch protocol downloaded, named by
   * format (`html` or `md`), never a name, a sequence or how many.
   */
  primers: [
    'design',
    'collection-add',
    'collection-export',
    'find-mine',
    'to-pcr',
    'primer-blast',
    'design-cloning',
    'simulate-cloning',
    'design-golden-gate',
    'simulate-golden-gate',
    'design-homology',
    'simulate-homology',
    'check-open',
    'design-check',
    'batch',
    'order-sheet',
    'batch-constructs',
    'batch-protocol',
  ],
  /**
   * `run` names the mode (`global`/`local`); `quality` is a change to the
   * confident threshold or the trimming cutoff (`confident`/`trim`, once
   * per visit each, never the value chosen, #56); `document-read` is a run
   * with the open document as the read and the box as the reference (#57),
   * once per visit; `batch` is Align all, every record of a file, named by
   * the mode like `run` (#59), or `auto` when none was picked and each record
   * gets its own (#86), never how many; `assemble` is Assemble reads, the
   * records of a file joined into contigs with no reference (#208),
   * `assemble-save` the consensus saved as a document, and
   * `assemble-to-reference` the reads aligned to the open document from a
   * contig's repeat warning (#347), never how many; `msa` is a multiple
   * alignment run, named by the alphabet (`nucleotide`/`protein`), never how
   * many sequences, and `msa-export` one saved or copied, named by the
   * format (`fasta`/`clustal`) (#207).
   */
  align: [
    'run',
    'quality',
    'document-read',
    'batch',
    'assemble',
    'assemble-save',
    'assemble-to-reference',
    'msa',
    'msa-export',
  ],
  cloning: [
    'ligate',
    'open-fragment',
    'gibson',
    'golden-gate',
    'pcr',
    'mutagenesis',
    'gateway',
    'overlap-primers',
    /** An overlap-extension (SOE) fusion opened (`soe`) or its primers saved to My primers (`soe-oligos`) (#216); never a name. */
    'soe',
    'soe-oligos',
    /** A yeast assembly (#411) opened (`yeast`) or its tail primers saved to My primers (`yeast-oligos`); never a name. */
    'yeast',
    'yeast-oligos',
    /** The Bench was brought to the front: `tab` from the tab strip, `link` from the Cloning tab, `key` by Alt+0. */
    'bench',
    'shelf-undo',
    'shelf-redo',
    /** A ligation-fidelity table was imported, or forgotten again (#68). */
    'fidelity-import',
    'fidelity-clear',
    /** A modular plan opened one product, or an overhang standard was imported or removed (#214); never a name. */
    'modular-assemble',
    'standard-import',
    'standard-remove',
    /** A bench protocol was downloaded, named by format (`html` or `md`) (#215); never a name. */
    'protocol',
    /** A route protocol, the Made from tree in stages, was downloaded, named by format (item 162). */
    'route-protocol',
  ],
  /**
   * Verify clones (#218): `run` is a plate checked, named by how many
   * constructs it was checked against (`one` or `several`), never how many
   * clones; `csv` is the table exported; `compare` a row opened in Compare.
   */
  verify: ['run', 'csv', 'compare'],
  /** A key binding was used; the name is the binding, e.g. `alt+c`. */
  shortcut: ['use'],
  /**
   * `page` is which page of the guide was read; `tutorials` is the empty
   * screen's Tutorials link followed (#433), no name.
   */
  help: ['page', 'tutorials'],
  /**
   * The phone reader and touch (#43): `long-press-copy` is the Copy button
   * a long-press selection offers, used; never how many bases.
   * `share-target-open` is files shared to the installed app from another
   * one (the Web Share Target), once per share, never how many or what;
   * each file's own `file / open` says its format.
   */
  phone: ['long-press-copy', 'share-target-open'],
  /**
   * The bar floating beside a selection in the sequence view (#89): which
   * of its buttons was used. Styling is counted as the edit it makes.
   */
  'selection-bar': ['add-feature', 'copy'],
  /**
   * The bar beside a selection in the alignment's large view and its
   * Advanced copy panel (#366), and the same in the multiple alignment's
   * window (#368): `copy` is a copy made from one of them,
   * named `bar` for the bar's button or by the panel's format (`text`,
   * `fasta`); never what was copied, nor how much.
   */
  'alignment-selection': ['copy'],
  /**
   * Protein documents (#66): `open` is Translate ▸ Open as protein, named by
   * what was translated (`cds` or `frame`); a protein file's own
   * `file / open` says its format, as for DNA.
   */
  protein: ['open'],
  /**
   * The Structure panel (#363, item 304): `open` is the panel opened from a
   * CDS or a protein document (named `cds`, `protein` or `menu`), `fetch` a model
   * shown, `cached` one opened from this browser's copy (#502), and `fetch-failed` one that was not, named by why (`no-model`,
   * `offline`, `network`, `server`, `bad-answer`, `too-large`). Never the
   * accession, the sequence or the protein's name. `lookup` is the UniProt
   * resolving of a `/protein_id` as the panel opens (#504), named by the outcome only: `found`, `none` or
   * `failed`; never the accession or the identifier. `suggest` is a dropdown search
   * (the one the opening panel makes included), named by the outcome only
   * (`found`, `none` or `failed`); never the typed text.
   */
  structure: ['open', 'fetch', 'cached', 'fetch-failed', 'lookup', 'suggest'],
} as const satisfies Readonly<Record<string, readonly string[]>>;

export type EventCategory = keyof typeof EVENTS;
export type EventAction<C extends EventCategory> = (typeof EVENTS)[C][number];

/** The key bindings reported under `shortcut`. */
export type Shortcut =
  | 'alt+c'
  | 'alt+t'
  | 'alt+r'
  | 'alt+e'
  | 'alt+g'
  | 'alt+s'
  | 'alt+l'
  | 'alt+digit'
  | 'alt+w'
  | 'alt+b'
  | 'alt+v'
  | 'alt+bracket'
  | 'alt+size'
  | 'alt+o'
  | 'alt+k'
  | 'alt+n'
  | 'alt+y'
  | 'alt+u'
  | 'alt+shift+page'
  | 'ctrl+s'
  | 'ctrl+f'
  | 'ctrl+z'
  | 'ctrl+shift+arrow';

/**
 * A file extension reduced to the formats the app knows, so a name the user
 * gave a file can never reach the tracker through its extension.
 */
export function formatOfFileName(fileName: string): string {
  const dot = fileName.lastIndexOf('.');
  const ext = dot === -1 ? '' : fileName.slice(dot + 1).toLowerCase();
  if (['gb', 'gbk', 'genbank', 'gbff', 'ape'].includes(ext)) return 'genbank';
  if (['fa', 'fasta', 'fna', 'fas', 'ffn', 'faa'].includes(ext)) return 'fasta';
  if (['dna', 'prot', 'rna'].includes(ext)) return 'snapgene';
  if (ext === 'ab1' || ext === 'abi') return 'abif';
  if (['fastq', 'fq', 'gz'].includes(ext)) return 'fastq';
  if (ext === 'geneious') return 'geneious';
  return 'other';
}

/**
 * The name of a `file / open-failed` event: the format guessed from the
 * extension, then why it failed (#447), as `genbank:parse-error`. Both halves
 * come from fixed lists; neither the error message nor the extension itself
 * can reach the tracker.
 */
export function openFailedName(fileName: string, reason: OpenFailureReason): string {
  return `${formatOfFileName(fileName)}:${reason}`;
}

/** How the page is running: an installed PWA or a browser tab. */
function displayMode(): 'standalone' | 'browser' {
  const media = globalThis.matchMedia as ((q: string) => MediaQueryList) | undefined;
  return media?.('(display-mode: standalone)').matches === true ? 'standalone' : 'browser';
}

type PaqEntry = readonly (string | number | boolean)[];

/** This page, with any fragment cut off. Nothing of a share link is reportable. */
export function trackableUrl(href: string = globalThis.location.href): string {
  const hash = href.indexOf('#');
  return hash === -1 ? href : href.slice(0, hash);
}

/** Loads the Matomo script. Separated so tests can stub it. */
function injectScript(url: string): void {
  const doc = globalThis.document;
  const script = doc.createElement('script');
  script.async = true;
  script.src = `${url}matomo.js`;
  doc.head.appendChild(script);
}

export class Analytics {
  /** What `trackOnce` has sent in this page load. */
  private readonly sent = new Set<string>();
  private optedOut: boolean;
  private started = false;

  /**
   * @param signal the browser asks not to be tracked (DNT or GPC); final.
   * @param optedOut the user switched statistics off in Help.
   */
  constructor(
    private readonly config: AnalyticsConfig | null,
    private readonly signal: boolean,
    private readonly load: (url: string) => void = injectScript,
    optedOut = false,
  ) {
    this.optedOut = optedOut;
    this.begin();
  }

  /** Whether events are being sent right now. */
  get enabled(): boolean {
    return this.config !== null && !this.signal && !this.optedOut;
  }

  /** Whether a tracker is configured at all; without one there is nothing to switch. */
  get available(): boolean {
    return this.config !== null;
  }

  /** The browser's Do-Not-Track or Global Privacy Control signal is on. */
  get blockedByBrowser(): boolean {
    return this.signal;
  }

  get isOptedOut(): boolean {
    return this.optedOut;
  }

  /**
   * The Help switch. Off stops everything at once; on starts the tracker
   * (loading the script the first time) with no reload. A browser signal
   * is not overridden. The choice is
   * remembered in localStorage.
   */
  setOptedOut(optedOut: boolean): void {
    this.optedOut = optedOut;
    writeOptOut(optedOut);
    if (this.config === null || this.signal) return;
    if (optedOut) {
      if (this.started) this.push(['optUserOut']);
    } else if (this.started) {
      this.push(['forgetUserOptOut']);
      this.push(['setCustomUrl', trackableUrl()]);
      this.push(['trackPageView']);
    } else {
      this.begin();
    }
  }

  private begin(): void {
    const config = this.config;
    if (config === null || !this.enabled || this.started) return;
    this.started = true;
    this.push(['disableCookies']);
    this.push(['setDoNotTrack', true]);
    this.push(['setTrackerUrl', `${config.url}matomo.php`]);
    this.push(['setSiteId', config.siteId]);
    this.push(['discardHashTag', true]);
    this.push(['setCustomUrl', trackableUrl()]);
    this.push(['trackPageView']);
    this.push(['enableLinkTracking']);
    this.load(config.url);
  }

  /**
   * Records a coarse usage event. `name` must be a fixed label (a format,
   * a mode), never user data.
   */
  track<C extends EventCategory>(category: C, action: EventAction<C>, name?: string): void {
    if (!this.enabled) return;
    this.push(
      name === undefined
        ? ['trackEvent', category, action]
        : ['trackEvent', category, action, name],
    );
  }

  /**
   * Records the event the first time it happens in this page load and
   * ignores it after that. For things done often — edits, toggles, tab
   * switches — where what is worth knowing is whether a visit used them at
   * all: Matomo's "unique events" then reads as visits, one person toggling
   * a switch a hundred times counts once, and a visit sends a handful of
   * requests rather than one per click.
   */
  trackOnce<C extends EventCategory>(category: C, action: EventAction<C>, name?: string): void {
    if (!this.enabled) return;
    const key = `${category}\u0000${action}\u0000${name ?? ''}`;
    if (this.sent.has(key)) return;
    this.sent.add(key);
    this.track(category, action, name);
  }

  /** A key binding was used; once per binding per visit. */
  shortcut(binding: Shortcut): void {
    this.trackOnce('shortcut', 'use', binding);
  }

  /**
   * What kind of visit this is: the version, the phone layout or the
   * desktop one, and whether the app is installed. Called once, from the
   * app's first render, which is where the layout is known.
   */
  start(version: string, phone: boolean): void {
    this.trackOnce('app', 'start', version);
    this.trackOnce('app', 'layout', phone ? 'phone' : 'desktop');
    this.trackOnce('app', 'display', displayMode());
  }

  private push(entry: PaqEntry): void {
    const g = globalThis as { _paq?: PaqEntry[] };
    g._paq ??= [];
    g._paq.push(entry);
  }
}

/**
 * The event label for an enzyme: its name when it is a bundled or REBASE one
 * (public), `custom` when the user typed it in (#217), because that name is
 * user text and never leaves the browser (#252).
 */
export function enzymeEventLabel(enzyme: Pick<Enzyme, 'name' | 'custom'>): string {
  return enzyme.custom === true ? 'custom' : enzyme.name;
}

export const analytics = new Analytics(readConfig(), privacySignal(), injectScript, readOptOut());
