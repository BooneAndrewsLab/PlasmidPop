import { analytics } from '../analytics';
import {
  type Alphabet,
  type AgarosePercent,
  type AssemblyPart,
  type Coalesce,
  type CutSite,
  type CutSiteSet,
  type EnzymeDigest,
  type DocumentTool,
  type DigestFragment,
  type EditOp,
  type Enzyme,
  type FeatureId,
  type FidelityTable,
  type CodonUsageTable,
  type OverhangStandard,
  type LadderChoice,
  type Orf,
  type PrimerCriteria,
  type Range,
  type TranslationScope,
  type TranslationTable,
  BUNDLED_ENZYME_SET,
  CONFIDENT_QUALITY,
  DEFAULT_MIN_IDENTITY,
  DEFAULT_PRIMER_CRITERIA,
  DEFAULT_TABLE,
  DEFAULT_TRANSLATION_SCOPE,
  History,
  SeqDocument,
  TRIM_CUTOFF,
  activeEnzymes,
  cleanStateName,
  createFeature,
  cutSiteSetOf,
  defaultFragmentName,
  describeEditStep,
  findCutSites,
  getEnzyme,
  featureExtent,
  hasTool,
  documentChecksum,
  withPhosphates,
  resolveSeed,
  isConfidentQuality,
  isMinIdentityChoice,
  isEmptyRange,
  isTrimCutoff,
  isoschizomerGroups,
  newId,
  rangeSegment,
  rangesOverlap,
  siteStillMatches,
  toCutSiteSet,
} from '@/core';
import { type ParseResult, type ParseWarning } from '@/io';
import { type FontSize, type ResidueNumbering, DEFAULT_RESIDUE_NUMBERING } from '@/view/linear';
import { type OverlaySpan } from '@/view/overlay';
import { type TranscriptPicks } from '@/view/transcriptPick';

import { type EditPlan, selectionAfterOp } from '../editing';
import { translationWarnings } from '../translationWarnings';
import { copyNameFor } from './derive';
import { type BenchPanel, type BenchSettings, DEFAULT_BENCH } from './benchSettings';
import { type CloningReaction, type SidebarReaction, isSidebarReaction } from './cloningReaction';
import { type CutCountFilter } from './cutFilter';
import { type EnzymeSort } from './enzymeSort';
import { type OpenFailureFacts, bareFacts } from '../reportProblem';
import { DEFAULT_LAYOUT, type LayoutSizes, clampLayout, sameLayout } from './layout';

export type ViewMode = 'sequence' | 'map' | 'both';
/**
 * What the edit marks in the sequence view compare the document against:
 * nothing, the state it was opened in, the version last written to a file,
 * a point the user chose with "Mark from here", or the other side of a
 * Compare with… that was marked in the views (`DocumentState.compared`).
 */
export type EditsBaseline = 'off' | 'opened' | 'saved' | 'marked' | 'compared';

/** Where the other side of a Compare with… came from, so the dialog can open it (#37). */
export type ComparisonSource =
  | {
      readonly kind: 'file';
      /** The file as picked, so opening it goes the way File ▸ Open does. */
      readonly file: File;
    }
  | { readonly kind: 'tab'; readonly documentId: string }
  /** A clone of Verify clones (#218), held in memory; opening it makes it a tab. */
  | { readonly kind: 'clone' };

/**
 * The Compare with… dialog: first choosing what to compare with (another
 * tab, or a file on disk), then the comparison itself.
 */
export type Comparison =
  | { readonly stage: 'choose' }
  | {
      readonly stage: 'review';
      /** The file's name, or the other tab's document name. */
      readonly name: string;
      /** The other side as read or as the tab has it now, not yet lined up. */
      readonly doc: SeqDocument;
      readonly source: ComparisonSource;
    };

/** The answer to the question of how to open a linear record with features across its end (#462). */
export type TopologyChoice = 'circular' | 'linear' | 'cancel';

/** The four base colours a user may set, as `#rrggbb`. */
export interface CustomBaseColors {
  readonly a: string;
  readonly c: string;
  readonly g: string;
  readonly t: string;
}

const HEX_COLOR = /^#[0-9a-f]{6}$/i;

/** Colours read back from storage, or null when any of the four is not one. */
export function toBaseColors(v: unknown): CustomBaseColors | null {
  if (typeof v !== 'object' || v === null) return null;
  const r = v as Record<string, unknown>;
  const out: Record<string, string> = {};
  for (const k of ['a', 'c', 'g', 't']) {
    const c = r[k];
    if (typeof c !== 'string' || !HEX_COLOR.test(c)) return null;
    out[k] = c.toLowerCase();
  }
  return out as unknown as CustomBaseColors;
}

/** How a read's trace is drawn in the sequence view; see `SharedState.traceSize`. */
export type TraceSize = 'off' | 'short' | 'tall';

export function isTraceSize(v: unknown): v is TraceSize {
  return v === 'off' || v === 'short' || v === 'tall';
}
export type SidebarTab =
  | 'features'
  | 'protein'
  | 'enzymes'
  | 'orfs'
  | 'translate'
  | 'primers'
  | 'crispr'
  | 'align'
  | 'cloning'
  | 'history';

/** The three things the phone reader shows, one at a time (`PhoneShell`, item 15). */
export type PhonePane = 'map' | 'sequence' | 'details';

/** The workspaces, each standing in for the sidebar tab of the same name while open. */
export type Workspace = Extract<SidebarTab, 'primers' | 'align' | 'crispr' | 'enzymes'>;

export const PHONE_PANES: readonly PhonePane[] = ['map', 'sequence', 'details'];

export function isPhonePane(v: unknown): v is PhonePane {
  return typeof v === 'string' && (PHONE_PANES as readonly string[]).includes(v);
}

/**
 * How many documents' phone panes are kept across a reload. The tabs a
 * session reopens are what they are for; the cap keeps documents that were
 * never reopened from piling up in the stored preferences.
 */
export const MAX_REMEMBERED_PANES = 20;

/** How many genes' transcript picks are kept (item 119); the oldest go first. */
export const MAX_REMEMBERED_PICKS = 50;

function samePicks(a: TranscriptPicks, b: TranscriptPicks): boolean {
  if (a.size !== b.size) return false;
  for (const [gene, key] of a) if (b.get(gene) !== key) return false;
  return true;
}

/** The sidebar's tabs in the rail's order, top to bottom, which `Alt+[` and `Alt+]` step through. */
export const SIDEBAR_TABS: readonly SidebarTab[] = [
  'features',
  'protein',
  'orfs',
  'translate',
  'primers',
  'enzymes',
  'crispr',
  'cloning',
  'align',
  'history',
];

/** The tool a tab is the panel of, for the tabs a document may not have (#66). */
const SIDEBAR_TAB_TOOLS: Readonly<Partial<Record<SidebarTab, DocumentTool>>> = {
  protein: 'proteinProperties',
  orfs: 'orfs',
  translate: 'translate',
  primers: 'primers',
  enzymes: 'enzymes',
  crispr: 'crispr',
  cloning: 'cloning',
  align: 'align',
};

/** Whether a document has the panel `tab` is: a protein has no Enzymes, DNA no Protein. */
export function hasSidebarTab(doc: SeqDocument | null, tab: SidebarTab): boolean {
  const tool = SIDEBAR_TAB_TOOLS[tab];
  return tool === undefined || doc === null || hasTool(doc, tool);
}

/**
 * The tab a new tab for `doc` opens on, given the one the tab in front was
 * on: the same when `doc` has it, else the panel for what `doc` is.
 */
function inheritedSidebarTab(doc: SeqDocument, tab: SidebarTab): SidebarTab {
  if (hasSidebarTab(doc, tab)) return tab;
  return doc.isProtein ? 'protein' : 'features';
}

/** The rail's tabs for a document, in `SIDEBAR_TABS` order. */
export function sidebarTabsFor(doc: SeqDocument | null): readonly SidebarTab[] {
  return SIDEBAR_TABS.filter((tab) => hasSidebarTab(doc, tab));
}

/**
 * The worker's two scans of a document. They answer separately (#274): the
 * restriction scan with its digest first, the ORFs after it, and each is
 * stored when it arrives, so the Enzymes tab does not wait for the ORFs.
 */
export interface AnalysisState {
  /** Document the results belong to; stale when it is not the present document. */
  readonly doc: SeqDocument;
  /**
   * The restriction scan's sites, read by enzyme, packed until asked for
   * (#281); null until that scan has answered for this document.
   */
  readonly cutSites: CutSiteSet | null;
  /**
   * The Enzymes tab's digest of the sites, taken by the worker with the
   * scan (item 98); null for a carried result, whose sites have moved, and
   * the tab takes it inline then.
   */
  readonly digest: EnzymeDigest | null;
  /**
   * True when the cut sites were carried over from the previous document by
   * shifting positions through an edit, so the views have something to draw
   * while the worker recomputes. Positions are approximate until then.
   */
  readonly provisional: boolean;
  /** The ORF scan's reading frames; null until that scan has answered for this document. */
  readonly orfs: readonly Orf[] | null;
  /** As `provisional`, for the ORFs: carried through an edit, replaced when the ORF scan answers. */
  readonly orfsProvisional: boolean;
}

/** The restriction scan's part of an `AnalysisState`. */
interface SitesPart {
  readonly cutSites: CutSiteSet;
  readonly digest: EnzymeDigest | null;
}

/** The ORF scan's part of an `AnalysisState`. */
interface OrfsPart {
  readonly orfs: readonly Orf[];
}

/** How long a self-dismissing error fades once its time is up. */
export const ERROR_FADE_MS = 400;

/**
 * How many single cutters a freshly opened document may tick by itself.
 *
 * Ticking the single cutters is the useful default, and with the bundled
 * table it stays one: pBR322, the largest thing the bundled 127 enzymes are
 * likely to meet, has 35 of them. An imported REBASE table has around ninety
 * on a 538 bp fragment, and ninety labels is a wall across the sequence view
 * and the map rather than a starting point. Past this many, nothing is ticked
 * and the Enzymes tab offers them in one click.
 */
export const MAX_DEFAULT_ENZYMES = 50;

/**
 * One name per isoschizomer group, the one the group lists first: ticking
 * BamHI and its eleven REBASE isoschizomers draws twelve labels on one cut.
 */
function firstOfEachGroup(names: readonly string[]): string[] {
  const wanted = new Set(names);
  const out: string[] = [];
  for (const group of isoschizomerGroups(activeEnzymes())) {
    const first = group.members.find((e) => wanted.has(e.name));
    if (first !== undefined) out.push(first.name);
  }
  return out;
}

/** Ops that leave the sequence and topology alone, so analysis results stay exact. */
const ANNOTATION_OPS: ReadonlySet<EditOp['type']> = new Set([
  'rename',
  'setMethylation',
  'styleBases',
  'setMetadata',
  'removeUnplaced',
  'addFeature',
  'addFeatures',
  'updateFeature',
  'removeFeature',
  'removeFeatures',
]);

/** Ops whose effect on positions `mapPositionThrough` knows how to follow. */
type MappableOp = Extract<EditOp, { type: 'insert' | 'delete' | 'replace' | 'insertFragment' }>;

function isMappable(op: EditOp): op is MappableOp {
  return (
    op.type === 'insert' ||
    op.type === 'delete' ||
    op.type === 'replace' ||
    op.type === 'insertFragment'
  );
}

/**
 * Analysis results for `next`, derived from the results for `doc` without
 * recomputing. Annotation-only ops keep them exact. Sequence edits shift every
 * position through the op and drop sites and ORFs the edit touched; the
 * result is provisional and replaced when the worker answers. Whole-document
 * ops (reverse complement, set origin, set topology) are not followed.
 *
 * "Touched" is checked on the bases, not only on the positions (#138): a
 * same-length substitution moves nothing, so a site it rewrote, or an ORF it
 * put a stop into, would otherwise be carried as if it were still there. A
 * site is kept only while its recognition sequence is still spelled where it
 * was; an ORF only while no replaced base lies inside it. What a provisional
 * result cannot know is what the edit created, so a carried result is never
 * the whole truth: the digest and Add as CDS wait for the worker.
 */
function carryAnalysis(
  analysis: AnalysisState | null,
  doc: SeqDocument,
  op: EditOp,
  next: SeqDocument,
): AnalysisState | null {
  if (analysis?.doc !== doc) return null;
  if (ANNOTATION_OPS.has(op.type)) return { ...analysis, doc: next };
  if (!isMappable(op)) return null;
  const map = (p: number) => doc.mapPositionThrough(op, p);
  // Where the edit wrote, in `doc`'s coordinates, a base wider on each side
  // so an insertion between two bases of a site counts. Only sites that
  // reach into it can have lost their bases; the rest moved whole.
  const at = op.type === 'insert' ? { start: op.position, end: op.position } : op.range;
  const edited = { start: at.start - 1, end: at.end + 1 };
  // Every site moves, so every site is made an object here: an edit, not the open.
  const cutSites: CutSite[] | null = analysis.cutSites === null ? null : [];
  for (const s of analysis.cutSites?.all() ?? []) {
    const cut = map(s.cut);
    const cutBottom = map(s.cutBottom);
    const siteStart = map(s.siteStart);
    // The edit landed between the site and the cut: the site moved as a whole or is gone.
    if (cut - siteStart !== s.cut - s.siteStart || cutBottom - cut !== s.cutBottom - s.cut)
      continue;
    if (siteStart < 0 || siteStart >= next.length || cut > next.length) continue;
    const moved = { ...s, cut, cutBottom, siteStart };
    const enzyme = getEnzyme(s.enzyme);
    if (enzyme === undefined) continue;
    const span = { start: s.siteStart, end: s.siteStart + enzyme.site.length };
    if (
      rangesOverlap(span, edited, doc.length) &&
      !siteStillMatches(next.sequence, next.topology, moved, enzyme)
    )
      continue;
    cutSites?.push(moved);
  }
  // The bases a replace or a paste wrote over, in `doc`'s coordinates. An
  // insert or a delete inside an ORF changes its length and is caught below.
  const rewritten = op.type === 'replace' || op.type === 'insertFragment' ? op.range : null;
  const orfs: Orf[] | null = analysis.orfs === null ? null : [];
  for (const o of analysis.orfs ?? []) {
    // Unrolled ranges past the end cannot be mapped reliably; let the worker redo them.
    if (o.range.end > doc.length) continue;
    if (rewritten !== null && rangesOverlap(o.range, rewritten, doc.length)) continue;
    const start = map(o.range.start);
    const end = map(o.range.end);
    if (end - start !== o.range.end - o.range.start || end > next.length) continue;
    orfs?.push({ ...o, range: { start, end } });
  }
  return {
    doc: next,
    cutSites: cutSites === null ? null : cutSiteSetOf(cutSites),
    digest: null,
    provisional: cutSites !== null,
    orfs,
    orfsProvisional: orfs !== null,
  };
}

