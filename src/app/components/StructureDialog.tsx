import {
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';

import { PLDDT_BANDS, plddtBand } from '@/structure/plddt';
import { normaliseAccession } from '@/structure/accession';
import {
  type AlphaFoldModel,
  StructureError,
  fetchModelFile,
  fetchPrediction,
  isAlphaFoldFileUrl,
} from '@/structure/alphafold';
import { getCachedModel, putCachedModel } from '@/storage';
import {
  type ParsedModel,
  contextLines,
  parseModel,
  residueContext,
  substitutionName,
} from '@/structure/context';
import { type PickedResidue, describePick, describeResidues } from '@/structure/describe';
import {
  SUGGEST_DEBOUNCE_MS,
  type Suggestion,
  identifierQuery,
  lookupAccession,
  rankSuggestions,
  suggestAccessions,
  suggestQuery,
} from '@/structure/lookup';
import {
  type ChangedResidue,
  type ModelMatch,
  changedResidues,
  codonRange,
  deletedResidues,
  matchModelWithIndels,
  proteinResidueOf,
  toModelResidues,
} from '@/structure/residues';
import { describeIndels } from '@/structure/indel';
import { type StructureTarget, structureTarget } from '@/structure/target';
import {
  CHANGED_COLOUR,
  HIGHLIGHT_COLOUR,
  type StructureViewer,
  createStructureViewer,
} from '@/structure/viewer';

import { type FeatureId, type Range, translateCds } from '@/core';
import { analytics } from '../analytics';
import { editorStore } from '../state/editorStore';
import { useEditorState } from '../state/useEditorStore';

/**
 * Protein structure (#363, item 304): the AlphaFold DB model of the selected
 * CDS or of a protein document, from a UniProt accession typed or read from
 * a `db_xref`, drawn by 3Dmol.js with the selected residues marked. Only the
 * accession is sent to EBI, and only when Fetch is pressed. As the panel
 * opens, UniProt is asked for the accession of the CDS's `/protein_id` (the
 * identifier only), else for the list of entries named like the feature.
 *
 * The panel is a dock beside the editor, not a modal (#503): the selection and
 * the sequence stay live behind it, and everything shown is derived from the
 * document as it is now (the marks, the changed residues, how the protein
 * matches the model), so nothing goes stale. On a phone it fills the screen.
 */
export function StructureDialog({ pane = false }: { readonly pane?: boolean }) {
  const { structureDialog } = useEditorState();
  return structureDialog ? <StructurePanel pane={pane} /> : null;
}

/**
 * In the split view the panel takes the map's pane (`pane`), so nothing is
 * covered or squeezed; otherwise it is the dock beside the editor.
 */
function StructurePanel({ pane }: { readonly pane: boolean }) {
  const { history, selection, selectedFeatureId } = useEditorState();
  const doc = history?.present ?? null;
  // The marks follow the document: the selection and the sequence are read
  // as they are now. When the selection leaves every CDS the panel keeps the
  // last protein it had, shown without marks and saying so, never with marks
  // that no longer describe the selection.
  // A click on a residue selects its codon here; that selection names no
  // feature, so the CDS it was made in is kept for as long as the selection is
  // still exactly that codon (overlapping genes must not swap the protein).
  const [pin, setPin] = useState<{
    readonly featureId: FeatureId;
    readonly range: Range;
  } | null>(null);
  const pinned =
    pin !== null &&
    selection !== null &&
    selection.start === pin.range.start &&
    selection.end === pin.range.end
      ? pin.featureId
      : null;
  const live = useMemo<StructureTarget | null>(
    () => (doc === null ? null : structureTarget(doc, selection, selectedFeatureId ?? pinned)),
    [doc, selection, selectedFeatureId, pinned],
  );
  const [lastTarget, setLastTarget] = useState(live);
  if (live !== null && live !== lastTarget) setLastTarget(live);
  const target = live ?? lastTarget;
  const held = live === null && target !== null;
  const [typed, setTyped] = useState(target?.accession ?? target?.searchText ?? '');
  const [organismFirst, setOrganismFirst] = useState(true);
  const [busy, setBusy] = useState(false);
  const [lookupNote, setLookupNote] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loaded, setLoaded] = useState<{
    readonly model: AlphaFoldModel;
    readonly pdb: string;
    /** From this browser's copy of the model, not from the AlphaFold DB (#502). */
    readonly cached: boolean;
  } | null>(null);
  const [showMarks, setShowMarks] = useState(true);
  const [pan, setPan] = useState(false);
  const [spin, setSpin] = useState(false);
  const [picked, setPicked] = useState<PickedResidue | null>(null);
  const [sentOpen, setSentOpen] = useState(false);
  const sentOpenNow = useRef(false);
  const holder = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const closeButton = useRef<HTMLButtonElement>(null);
  const shown = useRef<string | null>(null);
  // The search of the prefilled name as the panel opens does not wait.
  const opening = useRef(true);
  const viewer = useRef<StructureViewer | null>(null);
  const abort = useRef<AbortController | null>(null);
  const resolveAbort = useRef<AbortController | null>(null);
  const suggestAbort = useRef<AbortController | null>(null);
  const [suggestions, setSuggestions] = useState<{
    readonly query: string;
    readonly items: readonly Suggestion[];
  } | null>(null);
  const [listOpen, setListOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const [searching, setSearching] = useState(false);
  const [suggestError, setSuggestError] = useState<string | null>(null);

  const close = (): void => {
    editorStore.dismissStructure();
  };

  const setSent = (open: boolean): void => {
    sentOpenNow.current = open;
    setSentOpen(open);
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape') return;
      // The panel stays beside a live editor: an Escape pressed there is the
      // editor's, not ours.
      const at = e.target;
      if (
        at instanceof Node &&
        at !== document.body &&
        at !== document.documentElement &&
        at !== document &&
        !panel.current?.contains(at)
      )
        return;
      // The note of what is sent closes first, the panel on the next press.
      if (sentOpenNow.current) setSent(false);
      else editorStore.dismissStructure();
    };
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('keydown', onKey);
    };
  }, []);

  // The box takes the focus, so the arrow keys and Enter work on the list
  // that opens by itself; closing gives the focus back to what opened us.
  useEffect(() => {
    const opener = document.activeElement;
    (input.current ?? closeButton.current)?.focus();
    return () => {
      if (opener instanceof HTMLElement && opener.isConnected) opener.focus();
    };
  }, []);

  useEffect(
    () => () => {
      abort.current?.abort();
      resolveAbort.current?.abort();
      suggestAbort.current?.abort();
      viewer.current?.dispose();
      viewer.current = null;
    },
    [],
  );

  // The viewer is made (and its chunk fetched) when a model is loaded, not
  // before; its box is laid out from the start, so 3Dmol sizes itself to it.
  const model = loaded?.model ?? null;
  const match = useMemo<ModelMatch | null>(
    () => (model === null || target === null ? null : matchModelWithIndels(target.protein, model)),
    [model, target],
  );
  const changed = useMemo<readonly ChangedResidue[]>(
    () =>
      model === null || target === null || match === null || held
        ? []
        : changedResidues(target.protein, match, model),
    [model, target, match, held],
  );
  const marked = useMemo(
    () =>
      match === null || target === null || held ? [] : toModelResidues(match, target.residues),
    [match, target, held],
  );
  // What differs from the model, as the view numbers it: the substituted
  // residues and, for an in-frame deletion, the model residues now missing.
  const changedModel = useMemo(
    () =>
      match === null
        ? []
        : [
            ...toModelResidues(
              match,
              changed.map((c) => c.number),
            ),
            ...(held ? [] : deletedResidues(match)),
          ].sort((a, b) => a - b),
    [match, changed, held],
  );
  const offset = match?.kind === 'match' ? match.offset : null;
  // The residue clicked in the view is selected in the sequence view, to find
  // where to mutate it. Only when the model's residues are this protein's.
  const pickRef = useRef<(residue: PickedResidue) => void>(() => undefined);
  const selectPicked = (residue: PickedResidue): void => {
    if (doc === null || target === null || offset === null || held) return;
    const own = match === null ? null : proteinResidueOf(match, residue.number);
    if (own === null) return;
    let range: Range | null = null;
    if (target.kind === 'protein') {
      range = own >= 1 && own <= target.protein.length ? { start: own - 1, end: own } : null;
    } else if (target.featureId !== null) {
      const feature = doc.getFeature(target.featureId);
      range =
        feature === undefined ? null : codonRange(translateCds(doc, feature), own, doc.length);
    }
    if (range === null) return;
    if (target.featureId !== null) setPin({ featureId: target.featureId, range });
    editorStore.setSelection(range);
    editorStore.revealPosition(range.start);
  };
  useEffect(() => {
    pickRef.current = selectPicked;
  });
  const parsed = useMemo(() => (loaded === null ? null : parseModel(loaded.pdb)), [loaded]);
  // The residue the context block is about: the one clicked, else the first
  // the edit changed, else a single selected residue.
  const subject =
    picked?.number ?? changedModel[0] ?? (marked.length === 1 ? marked[0] : undefined);
  const subjectChange =
    subject === undefined || offset === null
      ? null
      : (changed.find((c) => match !== null && toModelResidues(match, [c.number])[0] === subject) ??
        null);
  const context = useMemo(
    () =>
      parsed === null || subject === undefined ? null : contextFor(parsed, subject, subjectChange),
    [parsed, subject, subjectChange],
  );
  useEffect(() => {
    if (loaded === null || holder.current === null) return;
    const run = { live: true };
    const container = holder.current;
    void (async () => {
      try {
        viewer.current ??= await createStructureViewer(container, (residue) => {
          setPicked(residue);
          pickRef.current(residue);
        });
        if (!run.live) return;
        // Showing a model frames it; hiding or showing the marks must not.
        if (shown.current !== loaded.pdb) {
          viewer.current.show(loaded.pdb);
          shown.current = loaded.pdb;
        }
        viewer.current.highlight(showMarks ? marked : [], showMarks ? changedModel : []);
      } catch {
        if (run.live) setError('The 3D viewer could not start (is WebGL available?).');
      }
    })();
    return () => {
      run.live = false;
    };
  }, [loaded, marked, changedModel, showMarks]);

  // The CDS's /protein_id, when the record names no accession: resolved as
  // the panel opens (the identifier only; a gene name and organism are never
  // sent), the name search waiting for the answer. The box is filled, Fetch
  // stays a press.
  const resolveId =
    target !== null &&
    target.accession === null &&
    target.hints.proteinId !== null &&
    identifierQuery(target.hints.proteinId) !== null
      ? target.hints.proteinId
      : null;
  const [resolving, setResolving] = useState(resolveId !== null);
  // The protein the lookup checks against is the one selected now (the panel
  // is live, #503), so a different CDS starts afresh: its own hint in the box,
  // no note about the last one, and its own protein_id lookup.
  const protein = target?.protein ?? null;
  const [forProtein, setForProtein] = useState(protein);
  if (protein !== forProtein) {
    setForProtein(protein);
    if (target !== null) {
      setTyped(target.accession ?? target.searchText ?? '');
      setLookupNote(null);
      setError(null);
      setSuggestions(null);
      setListOpen(false);
      setResolving(resolveId !== null);
    }
  }
  useEffect(() => {
    const now = target;
    if (resolveId === null || now === null) return;
    const controller = new AbortController();
    resolveAbort.current = controller;
    void (async () => {
      try {
        const outcome = await lookupAccession(
          now.protein,
          { proteinId: resolveId, gene: null, organism: null },
          { signal: controller.signal },
        );
        if (controller.signal.aborted) return;
        analytics.track('structure', 'lookup', outcome.kind === 'found' ? 'found' : 'none');
        if (outcome.kind === 'found') {
          setTyped(outcome.accession);
          setLookupNote(
            `Found ${outcome.accession} (${outcome.reviewed ? 'reviewed' : 'unreviewed'}) from the protein_id; its sequence matches this protein. Press Fetch to show it.`,
          );
        } else {
          setLookupNote(
            `${outcome.reason.replace(/ Type the accession.*$/, '')} Entries are listed by name instead.`,
          );
        }
      } catch (e) {
        if (e instanceof DOMException && e.name === 'AbortError') return;
        analytics.track('structure', 'lookup', 'failed');
        setLookupNote(
          `${e instanceof StructureError ? e.message : 'UniProt could not be searched.'} Entries are listed by name instead.`,
        );
      } finally {
        if (resolveAbort.current === controller) {
          resolveAbort.current = null;
          setResolving(false);
        }
      }
    })();
    return () => {
      controller.abort();
    };
    // Keyed by the protein: a new selection of the same one must not restart it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [resolveId, protein]);

  const accession = normaliseAccession(typed);

  const fetchModel = async (refresh = false): Promise<void> => {
    if (target === null || accession === null || busy) return;
    abort.current?.abort();
    const controller = new AbortController();
    abort.current = controller;
    setBusy(true);
    setError(null);
    try {
      // A model seen before opens from this browser's copy, with no request
      // (#502); Refresh asks the AlphaFold DB again and keeps the answer.
      const copy = refresh ? null : await getCachedModel(accession);
      if (copy !== null && isAlphaFoldFileUrl(copy.model.pdbUrl)) {
        if (controller.signal.aborted) return;
        setLoaded({
          model: copy.model,
          pdb: copy.pdb,
          cached: true,
        });
        setShowMarks(true);
        setPicked(null);
        setLookupNote(null);
        analytics.track('structure', 'cached');
        return;
      }
      const found = await fetchPrediction(accession, { signal: controller.signal });
      const pdb = await fetchModelFile(found, { signal: controller.signal });
      if (controller.signal.aborted) return;
      setLoaded({ model: found, pdb, cached: false });
      void putCachedModel(found, pdb);
      setShowMarks(true);
      setPicked(null);
      setLookupNote(null);
      analytics.track('structure', 'fetch');
    } catch (e) {
      if (e instanceof DOMException && e.name === 'AbortError') return;
      const kind = e instanceof StructureError ? e.kind : 'network';
      analytics.track('structure', 'fetch-failed', kind);
      setError(e instanceof StructureError ? e.message : 'The model could not be shown.');
    } finally {
      if (abort.current === controller) setBusy(false);
    }
  };

  // The name in the box, from three characters, goes to UniProt for the list
  // (the words, nothing else): at once for the name the panel opens with
  // (user decision 2026-12-05, item 304), after a pause as the user types. An
  // accession (typed, or from a db_xref), a shorter text and an unchanged
  // query send nothing; a newer keystroke aborts the search under way.
  const suggestKey = suggestQuery(typed);
  const proteinLength = target?.protein.length ?? 0;
  const recordOrganism = target?.hints.organism ?? null;
  const organism = organismFirst ? recordOrganism : null;
  useEffect(() => {
    if (resolving) return;
    if (suggestKey === null) {
      suggestAbort.current?.abort();
      return;
    }
    if (suggestions?.query === suggestKey) return;
    const timer = setTimeout(
      () => {
        opening.current = false;
        suggestAbort.current?.abort();
        const mine = new AbortController();
        suggestAbort.current = mine;
        setSearching(true);
        setSuggestError(null);
        suggestAccessions(typed, {
          signal: mine.signal,
          ...(proteinLength > 0 ? { length: proteinLength } : {}),
          alsoText: typed === target?.searchText ? (target.product ?? null) : null,
        })
          .then((found) => {
            if (suggestAbort.current !== mine) return;
            analytics.track('structure', 'suggest', found.length > 0 ? 'found' : 'none');
            setSuggestions({ query: suggestKey, items: found });
            setActive(found.length > 0 ? 0 : -1);
            // Under the box only while the box has the focus.
            setListOpen(document.activeElement === input.current);
          })
          .catch((e: unknown) => {
            if (e instanceof DOMException && e.name === 'AbortError') return;
            if (suggestAbort.current !== mine) return;
            analytics.track('structure', 'suggest', 'failed');
            setSuggestError(
              e instanceof StructureError ? e.message : 'UniProt could not be searched.',
            );
          })
          .finally(() => {
            if (suggestAbort.current === mine) {
              suggestAbort.current = null;
              setSearching(false);
            }
          });
      },
      opening.current ? 0 : SUGGEST_DEBOUNCE_MS,
    );
    return () => {
      clearTimeout(timer);
    };
  }, [resolving, suggestKey, typed, suggestions?.query, proteinLength, target]);

  const items = useMemo(
    () =>
      rankSuggestions(
        suggestions?.items ?? [],
        organism,
        proteinLength > 0 ? proteinLength : null,
        { text: typed, product: typed === target?.searchText ? (target.product ?? null) : null },
      ),
    [suggestions, organism, proteinLength, typed, target],
  );
  const listed = listOpen && suggestions !== null && suggestions.query === suggestKey;
  const pick = (hit: Suggestion): void => {
    setTyped(hit.accession);
    setListOpen(false);
    setLookupNote(null);
  };
  const onKey = (e: ReactKeyboardEvent<HTMLInputElement>): void => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      if (items.length === 0) return;
      e.preventDefault();
      if (!listed) {
        setListOpen(true);
        return;
      }
      const step = e.key === 'ArrowDown' ? 1 : -1;
      setActive((a) => (a + step + items.length) % items.length);
    } else if (e.key === 'Enter' && listed) {
      const hit = items[active];
      if (hit !== undefined) {
        e.preventDefault();
        pick(hit);
      }
    } else if (e.key === 'Escape' && listed) {
      e.preventDefault();
      e.stopPropagation();
      setListOpen(false);
    }
  };

  const invalid = typed.trim() !== '' && accession === null && suggestKey === null;

  const Frame = pane ? PaneFrame : DockFrame;

  return (
    <Frame>
      <div
        ref={panel}
        className={`dialog structure${pane ? ' structure--pane' : ''}`}
        role="dialog"
        aria-modal="false"
        aria-labelledby="structure-title"
        aria-describedby={target === null ? undefined : 'structure-privacy'}
      >
        <div className="structure__head">
          <h2 id="structure-title" className="dialog__title structure__title">
            Protein structure
          </h2>
          {target !== null && (
            <p className="structure__target">
              {target.label}: {String(target.protein.length)} residues
              {held
                ? '; the selection is outside this protein, so nothing is marked'
                : target.residues.length > 0 &&
                  `, residues ${describeResidues(target.residues)} selected`}
            </p>
          )}
          <div className="structure__head-actions">
            {target !== null && (
              <button
                type="button"
                className="button button--quiet button--small"
                aria-expanded={sentOpen}
                aria-controls="structure-privacy"
                onClick={() => {
                  setSent(!sentOpen);
                }}
              >
                What is sent
              </button>
            )}
            <button
              ref={closeButton}
              type="button"
              className="button button--small"
              onClick={close}
            >
              Close
            </button>
          </div>
        </div>
        {target === null ? (
          <p className="dialog__body">
            Select a CDS, or open a protein, to see its predicted structure.
          </p>
        ) : (
          <>
            <form
              className="structure__form"
              onSubmit={(e) => {
                e.preventDefault();
                void fetchModel();
              }}
            >
              <div className="structure__combo ncbi-open__combo">
                <label className="structure__field">
                  <span>UniProt accession</span>
                  <input
                    ref={input}
                    className="panel__search"
                    type="text"
                    value={typed}
                    placeholder="P69905, or a gene or protein name"
                    spellCheck={false}
                    autoComplete="off"
                    role="combobox"
                    aria-expanded={listed}
                    aria-controls="structure-suggest-list"
                    aria-autocomplete="list"
                    aria-activedescendant={
                      listed && active >= 0 ? `structure-suggest-${String(active)}` : undefined
                    }
                    aria-invalid={invalid}
                    onChange={(e) => {
                      opening.current = false;
                      // Typing is an answer of its own: the lookup stops.
                      resolveAbort.current?.abort();
                      resolveAbort.current = null;
                      setResolving(false);
                      setTyped(e.target.value);
                      setListOpen(false);
                      setError(null);
                      setLookupNote(null);
                    }}
                    onKeyDown={onKey}
                    onFocus={() => {
                      if (suggestions !== null && suggestions.query === suggestKey)
                        setListOpen(true);
                    }}
                    onBlur={() => {
                      setListOpen(false);
                    }}
                  />
                </label>
                {listed && (
                  <ul
                    id="structure-suggest-list"
                    className="ncbi-open__list"
                    role="listbox"
                    aria-label="Matching UniProt entries"
                  >
                    {items.map((hit, i) => (
                      <li
                        key={hit.accession}
                        id={`structure-suggest-${String(i)}`}
                        role="option"
                        aria-selected={i === active}
                        className={`ncbi-open__option${i === active ? ' ncbi-open__option--active' : ''}`}
                        onMouseDown={(e) => {
                          e.preventDefault();
                        }}
                        onClick={() => {
                          pick(hit);
                        }}
                        onMouseEnter={() => {
                          setActive(i);
                        }}
                      >
                        <span className="ncbi-open__option-name">
                          <strong>{hit.accession}</strong>
                          {hit.proteinName !== '' && ` — ${hit.proteinName}`}
                        </span>
                        <span className="ncbi-open__option-meta">
                          {hit.gene !== '' && `${hit.gene}, `}
                          {hit.organism} · {String(hit.length)} residues ·{' '}
                          {hit.reviewed ? 'reviewed' : 'unreviewed'}
                          {target.protein.length === hit.length && ' · same length as this CDS'}
                        </span>
                      </li>
                    ))}
                    {items.length === 0 && (
                      <li className="ncbi-open__option ncbi-open__option-meta" aria-disabled="true">
                        No matching entry.
                      </li>
                    )}
                  </ul>
                )}
              </div>
              <button
                type="submit"
                className="button button--primary"
                disabled={accession === null || busy}
              >
                {busy ? 'Fetching…' : 'Fetch'}
              </button>
              {recordOrganism !== null && (
                <label className="toggle structure__organism">
                  <input
                    type="checkbox"
                    checked={organismFirst}
                    onChange={(e) => {
                      setOrganismFirst(e.target.checked);
                    }}
                  />
                  <span>
                    List {recordOrganism} first <small>(ranked in this browser; not sent)</small>
                  </span>
                </label>
              )}
            </form>
            {/* One message at a time, in a strip whose space is reserved. */}
            <div className="structure__status" role="status">
              {invalid ? (
                <p role="alert">
                  That is not a UniProt accession (for example P69905 or A0A024R4E5); type three
                  characters of a name to search.
                </p>
              ) : error !== null ? (
                <p>{error}</p>
              ) : resolving ? (
                <p>Looking up the protein_id at UniProt…</p>
              ) : lookupNote !== null ? (
                <p>{lookupNote}</p>
              ) : searching ? (
                <p>Searching UniProt…</p>
              ) : suggestError !== null ? (
                <p>{suggestError}</p>
              ) : model !== null && match !== null ? (
                <p role={match.kind === 'mismatch' ? 'alert' : undefined}>
                  <strong>{model.entryId}</strong>
                  {model.description !== null && `: ${model.description}`}
                  {model.organism !== null && ` (${model.organism})`}.{' '}
                  {matchNote(match, target, changed, offset ?? 0, held)}
                  {loaded?.cached === true && (
                    <>
                      {' '}
                      From this browser’s copy, so nothing was sent.{' '}
                      <button
                        type="button"
                        className="button button--quiet button--small"
                        disabled={busy}
                        onClick={() => {
                          void fetchModel(true);
                        }}
                      >
                        Refresh
                      </button>
                    </>
                  )}
                </p>
              ) : (
                <p>
                  {target.accession === null
                    ? 'This record names no UniProt accession: type one, or a gene or protein name to pick from the list, then press Fetch.'
                    : 'The accession is from the record’s db_xref. Press Fetch to show its model.'}
                </p>
              )}
            </div>
            <div className="structure__stage">
              <div
                ref={holder}
                className="structure__canvas"
                role={model === null ? undefined : 'img'}
                aria-label={
                  model === null
                    ? undefined
                    : `3D model ${model.entryId}, coloured by confidence. Drag to turn it, Ctrl-drag to pan, scroll to zoom, click a residue to centre on it.`
                }
              />
              {model === null ? (
                <p className="structure__empty">
                  {busy
                    ? 'Fetching the model…'
                    : 'The model is drawn here once you press Fetch. Drag to turn it, scroll to zoom.'}
                </p>
              ) : (
                <>
                  <div className="structure__top">
                    <div className="structure__hint">
                      <p>
                        Drag to rotate, Ctrl-drag or middle-drag to pan, scroll to zoom, click a
                        residue to centre on it.
                      </p>
                      {picked !== null && (
                        <p className="structure__picked" role="status">
                          {describePick(
                            picked,
                            match?.kind === 'match' ? match.offset : null,
                            plddtBand(picked.plddt).short,
                            match?.kind === 'match' && match.indel !== undefined
                              ? proteinResidueOf(match, picked.number)
                              : undefined,
                          )}
                        </p>
                      )}
                    </div>
                    <div className="structure__tools">
                      <button
                        type="button"
                        className="button button--small"
                        onClick={() => {
                          viewer.current?.fit();
                        }}
                      >
                        Reset view
                      </button>
                      {marked.length + changedModel.length > 0 && (
                        <button
                          type="button"
                          className="button button--small"
                          onClick={() => {
                            // The selection is what the user marked: frame that, and the
                            // residues an edit changed only when nothing is selected
                            // (framing both centres between two distant sites).
                            viewer.current?.frameResidues(
                              marked.length > 0 ? marked : changedModel,
                            );
                          }}
                        >
                          Centre on marks
                        </button>
                      )}
                      {marked.length + changedModel.length > 0 && (
                        <button
                          type="button"
                          className="button button--small"
                          onClick={() => {
                            setShowMarks(!showMarks);
                          }}
                        >
                          {showMarks ? 'Hide marks' : 'Show marks'}
                        </button>
                      )}
                      <button
                        type="button"
                        className="button button--small button--toggle"
                        aria-pressed={pan}
                        data-tip="While on, dragging moves the model instead of turning it"
                        onClick={() => {
                          viewer.current?.setPan(!pan);
                          setPan(!pan);
                        }}
                      >
                        Pan
                      </button>
                      <button
                        type="button"
                        className="button button--small button--toggle"
                        aria-pressed={spin}
                        data-tip="Turns the model slowly; a click, touch or scroll on the view stops it"
                        onClick={() => {
                          const on = !spin;
                          viewer.current?.setSpin(on, () => {
                            setSpin(false);
                          });
                          setSpin(on);
                        }}
                      >
                        Spin
                      </button>
                    </div>
                  </div>
                  <ul
                    className="structure__legend"
                    aria-label="Colour by pLDDT, the model's confidence"
                  >
                    {PLDDT_BANDS.map((band) => (
                      <li key={band.label}>
                        <span className="structure__swatch" style={{ background: band.colour }} />
                        {band.label}
                      </li>
                    ))}
                    {changedModel.length > 0 && showMarks && (
                      <li>
                        <span
                          className="structure__swatch"
                          style={{ background: CHANGED_COLOUR }}
                        />
                        Differs from the model
                      </li>
                    )}
                    {marked.length > 0 && showMarks && (
                      <li>
                        <span
                          className="structure__swatch"
                          style={{ background: HIGHLIGHT_COLOUR }}
                        />
                        Selected residues
                      </li>
                    )}
                  </ul>
                </>
              )}
            </div>
            {/* A row of its own, its height kept, so a residue's context never moves the view. */}
            <div className="structure__context" aria-label="Context of the residue">
              {context === null ? (
                <p className="structure__context-hint">
                  {model === null
                    ? 'Click a residue in the model to see what surrounds it.'
                    : 'Click a residue to see what surrounds it.'}
                </p>
              ) : (
                <>
                  <p>{context.place}</p>
                  {context.change !== null && <p>{context.change}</p>}
                  <p className="structure__context-caveat">{context.caveat}</p>
                </>
              )}
            </div>
            {/* Over the view, not in the flow: opening it moves nothing. */}
            <div id="structure-privacy" className="structure__sent" hidden={!sentOpen}>
              <p>
                {target.accession === null
                  ? 'This record names no UniProt accession, so the box starts with the feature’s own name (its /gene, else /product, else its name). As the panel opens, that name (with the /product, while the box is unedited) goes to UniProt (rest.uniprot.org) to list matching entries unless the protein_id finds the entry; so do the words you type, from three characters. '
                  : 'The accession is from the record’s db_xref, so opening the panel sent nothing. As you type a name (three characters or more), the words you typed go to UniProt (rest.uniprot.org) to list matching entries. '}
                Only the accession is sent to the AlphaFold DB (alphafold.ebi.ac.uk), when you press
                Fetch. The sequence never leaves your browser, and the organism only ranks the list
                here. A model fetched before is kept in this browser and opens with nothing sent
                (Refresh asks again); clear these copies under Storage and backup.
                {resolveId !== null &&
                  ' The record’s protein_id (the identifier only, never its organism) goes to UniProt as the panel opens, and fills the box only if the sequence there matches.'}
              </p>
            </div>
          </>
        )}
      </div>
    </Frame>
  );
}

