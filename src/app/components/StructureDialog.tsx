import {
  type KeyboardEvent as ReactKeyboardEvent,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';

import { PLDDT_BANDS } from '@/structure/plddt';
import { normaliseAccession } from '@/structure/accession';
import {
  type AlphaFoldModel,
  StructureError,
  fetchModelFile,
  fetchPrediction,
} from '@/structure/alphafold';
import { describeResidues } from '@/structure/describe';
import {
  SUGGEST_DEBOUNCE_MS,
  type Suggestion,
  lookupAccession,
  rankSuggestions,
  suggestAccessions,
  suggestQuery,
} from '@/structure/lookup';
import { type ModelMatch, matchModel, toModelResidues } from '@/structure/residues';
import { type StructureTarget, structureTarget } from '@/structure/target';
import { type StructureViewer, createStructureViewer } from '@/structure/viewer';

import { analytics } from '../analytics';
import { editorStore } from '../state/editorStore';
import { useEditorState } from '../state/useEditorStore';

/**
 * Protein structure (#363, item 304): the AlphaFold DB model of the selected
 * CDS or of a protein document, from a UniProt accession typed or read from
 * a `db_xref`, drawn by 3Dmol.js with the selected residues marked. Only the
 * accession is sent, to EBI, and only when Fetch is pressed.
 */
export function StructureDialog() {
  const { structureDialog } = useEditorState();
  return structureDialog ? <StructurePanel /> : null;
}

function StructurePanel() {
  const { history, selection, selectedFeatureId } = useEditorState();
  const doc = history?.present ?? null;
  // The panel is modal, so what was selected when it opened stays selected.
  const target = useMemo<StructureTarget | null>(
    () => (doc === null ? null : structureTarget(doc, selection, selectedFeatureId)),
    [doc, selection, selectedFeatureId],
  );
  const [typed, setTyped] = useState(target?.accession ?? target?.searchText ?? '');
  // The first name search waits for the user: a prefilled name is only text
  // in the box until they focus or edit it.
  const [armed, setArmed] = useState(false);
  const [organismFirst, setOrganismFirst] = useState(true);
  const [busy, setBusy] = useState(false);
  const [looking, setLooking] = useState(false);
  const [lookupNote, setLookupNote] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loaded, setLoaded] = useState<{
    readonly model: AlphaFoldModel;
    readonly match: ModelMatch;
    readonly pdb: string;
  } | null>(null);
  const holder = useRef<HTMLDivElement>(null);
  const viewer = useRef<StructureViewer | null>(null);
  const abort = useRef<AbortController | null>(null);
  const lookAbort = useRef<AbortController | null>(null);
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

  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') editorStore.dismissStructure();
    };
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('keydown', onKey);
    };
  }, []);

  useEffect(
    () => () => {
      abort.current?.abort();
      lookAbort.current?.abort();
      suggestAbort.current?.abort();
      viewer.current?.dispose();
      viewer.current = null;
    },
    [],
  );

  // The canvas is on screen once a model is loaded, so the viewer is made
  // (and its chunk fetched) then, not before: 3Dmol sizes itself to the box.
  const marked = useMemo(
    () =>
      loaded === null || target === null ? [] : toModelResidues(loaded.match, target.residues),
    [loaded, target],
  );
  useEffect(() => {
    if (loaded === null || holder.current === null) return;
    const run = { live: true };
    const container = holder.current;
    void (async () => {
      try {
        viewer.current ??= await createStructureViewer(container);
        if (!run.live) return;
        viewer.current.show(loaded.pdb);
        viewer.current.highlight(marked);
      } catch {
        if (run.live) setError('The 3D viewer could not start (is WebGL available?).');
      }
    })();
    return () => {
      run.live = false;
    };
  }, [loaded, marked]);

  const model = loaded?.model ?? null;
  const match = loaded?.match ?? null;
  const accession = normaliseAccession(typed);

  const fetchModel = async (): Promise<void> => {
    if (target === null || accession === null || busy) return;
    abort.current?.abort();
    const controller = new AbortController();
    abort.current = controller;
    setBusy(true);
    setError(null);
    try {
      const found = await fetchPrediction(accession, { signal: controller.signal });
      const pdb = await fetchModelFile(found, { signal: controller.signal });
      const matched = matchModel(target.protein, found);
      if (controller.signal.aborted) return;
      setLoaded({ model: found, match: matched, pdb });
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

  // As the user types a gene or protein name: after a pause, and from three
  // characters, the typed words (nothing else) go to UniProt for the list. A
  // typed accession, a shorter text and an unchanged query send nothing; a
  // newer keystroke aborts the search under way. Opening the panel sends
  // nothing, as `typed` is only a prefill then.
  const suggestKey = suggestQuery(typed);
  const proteinLength = target?.protein.length ?? 0;
  const recordOrganism = target?.hints.organism ?? null;
  const organism = organismFirst ? recordOrganism : null;
  useEffect(() => {
    if (suggestKey === null) {
      suggestAbort.current?.abort();
      return;
    }
    if (!armed || suggestions?.query === suggestKey) return;
    const timer = setTimeout(() => {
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
          setListOpen(true);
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
    }, SUGGEST_DEBOUNCE_MS);
    return () => {
      clearTimeout(timer);
    };
  }, [armed, suggestKey, typed, suggestions?.query, proteinLength, target]);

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

  const canLookUp =
    target !== null &&
    (target.hints.proteinId !== null ||
      (target.hints.gene !== null && target.hints.organism !== null));

  // Only on the button: opening the panel sends nothing. Fills the box,
  // never presses Fetch.
  const lookUp = async (): Promise<void> => {
    if (target === null || looking) return;
    lookAbort.current?.abort();
    const controller = new AbortController();
    lookAbort.current = controller;
    setLooking(true);
    setLookupNote(null);
    setError(null);
    try {
      const outcome = await lookupAccession(target.protein, target.hints, {
        signal: controller.signal,
      });
      if (controller.signal.aborted) return;
      analytics.track('structure', 'lookup', outcome.kind === 'found' ? 'found' : 'none');
      if (outcome.kind === 'found') {
        setTyped(outcome.accession);
        setLookupNote(
          `Found ${outcome.accession} (${outcome.reviewed ? 'reviewed' : 'unreviewed'}); its sequence matches this protein. Press Fetch to show it.`,
        );
      } else {
        setLookupNote(outcome.reason);
      }
    } catch (e) {
      if (e instanceof DOMException && e.name === 'AbortError') return;
      analytics.track('structure', 'lookup', 'failed');
      setLookupNote(e instanceof StructureError ? e.message : 'UniProt could not be searched.');
    } finally {
      if (lookAbort.current === controller) setLooking(false);
    }
  };

  return (
    <div className="dialog-backdrop">
      <div
        className="dialog dialog--wide structure"
        role="dialog"
        aria-modal="true"
        aria-labelledby="structure-title"
        aria-describedby="structure-privacy"
      >
        <h2 id="structure-title" className="dialog__title">
          Protein structure
        </h2>
        {target === null ? (
          <p className="dialog__body">
            Select a CDS, or open a protein, to see its predicted structure.
          </p>
        ) : (
          <form
            className="structure__form"
            onSubmit={(e) => {
              e.preventDefault();
              void fetchModel();
            }}
          >
            <p className="ncbi-open__status">
              {target.label}: {String(target.protein.length)} residues
              {target.residues.length > 0 &&
                `, residues ${describeResidues(target.residues)} selected`}
            </p>
            <label className="panel__field ncbi-open__field ncbi-open__combo">
              <span>UniProt accession</span>
              <input
                className="panel__search"
                type="text"
                value={typed}
                placeholder="P69905"
                spellCheck={false}
                autoComplete="off"
                role="combobox"
                aria-expanded={listed}
                aria-controls="structure-suggest-list"
                aria-autocomplete="list"
                aria-activedescendant={
                  listed && active >= 0 ? `structure-suggest-${String(active)}` : undefined
                }
                aria-invalid={typed.trim() !== '' && accession === null && suggestKey === null}
                onChange={(e) => {
                  setTyped(e.target.value);
                  setArmed(true);
                  setListOpen(false);
                }}
                onKeyDown={onKey}
                onFocus={() => {
                  setArmed(true);
                  if (suggestions !== null && suggestions.query === suggestKey) setListOpen(true);
                }}
                onBlur={() => {
                  setListOpen(false);
                }}
              />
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
            </label>
            <p id="structure-privacy" className="ncbi-open__hint">
              {target.accession === null
                ? 'This record names no UniProt accession; type one, or a gene or protein name to pick from a list. '
                : 'The accession is from the record’s db_xref. '}
              Only the accession is sent, to the AlphaFold DB (alphafold.ebi.ac.uk), when you press
              Fetch. As you type a name (three characters or more), the words you typed go to
              UniProt (rest.uniprot.org) to list matching entries; the sequence never leaves your
              browser.
              {canLookUp &&
                ' Look up sends UniProt only the record’s protein_id, or its gene name and organism, and fills the box only if the sequence there matches.'}
            </p>
            {recordOrganism !== null && (
              <label className="toggle">
                <input
                  type="checkbox"
                  checked={organismFirst}
                  onChange={(e) => {
                    setOrganismFirst(e.target.checked);
                  }}
                />
                List entries of {recordOrganism} first (decided in this browser; not sent)
              </label>
            )}
            <div className="structure__messages">
              {searching && <p className="ncbi-open__status">Looking up…</p>}
              {suggestError !== null && !searching && (
                <p className="ncbi-open__status">{suggestError}</p>
              )}
              {lookupNote !== null && (
                <p className="ncbi-open__status" role="status">
                  {lookupNote}
                </p>
              )}
              {typed.trim() !== '' && accession === null && suggestKey === null && (
                <p className="ncbi-open__status" role="alert">
                  That is not a UniProt accession (for example P69905 or A0A024R4E5); type three
                  characters of a name to search.
                </p>
              )}
            </div>
            <div className="dialog__actions">
              <button
                type="submit"
                className="button button--primary"
                disabled={accession === null || busy}
              >
                {busy ? 'Fetching…' : 'Fetch'}
              </button>
              {canLookUp && (
                <button
                  type="button"
                  className="button"
                  disabled={looking || busy}
                  onClick={() => {
                    void lookUp();
                  }}
                >
                  {looking ? 'Looking up…' : 'Look up'}
                </button>
              )}
              <button type="button" className="button" onClick={close}>
                Close
              </button>
            </div>
          </form>
        )}
        {target === null && (
          <div className="dialog__actions">
            <button type="button" className="button" onClick={close}>
              Close
            </button>
          </div>
        )}
        <div role="status" className="ncbi-open__status structure__error">
          {error}
        </div>
        {model !== null && match !== null && target !== null && (
          <div className="structure__result">
            <p className="ncbi-open__status">
              {model.entryId}
              {model.description !== null && `: ${model.description}`}
              {model.organism !== null && ` (${model.organism})`}
            </p>
            <MatchNote match={match} target={target} />
          </div>
        )}
        {model !== null && <div ref={holder} className="structure__canvas" />}
        {model !== null && (
          <ul className="structure__legend" aria-label="Colour by pLDDT, the model's confidence">
            {PLDDT_BANDS.map((band) => (
              <li key={band.label}>
                <span className="structure__swatch" style={{ background: band.colour }} />
                {band.label}
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

function MatchNote({
  match,
  target,
}: {
  readonly match: ModelMatch;
  readonly target: StructureTarget;
}) {
  if (match.kind === 'mismatch') {
    return (
      <p className="ncbi-open__status" role="alert">
        {match.reason}
      </p>
    );
  }
  return (
    <>
      <p className="ncbi-open__status">
        {match.substitutions.length === 0
          ? 'The protein is the model’s sequence.'
          : `The protein differs from the model at residue${match.substitutions.length > 1 ? 's' : ''} ${describeResidues(match.substitutions)}.`}
        {target.residues.length > 0
          ? ` Residues ${describeResidues(target.residues)} are marked in magenta.`
          : ' Select residues, then open this panel again, to mark them.'}
      </p>
    </>
  );
}