/**
 * The file a document was read from, and the document exactly as it was read.
 *
 * It is kept for the life of the tab so that the working copy an edit forks
 * off can still say what it came from and be compared against it. The
 * document is immutable and shares structure with every version edited out
 * of it, so holding on to it costs little.
 */
/** What `openDocument` needs to know about where a document is coming from. */
export interface OpenStorage {
  /** Id to reuse, when the document is one already in local storage. */
  readonly id?: string;
  /** Given explicitly — including as null — this is the origin, file name or not. */
  readonly origin?: DocumentOrigin | null;
  readonly derived?: boolean;
  /**
   * Opens the document as scratch (item 110): something the app made on the
   * way to a document, kept only once the user edits, renames, downloads or
   * keeps it. Said outright by the opener rather than read off a missing
   * file name, which a paste and a new document lack too.
   */
  readonly scratch?: boolean;
  /**
   * The enzymes to open with ticked instead of every one that cuts once
   * (#309): those a reaction used. Names are looked up in the enzyme table
   * in use and unknown ones ignored; when none is known the usual default
   * applies. Only the opening state, so a document opened again from
   * storage, which passes nothing, keeps the ticks it was left with.
   */
  readonly shownEnzymes?: Iterable<string>;
  /**
   * The undo history kept in local storage, whose present is the document
   * being opened, and the two baselines as they stood (item 51). Without it
   * the document starts a fresh history as it always did.
   */
  readonly history?: {
    readonly history: History<SeqDocument>;
    readonly opened: SeqDocument;
    readonly saved: SeqDocument | null;
  };
}

export interface DocumentOrigin {
  /** Name of the file as it was opened; the document's own `fileName` moves on. */
  readonly fileName: string;
  readonly doc: SeqDocument;
}

/**
 * A document stamped with the checksum of the molecule it was forked from.
 * Left alone when there is no checksum to take (an empty original), rather
 * than clearing whatever the file itself said about where *it* came from.
 */
function withProvenance(doc: SeqDocument, origin: DocumentOrigin): SeqDocument {
  const checksum = documentChecksum(origin.doc);
  if (checksum === null) return doc;
  return doc.setMetadata({
    derivedFrom: { checksum: checksum.text, fileName: origin.fileName },
  });
}

/**
 * Everything that belongs to one open document: its own tab. The store keeps
 * one of these per tab and shows the one in front flattened into
 * `EditorState`, so a view that reads `state.selection` gets the selection of
 * the document it is drawing.
 */
/** What a SnapGene download tells the person before it writes (#204). */
export interface SnapGeneReview {
  /** The file's extension: `dna`, `rna` or `prot`. */
  readonly extension: string;
  /** What it leaves out or changes, one sentence each. */
  readonly losses: readonly string[];
}

export interface SaveReview {
  readonly fileName: string;
  readonly snapGene?: SnapGeneReview;
}

export interface DocumentState {
  /** Stable id of the document in local storage; also the tab's identity. */
  readonly documentId: string;
  /** Undo history whose present is the document. */
  readonly history: History<SeqDocument>;
  /** Current selection; an empty range is a caret. Null when nothing is selected. */
  readonly selection: Range | null;
  /**
   * The feature that selection came from, when it came from one. A selection
   * is a range, and two features can cover the same range — a gene and the
   * CDS inside it — so the range alone does not say which was clicked.
   */
  readonly selectedFeatureId: FeatureId | null;
  /** The file it was read from, or the name it was last written out under. */
  readonly fileName: string | null;
  /** The version last written out as a file (or the version opened from one). */
  readonly savedDoc: SeqDocument | null;
  /** The document as it was opened, the baseline for `editsBaseline: 'opened'`. */
  readonly openedDoc: SeqDocument;
  /** The document when "Mark from here" was last used. */
  readonly markedDoc: SeqDocument | null;
  /**
   * The other side of a Compare with… marked in the views, lined up as the
   * dialog lined it up, and what it is called: the baseline for
   * `editsBaseline: 'compared'`. This document's own, so another tab's
   * comparison is not drawn over it; not kept across a reload.
   */
  readonly compared: { readonly name: string; readonly doc: SeqDocument } | null;
  /** The file this document was read from, if it was read from one at all. */
  readonly origin: DocumentOrigin | null;
  /**
   * Whether this document has been forked off its origin: it has been edited,
   * carries a name of its own and has no handle to write back through, so the
   * file it came from cannot be overwritten from this tab.
   */
  readonly derived: boolean;
  /**
   * Whether this document is scratch (item 110) and still unkept: its stored
   * row goes after a while. An edit, a rename, a download or `keepDocument`
   * ends it, for good.
   */
  readonly scratch: boolean;
  readonly warnings: readonly ParseWarning[];
  /**
   * Set while a download is showing what this working copy changed about the
   * file it came from, before it is written out. Carries that file's name,
   * which is empty for a document that is not a working copy, and, for a
   * SnapGene download (#204), what the file cannot hold.
   */
  readonly saveReview: SaveReview | null;
  readonly analysis: AnalysisState | null;
  /** Enzymes whose cut sites are drawn in the views. */
  readonly shownEnzymes: ReadonlySet<string>;
  /**
   * Whether the default shown-enzyme set was applied for this document: the
   * single cutters, or nothing at all when there are more of them than
   * `MAX_DEFAULT_ENZYMES`.
   */
  readonly enzymesInitialized: boolean;
  /**
   * Feature types the views leave out for this document (#305). View state
   * like `shownEnzymes`: never written to a file, not in the undo history,
   * and no reason to call the document changed. A type the document does
   * not have is harmless, so the set can carry a choice from another file.
   */
  readonly hiddenFeatureTypes: ReadonlySet<string>;
  /**
   * The transcript groups (item 115, #308) the views draw with a row per
   * transcript under the gene's row, by group id. View state like
   * `hiddenFeatureTypes`, and this document's alone: a group's id is made of
   * the gene's name, which says nothing about another document. Not stored.
   */
  readonly expandedFeatureGroups: ReadonlySet<string>;
  /**
   * The transcript shown per gene (item 119, #315), by gene name: the views
   * and the Features list leave out the gene's other mRNAs and what only
   * they carry. View state like `hiddenFeatureTypes`, and seeded the same
   * way: a gene or an accession the document lacks does nothing.
   */
  readonly transcriptPicks: TranscriptPicks;
  /** Bumped when the view should scroll to `revealPosition`. */
  readonly reveal: { readonly position: number; readonly nonce: number } | null;
  /** Set when the feature panel should open an inline rename for a feature. */
  readonly renameRequest: { readonly id: string; readonly nonce: number } | null;
  /** Feature currently open in the full editor. */
  readonly editingFeatureId: string | null;
  readonly findOpen: boolean;
  /**
   * Which sidebar panel this tab is on. Per document rather than shared,
   * because a tab is a piece of work: opening a fragment from the Cloning
   * tab used to leave the document it was cut from on Features, having
   * moved the whole app there for the new tab's sake.
   */
  readonly sidebarTab: SidebarTab;
  /**
   * Which pane the phone reader shows for this tab (#43): per document, like
   * `sidebarTab`, so a switch of tabs comes back to it. A document opened
   * fresh — a file, a share link — starts on the map, which is what a link
   * is opened to see; one brought back from local storage gets the pane it
   * was left on (`restorePhonePanes`).
   */
  readonly phonePane: PhonePane;
  /**
   * Which workspace (the primer workspace, item 107, the Align
   * workspace, item 129, or the Enzyme and CRISPR workspaces, item 133) is open on this document, if one is: a modeless
   * region in the sidebar's column, widened, beside the live map. Open only
   * while the sidebar is on the tab of the same name, and shut by choosing
   * another tab or putting the sidebar away; which of its pages it is on
   * and what each holds is the panels' own memory.
   */
  readonly workspace: Workspace | null;
  /**
   * The sidebar tab the open workspace was opened from, when that was not
   * its own tab (#404): Escape goes back to it. Null with no workspace open,
   * when it was opened from its own tab, and for a workspace opened with no
   * tab to return to (a new document's).
   */
  readonly workspaceOpener: SidebarTab | null;
}

/** State of the app as a whole, the same whichever document is in front. */
/**
 * One held removal's Undo (item 111): `key` is what `persistence.undoRemoval`
 * takes, `at` when the removal was made (epoch ms), so its ring shows the
 * time it has left wherever it is drawn.
 */
export interface RemovalNoticeEntry {
  readonly key: number;
  readonly message: string;
  readonly at: number;
}

/**
 * How many Undo toasts are drawn in full (#322); older pending removals fold
 * into one row with an Undo for all of them, so none loses its Undo.
 */
export const REMOVAL_NOTICE_LIMIT = 3;

/**
 * Splits the pending removals (oldest first) into the newest
 * `REMOVAL_NOTICE_LIMIT`, drawn as toasts, and the older ones, folded into
 * one row (#322). Pure: as removals end the older ones move back up.
 */
export function foldRemovalNotices(notices: readonly RemovalNoticeEntry[]): {
  shown: readonly RemovalNoticeEntry[];
  folded: readonly RemovalNoticeEntry[];
} {
  const cut = Math.max(0, notices.length - REMOVAL_NOTICE_LIMIT);
  return { shown: notices.slice(cut), folded: notices.slice(0, cut) };
}

export interface SharedState {
  readonly error: string | null;
  /**
   * Why a file could not be opened (#457): shown as a banner over the
   * workspace that stays until it is dismissed or something opens, unlike
   * `error`, which is the status bar's line for minor problems.
   */
  readonly openError: string | null;
  /** The structured facts behind `openError`, for its problem report (#459); never the message. */
  readonly openFailure: OpenFailureFacts | null;
  /**
   * Set while `error` will dismiss itself: how long it is shown in full, how
   * long it then takes to fade, and a nonce that changes every time the clock
   * is restarted so a countdown indicator can start over.
   */
  readonly errorCountdown: {
    readonly durationMs: number;
    readonly fadeMs: number;
    readonly nonce: number;
  } | null;
  readonly showComplement: boolean;
  /** Whether amino-acid translations are drawn under CDS features in the sequence view. */
  readonly showTranslations: boolean;
  /** Which CDS features get a translation line (#304). */
  readonly translationScope: TranslationScope;
  /**
   * The feature types last hidden in any document, which a document opened
   * next starts with (#305). A remembered preference, not a document's own
   * state; each document's is `hiddenFeatureTypes`.
   */
  readonly lastHiddenFeatureTypes: ReadonlySet<string>;
  /** The transcript picks last made in any document, which the next starts with (item 119). */
  readonly lastTranscriptPicks: TranscriptPicks;
  /** Size of the sequence view's text; the rest of the row scales with it. */
  readonly seqFontSize: FontSize;
  /**
   * Bases in one row of the sequence view, or null to fit as many as the
   * window holds. A fixed count that does not fit scrolls sideways.
   */
  readonly seqBasesPerRow: number | null;
  /** Whether the row's position number is repeated beside the complement. */
  readonly numberComplement: boolean;
  /** Whether bases are tinted by what they are (A/C/G/T). */
  readonly colorBases: boolean;
  /** Whether the GC track is drawn under the sequence view and inside the map (item 75). */
  readonly showGc: boolean;
  /** The GC window in bases, or null for the automatic one: 50, and about 1 % on the map. */
  readonly gcWindow: number | null;
  /**
   * Which residues of a CDS translation carry their number (#97): none, the
   * first and every tenth, or every one.
   */
  readonly residueNumbering: ResidueNumbering;
  /**
   * How tall a sequencing read's trace is drawn above its bases, or not at
   * all (#55): a read with features and translations has tall rows, and the
   * chromatogram is not always what is being read.
   */
  readonly traceSize: TraceSize;
  /**
   * Colours for A, C, G and T chosen by the user (#29), or null for the
   * theme's, which differ between light and dark.
   */
  readonly baseColors: CustomBaseColors | null;
  /** Which version the sequence view marks changes against; see `EditsBaseline`. */
  readonly editsBaseline: EditsBaseline;
  readonly view: ViewMode;

