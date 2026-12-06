import { useEffect, useMemo, useRef, useState } from 'react';

import { PLDDT_BANDS } from '@/structure/plddt';
import { normaliseAccession } from '@/structure/accession';
import {
  type AlphaFoldModel,
  StructureError,
  fetchModelFile,
  fetchPrediction,
} from '@/structure/alphafold';
import { describeResidues } from '@/structure/describe';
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
  const [typed, setTyped] = useState(target?.accession ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loaded, setLoaded] = useState<{
    readonly model: AlphaFoldModel;
    readonly match: ModelMatch;
    readonly pdb: string;
  } | null>(null);
  const holder = useRef<HTMLDivElement>(null);
  const viewer = useRef<StructureViewer | null>(null);
  const abort = useRef<AbortController | null>(null);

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
            <label className="panel__field ncbi-open__field">
              <span>UniProt accession</span>
              <input
                className="panel__search"
                type="text"
                value={typed}
                placeholder="P69905"
                spellCheck={false}
                autoComplete="off"
                aria-invalid={typed.trim() !== '' && accession === null}
                onChange={(e) => {
                  setTyped(e.target.value);
                }}
              />
            </label>
            <p id="structure-privacy" className="ncbi-open__hint">
              {target.accession === null
                ? 'This record names no UniProt accession; type one. '
                : 'The accession is from the record’s db_xref. '}
              Only the accession is sent, to the AlphaFold DB (alphafold.ebi.ac.uk), when you press
              Fetch. The sequence never leaves your browser.
            </p>
            {typed.trim() !== '' && accession === null && (
              <p className="ncbi-open__status" role="alert">
                That is not a UniProt accession (for example P69905 or A0A024R4E5).
              </p>
            )}
            <div className="dialog__actions">
              <button
                type="submit"
                className="button button--primary"
                disabled={accession === null || busy}
              >
                {busy ? 'Fetching…' : 'Fetch'}
              </button>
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
        <div role="status" className="ncbi-open__status">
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
