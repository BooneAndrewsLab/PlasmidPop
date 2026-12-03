import { useCallback, useEffect, useMemo, useState } from 'react';

import {
  type LineageNode,
  type LineageStep,
  type SeqDocument,
  describeLineage,
  describeLineageStep,
  routeStageChecksums,
  routeStageCount,
} from '@/core';

import { analytics } from '../analytics';
import {
  type HeldVersion,
  type FoundState,
  ancestorChecksums,
  cachedChecksum,
  documentsInTabs,
  findAsMade,
  heldInTabs,
  mergeHeld,
  shortChecksum,
  versionsInTabs,
} from '../madeFrom';
import { editorStore } from '../state/editorStore';
import { useRemembered } from '../state/panelMemory';
import { persistence } from '../state/persistence';
import { useEditorState } from '../state/useEditorStore';
import { HistoryStepDialog } from './HistoryStepDialog';
import { ProtocolDialog } from './ProtocolDialog';

/** The oligos a step used, to show under it: PCR's two by name, a mutagenesis's two. */
function primersOf(step: LineageStep): readonly { name: string; sequence: string }[] {
  if (step.op === 'pcr') return [step.forward, step.reverse];
  if (step.op === 'mutagenesis') {
    return step.primers.map((sequence, i) => ({ name: i === 0 ? 'Forward' : 'Reverse', sequence }));
  }
  return [];
}

/** The document the tree belongs to, as its root row shows it. */
interface RootState {
  readonly name: string;
  /** Whether its bases have changed since it was made. */
  readonly edited: boolean;
  /** Looks for the molecule as made in the history and reviews it against now. */
  readonly onWhatChanged: () => void;
  /** True once that search has found nothing. */
  readonly missing: boolean;
}

function open(held: HeldVersion, checksum: string): void {
  analytics.track('history', 'made-from-open', held.kind);
  if (held.kind === 'tab') editorStore.activateDocument(held.id);
  else if (held.kind === 'stored') void persistence.openStored(held.id);
  else void persistence.openVersion(held.id, checksum);
}

const OPEN_TIP: Readonly<Record<HeldVersion['kind'], string>> = {
  tab: 'Go to the tab holding this molecule',
  stored: 'Open this molecule from the files kept in this browser',
  version:
    'A named state in the history of a document in this browser is this molecule: open it as a document of its own',
};

function NodeRow({
  node,
  held,
  root,
}: {
  readonly node: LineageNode;
  readonly held: ReadonlyMap<string, HeldVersion>;
  /** The document the tree belongs to, and whether it has been edited since it was made. */
  readonly root: RootState | null;
}) {
  const step = node.step;
  const checksum = node.checksum;
  const where = checksum === null ? undefined : held.get(checksum);
  const name = root?.name ?? node.name;
  return (
    <div className="made-from__node">
      <div className="made-from__head">
        <span className="made-from__name" data-tip={name}>
          {name}
        </span>
        {root !== null ? (
          <span className="made-from__where">
            {root.edited ? (
              <>
                <span
                  className="made-from__edited"
                  data-tip="Its bases have changed since it was made; the History list says how"
                >
                  edited since
                </span>{' '}
                <button
                  type="button"
                  className="button button--quiet button--small made-from__open"
                  data-tip="Show what has changed since it was made: the molecule as made against the document now"
                  onClick={root.onWhatChanged}
                >
                  What changed
                </button>
              </>
            ) : (
              'this document'
            )}
          </span>
        ) : where !== undefined && checksum !== null ? (
          <button
            type="button"
            className="button button--quiet button--small made-from__open"
            aria-label={
              where.kind === 'version' ? `Open version ${node.name}` : `Open ${node.name}`
            }
            data-tip={OPEN_TIP[where.kind]}
            onClick={() => {
              open(where, checksum);
            }}
          >
            {where.kind === 'version' ? 'Open version' : 'Open'}
          </button>
        ) : (
          <span
            className="made-from__where"
            data-tip="No open tab or kept file holds this molecule"
          >
            not in this browser
          </span>
        )}
      </div>
      {root?.edited === true && root.missing && (
        <div className="made-from__step" role="status">
          The molecule as it was made is no longer in this document’s history, so there is nothing
          to compare with.
        </div>
      )}
      {step !== null && <div className="made-from__step">{describeLineageStep(step)}</div>}
      <div className="made-from__meta">
        {node.length.toLocaleString()} bp, {node.topology}
        {node.checksum !== null && (
          <span className="made-from__checksum" data-tip={node.checksum}>
            {' '}
            · {shortChecksum(node.checksum)}
          </span>
        )}
      </div>
      {step !== null &&
        primersOf(step).map((p, i) => (
          <div key={i} className="made-from__primer">
            {p.name} <code>{p.sequence}</code>
          </div>
        ))}
    </div>
  );
}