  /**
   * Whether the sidebar is on screen at all. Hiding it gives the views the
   * whole window, which is what a map on a laptop screen wants; the tab it
   * was on is kept, so showing it again comes back to the same panel.
   */
  readonly sidebarOpen: boolean;
  /**
   * Whether cut sites are drawn at all. Off hides every site in the views and
   * in the SVG exports without touching `shownEnzymes`, so a carefully chosen
   * set survives decluttering the map; the Cloning digest and the Enzymes
   * tab's fragment list keep following the ticks.
   *
   * Two preferences, one per layout (#43): the phone reader has its own,
   * off by default, and the desktop's is left as it was chosen. Which one
   * applies is `phoneLayout`; `EditorState.showCutSites` is that one.
   */
  readonly desktopShowCutSites: boolean;
  /**
   * The phone reader's. Off by default: on a 390 px ring the site labels
   * crowd the few feature names that fit, and a finger landing on the map
   * or the bases meets a site as often as what it was after. Not for the
   * label layout's sake — sites rank below features there and cost them
   * nothing (item 15, measured) — but for what a small screen shows first.
   */
  readonly phoneShowCutSites: boolean;
  /** Whether the app is laid out as the phone reader (`PHONE_QUERY`); set by `App`. */
  readonly phoneLayout: boolean;
  /**
   * How often an enzyme may cut to be listed in the Enzymes tab, and whose
   * catalogue it must be in. Both describe what the user is looking for
   * rather than the document in front of them — a lab that buys from one
   * supplier buys from it for every plasmid — so they are kept with the view
   * preferences and survive a reload. The tab's search box is not: it is a
   * question about the list in front of you, and coming back to a filtered
   * list with a forgotten word in the box would be a puzzle.
   */
  readonly enzymeCutFilter: CutCountFilter;
  /** Supplier code, or '' for any; only an imported REBASE table has them. */
  readonly enzymeSupplier: string;
  /**
   * Whether the list reads as a catalogue or as an answer to "which enzyme
   * gives bands I can tell apart". Kept with the filters above for the same
   * reason: it is how this user reads the tab, not a fact about the file.
   */
  readonly enzymeSort: EnzymeSort;
  /**
   * Whether enzymes with the same site and cut share one row of the Enzymes
   * tab, and one tick when a document opens (item 39). A REBASE table lists
   * a dozen names for BamHI's specificity; they are one choice at the bench.
   */
  readonly enzymeGroupIsoschizomers: boolean;
  /** The list order read backwards: Z–A, or the worst-separated lanes first. */
  readonly enzymeSortReversed: boolean;
  /**
   * Enzymes whose sites the views stress while the pointer is on their row of
   * the Enzymes table (#401), drawn even when the enzyme is not ticked. Not
   * stored, not in the undo history; empty when the pointer is elsewhere.
   */
  readonly highlightedEnzymes: ReadonlySet<string>;
  /**
   * The gel every drawn lane is calculated for, and the ladder beside it
   * (item 41). A lab runs the same gel week in, week out, so these are
   * remembered like the list options rather than asked per digest.
   */
  readonly gelAgarose: AgarosePercent;
  readonly gelLadder: LadderChoice;
  /**
   * Which of the digest, PCR and Mutate the sidebar's Cloning tab shows.
   * Remembered for the same reason the enzyme filters are: a lab
   * that does PCR does PCR every week, and coming back to the tab on someone
   * else's reaction is a small tax paid over and over.
   */
  readonly sidebarReaction: SidebarReaction;
  /** What the Bench's reactions were left at, the open one included; see `BenchSettings`. */
  readonly bench: BenchSettings;
  /**
   * What Undo and Redo would do to the shelf while the Bench is in front,
   * or null when there is nothing to undo or redo. The shelf keeps a history
   * of its own, apart from every document's (item 49): a fragment on it can
   * be the work of a digest in a tab since closed, and Remove or Clear should
   * not lose it for good.
   */
  readonly shelfUndo: string | null;
  readonly shelfRedo: string | null;
  /** Minimum ORF length in codons. */
  readonly orfMinCodons: number;
  /**
   * The genetic code the Translate tab reads with and open reading frames are
   * found under. It is the app's, not a document's: a CDS carries its own
   * `/transl_table` and is read with that, while a six-frame translation and
   * an ORF scan have no feature to ask. A lab working on mitochondria works
   * on them all day, so it is remembered with the view preferences.
   */
  readonly geneticCode: TranslationTable;
  /**
   * What the Primers tab designs to and checks against: lengths, Tm and GC
   * ranges, where to look, and the hairpin and dimer limits. A lab has its
   * own habits here and keeps them from plasmid to plasmid, so they are kept
   * with the view preferences.
   */
  readonly primerCriteria: PrimerCriteria;
  /**
   * The Phred quality from which a read's base counts as confident (#56):
   * the Align tab's count, list and shading of differences, and the status
   * bar's share of good bases. Q20 by default, the common Sanger line; a
   * lab working with nanopore consensus reads wants Q40 every time, so it is
   * kept with the view preferences. One of `CONFIDENT_QUALITY_CHOICES`.
   */
  readonly readConfidentQuality: number;
  /**
   * The error probability per base the Align tab trims a read's ends at
   * (#56); 0.05, about Q13, by default. One of `TRIM_CUTOFF_CHOICES`.
   */
  readonly readTrimCutoff: number;
  /**
   * Whether a file opened with no features of its own is searched for the
   * library's common ones straight away (item 59); off by default, since
   * it is work the user did not ask for each time. Kept with the view
   * preferences.
   */
  readonly detectOnOpen: boolean;
  /** How closely Detect features insists a part match; one of `MIN_IDENTITY_CHOICES`. */
  readonly detectMinIdentity: number;
  /**
   * The fragment shelf: pieces collected for any of the Cloning tab's
   * reactions, in order. Independent of the open documents so pieces can be
   * gathered from several of them in turn (item 3).
   */
  readonly shelf: readonly AssemblyPart[];
  /**
   * What the Enzymes tab says it is scanning with. The enzymes themselves
   * live in `@/core`'s active set (and a copy of them in the worker); this is
   * only what the UI needs to describe it and to re-render on a change.
   */
  readonly enzymeSetInfo: EnzymeSetInfo;
  /**
   * The ligation-fidelity table the user imported, which Golden Gate scores
   * its overhangs against (#68). Null until one is imported: the data is
   * not bundled, so without it the panel has only its design rules.
   */
  readonly fidelityTable: FidelityTable | null;
  /** Overhang standards the user imported (#214), beside the bundled ones. */
  readonly customStandards: readonly OverhangStandard[];
  /** The codon usage tables the user imported (#209). */
  readonly customCodonTables: readonly CodonUsageTable[];
  /**
   * The key bindings the user has changed, action id → binding (#79).
   * Only the changes are kept; `resolveBindings` puts them over the
   * defaults, so a default that moves later moves for everyone who has not
   * chosen otherwise.
   */
  readonly keyBindings: Readonly<Record<string, string>>;
  /** Whether the keyboard-shortcuts dialog is up (#79). */
  readonly keysDialog: boolean;
  /**
   * The file name a save was last downloaded under, in a browser that cannot
   * write to files. Set because a download is not a save the app can repeat:
   * the browser owns the file from there on and numbers the next one, which
   * the user should hear once rather than discover as a pile of files.
   */
  readonly downloadNotice: { readonly fileName: string } | null;
  /**
   * That a share link was just copied, and how long it is. A link carries
   * the whole document, so the one thing the user has to be told is what
   * they are about to paste somewhere.
   */
  readonly shareNotice: ShareNoticeInfo | null;
  /** What a GenBank save could not write as read (#464): the sentence, and a nonce that restarts the notice. */
  readonly inexactNotice: { readonly message: string; readonly nonce: number } | null;
  /**
   * That a document's read (the qualities and trace of the AB1 or FASTQ it
   * was opened from) was just left behind: by an edit that changed the
   * bases, or by a download in a format that cannot hold it (#49). The
   * nonce restarts the notice when it happens again.
   */
  readonly readNotice: { readonly kind: 'edited' | 'downloaded'; readonly nonce: number } | null;
  /** What opening several files, or an archive, came to (#213); the dialog that reports it. */
  readonly importSummary: ImportSummary | null;
  /**
   * The question a linear GenBank record with features across its end puts to
   * the user before it opens (#462): how many such features, and nothing else.
   */
  readonly topologyPrompt: { readonly features: number } | null;
  /**
   * That the browser would ask the user before keeping this origin's
   * storage, and has not been asked yet. The banner explains what the
   * question means and puts it from a click, so the browser's own dialog
   * follows something the user did rather than appearing out of nowhere.
   */
  readonly storageNotice: boolean;
  /** The report of a backup or a restore (#203), shown under the toolbar until dismissed. */
  readonly backupNotice: string | null;
  /**
   * The removals from the stored documents that can still be taken back
   * (item 111), one Undo each, oldest first (#322); every one still held
   * that the user did not dismiss, however many (`foldRemovalNotices`
   * decides which are drawn in full), empty when nothing waits.
   */
  readonly removalNotices: readonly RemovalNoticeEntry[];
  /**
   * What each panel is pointing at in the views, one entry per panel
   * (#32); see `DocumentPreview`. The views draw `EditorState.preview`, the
   * ones for the document in front put together.
   */
  readonly previews: readonly DocumentPreview[];
  /** Bumped when a clickable previewed span is clicked in either view. */
  readonly previewActivated: PreviewActivation | null;
  /**
   * The Compare with… dialog, while it is up: choosing what to compare the
   * document in front with, or the comparison with a file or another tab.
   * Nothing is opened and nothing is stored — a file is read, diffed and
   * dropped — so this is the one place a document PlasmidPop is not editing
   * lives. Shared rather than per-tab because it is a modal dialog: only one
   * can be up.
   */
  readonly comparison: Comparison | null;
  /**
   * Whether the New sequence dialog is up (#6): a name and a topology asked
   * for before the empty document opens, rather than fixed afterwards.
   */
  readonly newDialog: boolean;
  /** Whether the Open from NCBI dialog is up (#65, item 58). */
  readonly ncbiDialog: boolean;
  /** Whether the Structure panel is up (#363, item 304). */
  readonly structureDialog: boolean;
  /** Whether the Verify clones dialog is up (#218, item 80). */
  readonly verifyDialog: boolean;
  /** Whether the multiple alignment window, which needs no document, is up (#369, item 129). */
  readonly msaDialog: boolean;
  /** Where the draggable boundaries sit; see `LayoutSizes`. */
  readonly layout: LayoutSizes;
}

/**
 * Spans a panel is pointing at — a primer pair being weighed up, every match
 * of a find — drawn in both views and in neither document. It carries the
 * document it was computed against so a stale preview cannot be drawn over
 * another tab's sequence. Each panel has one of its own, so the find bar and
 * a sidebar tab can both point at once (#32).
 */
export interface DocumentPreview {
  /**
   * Which panel put it there. Only that panel may take it away again, so
   * two panels that can be open at once — the find bar and a sidebar tab —
   * do not clear each other's spans when one of them closes.
   */
  readonly owner: PreviewOwner;
  readonly documentId: string;
  readonly items: readonly OverlaySpan[];
}

export type PreviewOwner =
  'primers' | 'collection' | 'find' | 'cloning' | 'pcr' | 'orfs' | 'crispr' | 'align';

/**
 * The previews for the document in front, put together for the views: each
 * span's id is its panel's and its own (`primers:forward`), so two panels'
 * spans never share a lane or a click. `owners` says whose they are.
 */
export interface MergedPreview {
  readonly documentId: string;
  readonly owners: readonly PreviewOwner[];
  readonly items: readonly OverlaySpan[];
}

/** The id a span has in `MergedPreview`: its panel's, then its own. */
function mergedId(owner: PreviewOwner, id: string): string {
  return `${owner}:${id}`;
}

let lastMerge: {
  readonly previews: readonly DocumentPreview[];
  readonly activeId: string | null;
  readonly merged: MergedPreview | null;
} | null = null;

/**
 * The previews of the document in front, merged; the same object for as
 * long as neither changes, so a view that draws it redraws no more than it
 * must.
 */
function mergePreviews(
  previews: readonly DocumentPreview[],
  activeId: string | null,
): MergedPreview | null {
  if (lastMerge !== null && lastMerge.previews === previews && lastMerge.activeId === activeId)
    return lastMerge.merged;
  const mine = previews.filter((p) => p.documentId === activeId);
  const merged =
    activeId === null || mine.length === 0
      ? null
      : {
          documentId: activeId,
          owners: mine.map((p) => p.owner),
          items: mine.flatMap((p) => p.items.map((i) => ({ ...i, id: mergedId(p.owner, i.id) }))),
        };
  lastMerge = { previews, activeId, merged };
  return merged;
}

/**
 * A click on a previewed span, for the panel that put it there to act on.
 * Only spans marked `clickable` raise one, so a preview that has nothing to
 * do with a click (a find match, a primer site) keeps the views' own
 * behaviour where it is drawn.
 */
export interface PreviewActivation {
  readonly owner: PreviewOwner;
  readonly id: string;
  readonly nonce: number;
}

/** A one-line description of the active enzyme set, for the Enzymes tab. */
/**
 * A rebuilt undo history and the states its baselines point at, as the
 * storage layer gives them back (#83); the same shape `openDocument` takes.
 */
export interface PendingHistory {
  readonly history: History<SeqDocument>;
  readonly opened: SeqDocument;
  readonly saved: SeqDocument | null;
}

export interface EnzymeSetInfo {
  readonly label: string;
  readonly count: number;
  /** Whether it is the bundled table rather than something imported. */
  readonly bundled: boolean;
  /** The file an imported set was read from. */
  readonly fileName: string | null;
  /** Supplier letter to company name; empty for the bundled table. */
  readonly suppliers: readonly { readonly code: string; readonly name: string }[];
  /** The enzymes the user typed in (#217); they are in `count` too. */
  readonly custom: readonly Enzyme[];
}

/**
 * The fields of the document in front, or their empty values while the file
 * list is shown: a null history stands for "nothing open", as it always has.
 */
type ActiveDocumentFields = {
  readonly [K in keyof DocumentState]: K extends
    | 'warnings'
    | 'shownEnzymes'
    | 'enzymesInitialized'
    | 'hiddenFeatureTypes'
    | 'expandedFeatureGroups'
    | 'transcriptPicks'
    | 'findOpen'
    | 'derived'
    | 'scratch'
    // The sidebar is shown beside the file list too, so its tab always has a
    // value; `NO_DOCUMENT` carries the one a new tab would start on.
    | 'sidebarTab'
    | 'phonePane'
    | 'workspace'
    | 'workspaceOpener'
    ? DocumentState[K]
    : DocumentState[K] | null;
};

/**
 * What the tab strip has in front: a document, the file list, or the Cloning
 * Bench (item 49), which works across documents and so is none of them.
 */
export type FrontTab = 'document' | 'files' | 'bench';

/** What opening several files at once, or a ZIP of them, came to (#213). */
export interface ImportSummary {
  /** What was opened: the archive's name, or how many files. */
  readonly source: string;
  /** Documents that now have a tab. */
  readonly opened: number;
  /** Records that were the same file as one already open, so were not opened twice. */
  readonly alreadyOpen: number;
  /** Files left out, with why. */
  readonly skipped: readonly { readonly name: string; readonly reason: string }[];
  /** Parser warnings, per record. */
  readonly warnings: readonly { readonly name: string; readonly messages: readonly string[] }[];
}

/** What a copied share link carries (#39), for the notice under the toolbar. */
export interface ShareNoticeInfo {
  /** The link's length, in characters. */
  readonly chars: number;
  /** Whether it is the whole document or the selection extracted as one. */
  readonly of: 'document' | 'selection';
  /**
   * The length it would have had with its references and comments, when
   * they were left out to bring it under the limit; else null.
   */
  readonly fullChars: number | null;
}

export interface EditorState extends SharedState, ActiveDocumentFields {
  /**
   * Whether the views draw cut sites: the phone's preference or the
   * desktop's, whichever layout is on screen.
   */
  readonly showCutSites: boolean;
  /** What is in front; the document fields are empty unless it is a document. */
  readonly front: FrontTab;
  /** What the panels are pointing at in the document in front, for the views to draw. */
  readonly preview: MergedPreview | null;
  /** The open documents, in tab order. */
  readonly documents: readonly DocumentState[];
  /** Whether the document in front differs from what is on disk. */
  readonly dirty: boolean;
}

/** How many shelf changes Undo can go back through. */
const SHELF_UNDO_LIMIT = 100;