function DockFrame({ children }: { readonly children: ReactNode }) {
  return <div className="dialog-backdrop dialog-backdrop--structure">{children}</div>;
}

function PaneFrame({ children }: { readonly children: ReactNode }) {
  return <div className="structure-pane">{children}</div>;
}

/** The context block's lines for a residue, with the change when the edit made one. */
function contextFor(
  parsed: ParsedModel,
  subject: number,
  change: ChangedResidue | null,
): ReturnType<typeof contextLines> | null {
  const ctx = residueContext(parsed, subject);
  return ctx === null ? null : contextLines(ctx, change);
}

/** How many changed residues the status strip names before it says "and N more". */
const NAMED = 6;

/** What the comparison of the protein with the model's sequence found. */
function matchNote(
  match: ModelMatch,
  target: StructureTarget,
  changed: readonly ChangedResidue[],
  offset: number,
  held: boolean,
): string {
  if (match.kind === 'mismatch') return match.reason;
  const names = changed
    .slice(0, NAMED)
    .map(
      (c) =>
        substitutionName(c.from, c.to, c.number) +
        (offset === 0 ? '' : ` (model residue ${String(toModelResidues(match, [c.number])[0])})`),
    );
  const more = changed.length - names.length;
  const same =
    match.substitutions.length === 0 && match.indel === undefined
      ? 'The protein is the model’s sequence.'
      : changed.length === 0 && match.indel !== undefined
        ? 'The protein is not the length of the model, so its residues are matched where they can be.'
        : held
          ? `The protein differs from the model at ${String(changed.length)} residue${changed.length > 1 ? 's' : ''}.`
          : `Differs from the model (green): ${names.join(', ')}${more > 0 ? ` and ${String(more)} more` : ''}.`;
  const indels = match.indel === undefined ? [] : describeIndels(match.indel, offset);
  const placed =
    match.indel === undefined
      ? target.residues
      : target.residues.filter((r) => hasPosition(match, r));
  const lost = held ? 0 : target.residues.length - placed.length;
  const notes = [
    ...(held ? [] : indels),
    ...(lost > 0
      ? [
          `${String(lost)} selected residue${lost > 1 ? 's have' : ' has'} no position in the model, so ${lost > 1 ? 'are' : 'is'} not marked.`,
        ]
      : []),
  ].join(' ');
  const tail = notes === '' ? '' : ` ${notes}`;
  if (held) return `${same} The selection is outside this protein, so nothing is marked.`;
  if (target.residues.length === 0)
    return `${same}${tail} Select residues in the editor to mark them.`;
  return placed.length > 0
    ? `${same}${tail} Residues ${describeResidues(placed)} are marked in magenta.`
    : `${same}${tail}`;
}

function hasPosition(match: ModelMatch, residue: number): boolean {
  return toModelResidues(match, [residue]).length > 0;
}