function Branch({
  node,
  held,
  root,
}: {
  readonly node: LineageNode;
  readonly held: ReadonlyMap<string, HeldVersion>;
  readonly root: RootState | null;
}) {
  const parents = node.step?.parents ?? [];
  return (
    <li className="made-from__item">
      <NodeRow node={node} held={held} root={root} />
      {parents.length > 0 && (
        <ul className="made-from__parents">
          {parents.map((p, i) => (
            <Branch key={i} node={p} held={held} root={null} />
          ))}
        </ul>
      )}
    </li>
  );
}

/**
 * The versions a lineage names that the browser holds, from the open tabs at
 * once and from storage when it answers. Looked up only while the tree is
 * shown, and again when the tabs or the lineage change.
 */
function useHeld(
  lineage: LineageNode,
  documentId: string | null,
  shown: boolean,
): ReadonlyMap<string, HeldVersion> {
  const { documents } = useEditorState();
  const wanted = useMemo(() => ancestorChecksums(lineage), [lineage]);
  const tabs = useMemo(
    () => documents.map((d) => ({ documentId: d.documentId, doc: d.history.present })),
    [documents],
  );
  const inTabs = useMemo(() => heldInTabs(tabs, wanted, documentId), [tabs, wanted, documentId]);
  // The named states of the tabs' histories, only while the tree is shown.
  const tabVersions = useMemo(
    () => (shown ? versionsInTabs(documents, wanted) : new Map<string, HeldVersion>()),
    [documents, wanted, shown],
  );
  const [stored, setStored] = useState<{
    readonly documents: ReadonlyMap<string, string>;
    readonly versions: ReadonlyMap<string, string>;
  }>({ documents: new Map(), versions: new Map() });
  useEffect(() => {
    if (!shown || wanted.length === 0) return;
    let live = true;
    void Promise.all([
      persistence.findStoredByChecksums(wanted),
      persistence.findStoredVersionsByChecksums(wanted),
    ]).then(([found, versions]) => {
      if (live) setStored({ documents: found, versions });
    });
    return () => {
      live = false;
    };
    // Again when a tab opens or closes: a closed tab's document is in storage.
  }, [wanted, shown, documents.length]);
  return useMemo(
    () => mergeHeld(inTabs, stored.documents, documentId, tabVersions, stored.versions),
    [inTabs, stored, documentId, tabVersions],
  );
}

/**
 * The route protocol's dialog (#480, item 162): the protocol dialog in its
 * route mode, given the molecules this browser holds for the route's
 * stages. The tabs answer at once; the stored documents and named versions
 * are read when the dialog opens, and until they arrive, or where nothing
 * holds a stage, the page says that stage's digest cannot be worked out.
 */
function RouteProtocolDialog({
  doc,
  lineage,
  documentId,
  onClose,
}: {
  readonly doc: SeqDocument;
  readonly lineage: LineageNode;
  readonly documentId: string | null;
  readonly onClose: () => void;
}) {
  const { documents } = useEditorState();
  const wanted = useMemo(() => routeStageChecksums(lineage), [lineage]);
  const inTabs = useMemo(() => documentsInTabs(documents, wanted), [documents, wanted]);
  const [stored, setStored] = useState<ReadonlyMap<string, SeqDocument>>(new Map());
  const missing = useMemo(() => wanted.filter((c) => !inTabs.has(c)), [wanted, inTabs]);
  useEffect(() => {
    if (missing.length === 0) return;
    let live = true;
    void persistence.loadHeld(missing).then((found) => {
      // Nothing found changes nothing: the stages already say so.
      if (live && found.size > 0) setStored(found);
    });
    return () => {
      live = false;
    };
  }, [missing]);
  const held = useCallback(
    (checksum: string) => inTabs.get(checksum) ?? stored.get(checksum) ?? null,
    [inTabs, stored],
  );
  const route = useMemo(() => ({ held }), [held]);
  return <ProtocolDialog doc={doc} documentId={documentId} route={route} onClose={onClose} />;
}