const SHARED_INITIAL: SharedState = {
  error: null,
  openError: null,
  openFailure: null,
  errorCountdown: null,
  showComplement: true,
  showTranslations: true,
  translationScope: DEFAULT_TRANSLATION_SCOPE,
  lastHiddenFeatureTypes: new Set(),
  lastTranscriptPicks: new Map(),
  seqFontSize: 13,
  seqBasesPerRow: null,
  numberComplement: false,
  colorBases: false,
  showGc: false,
  gcWindow: null,
  residueNumbering: DEFAULT_RESIDUE_NUMBERING,
  traceSize: 'short',
  baseColors: null,
  editsBaseline: 'opened',
  view: 'both',
  sidebarOpen: true,
  desktopShowCutSites: true,
  phoneShowCutSites: false,
  phoneLayout: false,
  enzymeCutFilter: 'any',
  enzymeSupplier: '',
  enzymeSort: 'name',
  enzymeGroupIsoschizomers: true,
  enzymeSortReversed: false,
  highlightedEnzymes: new Set(),
  gelAgarose: 1,
  gelLadder: 'auto',
  sidebarReaction: 'digest',
  bench: DEFAULT_BENCH,
  shelfUndo: null,
  shelfRedo: null,
  orfMinCodons: 75,
  geneticCode: DEFAULT_TABLE,
  primerCriteria: DEFAULT_PRIMER_CRITERIA,
  readConfidentQuality: CONFIDENT_QUALITY,
  readTrimCutoff: TRIM_CUTOFF,
  detectOnOpen: false,
  detectMinIdentity: DEFAULT_MIN_IDENTITY,
  shelf: [],
  downloadNotice: null,
  shareNotice: null,
  inexactNotice: null,
  readNotice: null,
  importSummary: null,
  topologyPrompt: null,
  storageNotice: false,
  backupNotice: null,
  removalNotices: [],
  previews: [],
  previewActivated: null,
  comparison: null,
  newDialog: false,
  ncbiDialog: false,
  structureDialog: false,
  verifyDialog: false,
  msaDialog: false,
  layout: DEFAULT_LAYOUT,
  enzymeSetInfo: {
    label: BUNDLED_ENZYME_SET.label,
    count: BUNDLED_ENZYME_SET.enzymes.length,
    bundled: true,
    fileName: null,
    suppliers: [],
    custom: [],
  },
  fidelityTable: null,
  customStandards: [],
  customCodonTables: [],
  keyBindings: {},
  keysDialog: false,
};

const NO_DOCUMENT: ActiveDocumentFields = {
  documentId: null,
  history: null,
  selection: null,
  fileName: null,
  savedDoc: null,
  openedDoc: null,
  markedDoc: null,
  compared: null,
  origin: null,
  derived: false,
  scratch: false,
  warnings: [],
  saveReview: null,
  analysis: null,
  shownEnzymes: new Set(),
  enzymesInitialized: false,
  hiddenFeatureTypes: new Set(),
  expandedFeatureGroups: new Set(),
  transcriptPicks: new Map(),
  selectedFeatureId: null,
  reveal: null,
  renameRequest: null,
  editingFeatureId: null,
  findOpen: false,
  sidebarTab: 'features',
  phonePane: 'map',
  workspace: null,
  workspaceOpener: null,
};

/**
 * Whether the document has changed since the last file was made of it — the
 * one it was read from, or the last download. True for a document no file
 * holds, which a working copy is until it is downloaded.
 */
export function isDirty(d: DocumentState): boolean {
  return d.savedDoc !== d.history.present;
}

/**
 * A document from "New" that nothing has happened to yet. Opening a file
 * takes its place rather than leaving an empty tab behind.
 */
/**
 * The open tabs that hold DNA, which is all a reaction of the bench can use:
 * a protein is not a template, an insert or a vector (#66).
 */
export function cloningDocuments(documents: readonly DocumentState[]): DocumentState[] {
  return documents.filter((d) => hasTool(d.history.present, 'cloning'));
}

export function isUntouchedNew(d: DocumentState): boolean {
  const doc = d.history.present;
  return (
    d.fileName === null &&
    !d.history.canUndo &&
    !d.history.canRedo &&
    doc.length === 0 &&
    doc.features.size === 0
  );
}

/** Whether two previews would draw the same thing, so one can replace the other silently. */
function samePreview(a: readonly OverlaySpan[], b: readonly OverlaySpan[]): boolean {
  return (
    a.length === b.length &&
    a.every((x, i) => {
      const y = b[i];
      return (
        x.id === y?.id &&
        x.label === y.label &&
        x.shape === y.shape &&
        x.strand === y.strand &&
        x.range.start === y.range.start &&
        x.range.end === y.range.end
      );
    })
  );
}

function compose(
  shared: SharedState,
  documents: readonly DocumentState[],
  activeId: string | null,
  bench: boolean,
): EditorState {
  const active = documents.find((d) => d.documentId === activeId) ?? null;
  return {
    ...shared,
    ...(active ?? NO_DOCUMENT),
    showCutSites: shared.phoneLayout ? shared.phoneShowCutSites : shared.desktopShowCutSites,
    front: active !== null ? 'document' : bench ? 'bench' : 'files',
    // A preview belongs to the tab it was computed for; behind another one
    // it is simply not there, and it comes back on the way back.
    preview: mergePreviews(shared.previews, active === null ? null : activeId),
    documents,
    dirty: active !== null && isDirty(active),
  };
}

type Listener = () => void;
/** Told the states of tabs that have just closed, as they stood (#280). */
type ClosedListener = (closed: readonly DocumentState[]) => void;

/**
 * Minimal external store for the editor: immutable state, plain methods for
 * every action, and `subscribe`/`getState` for React's useSyncExternalStore.
 * Documents are open in tabs; the methods act on the one in front unless
 * they take an id. Everything document-related goes through `apply(op)` so
 * undo, and later a CRDT layer, see one vocabulary of changes.
 */
export class EditorStore {
  private shared: SharedState = SHARED_INITIAL;
  private docs: readonly DocumentState[] = [];
  /** Enzymes a product opened with (#309), until its first scan ticks them. */
  private readonly enzymeSeeds = new Map<string, ReadonlySet<string>>();
  /** The document in front, or null while the file list or the Bench is shown. */
  private activeId: string | null = null;
  /** Whether the Bench is in front; only while `activeId` is null. */
  private bench = false;
  private state: EditorState = compose(this.shared, this.docs, this.activeId, this.bench);
  private readonly listeners = new Set<Listener>();
  private readonly closedListeners = new Set<ClosedListener>();
  /** See `restorePhonePanes`. */
  private panesToRestore = new Map<string, PhonePane>();
  /** Pending auto-dismiss of a timed error, see `fail`. */
  private errorTimer: ReturnType<typeof setTimeout> | null = null;

  getState = (): EditorState => this.state;

  subscribe = (listener: Listener): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  /**
   * Listens for tabs closing, whichever way they close, so the autosave can
   * write what a tab held before it was gone (#280). Called after the tab
   * has left the state. Returns the way to stop listening.
   */
  onTabsClosed = (listener: ClosedListener): (() => void) => {
    this.closedListeners.add(listener);
    return () => {
      this.closedListeners.delete(listener);
    };
  };

  private tabsClosed(closed: readonly DocumentState[]): void {
    if (closed.length === 0) return;
    for (const l of this.closedListeners) l(closed);
  }

  /** The document in front, or null while the file list is shown. */
  get document(): SeqDocument | null {
    return this.state.history?.present ?? null;
  }

  /** The state of an open document by id, the one in front by default; null when not open. */
  documentState(id: string | null = this.activeId): DocumentState | null {
    return id === null ? null : (this.docs.find((d) => d.documentId === id) ?? null);
  }

  private commit(): void {
    this.state = compose(this.shared, this.docs, this.activeId, this.bench);
    for (const l of this.listeners) l();
  }

  private setShared(patch: Partial<SharedState>): void {
    this.shared = { ...this.shared, ...patch };
    this.commit();
  }

  private setDocument(id: string, patch: Partial<Omit<DocumentState, 'documentId'>>): void {
    const i = this.docs.findIndex((d) => d.documentId === id);
    const current = this.docs[i];
    if (current === undefined) return;
    const docs = [...this.docs];
    docs[i] = { ...current, ...patch };
    this.docs = docs;
    this.commit();
  }

  /** Patches the document in front; nothing happens while the file list is shown. */
  private setActive(patch: Partial<Omit<DocumentState, 'documentId'>>): void {
    if (this.activeId !== null) this.setDocument(this.activeId, patch);
  }

  /** Opens the first document of a parse result in a new tab; returns its id. */
  openParsed(
    result: ParseResult,
    fileName: string | null,
    storage: OpenStorage = {},
  ): string | null {
    const doc = result.documents[0];
    if (doc === undefined) {
      this.failOpen('The file contains no sequences.', bareFacts('empty'));
      this.setActive({ warnings: result.warnings });
      return null;
    }
    analytics.track('file', 'open', result.format);
    // A tab holds one molecule. The rest of a many-record file (a FASTQ of
    // reads, say) is not opened, but it is not dropped without a word.
    const more = result.documents.length - 1;
    const rest: ParseWarning[] =
      more === 0
        ? []
        : [
            {
              message: `Only the first of ${result.documents.length.toLocaleString()} records was opened. To use another, drop the file on the Align tab's box and pick it there.`,
            },
          ];
    // The file's own /translation qualifiers are checked here rather than in
    // the parser: it is a question about the sequence and the features
    // together, and it is asked of whatever format they were read from.
    return this.openDocument(
      doc,
      fileName,
      [...result.warnings, ...rest, ...translationWarnings(doc)],
      storage,
    );
  }

  /**
   * Opens a document in a new tab and brings it to the front, returning its
   * id. A document already open — under `storage.id`, or the same file
   * opened again — is brought to the front instead. An untouched "New"
   * document in front gives up its tab to the opened one, so New followed
   * by Open does not leave an empty tab behind.
   */
  openDocument(
    doc: SeqDocument,
    fileName: string | null = null,
    warnings: readonly ParseWarning[] = [],
    storage: OpenStorage = {},
  ): string {
    // A successful open ends the last failed one's banner (#457).
    if (this.shared.openError !== null)
      this.shared = { ...this.shared, openError: null, openFailure: null };
    const open =
      storage.id === undefined ? this.findOpenCopy(doc, fileName) : this.documentState(storage.id);
    if (open !== null) {
      // Opened again as something of the user's, a scratch tab is kept.
      if (open.scratch && storage.scratch !== true) this.keepDocument(open.documentId);
      this.activateDocument(open.documentId);
      return open.documentId;
    }
    // A history brought back from storage is only taken when it ends at the
    // document being opened; it then says where the baselines were.
    const kept = storage.history?.history.present === doc ? storage.history : undefined;
    const entry: DocumentState = {
      documentId: storage.id ?? newId(),
      history: kept?.history ?? History.create(doc),
      selection: null,
      selectedFeatureId: null,
      fileName,
      // A document opened from a file starts clean; a pasted/example one has nowhere to be saved yet.
      savedDoc: kept === undefined ? (fileName === null ? null : doc) : kept.saved,
      openedDoc: kept?.opened ?? doc,
      markedDoc: null,
      compared: null,
      // Only a document read from a file has one to protect; a paste, an
      // example or a "New" document is the user's own from the start. An
      // explicit `origin` wins either way: a working copy restored from
      // storage brings its own back (since `doc` is then the copy rather than
      // what the file holds), and the bundled example passes null because its
      // file name names nothing on the user's disk.
      origin:
        storage.origin !== undefined
          ? storage.origin
          : fileName === null
            ? null
            : { fileName, doc },
      derived: storage.derived ?? false,
      scratch: storage.scratch ?? false,
      warnings,
      saveReview: null,
      analysis: null,
      shownEnzymes: new Set(),
      enzymesInitialized: false,
      hiddenFeatureTypes: this.shared.lastHiddenFeatureTypes,
      expandedFeatureGroups: new Set(),
      transcriptPicks: this.shared.lastTranscriptPicks,
      reveal: { position: 0, nonce: 1 },
      renameRequest: null,
      editingFeatureId: null,
      findOpen: false,
      // A new tab opens on the panel the last one was on: opening the insert
      // while setting up a digest should not send you back to Features —
      // unless this one has no such panel (#66): a protein opened from the
      // Translate tab goes to the one that is about it.
      sidebarTab: inheritedSidebarTab(doc, this.documentState()?.sidebarTab ?? 'features'),
      phonePane: this.takeRememberedPane(storage.id),
      workspace: null,
      workspaceOpener: null,
    };
    if (storage.shownEnzymes !== undefined) {
      const seed = resolveSeed([...storage.shownEnzymes], activeEnzymes());
      if (seed !== null) this.enzymeSeeds.set(entry.documentId, seed);
    }
    const active = this.documentState();
    const replaced = active !== null && isUntouchedNew(active) ? active : null;
    this.docs =
      replaced !== null
        ? this.docs.map((d) => (d === replaced ? entry : d))
        : [...this.docs, entry];
    this.activeId = entry.documentId;
    this.bench = false;
    this.commit();
    if (replaced !== null) this.tabsClosed([replaced]);
    return entry.documentId;
  }

  /**
   * The tab holding the same file as it was opened, if any: the same name,
   * and the document as read from the file the same in sequence, topology
   * and number of features. Edits since do not count; it is still that file.
   * A document without a file name (a paste, an example) never matches.
   */
  private findOpenCopy(doc: SeqDocument, fileName: string | null): DocumentState | null {
    if (fileName === null) return null;
    return (
      this.docs.find((d) => {
        const o = d.openedDoc;
        return (
          // A working copy is no longer that file: opening it again should
          // give the user the original back, not the tab they edited.
          !d.derived &&
          d.fileName === fileName &&
          o.name === doc.name &&
          o.topology === doc.topology &&
          o.length === doc.length &&
          o.features.size === doc.features.size &&
          o.sequence.toString() === doc.sequence.toString()
        );
      }) ?? null
    );
  }

  /**
   * Opens a new, empty document to type or paste into. It starts clean (no
   * unsaved-changes warning until something is typed) with a caret at the
   * start so the first keystroke lands.
   */
  newDocument(
    topology: 'linear' | 'circular' = 'linear',
    name = 'Untitled',
    alphabet: Alphabet = 'nucleotide',
  ): string {
    const protein = alphabet === 'protein';
    const doc = SeqDocument.create({
      name: name.trim() === '' ? 'Untitled' : name.trim(),
      sequence: '',
      alphabet,
      // A protein is a chain with two ends.
      topology: protein ? 'linear' : topology,
      metadata: { moleculeType: protein ? '' : 'DNA' },
    });
    analytics.track('file', 'new');
    const id = this.openDocument(doc);
    this.setDocument(id, { savedDoc: doc, selection: { start: 0, end: 0 } });
    return id;
  }

  /**
   * Translate ▸ Open as protein (#66): the protein, made from a CDS or a
   * translated frame, in a tab of its own on its Protein panel. It has no
   * file behind it, so it is the user's to keep from the start, and it
   * starts clean like a New document: nothing is lost by closing it that
   * the DNA it came from does not still have.
   */
  openProtein(protein: SeqDocument, from: 'cds' | 'frame'): string {
    analytics.track('protein', 'open', from);
    const id = this.openDocument(protein);
    this.setDocument(id, { savedDoc: protein, sidebarTab: 'protein' });
    return id;
  }

  /**
   * Save consensus as document (#208): the consensus of assembled reads in a
   * tab of its own. It has no file behind it and starts clean, like a New
   * document: closing it loses only what the reads can make again.
   */
  openConsensus(consensus: SeqDocument): string {
    const id = this.openDocument(consensus);
    this.setDocument(id, { savedDoc: consensus });
    return id;
  }

  /** Brings an open document to the front; null shows the file list with the tabs kept. */
  activateDocument(id: string | null): void {
    if (id === this.activeId && !this.bench) return;
    if (id !== null && this.documentState(id) === null) return;
    this.activeId = id;
    this.bench = false;
    // A comparison is against the document it was asked for, so it goes when
    // that document does. (The dialog is modal, so this is the path where a
    // tab is closed or opened from outside it.)
    this.shared = { ...this.shared, comparison: null };
    this.commit();
  }

  /** Shows the file list. The open documents stay in their tabs. */
  showFiles(): void {
    this.activateDocument(null);
  }

  /** Shows the Cloning Bench. The open documents stay in their tabs. */
  showBench(from?: 'tab' | 'link' | 'key'): void {
    if (this.bench) return;
    if (from !== undefined) analytics.trackOnce('cloning', 'bench', from);
    this.activeId = null;
    this.bench = true;
    this.shared = { ...this.shared, comparison: null };
    this.commit();
  }

  /**
   * Closes a tab, the one in front by default. Closing the front tab brings
   * its right-hand neighbour forward, else the left-hand one, else the file
   * list. The document stays in local storage.
   */
  closeDocument(id: string | null = this.activeId): void {
    if (id === null) return;
    const i = this.docs.findIndex((d) => d.documentId === id);
    if (i < 0) return;
    const closed = this.docs[i];
    const docs = this.docs.filter((d) => d.documentId !== id);
    this.pendingHistories.delete(id); // nothing to rebuild for a tab that is gone (#83)
    if (this.activeId === id) this.activeId = (docs[i] ?? docs[i - 1])?.documentId ?? null;
    this.docs = docs;
    this.shared = { ...this.shared, comparison: null };
    this.commit();
    if (closed !== undefined) this.tabsClosed([closed]);
  }

  /**
   * Moves a tab to `index` in the strip, counted as the tabs stand before
   * the move; out-of-range indexes go to either end. Nothing else changes:
   * the front tab stays in front, and `Alt+1..9` follow the new order.
   */
  moveDocument(id: string, index: number): void {
    const from = this.docs.findIndex((d) => d.documentId === id);
    const moving = this.docs[from];
    if (moving === undefined) return;
    const rest = this.docs.filter((d) => d !== moving);
    const to = Math.max(0, Math.min(rest.length, Math.round(index)));
    if (to === from) return;
    this.docs = [...rest.slice(0, to), moving, ...rest.slice(to)];
    this.commit();
  }

  /**
   * Closes several tabs at once (#490). When the front tab is among them, the
   * nearest tab left standing to its right comes forward, else to its left,
   * else the file list. The documents stay in local storage.
   */
  closeDocuments(ids: readonly string[]): void {
    const going = new Set(ids);
    const closed = this.docs.filter((d) => going.has(d.documentId));
    if (closed.length === 0) return;
    if (this.activeId !== null && going.has(this.activeId)) {
      const at = this.docs.findIndex((d) => d.documentId === this.activeId);
      const stay = (d: DocumentState): boolean => !going.has(d.documentId);
      this.activeId =
        (this.docs.slice(at + 1).find(stay) ?? this.docs.slice(0, at).reverse().find(stay))
          ?.documentId ?? null;
    }
    for (const d of closed) this.pendingHistories.delete(d.documentId);
    this.docs = this.docs.filter((d) => !going.has(d.documentId));
    this.shared = { ...this.shared, comparison: null };
    this.commit();
    this.tabsClosed(closed);
  }

  closeAllDocuments(): void {
    if (this.docs.length === 0 && this.activeId === null) return;
    const closed = this.docs;
    this.docs = [];
    this.activeId = null;
    this.shared = { ...this.shared, comparison: null };
    this.commit();
    this.tabsClosed(closed);
  }

  /**
   * Re-keys an open document in local storage (used to merge into an
   * identical stored entry). Nothing happens when the new id is already a
   * tab of its own.
   */
  setDocumentId(from: string, to: string): void {
    if (from === to || this.documentState(from) === null || this.documentState(to) !== null) return;
    this.docs = this.docs.map((d) => (d.documentId === from ? { ...d, documentId: to } : d));
    if (this.activeId === from) this.activeId = to;
    this.commit();
  }

  /**
   * Re-keys a tab that has no steps of its own into the stored entry it is
   * identical to, and makes it that entry reopened, as **Recent files**
   * would give it (#84): its undo history, **Since opened**, and where it
   * came from, so the autosave that follows writes the entry's history back
   * rather than the tab's empty one over it, and a first edit does not fork
   * a working copy that throws the history away. `stored.history.present`
   * has the same contents as the tab's present (the merge is only made when
   * it has), so nothing in the view moves. A tab that was clean is still
   * clean: the file it was just read from holds the present. Nothing
   * happens when the tab is gone, has steps, or the new id is a tab of its own.
   */
  mergeIntoStored(
    from: string,
    to: string,
    stored: {
      readonly history: {
        readonly history: History<SeqDocument>;
        readonly opened: SeqDocument;
        readonly saved: SeqDocument | null;
      };
      readonly origin: DocumentOrigin | null;
      readonly derived: boolean;
    },
  ): void {
    const d = this.documentState(from);
    if (d === null || from === to || this.documentState(to) !== null || d.history.size > 0) return;
    const { history, opened, saved } = stored.history;
    const savedDoc = d.savedDoc === d.history.present ? history.present : saved;
    const merged: DocumentState = {
      ...d,
      documentId: to,
      history,
      openedDoc: opened,
      savedDoc,
      origin: stored.origin,
      derived: stored.derived,
    };
    this.docs = this.docs.map((x) => (x === d ? merged : x));
    if (this.activeId === from) this.activeId = to;
    this.commit();
  }

  /**
   * Records that a document has been written out under `fileName`: it is
   * what was last downloaded, so nothing is outstanding until the next edit.
   */
  markDownloaded(id: string, fileName: string): void {
    const target = this.documentState(id);
    if (target === null) return;
    analytics.track('file', 'download');
    const present = target.history.present;
    // Sealing keeps the version on disk reachable as a step of its own: a
    // keystroke right after a save must not be folded into the step that
    // produced what was written.
    const history = target.history.seal();
    // Downloading is keeping: the user has taken the document for their own.
    this.setDocument(id, { savedDoc: present, fileName, history, scratch: false });
  }

  /** Keeps a scratch document (item 110): its row no longer goes with time. Nothing happens to one that is kept. */
  keepDocument(id: string): void {
    if (this.documentState(id)?.scratch === true) this.setDocument(id, { scratch: false });
  }

  /**
   * Shows an error. With `autoDismissMs` the message goes away by itself that
   * long after the most recent call (plus a fade), so a burst of rejected
   * keystrokes reads as one notice that stays put until the user has had a
   * chance to see it.
   */
  fail(message: string, options: { readonly autoDismissMs?: number } = {}): void {
    this.clearErrorTimer();
    const ms = options.autoDismissMs;
    if (ms === undefined) {
      this.setShared({ error: message, errorCountdown: null });
      return;
    }
    const nonce = (this.state.errorCountdown?.nonce ?? 0) + 1;
    this.setShared({
      error: message,
      errorCountdown: { durationMs: ms, fadeMs: ERROR_FADE_MS, nonce },
    });
    this.errorTimer = setTimeout(() => {
      this.errorTimer = null;
      if (this.state.errorCountdown?.nonce === nonce)
        this.setShared({ error: null, errorCountdown: null });
    }, ms + ERROR_FADE_MS);
  }

  /**
   * Shows why a file could not be opened, as the banner over the workspace
   * (#457). It stays until dismissed or until the next open succeeds; the
   * status bar's line is cleared so the same words are not said twice.
   */
  failOpen(message: string, facts: OpenFailureFacts | null = null): void {
    this.clearErrorTimer();
    this.setShared({
      openError: message,
      openFailure: facts,
      error: null,
      errorCountdown: null,
    });
  }

  dismissOpenError(): void {
    if (this.state.openError !== null) this.setShared({ openError: null, openFailure: null });
  }

  private clearErrorTimer(): void {
    if (this.errorTimer !== null) {
      clearTimeout(this.errorTimer);
      this.errorTimer = null;
    }
  }

  /** Records that a save went out as a download, for the notice under the toolbar. */
  noteDownload(fileName: string): void {
    this.setShared({ downloadNotice: { fileName } });
  }

  dismissDownloadNotice(): void {
    if (this.state.downloadNotice !== null) this.setShared({ downloadNotice: null });
  }

  /** Records that a share link went to the clipboard, for the notice under the toolbar. */
  noteShareCopied(notice: ShareNoticeInfo): void {
    this.setShared({ shareNotice: notice });
  }

  dismissShareNotice(): void {
    if (this.state.shareNotice !== null) this.setShared({ shareNotice: null });
  }

  /** Puts up the report of a multi-file or archive import (#213). */
  noteImport(summary: ImportSummary): void {
    this.setShared({ importSummary: summary });
  }

  private topologyResolver: ((choice: TopologyChoice) => void) | null = null;

  /**
   * Asks how to open a record that says linear but has `features` features
   * running across its end (#462). Resolves with the user's answer; a
   * question still open when another comes is answered `cancel`.
   */
  askTopology(features: number): Promise<TopologyChoice> {
    this.topologyResolver?.('cancel');
    return new Promise((resolve) => {
      this.topologyResolver = resolve;
      this.setShared({ topologyPrompt: { features } });
    });
  }

  answerTopology(choice: TopologyChoice): void {
    const resolve = this.topologyResolver;
    this.topologyResolver = null;
    if (this.state.topologyPrompt !== null) this.setShared({ topologyPrompt: null });
    resolve?.(choice);
  }

  dismissImportSummary(): void {
    if (this.state.importSummary !== null) this.setShared({ importSummary: null });
  }

  /** Says after a GenBank save which features were not written as read (#464). */
  noteInexactSave(message: string): void {
    this.setShared({
      inexactNotice: { message, nonce: (this.state.inexactNotice?.nonce ?? 0) + 1 },
    });
  }

  dismissInexactNotice(): void {
    if (this.state.inexactNotice !== null) this.setShared({ inexactNotice: null });
  }

  /** Records that a read was left behind, for the notice under the toolbar. */
  noteReadLeftBehind(kind: 'edited' | 'downloaded'): void {
    this.setShared({ readNotice: { kind, nonce: (this.state.readNotice?.nonce ?? 0) + 1 } });
  }

  dismissReadNotice(): void {
    if (this.state.readNotice !== null) this.setShared({ readNotice: null });
  }

  /** Records that keeping the browser's storage is a question for the user, for the banner. */
  noteStoragePrompt(): void {
    if (!this.state.storageNotice) this.setShared({ storageNotice: true });
  }

  dismissStorageNotice(): void {
    if (this.state.storageNotice) this.setShared({ storageNotice: false });
  }

  /** Puts up what a backup or a restore did (#203). */
  noteBackup(message: string): void {
    this.setShared({ backupNotice: message });
  }

  dismissBackupNotice(): void {
    if (this.state.backupNotice !== null) this.setShared({ backupNotice: null });
  }

  /**
   * Puts up an Undo toast for a removal that is being held (item 111),
   * beside those already up (#322). None is put away here: past
   * `REMOVAL_NOTICE_LIMIT` the older ones fold into one row, each Undo kept.
   */
  noteRemoval(key: number, message: string, at: number = Date.now()): void {
    const notices = [
      ...this.state.removalNotices.filter((r) => r.key !== key),
      { key, message, at },
    ];
    this.setShared({ removalNotices: notices });
  }

  /** Takes down one removal's toast, or every one when no key is given. */
  dismissRemovalNotice(key?: number): void {
    const notices = this.state.removalNotices;
    const left = key === undefined ? [] : notices.filter((r) => r.key !== key);
    if (left.length !== notices.length) this.setShared({ removalNotices: left });
  }

  /** Puts up the review of what this working copy changed, before a download writes it. */
  requestSaveReview(id: string, fileName: string, snapGene?: SnapGeneReview): void {
    this.setDocument(id, {
      saveReview: snapGene === undefined ? { fileName } : { fileName, snapGene },
    });
  }

  dismissSaveReview(): void {
    if (this.state.saveReview !== null) this.setActive({ saveReview: null });
  }

  dismissError(): void {
    this.clearErrorTimer();
    if (this.state.error !== null) this.setShared({ error: null, errorCountdown: null });
  }

  /**
   * Applies an op to a document, the one in front by default. The selection
   * follows the edit: a caret is mapped through inserts and deletes, and
   * document-wide ops (reverse complement, set origin) move it along;
   * `selectionAfter` overrides that when given. `coalesce` lets a change
   * that carries on from the one before it share its undo step, which is how
   * a run of typing stays one step; see `applyPlan`.
   *
   * An edit keeps a scratch document (item 110) unless `keeps` is false,
   * which is for the edit that makes the product what it is (a mutant: the
   * point mutation is applied to a copy), not the user's work on it.
   */
  apply(
    op: EditOp,
    selectionAfter?: Range | null,
    id: string | null = this.activeId,
    coalesce?: Coalesce,
    keeps = true,
  ): void {
    // An edit goes on top of the stored history, so it is wanted now (#83).
    this.restoreHistory(id);
    const target = this.documentState(id);
    if (target === null) return;
    const doc = target.history.present;
    const edited = doc.apply(op);
    if (edited === doc) return;
    analytics.trackOnce('edit', op.type);
    // Whatever a panel was pointing at was computed against the document as
    // it stands; an edit moves the ground under it.
    this.clearPreview();
    // The file a document was opened from is never written to, so the first
    // edit forks the document into a working copy: it takes a name of its
    // own — the user's, when the edit is their rename — and starts a history
    // of its own from the file's contents under that name. Undo therefore
    // goes back to what the file holds and no further: there is no state in
    // which the copy is the original again, which is what let the name slip
    // back to the original's before. `derived` latches for the life of the
    // tab, and a copy is never written out under the original's name.
    const forkOrigin = target.derived ? null : target.origin;
    const forking = forkOrigin !== null;
    const copyName =
      op.type === 'rename'
        ? op.name
        : copyNameFor(
            doc.name,
            this.docs.map((d) => d.history.present.name),
          );
    // The copy records the molecule it came from as well as being renamed:
    // inside this browser `origin` says where it came from, but the file the
    // copy leaves as carries nothing at all without this (`derivedComment.ts`).
    const base = forkOrigin === null ? doc : withProvenance(doc.rename(copyName), forkOrigin);
    const next = forking ? base.apply(op) : edited;
    const history = forking ? History.create(base) : target.history;
    let selection: Range | null;
    if (selectionAfter !== undefined) {
      selection = selectionAfter;
    } else if (target.selection !== null && isEmptyRange(target.selection)) {
      const p = doc.mapPositionThrough(op, target.selection.start);
      selection = { start: p, end: p };
    } else {
      selection = selectionAfterOp(doc, target.selection, op);
    }
    if (selection !== null && selection.start === selection.end && selection.start > next.length) {
      selection = { start: next.length, end: next.length };
    }
    const reveal =
      selection !== null && (op.type === 'insert' || op.type === 'delete' || op.type === 'replace')
        ? { position: selection.start, nonce: (target.reveal?.nonce ?? 0) + 1 }
        : target.reveal;
    this.setDocument(target.documentId, {
      // A rename that forks is the whole of the fork: the copy is called
      // what the user called it, and there is no step to record on top.
      history:
        next === base
          ? history
          : history.push(next, describeEditStep(op, doc, next), Date.now(), coalesce),
      selection,
      reveal,
      analysis: carryAnalysis(target.analysis, doc, op, next),
      // The copy has never been written anywhere, whatever the file it came
      // from holds, so nothing about it is on disk yet.
      ...(forking ? { derived: true, savedDoc: null } : {}),
      // An edit, a rename included, is the user's work: it is kept.
      ...(keeps ? { scratch: false } : {}),
    });
    // The read described the bases this edit changed; undo brings it back.
    if (doc.read !== null && next.read === null) this.noteReadLeftBehind('edited');
  }