/**
 * What the document was made from (#67, item 52): the product at the top,
 * each molecule under the one made from it, with how it was made, its size
 * and checksum, and an Open for each the browser still holds. Nothing for a
 * document with no lineage, which was not made here.
 */
export function MadeFrom({ doc }: { readonly doc: SeqDocument }) {
  const lineage = doc.metadata.lineage;
  if (lineage === null) return null;
  return <MadeFromTree doc={doc} lineage={lineage} />;
}

function MadeFromTree({
  doc,
  lineage,
}: {
  readonly doc: SeqDocument;
  readonly lineage: LineageNode;
}) {
  const { documentId, history } = useEditorState();
  const [shown, setShown] = useRemembered('history.madeFrom', documentId, false);
  const held = useHeld(lineage, documentId, shown);
  // A root with no checksum cannot say (SnapGene keeps none, #85), as
  // `editedSinceMade` has it: it is not "edited since" from the moment it opens.
  const edited = lineage.checksum !== null && lineage.checksum !== cachedChecksum(doc);
  const [protocol, setProtocol] = useState<'product' | 'route' | null>(null);
  // A tree with one construct in it has no route: the protocol is it.
  const stages = useMemo(() => routeStageCount(lineage), [lineage]);
  // What a search for the molecule as made gave, for the document it was made on.
  const [made, setMade] = useState<{
    readonly doc: SeqDocument;
    readonly found: FoundState | null;
  } | null>(null);
  const asMade = made?.doc === doc ? made : null;
  const foundMade = asMade?.found ?? null;
  const whatChanged = (): void => {
    const found = history === null ? null : findAsMade(history, lineage);
    analytics.track('history', 'made-from-changed', found === null ? 'missing' : 'found');
    setMade({ doc, found });
  };
  return (
    <details
      className="made-from"
      open={shown}
      onToggle={(e) => {
        const next = e.currentTarget.open;
        if (next === shown) return;
        if (next) analytics.trackOnce('history', 'made-from');
        setShown(next);
      }}
    >
      <summary className="made-from__summary">
        <span className="made-from__title">Made from</span>
        <span className="made-from__summary-note">{describeLineage(lineage)}</span>
      </summary>
      <ul className="made-from__tree" aria-label="Made from">
        <Branch
          node={lineage}
          held={held}
          root={{
            name: doc.name,
            edited,
            onWhatChanged: whatChanged,
            missing: asMade !== null && foundMade === null,
          }}
        />
      </ul>
      <p className="made-from__protocol">
        <button
          type="button"
          className="button button--small"
          data-tip="Oligos to order, reactions and the expected gel, as a page to take to the bench"
          onClick={() => {
            setProtocol('product');
          }}
        >
          Protocol…
        </button>
        {stages > 1 && (
          <>
            {' '}
            <button
              type="button"
              className="button button--small"
              data-tip={`The whole route as one page: ${String(stages)} constructs in the order to make them, each with its reactions and its check, and one list of the oligos to order`}
              onClick={() => {
                setProtocol('route');
              }}
            >
              Route protocol…
            </button>
          </>
        )}
      </p>
      {foundMade !== null && (
        <HistoryStepDialog
          mode="made"
          before={foundMade.state}
          after={doc}
          title={foundMade.title}
          label={describeLineage(lineage)}
          onClose={() => {
            setMade(null);
          }}
        />
      )}
      {protocol === 'product' && (
        <ProtocolDialog
          doc={doc}
          documentId={documentId}
          onClose={() => {
            setProtocol(null);
          }}
        />
      )}
      {protocol === 'route' && (
        <RouteProtocolDialog
          doc={doc}
          lineage={lineage}
          documentId={documentId}
          onClose={() => {
            setProtocol(null);
          }}
        />
      )}
    </details>
  );
}