  applyPlan(plan: EditPlan | null): void {
    if (plan !== null) this.apply(plan.op, plan.selectionAfter, this.activeId, plan.coalesce);
  }

  /**
   * Annotates the current selection as a new feature and opens it in the
   * Features tab's full editor, so its name, type, strand, location and
   * qualifiers can all be set at once.
   */
  addFeatureFromSelection(): void {
    const doc = this.document;
    const selection = this.state.selection;
    if (doc === null || selection === null || isEmptyRange(selection)) return;
    const feature = createFeature({
      type: 'misc_feature',
      name: 'New feature',
      segments: [rangeSegment(selection.start, selection.end)],
    });
    this.restoreHistory();
    const before = this.documentState();
    if (before === null) return;
    this.apply({ type: 'addFeature', feature }, selection);
    const after = this.documentState();
    if (after === null || after.history === before.history) return;
    this.pendingAdd = {
      documentId: before.documentId,
      featureId: feature.id,
      after: after.history,
      before: {
        history: before.history,
        selection: before.selection,
        selectedFeatureId: before.selectedFeatureId,
        reveal: before.reveal,
        analysis: before.analysis,
        derived: before.derived,
        savedDoc: before.savedDoc,
      },
    };
    // The new feature is the selected one, not another that happens to cover
    // the same bases (a feature clicked just before, say).
    this.setActive({
      editingFeatureId: feature.id,
      selectedFeatureId: feature.id,
      renameRequest: null,
    });
    this.setSidebarTab('features');
    this.setSidebarOpen(true);
  }

  /**
   * The feature Add feature has just made, and the tab's state from before
   * it, while the editor it opened in is still open: cancelling that editor
   * takes the feature back out as if it had never been added, no undo step
   * left behind and the redo steps there were kept.
   */
  private pendingAdd: {
    readonly documentId: string;
    readonly featureId: string;
    /** The history the add left, to tell whether anything has happened since. */
    readonly after: History<SeqDocument>;
    readonly before: Pick<
      DocumentState,
      'history' | 'selection' | 'selectedFeatureId' | 'reveal' | 'analysis' | 'derived' | 'savedDoc'
    >;
  } | null = null;

  /**
   * Closes the feature editor without saving (Cancel, or Escape). A feature
   * Add feature has just made goes again: with nothing done since, the tab
   * goes back to how it was before the add; otherwise it is removed as an
   * edit of its own. An existing feature keeps what it had.
   */
  cancelFeatureEdit(): void {
    const id = this.state.editingFeatureId;
    const pending = this.pendingAdd;
    this.pendingAdd = null;
    if (id === null) return;
    const target = this.documentState();
    if (pending === null || target === null || pending.featureId !== id) {
      this.editFeature(null);
      return;
    }
    if (pending.documentId === target.documentId && target.history === pending.after) {
      this.setActive({ ...pending.before, editingFeatureId: null, renameRequest: null });
      return;
    }
    this.editFeature(null);
    this.apply({ type: 'removeFeature', id });
  }

  /** Removes the feature open in the editor; one Add feature has just made goes as Cancel takes it. */
  removeEditedFeature(): void {
    const id = this.state.editingFeatureId;
    if (id === null) return;
    if (this.pendingAdd?.featureId === id) {
      this.cancelFeatureEdit();
      return;
    }
    this.editFeature(null);
    this.apply({ type: 'removeFeature', id });
  }

  // Undo, redo and a jump all seal the step they land on, so the next edit
  // starts a step of its own rather than joining a run the user has just
  // stepped out of.
  /**
   * The stored history of a tab, to be rebuilt when it is first wanted
   * (#83). Rebuilding every state of a long history of a large document
   * takes a third of a second, and none of it is needed to show the
   * document, so the tab opens first and this is called straight after —
   * or sooner, by `restoreHistory`, if an edit or an undo comes first.
   */
  private readonly pendingHistories = new Map<string, () => PendingHistory | null>();

  /** Notes that a tab has a stored history waiting to be rebuilt. */
  expectHistory(id: string, restore: () => PendingHistory | null): void {
    this.pendingHistories.set(id, restore);
  }

  /**
   * Rebuilds a tab's stored history if one is waiting and the tab is still
   * on the state it was opened at. An edit before this would have started a
   * history of its own; the stored one is then out of date and dropped,
   * which is what the check on `size` says.
   */
  restoreHistory(id: string | null = this.activeId): void {
    if (id === null) return;
    const restore = this.pendingHistories.get(id);
    if (restore === undefined) return;
    this.pendingHistories.delete(id);
    const target = this.documentState(id);
    if (target === null || target.history.size > 0) return;
    const restored = restore();
    if (restored === null) return;
    const { history, opened, saved } = restored;
    const present = target.history.present;
    // The rebuilt present must be the document the tab holds. The store
    // does not read files, so the checksums of the two are the check.
    if (documentChecksum(history.present)?.text !== documentChecksum(present)?.text) return;
    // The rebuilt history is taken whole, its own present included: its
    // states share the feature ids of that parse, and a present from
    // another one would not be the same features as the states behind it.
    // The baselines are the stored history's, as they were before it was
    // rebuilt later than the document (#83): what the tab was opened at,
    // and the state it was last downloaded as, which may be none.
    this.docs = this.docs.map((d) =>
      d.documentId === id ? { ...d, history, openedDoc: opened, savedDoc: saved } : d,
    );
    this.commit();
  }

  undo(): void {
    this.restoreHistory();
    const history = this.state.history;
    if (history?.canUndo !== true) return;
    analytics.trackOnce('edit', 'undo');
    this.setActive({ history: history.undo().seal(), selection: null });
  }

  redo(): void {
    this.restoreHistory();
    const history = this.state.history;
    if (history?.canRedo !== true) return;
    analytics.trackOnce('edit', 'redo');
    this.setActive({ history: history.redo().seal(), selection: null });
  }

  /** Undoes or redoes to the state with `position` changes applied (0 = as opened). */
  jumpHistory(position: number): void {
    this.restoreHistory();
    const history = this.state.history;
    if (history === null) return;
    const next = history.jumpTo(position);
    if (next === history) return;
    analytics.track('history', 'jump');
    this.setActive({ history: next.seal(), selection: null });
  }

  /**
   * Names the state `position` changes lead to in the document in front, or
   * clears its name when `name` is blank (#4). A name is not an undo step:
   * it says something about the history rather than changing the document,
   * and a step for it would put the named state itself one Undo back, so
   * naming the present would make it the one state Undo leaves. It is kept
   * with the history, though, and saved with it.
   */
  nameHistoryState(position: number, name: string): void {
    const history = this.state.history;
    if (history === null) return;
    const next = history.named(position, name);
    if (next === history) return;
    analytics.track('history', 'name', cleanStateName(name) === '' ? 'clear' : 'set');
    this.setActive({ history: next });
  }

  /** Renames a named state the limit has dropped from the steps, or forgets it with a blank name. */
  nameKeptState(index: number, name: string): void {
    const history = this.state.history;
    if (history === null) return;
    const next = history.renamedKept(index, name);
    if (next === history) return;
    analytics.track('history', 'name', cleanStateName(name) === '' ? 'clear' : 'set');
    this.setActive({ history: next });
  }

  /**
   * Makes a named state the limit dropped the present again. It is not in
   * the undo stack any more, so this is a change of its own, and undoing it
   * gives back the state it replaced.
   */
  bringBackKeptState(index: number): void {
    const target = this.documentState();
    const kept = target?.history.kept[index];
    if (target === null || kept === undefined) return;
    if (kept.state === target.history.present) return;
    analytics.track('history', 'bring-back');
    this.clearPreview();
    this.setActive({
      history: target.history.push(kept.state, `Back to “${kept.name}”`).seal(),
      selection: null,
    });
  }

  /**
   * Opens a state of a history — a step, the start, or a named state kept
   * outside the steps — as a document of its own (item 162), so a version
   * can be looked at beside the present or used as a part without moving
   * the document it belongs to. Named after the document and `label` (the
   * state's name, or its step). It has no file and a history of its own,
   * and is unkept (item 110): the history it came from still holds it.
   */
  openHistoryState(state: SeqDocument, label: string, named: boolean): string {
    analytics.track('history', 'open-state', named ? 'named' : 'step');
    return this.openDocument(state.rename(`${state.name} (${label})`), null, [], {
      scratch: true,
    });
  }

  /**
   * Makes a state of the history — one of its steps, or a named state kept
   * outside them — what the edit marks measure from, through the same
   * baseline Compare with… uses (#37): the views, Next and Previous change
   * and the Edits menu then show what has changed since it. `name` is what
   * the menu and the notes call it: the state's name, or its step number.
   */
  markChangesSince(doc: SeqDocument, name: string): void {
    if (this.activeId === null) return;
    analytics.track('history', 'mark-since');
    this.shared = { ...this.shared, editsBaseline: 'compared' };
    this.setActive({ compared: { name, doc } });
  }

  setSelection(selection: Range | null): void {
    const current = this.state.selection;
    const same =
      (selection === null && current === null) ||
      (selection !== null &&
        current !== null &&
        selection.start === current.start &&
        selection.end === current.end);
    // Selecting the same bases by hand is still a change when the store was
    // holding the feature they came from: it is a range now, not a feature.
    if (same && this.state.selectedFeatureId === null) return;
    // Whatever made this selection, it was not a click on a feature.
    this.setActive({ selection, selectedFeatureId: null });
  }

  /** Selects a feature's full extent (its first range segment through its last) and scrolls to it. */
  selectFeature(featureId: string): void {
    const feature = this.document?.getFeature(featureId);
    if (feature === undefined) return;
    const selection = featureExtent(feature);
    if (selection === null) return;
    this.setActive({
      selection,
      selectedFeatureId: featureId,
      reveal: { position: selection.start, nonce: (this.state.reveal?.nonce ?? 0) + 1 },
    });
  }

  requestRename(id: string): void {
    this.setActive({ renameRequest: { id, nonce: (this.state.renameRequest?.nonce ?? 0) + 1 } });
  }

  editFeature(id: string | null): void {
    if (id !== this.state.editingFeatureId) {
      // Saved, or another feature opened: the new one stays.
      this.pendingAdd = null;
      this.setActive({ editingFeatureId: id, renameRequest: null });
    }
  }

  setFindOpen(open: boolean): void {
    if (open === this.state.findOpen) return;
    if (open) analytics.trackOnce('find', 'open');
    this.setActive({ findOpen: open });
  }

  finishRename(): void {
    if (this.state.renameRequest !== null) this.setActive({ renameRequest: null });
  }

  revealPosition(position: number): void {
    this.setActive({ reveal: { position, nonce: (this.state.reveal?.nonce ?? 0) + 1 } });
  }

  setSidebarTab(tab: SidebarTab): void {
    // A protein has no Enzymes tab, and DNA no Protein one (#66).
    if (tab !== this.state.sidebarTab && hasSidebarTab(this.document, tab)) {
      // Choosing another tab shuts the workspace (item 107, point 4).
      this.setActive({ sidebarTab: tab, workspace: null, workspaceOpener: null });
    }
  }

  /**
   * Opens a workspace (item 107, item 129) on the document in front, or
   * shuts whichever is open. Opening one puts the sidebar on the tab of the
   * same name and brings it out, since the workspace stands in the
   * sidebar's column; the slim panel comes back when it shuts. The tab it
   * was opened from is kept for `closeWorkspace` (#404) unless `fromTab` is
   * false, and unless another workspace was already open: that one's opener
   * stands.
   */
  setWorkspace(kind: Workspace | null, fromTab = true): void {
    if (kind === this.state.workspace) return;
    if (kind !== null && !hasSidebarTab(this.document, kind)) return;
    if (kind === null) {
      this.setActive({ workspace: null, workspaceOpener: null });
      return;
    }
    const was = this.state.workspace === null ? this.state.sidebarTab : this.state.workspaceOpener;
    this.setActive({
      workspace: kind,
      sidebarTab: kind,
      workspaceOpener: fromTab && was !== kind ? was : null,
    });
    this.setSidebarOpen(true);
  }

  /**
   * Shuts the open workspace. With `toOpener`, the sidebar goes back to the
   * tab it was opened from (#404), if that is still a tab of this document;
   * otherwise it stays on the workspace's own. True when it went back.
   */
  closeWorkspace(toOpener: boolean): boolean {
    const { workspace, workspaceOpener } = this.state;
    if (workspace === null) return false;
    const back =
      toOpener && workspaceOpener !== null && hasSidebarTab(this.document, workspaceOpener)
        ? workspaceOpener
        : null;
    this.setActive(
      back === null
        ? { workspace: null, workspaceOpener: null }
        : { workspace: null, workspaceOpener: null, sidebarTab: back },
    );
    return back !== null;
  }

  setPhonePane(pane: PhonePane): void {
    if (pane !== this.state.phonePane) this.setActive({ phonePane: pane });
  }

  /**
   * The panes documents were left on before a reload, from the stored view
   * preferences: each is given to its document when that is reopened from
   * local storage under the same id, and only then.
   */
  restorePhonePanes(panes: Readonly<Record<string, PhonePane>>): void {
    this.panesToRestore = new Map(Object.entries(panes));
  }

  /**
   * The panes to keep across a reload: every open tab's that is not the
   * map, then those still waiting for their document to be reopened, up to
   * `MAX_REMEMBERED_PANES`. The map is left out as the default it is.
   */
  rememberedPhonePanes(): Readonly<Record<string, PhonePane>> {
    const out: Record<string, PhonePane> = {};
    let n = 0;
    const add = (id: string, pane: PhonePane): void => {
      if (n >= MAX_REMEMBERED_PANES || pane === 'map' || id in out) return;
      out[id] = pane;
      n++;
    };
    for (const d of this.docs) add(d.documentId, d.phonePane);
    for (const [id, pane] of this.panesToRestore) {
      if (this.documentState(id) === null) add(id, pane);
    }
    return out;
  }

  /** The pane a document reopened under `id` was left on; the map for anything else. */
  private takeRememberedPane(id: string | undefined): PhonePane {
    if (id === undefined) return 'map';
    const pane = this.panesToRestore.get(id);
    this.panesToRestore.delete(id);
    return pane ?? 'map';
  }

  /**
   * Stores both scans' results for whichever open document they are for;
   * see `setCutSites` and `setOrfs`, which store one each as it arrives.
   */
  setAnalysis(
    doc: SeqDocument,
    cutSites: CutSiteSet | readonly CutSite[],
    orfs: readonly Orf[],
    digest: EnzymeDigest | null = null,
  ): void {
    this.applyAnalysis(doc, { cutSites: toCutSiteSet(cutSites), digest }, { orfs });
  }

  /**
   * Stores the restriction scan's sites and digest for whichever open
   * document they are for, in front or not, leaving its ORFs as they are
   * (#274); results for a version no tab holds any more are dropped. The
   * first sites for a newly opened document also pick the default enzymes
   * to display: those that cut exactly once.
   */
  setCutSites(
    doc: SeqDocument,
    cutSites: CutSiteSet | readonly CutSite[],
    digest: EnzymeDigest | null = null,
  ): void {
    this.applyAnalysis(doc, { cutSites: toCutSiteSet(cutSites), digest }, null);
  }

  /**
   * Stores the ORF scan's result for whichever open document it is for,
   * leaving its cut sites as they are (#274); a result for a version no tab
   * holds any more is dropped.
   */
  setOrfs(doc: SeqDocument, orfs: readonly Orf[]): void {
    this.applyAnalysis(doc, null, { orfs });
  }

  private applyAnalysis(doc: SeqDocument, sites: SitesPart | null, found: OrfsPart | null): void {
    const target = this.docs.find((d) => d.history.present === doc);
    if (target === undefined) return; // stale result
    // What is already there for this version: a carried result, or the other scan's answer.
    let analysis: AnalysisState =
      target.analysis?.doc === doc
        ? target.analysis
        : {
            doc,
            cutSites: null,
            digest: null,
            provisional: false,
            orfs: null,
            orfsProvisional: false,
          };
    if (sites !== null) {
      analysis = {
        ...analysis,
        cutSites: sites.cutSites,
        digest: sites.digest,
        provisional: false,
      };
    }
    if (found !== null) analysis = { ...analysis, orfs: found.orfs, orfsProvisional: false };
    let shownEnzymes = target.shownEnzymes;
    let enzymesInitialized = target.enzymesInitialized;
    if (sites !== null && !enzymesInitialized) {
      // The digest counted the sites per enzyme already; counting 96,000 of
      // them here again is 10 ms (#271).
      const counts = sites.digest?.counts ?? sites.cutSites.counts();
      let singles = [...counts.entries()].filter(([, n]) => n === 1).map(([name]) => name);
      if (this.state.enzymeGroupIsoschizomers) singles = firstOfEachGroup(singles);
      shownEnzymes = new Set(singles.length > MAX_DEFAULT_ENZYMES ? [] : singles);
      const seed = this.enzymeSeeds.get(target.documentId);
      if (seed !== undefined) shownEnzymes = seed;
      this.enzymeSeeds.delete(target.documentId);
      enzymesInitialized = true;
    }
    this.setDocument(target.documentId, { analysis, shownEnzymes, enzymesInitialized });
  }

  setEnzymeShown(name: string, shown: boolean): void {
    if (this.state.shownEnzymes.has(name) === shown) return;
    if (shown) analytics.track('enzymes', 'show');
    const next = new Set(this.state.shownEnzymes);
    if (shown) next.add(name);
    else next.delete(name);
    this.setActive({ shownEnzymes: next });
  }

  setShownEnzymes(names: Iterable<string>): void {
    this.setActive({ shownEnzymes: new Set(names), enzymesInitialized: true });
  }

  setEnzymeCutFilter(filter: CutCountFilter): void {
    if (filter !== this.state.enzymeCutFilter) this.setShared({ enzymeCutFilter: filter });
  }

  setEnzymeSupplier(code: string): void {
    if (code !== this.state.enzymeSupplier) this.setShared({ enzymeSupplier: code });
  }

  setEnzymeSort(sort: EnzymeSort): void {
    if (sort !== this.state.enzymeSort) this.setShared({ enzymeSort: sort });
  }

  setEnzymeSortReversed(reversed: boolean): void {
    if (reversed !== this.state.enzymeSortReversed) {
      this.setShared({ enzymeSortReversed: reversed });
    }
  }

  /** The enzymes whose sites the views stress; empty clears it. */
  setHighlightedEnzymes(names: readonly string[]): void {
    const now = this.state.highlightedEnzymes;
    if (names.length === now.size && names.every((n) => now.has(n))) return;
    this.setShared({ highlightedEnzymes: new Set(names) });
  }

  setGelAgarose(percent: AgarosePercent): void {
    if (percent !== this.state.gelAgarose) this.setShared({ gelAgarose: percent });
  }

  setGelLadder(ladder: LadderChoice): void {
    if (ladder !== this.state.gelLadder) this.setShared({ gelLadder: ladder });
  }

  setEnzymeGroupIsoschizomers(group: boolean): void {
    if (group !== this.state.enzymeGroupIsoschizomers) {
      this.setShared({ enzymeGroupIsoschizomers: group });
    }
  }

  /** Picks a reaction: PCR and Mutate in the sidebar, the others on the Bench. */
  setCloningReaction(reaction: CloningReaction): void {
    if (isSidebarReaction(reaction)) {
      if (reaction !== this.state.sidebarReaction) this.setShared({ sidebarReaction: reaction });
    } else if (reaction !== this.state.bench.reaction) {
      this.setShared({ bench: { ...this.state.bench, reaction } });
    }
  }

  /** Changes what one of the Bench's panels is set to. */
  updateBench<K extends BenchPanel>(panel: K, patch: Partial<BenchSettings[K]>): void {
    const current = this.state.bench[panel];
    const changed = (Object.keys(patch) as (keyof BenchSettings[K])[]).some(
      (k) => patch[k] !== current[k],
    );
    if (!changed) return;
    this.setShared({ bench: { ...this.state.bench, [panel]: { ...current, ...patch } } });
  }

  /** Puts back the Bench's settings a previous session left, on start-up. */
  restoreBench(bench: BenchSettings): void {
    this.setShared({ bench });
  }

  /** Puts every draggable boundary back where it started, sidebar included. */
  resetLayout(): void {
    this.setShared({ layout: DEFAULT_LAYOUT, sidebarOpen: true });
  }

  setSidebarOpen(open: boolean): void {
    // The workspace stands where the panel does: putting the sidebar away shuts it.
    if (!open && this.state.workspace !== null)
      this.setActive({ workspace: null, workspaceOpener: null });
    if (open !== this.state.sidebarOpen) this.setShared({ sidebarOpen: open });
  }

  /**
   * Shows or hides cut sites for the layout on screen, or for the one named:
   * the toolbar toggle and the Enzymes tab's link change the one in use, and
   * the stored preferences are put back into each by name.
   */
  setShowCutSites(show: boolean, layout: 'desktop' | 'phone' = this.layoutName()): void {
    if (layout === 'phone') {
      if (show !== this.shared.phoneShowCutSites) this.setShared({ phoneShowCutSites: show });
    } else if (show !== this.shared.desktopShowCutSites) {
      this.setShared({ desktopShowCutSites: show });
    }
  }

  setPhoneLayout(phone: boolean): void {
    if (phone !== this.shared.phoneLayout) this.setShared({ phoneLayout: phone });
  }

  private layoutName(): 'desktop' | 'phone' {
    return this.shared.phoneLayout ? 'phone' : 'desktop';
  }

  /**
   * Moves one of the draggable boundaries. The floors a drag is held to are
   * in px and belong to the splitter that knows the container's size; what
   * is clamped here is only what could otherwise come back out of storage.
   */
  setLayout(patch: Partial<LayoutSizes>): void {
    const next = { ...this.state.layout, ...clampLayout(patch) };
    if (sameLayout(next, this.state.layout)) return;
    this.setShared({ layout: next });
  }

  /**
   * Records which enzyme set is in use and drops every document's cached
   * analysis, since the cut sites were found with the old one.
   */
  /**
   * Points the views at a set of spans without touching the document: the
   * preview channel of the Primers and Find panels. Passing nothing clears
   * it, as does any edit — the positions would move under it.
   */
  setPreview(
    owner: PreviewOwner,
    items: readonly OverlaySpan[],
    id: string | null = this.activeId,
  ): void {
    if (id === null || items.length === 0) {
      this.clearPreview(owner);
      return;
    }
    const current = this.shared.previews.find((p) => p.owner === owner);
    if (current?.documentId === id && samePreview(current.items, items)) return;
    this.setShared({
      previews: [
        ...this.shared.previews.filter((p) => p.owner !== owner),
        { owner, documentId: id, items },
      ],
    });
  }

  /** Asks for a new sequence's name and topology before opening it (#6). */
  requestNewDocument(): void {
    if (!this.shared.newDialog) this.setShared({ newDialog: true });
  }

  dismissNewDocument(): void {
    if (this.shared.newDialog) this.setShared({ newDialog: false });
  }

  /** Asks which accessions to fetch from NCBI; nothing is sent until the user says so. */
  requestNcbi(): void {
    if (!this.shared.ncbiDialog) this.setShared({ ncbiDialog: true });
  }

  dismissNcbi(): void {
    if (this.shared.ncbiDialog) this.setShared({ ncbiDialog: false });
  }

  /** Opens the Structure panel, which searches UniProt for the feature's name (item 304). */
  requestStructure(): void {
    if (!this.shared.structureDialog) this.setShared({ structureDialog: true });
  }

  dismissStructure(): void {
    if (this.shared.structureDialog) this.setShared({ structureDialog: false });
  }

  requestVerifyClones(): void {
    if (!this.shared.verifyDialog) this.setShared({ verifyDialog: true });
  }

  dismissVerifyClones(): void {
    if (this.shared.verifyDialog) this.setShared({ verifyDialog: false });
  }

  /** Opens the multiple alignment window, which takes its records from a box, not a document (#369). */
  requestMsa(): void {
    if (!this.shared.msaDialog) this.setShared({ msaDialog: true });
  }

  dismissMsa(): void {
    if (this.shared.msaDialog) this.setShared({ msaDialog: false });
  }

  /** Opens Compare with… on its first question: what to compare with. */
  requestComparison(): void {
    if (this.activeId === null || this.shared.comparison !== null) return;
    this.setShared({ comparison: { stage: 'choose' } });
  }

  /** Shows what the document in front differs from in a file just read, or another tab. */
  showComparison(name: string, doc: SeqDocument, source: ComparisonSource): void {
    const front = this.document;
    if (this.activeId === null || front === null) return;
    // Residues and bases have nothing to line up (#66).
    if (doc.alphabet !== front.alphabet) {
      this.fail(
        front.isProtein
          ? `“${name}” is DNA and this is a protein; a protein is compared with a protein.`
          : `“${name}” is a protein and this is DNA; translate it first, or compare it with a protein.`,
      );
      return;
    }
    this.setShared({ comparison: { stage: 'review', name, doc, source } });
  }

  /** Compares the document in front with another tab's present version. */
  compareWithTab(id: string): void {
    const other = this.documentState(id);
    if (other === null || id === this.activeId) return;
    const doc = other.history.present;
    this.showComparison(doc.name, doc, { kind: 'tab', documentId: id });
  }

  /**
   * Makes `doc` — the other side of a comparison, lined up as the dialog
   * lined it up — what the edit marks of the document in front measure
   * from, and closes the dialog.
   */
  markComparedInViews(name: string, doc: SeqDocument): void {
    if (this.activeId === null) return;
    this.shared = { ...this.shared, comparison: null, editsBaseline: 'compared' };
    this.setActive({ compared: { name, doc } });
  }

  dismissComparison(): void {
    if (this.shared.comparison === null) return;
    this.setShared({ comparison: null });
  }

  /**
   * Reports a click on a previewed span to whichever panel drew it. The
   * panel watches the nonce, as the views watch `reveal`; nothing here knows
   * what a span means.
   */
  activatePreview(id: string): void {
    const preview = this.state.preview;
    if (preview === null) return;
    // The views know a span by its merged id; the panel knows it by its own.
    const owner = preview.owners.find((o) => id.startsWith(`${o}:`));
    if (owner === undefined) return;
    this.setShared({
      previewActivated: {
        owner,
        id: id.slice(owner.length + 1),
        nonce: (this.shared.previewActivated?.nonce ?? 0) + 1,
      },
    });
  }

  /** Takes a panel's preview away, or every panel's. */
  clearPreview(owner?: PreviewOwner): void {
    const next = owner === undefined ? [] : this.shared.previews.filter((p) => p.owner !== owner);
    if (next.length === this.shared.previews.length) return;
    this.setShared({ previews: next });
  }

  /** Opens or closes the keyboard-shortcuts dialog (#79). */
  showKeysDialog(open: boolean): void {
    if (this.state.keysDialog === open) return;
    this.setShared({ keysDialog: open });
  }

  /** Puts an action on another key, or back on its default with null (#79). */
  setKeyBinding(actionId: string, binding: string | null): void {
    const next = Object.fromEntries(
      Object.entries(this.state.keyBindings).filter(([id]) => id !== actionId),
    );
    if (binding !== null) next[actionId] = binding;
    this.setShared({ keyBindings: next });
  }

  /** Every binding back to its default. */
  resetKeyBindings(): void {
    if (Object.keys(this.state.keyBindings).length === 0) return;
    this.setShared({ keyBindings: {} });
  }

  /** Installs the user's imported overhang standards (#214). */
  setCustomStandards(standards: readonly OverhangStandard[]): void {
    this.setShared({ customStandards: standards });
  }

  /** Installs the user's imported codon usage tables (#209). */
  setCustomCodonTables(tables: readonly CodonUsageTable[]): void {
    this.setShared({ customCodonTables: tables });
  }

  /** Installs the imported fidelity table, or forgets it (#68). */
  setFidelityTable(table: FidelityTable | null): void {
    this.setShared({ fidelityTable: table });
  }

  setEnzymeSetInfo(info: EnzymeSetInfo): void {
    this.docs = this.docs.map((d) => (d.analysis === null ? d : { ...d, analysis: null }));
    this.setShared({ enzymeSetInfo: info });
  }

  /**
   * Sets the ORF threshold; every open document's ORFs are recomputed. Its
   * cut sites and digest stay: an ORF setting does not run the restriction
   * scan again (#275).
   */
  setOrfMinCodons(n: number): void {
    const value = Math.max(1, Math.floor(n));
    if (value === this.state.orfMinCodons) return;
    this.dropOrfs();
    this.setShared({ orfMinCodons: value });
  }

  /**
   * Sets the genetic code for six-frame translation and ORFs; every open
   * document's ORFs are recomputed, because which codons stop a reading
   * differs by code. The cut sites and digest stay, as for the threshold.
   */
  setGeneticCode(table: TranslationTable): void {
    if (table === this.state.geneticCode) return;
    this.dropOrfs();
    this.setShared({ geneticCode: table });
  }

  /**
   * Forgets every open document's ORFs, keeping its cut sites and digest;
   * an analysis with neither part left goes altogether.
   */
  private dropOrfs(): void {
    this.docs = this.docs.map((d) => {
      const a = d.analysis;
      if (a === null || (a.orfs === null && !a.orfsProvisional)) return d;
      const analysis = a.cutSites === null ? null : { ...a, orfs: null, orfsProvisional: false };
      return { ...d, analysis };
    });
  }

  setPrimerCriteria(criteria: PrimerCriteria): void {
    if (criteria !== this.state.primerCriteria) this.setShared({ primerCriteria: criteria });
  }

  /** Sets the quality a read's base counts as confident from; see `readConfidentQuality`. */
  setReadConfidentQuality(q: number): void {
    if (isConfidentQuality(q) && q !== this.state.readConfidentQuality) {
      this.setShared({ readConfidentQuality: q });
    }
  }

  /** Sets the error rate a read's ends are trimmed at; see `readTrimCutoff`. */
  setReadTrimCutoff(cutoff: number): void {
    if (isTrimCutoff(cutoff) && cutoff !== this.state.readTrimCutoff) {
      this.setShared({ readTrimCutoff: cutoff });
    }
  }

  /** Turns on or off Detect features for files opened with none; see `detectOnOpen`. */
  setDetectOnOpen(on: boolean): void {
    if (on !== this.state.detectOnOpen) this.setShared({ detectOnOpen: on });
  }

  /** Sets how closely Detect features insists a part match; see `detectMinIdentity`. */
  setDetectMinIdentity(identity: number): void {
    if (isMinIdentityChoice(identity) && identity !== this.state.detectMinIdentity) {
      this.setShared({ detectMinIdentity: identity });
    }
  }

  /**
   * Cut sites drawn for the document in front: those of the ticked enzymes,
   * or none while `showCutSites` is off.
   */
  visibleCutSites(): readonly CutSite[] {
    const a = this.state.analysis;
    const doc = this.document;
    if (doc === null || a?.doc !== doc || !this.state.showCutSites) return [];
    const shown = this.state.shownEnzymes;
    // A carried result can lack a site the edit just made (#138), and an
    // export is kept: scan the ticked enzymes afresh. They are a handful,
    // and this runs once per export, not per frame. So too while the scan
    // has not answered and only the ORFs have (#274).
    if (a.provisional || a.cutSites === null) {
      const enzymes = activeEnzymes().filter((e) => shown.has(e.name));
      return findCutSites(doc.sequence.toString(), doc.topology, enzymes);
    }
    return a.cutSites.pick(shown);
  }

  setView(view: ViewMode): void {
    if (view !== this.state.view) this.setShared({ view });
  }

  setShowComplement(show: boolean): void {
    if (show !== this.state.showComplement) this.setShared({ showComplement: show });
  }

  setShowTranslations(show: boolean): void {
    if (show !== this.state.showTranslations) this.setShared({ showTranslations: show });
  }

  setTranslationScope(scope: TranslationScope): void {
    if (scope !== this.state.translationScope) this.setShared({ translationScope: scope });
  }

  /** Hides or shows a feature type in the document in front, and remembers it for the next one (#305). */
  setFeatureTypeHidden(type: string, hidden: boolean): void {
    const next = new Set(this.state.hiddenFeatureTypes);
    if (hidden) next.add(type);
    else next.delete(type);
    this.setHiddenFeatureTypes(next);
  }

  setHiddenFeatureTypes(types: Iterable<string>): void {
    const next = new Set(types);
    const now = this.state.hiddenFeatureTypes;
    if (next.size === now.size && [...next].every((t) => now.has(t))) return;
    this.setActive({ hiddenFeatureTypes: next });
    this.setShared({ lastHiddenFeatureTypes: next });
  }

  /** Opens a collapsed transcript group in the views, or closes an open one (#308). */
  toggleFeatureGroup(id: string): void {
    const next = new Set(this.state.expandedFeatureGroups);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    this.setActive({ expandedFeatureGroups: next });
  }

  /** Brings back the remembered choice at start-up (#305); no document's own is touched. */
  restoreLastHiddenFeatureTypes(types: Iterable<string>): void {
    this.setShared({ lastHiddenFeatureTypes: new Set(types) });
  }

  /**
   * Shows one transcript of `gene` in the document in front, or every one
   * again with a null key (item 119), and remembers it for the next
   * document as the hidden types are. Not an edit: nothing to undo.
   */
  pickTranscript(gene: string, key: string | null): void {
    const next = new Map(this.state.transcriptPicks);
    next.delete(gene);
    if (key !== null) next.set(gene, key);
    this.setTranscriptPicks(next);
  }

  setTranscriptPicks(picks: TranscriptPicks): void {
    const now = this.state.transcriptPicks;
    if (samePicks(picks, now)) return;
    // The most recent last, so the oldest go when there are too many to keep.
    const next = new Map([...picks].slice(-MAX_REMEMBERED_PICKS));
    this.setActive({ transcriptPicks: next });
    this.setShared({ lastTranscriptPicks: next });
  }

  /** Brings back the remembered picks at start-up (item 119); no document's own is touched. */
  restoreLastTranscriptPicks(picks: Iterable<readonly [string, string]>): void {
    this.setShared({ lastTranscriptPicks: new Map([...picks].slice(-MAX_REMEMBERED_PICKS)) });
  }

  setSeqFontSize(size: FontSize): void {
    if (size !== this.state.seqFontSize) this.setShared({ seqFontSize: size });
  }

  /** Fixes the row width in bases, or passes null to go back to fitting the window. */
  setSeqBasesPerRow(bases: number | null): void {
    const value = bases === null ? null : Math.min(1000, Math.max(10, Math.round(bases)));
    if (value !== this.state.seqBasesPerRow) this.setShared({ seqBasesPerRow: value });
  }

  setNumberComplement(show: boolean): void {
    if (show !== this.state.numberComplement) this.setShared({ numberComplement: show });
  }

  setResidueNumbering(numbering: ResidueNumbering): void {
    if (numbering !== this.state.residueNumbering) this.setShared({ residueNumbering: numbering });
  }

  setShowGc(show: boolean): void {
    if (show !== this.state.showGc) this.setShared({ showGc: show });
  }

  /** Fixes the GC window in bases, or null for the automatic one. */
  setGcWindow(window: number | null): void {
    const value = window === null ? null : Math.min(100_000, Math.max(2, Math.round(window)));
    if (value !== this.state.gcWindow) this.setShared({ gcWindow: value });
  }

  setColorBases(color: boolean): void {
    if (color !== this.state.colorBases) this.setShared({ colorBases: color });
  }

  setTraceSize(size: TraceSize): void {
    if (size !== this.state.traceSize) this.setShared({ traceSize: size });
  }

  /** The base colours the user picked, or null for the theme's. */
  setBaseColors(colors: CustomBaseColors | null): void {
    const current = this.state.baseColors;
    const same =
      colors === null
        ? current === null
        : current !== null &&
          colors.a === current.a &&
          colors.c === current.c &&
          colors.g === current.g &&
          colors.t === current.t;
    if (!same) this.setShared({ baseColors: colors === null ? null : { ...colors } });
  }

  setEditsBaseline(baseline: EditsBaseline): void {
    if (baseline === this.state.editsBaseline) return;
    this.setShared({ editsBaseline: baseline });
  }

  /** Makes the present document the point the edit marks are measured from. */
  markEditsFromHere(): void {
    const target = this.documentState();
    if (target === null) return;
    analytics.track('edits', 'baseline', 'marked');
    // The marked state is a landmark too; the next edit starts a fresh step.
    this.setActive({ markedDoc: target.history.present, history: target.history.seal() });
    this.setShared({ editsBaseline: 'marked' });
  }

  editsBaselineDocument(): SeqDocument | null {
    return editsBaselineDocument(this.state);
  }

  // ---------------------------------------------------------------- shelf

  /** Earlier shelves, newest last, each with the change that left it; see `shelfUndo`. */
  private shelfPast: { readonly shelf: readonly AssemblyPart[]; readonly label: string }[] = [];
  private shelfFuture: { readonly shelf: readonly AssemblyPart[]; readonly label: string }[] = [];

  /** Replaces the shelf as one step of its history, which `label` describes ("Remove pUC19"). */
  private changeShelf(shelf: readonly AssemblyPart[], label: string): void {
    this.shelfPast = [...this.shelfPast, { shelf: this.state.shelf, label }].slice(
      -SHELF_UNDO_LIMIT,
    );
    this.shelfFuture = [];
    this.setShared({ shelf, shelfUndo: label, shelfRedo: null });
  }

  /** Takes the shelf back one change. */
  undoShelf(): void {
    const step = this.shelfPast.at(-1);
    if (step === undefined) return;
    analytics.track('cloning', 'shelf-undo');
    this.shelfPast = this.shelfPast.slice(0, -1);
    this.shelfFuture = [...this.shelfFuture, { shelf: this.state.shelf, label: step.label }];
    this.setShared({
      shelf: step.shelf,
      shelfUndo: this.shelfPast.at(-1)?.label ?? null,
      shelfRedo: step.label,
    });
  }

  /** Makes the shelf change undone last again. */
  redoShelf(): void {
    const step = this.shelfFuture.at(-1);
    if (step === undefined) return;
    analytics.track('cloning', 'shelf-redo');
    this.shelfFuture = this.shelfFuture.slice(0, -1);
    this.shelfPast = [...this.shelfPast, { shelf: this.state.shelf, label: step.label }];
    this.setShared({
      shelf: step.shelf,
      shelfUndo: step.label,
      shelfRedo: this.shelfFuture.at(-1)?.label ?? null,
    });
  }

  /**
   * Puts back the shelf the last session left behind. It gives way to
   * whatever is already there: if the user has started collecting fragments
   * while storage was being read, those are the ones they mean. It is where
   * the shelf's history starts, not a step of it.
   */
  restoreShelf(parts: readonly AssemblyPart[]): void {
    if (parts.length === 0 || this.state.shelf.length > 0) return;
    this.shelfPast = [];
    this.shelfFuture = [];
    this.setShared({ shelf: parts, shelfUndo: null, shelfRedo: null });
  }

  /** Appends a fragment to the shelf and returns its part id. */
  addToShelf(fragment: DigestFragment): string {
    const id = newId();
    this.changeShelf(
      [...this.state.shelf, { id, fragment, flipped: false }],
      `Add ${defaultFragmentName(fragment)}`,
    );
    return id;
  }

  removeFromShelf(id: string): void {
    const part = this.state.shelf.find((p) => p.id === id);
    if (part === undefined) return;
    this.changeShelf(
      this.state.shelf.filter((p) => p !== part),
      `Remove ${defaultFragmentName(part.fragment)}`,
    );
  }

  /** Turns a part around (reverse complement); the caller supplies the flipped fragment. */
  flipShelfPart(id: string, flipped: DigestFragment): void {
    const part = this.state.shelf.find((p) => p.id === id);
    if (part === undefined) return;
    this.changeShelf(
      this.state.shelf.map((p) =>
        p === part ? { ...p, fragment: flipped, flipped: !p.flipped } : p,
      ),
      `Flip ${defaultFragmentName(part.fragment)}`,
    );
  }

  /** Treats a part with phosphatase, or takes the treatment back (#10). */
  setShelfPartDephosphorylated(id: string, dephosphorylated: boolean): void {
    const part = this.state.shelf.find((p) => p.id === id);
    if (part === undefined || (part.fragment.dephosphorylated === true) === dephosphorylated) {
      return;
    }
    this.changeShelf(
      this.state.shelf.map((p) =>
        // The treatment is a step of the part's lineage too (#67).
        p === part ? { ...p, fragment: withPhosphates(p.fragment, dephosphorylated) } : p,
      ),
      `${dephosphorylated ? 'Dephosphorylate' : 'Phosphorylate'} ${defaultFragmentName(part.fragment)}`,
    );
  }

  /** Moves a part up (-1) or down (+1) on the shelf, which is Ligation's order of joining. */
  moveShelfPart(id: string, delta: -1 | 1): void {
    const parts = [...this.state.shelf];
    const i = parts.findIndex((p) => p.id === id);
    const j = i + delta;
    const a = parts[i];
    const b = parts[j];
    if (i < 0 || a === undefined || b === undefined) return;
    parts[i] = b;
    parts[j] = a;
    this.changeShelf(parts, `Move ${defaultFragmentName(a.fragment)}`);
  }

  clearShelf(): void {
    if (this.state.shelf.length > 0) this.changeShelf([], 'Clear the shelf');
  }
}

/**
 * The baseline the document in front is actually measured from. The choice
 * is shared by every tab but a comparison belongs to one document, so on a
 * document that has not been compared with anything "compared" means
 * "since opened", and the Edits menu says so rather than naming nothing.
 */
export function effectiveEditsBaseline(state: EditorState): EditsBaseline {
  return state.editsBaseline === 'compared' && state.compared === null
    ? 'opened'
    : state.editsBaseline;
}

/**
 * The version the edit marks compare against, or null when they are off or
 * there is nothing to compare with — a document that has never been written
 * out and came from nowhere has no file to be measured against, and "Mark
 * from here" falls back to the state the document was opened in until it is
 * used, as "compared" does on a document not compared with anything.
 */
export function editsBaselineDocument(state: EditorState): SeqDocument | null {
  if (state.history === null) return null;
  switch (effectiveEditsBaseline(state)) {
    case 'compared':
      return state.compared?.doc ?? state.openedDoc;
    case 'off':
      return null;
    case 'saved':
      // A working copy that has not been downloaded yet is measured against
      // the file it came from: that is the last version of it on a disk.
      return state.savedDoc ?? state.origin?.doc ?? null;
    case 'marked':
      return state.markedDoc ?? state.openedDoc;
    case 'opened':
      return state.openedDoc;
  }
}

export const editorStore = new EditorStore();
