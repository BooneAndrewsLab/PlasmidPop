import { useEffect, useRef, useState } from 'react';

import {
  type DocumentSummary,
  type FolderFilter,
  type SortKey,
  ALL_FILES,
  STALE_DAYS,
  UNFILED,
  capOpen,
  displayOrder,
  filterByFolder,
  folderCounts,
  groupByParent,
  idsBetween,
  invertWithin,
  resolveFolderName,
  searchRows,
  sameFolder,
  sortRows,
  staleIds,
  unkeptIds,
} from '@/storage';

import { InlineRename } from './InlineRename';
import { type RowActions, StoredList } from './StoredRow';

/** What the browse panel does with folders (#491); the page decides how it is stored. */
export interface FolderActions {
  /** Puts documents in a folder (a name as typed or chosen), or in none (null, Unfiled). */
  readonly onMove: (docs: readonly DocumentSummary[], folder: string | null) => void;
  readonly onRenameFolder: (from: string, to: string) => void;
  readonly onDeleteFolder: (name: string, count: number) => void;
}

/** What the panel does with a selection beyond Keep, Remove and Move (#491, stage B). */
export interface SelectionActions {
  /** Writes the documents as one ZIP of GenBank files and downloads it. */
  readonly onDownloadZip: (docs: readonly DocumentSummary[]) => void;
  /** Opens the documents in tabs, the first in front; the panel has already capped how many. */
  readonly onOpenMany: (docs: readonly DocumentSummary[]) => void;
}

/** Most documents "Open selected in tabs" opens at once: a hundred tabs is the problem this panel is for. */
export const MAX_OPEN_AT_ONCE = 10;

interface Props {
  /** Everything stored, kept and unkept. */
  readonly documents: readonly DocumentSummary[];
  readonly actions: Omit<RowActions, 'selected' | 'onSelect' | 'openGroups' | 'showFolder'>;
  readonly folderActions: FolderActions;
  readonly selectionActions: SelectionActions;
  readonly onClose: () => void;
}

/** The Move to… menu's values: a folder is `folder:` and its name, so no name can be mistaken for the others. */
const MOVE_UNFILED = 'unfiled';
const MOVE_NEW = 'new';
const FOLDER_PREFIX = 'folder:';

const SORTS: readonly { readonly key: SortKey; readonly label: string }[] = [
  { key: 'updated', label: 'Last updated' },
  { key: 'name', label: 'Name' },
  { key: 'size', label: 'Size' },
];

const count = (n: number): string => `${n.toLocaleString()} ${n === 1 ? 'document' : 'documents'}`;

/**
 * Every stored document, kept and unkept (item 111): search by name or file
 * name, sort by update, name or size, tick several and Remove or Keep them
 * at once. The scratch products of one parent are one collapsed line.
 */
export function BrowseFilesDialog({
  documents,
  actions,
  folderActions,
  selectionActions,
  onClose,
}: Props) {
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState<SortKey>('updated');
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [folder, setFolder] = useState<FolderFilter>(ALL_FILES);
  const [renamingFolder, setRenamingFolder] = useState(false);
  const [namingFolder, setNamingFolder] = useState(false);
  const searchRef = useRef<HTMLInputElement>(null);
  // The row last ticked by itself: where a Shift-click range starts.
  const anchor = useRef<string | null>(null);
  // The age selection counts from when the panel was opened.
  const [openedAt] = useState(() => Date.now());

  useEffect(() => {
    searchRef.current?.focus();
    // A name being edited has its own Escape; only one outside a text field closes.
    const esc = (e: KeyboardEvent): void => {
      if (e.key === 'Escape' && !(e.target instanceof HTMLInputElement)) onClose();
    };
    document.addEventListener('keydown', esc);
    return () => {
      document.removeEventListener('keydown', esc);
    };
  }, [onClose]);

  const { folders, unfiled } = folderCounts(documents);
  // A folder that is gone (deleted, or its last document moved out) is not one to look in.
  const filter: FolderFilter =
    folder.kind === 'folder' && !folders.some((f) => f.name === folder.name) ? ALL_FILES : folder;
  const narrowed = query.trim() !== '' || filter.kind !== 'all';
  const shown = sortRows(searchRows(filterByFolder(documents, filter), query), sort);
  const grouped = groupByParent(shown);
  // The order the list shows, which a Shift-click range and the actions follow.
  const order = displayOrder(grouped);
  const byId = new Map(shown.map((d) => [d.id, d]));
  // Only what is shown counts: a tick on a row the search hides waits for the
  // row to come back, and no action reaches it.
  const chosen = order.flatMap((id) => {
    const d = byId.get(id);
    return d !== undefined && selected.has(id) ? [d] : [];
  });
  const allShown = shown.length > 0 && chosen.length === shown.length;
  const chosenScratch = chosen.filter((d) => d.kind === 'scratch');
  const unkept = unkeptIds(shown);
  const stale = staleIds(shown, openedAt);
  const { open: toOpen, left } = capOpen(chosen, MAX_OPEN_AT_ONCE);

  const select = (ids: readonly string[], on: boolean, range = false): void => {
    const only = ids.length === 1 ? ids[0] : undefined;
    const targets =
      range && only !== undefined && anchor.current !== null
        ? idsBetween(order, anchor.current, only)
        : ids;
    const next = new Set(selected);
    for (const id of targets) {
      if (on) next.add(id);
      else next.delete(id);
    }
    // A group's box does not move the anchor; a row's does.
    if (only !== undefined) anchor.current = only;
    setSelected(next);
  };

  const addAll = (ids: readonly string[]): void => {
    setSelected(new Set([...selected, ...ids]));
  };

  // What is ticked belongs to the view it was ticked in.
  const look = (next: FolderFilter): void => {
    setFolder(next);
    setRenamingFolder(false);
    setSelected(new Set());
    anchor.current = null;
  };

  const folderNames = folders.map((f) => f.name);
  const move = (to: string | null): void => {
    folderActions.onMove(chosen, to);
    setSelected(new Set());
  };

  return (
    <div className="dialog-backdrop">
      <div
        className="dialog dialog--wide browse"
        role="dialog"
        aria-modal="true"
        aria-labelledby="browse-title"
      >
        <h2 id="browse-title" className="dialog__title">
          All files
        </h2>
        <div className="browse__controls">
          <input
            ref={searchRef}
            className="panel__search"
            type="search"
            aria-label="Search by name or file name"
            placeholder="Search by name or file name"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Escape' && query !== '') setQuery('');
              else if (e.key === 'Escape') onClose();
            }}
          />
          <label className="browse__sort">
            <span>Sort by</span>
            <select
              className="panel__select"
              value={sort}
              onChange={(e) => {
                setSort(SORTS.find((s) => s.key === e.target.value)?.key ?? 'updated');
              }}
            >
              {SORTS.map((s) => (
                <option key={s.key} value={s.key}>
                  {s.label}
                </option>
              ))}
            </select>
          </label>
        </div>
        {(folders.length > 0 || filter.kind !== 'all') && (
          <div className="browse__folders" role="group" aria-label="Folders">
            <button
              type="button"
              className="button button--small button--toggle features__chip"
              aria-pressed={filter.kind === 'all'}
              onClick={() => {
                look(ALL_FILES);
              }}
            >
              <span className="features__chip-type">All</span>
              <span className="features__chip-count">{documents.length.toLocaleString()}</span>
            </button>
            <button
              type="button"
              className="button button--small button--toggle features__chip"
              aria-pressed={filter.kind === 'unfiled'}
              onClick={() => {
                look(UNFILED);
              }}
            >
              <span className="features__chip-type">Unfiled</span>
              <span className="features__chip-count">{unfiled.toLocaleString()}</span>
            </button>
            {folders.map((f) => (
              <button
                key={f.name}
                type="button"
                className="button button--small button--toggle features__chip"
                aria-pressed={filter.kind === 'folder' && filter.name === f.name}
                onClick={() => {
                  look({ kind: 'folder', name: f.name });
                }}
              >
                <span className="features__chip-type">{f.name}</span>
                <span className="features__chip-count">{f.count.toLocaleString()}</span>
              </button>
            ))}
          </div>
        )}
        {filter.kind === 'folder' && (
          <div className="browse__folder-tools">
            {renamingFolder ? (
              <InlineRename
                value={filter.name}
                label="Folder name"
                className="recent__rename browse__folder-name"
                onCommit={(to) => {
                  folderActions.onRenameFolder(filter.name, to);
                  // The folder keeps its place in view under its new name, or the one it joined.
                  const others = folderNames.filter((n) => !sameFolder(n, filter.name));
                  const name = resolveFolderName(others, to);
                  if (name !== null) setFolder({ kind: 'folder', name });
                }}
                onDone={() => {
                  setRenamingFolder(false);
                }}
              />
            ) : (
              <>
                <span className="browse__folder-title">Folder {filter.name}</span>
                <button
                  type="button"
                  className="button button--quiet button--small"
                  data-tip="Give this folder a different name"
                  onClick={() => {
                    setRenamingFolder(true);
                  }}
                >
                  Rename folder
                </button>
                <button
                  type="button"
                  className="button button--quiet button--small"
                  data-tip="Delete the folder: its documents stay, unfiled"
                  onClick={() => {
                    folderActions.onDeleteFolder(
                      filter.name,
                      folders.find((f) => f.name === filter.name)?.count ?? 0,
                    );
                    look(ALL_FILES);
                  }}
                >
                  Delete folder
                </button>
              </>
            )}
          </div>
        )}
        <p className="recent__note" role="status">
          {!narrowed
            ? count(documents.length)
            : `${count(shown.length)} of ${documents.length.toLocaleString()}`}
          {chosen.length > 0 &&
            `, ${chosen.length.toLocaleString()} of ${shown.length.toLocaleString()} selected`}
        </p>
        <div className="browse__select" role="group" aria-label="Select">
          <button
            type="button"
            className="button button--quiet button--small"
            onClick={() => {
              if (allShown) setSelected(new Set());
              else addAll(order);
            }}
            disabled={shown.length === 0}
          >
            {allShown ? 'Clear selection' : 'Select all shown'}
          </button>
          <button
            type="button"
            className="button button--quiet button--small"
            data-tip="Tick the rows that are not ticked and untick the ones that are"
            disabled={shown.length === 0}
            onClick={() => {
              setSelected(invertWithin(order, selected));
            }}
          >
            Invert selection
          </button>
          <button
            type="button"
            className="button button--quiet button--small"
            data-tip="Add the unkept documents shown to the selection"
            disabled={unkept.length === 0}
            onClick={() => {
              addAll(unkept);
            }}
          >
            Select unkept
          </button>
          <button
            type="button"
            className="button button--quiet button--small"
            data-tip={`Add the documents shown that were last updated ${STALE_DAYS.toString()} or more days ago. Storage keeps when a document was last changed, not when it was last opened`}
            disabled={stale.length === 0}
            onClick={() => {
              addAll(stale);
            }}
          >
            Select not updated in {STALE_DAYS} days
          </button>
        </div>
        <div className="browse__list">
          {shown.length === 0 ? (
            <p className="recent__note">
              {documents.length === 0 ? 'Nothing is stored.' : 'No document matches.'}
            </p>
          ) : (
            <StoredList
              entries={grouped}
              actions={{
                ...actions,
                selected,
                onSelect: select,
                openGroups: query.trim() !== '',
                showFolder: filter.kind !== 'folder',
              }}
            />
          )}
        </div>
        {left > 0 && (
          <p className="recent__note browse__cap">
            Open selected in tabs opens the first {MAX_OPEN_AT_ONCE} of the{' '}
            {chosen.length.toLocaleString()} selected, in the order shown. Narrow the selection to
            open others.
          </p>
        )}
        <div className="dialog__actions browse__actions">
          <button
            type="button"
            className="button"
            disabled={chosenScratch.length === 0}
            data-tip="Keep the selected unkept documents: they stay under Recent files"
            onClick={() => {
              actions.onKeep?.(chosenScratch.map((d) => d.id));
              select(
                chosenScratch.map((d) => d.id),
                false,
              );
            }}
          >
            Keep selected
          </button>
          {namingFolder ? (
            <InlineRename
              value=""
              label="New folder name"
              placeholder="Folder name"
              className="recent__rename browse__new-folder"
              onCommit={(name) => {
                const to = resolveFolderName(folderNames, name);
                if (to !== null) move(to);
              }}
              onDone={() => {
                setNamingFolder(false);
              }}
            />
          ) : (
            <select
              className="panel__select browse__move"
              aria-label="Move to…"
              disabled={chosen.length === 0}
              value=""
              onChange={(e) => {
                const v = e.target.value;
                if (v === MOVE_NEW) setNamingFolder(true);
                else if (v === MOVE_UNFILED) move(null);
                else if (v.startsWith(FOLDER_PREFIX)) move(v.slice(FOLDER_PREFIX.length));
              }}
            >
              <option value="" disabled>
                Move to…
              </option>
              <option value={MOVE_UNFILED}>Unfiled</option>
              {folderNames.map((name) => (
                <option key={name} value={`${FOLDER_PREFIX}${name}`}>
                  {name}
                </option>
              ))}
              <option value={MOVE_NEW}>New folder…</option>
            </select>
          )}
          <button
            type="button"
            className="button"
            disabled={chosen.length === 0}
            data-tip="Download the selected documents as one ZIP of GenBank files"
            onClick={() => {
              selectionActions.onDownloadZip(chosen);
            }}
          >
            Download as ZIP
          </button>
          <button
            type="button"
            className="button"
            disabled={chosen.length === 0}
            data-tip={
              left > 0
                ? `Opens the first ${MAX_OPEN_AT_ONCE.toString()} of the ${chosen.length.toLocaleString()} selected, in the order shown; narrow the selection to open others`
                : 'Open the selected documents, each in a tab'
            }
            onClick={() => {
              selectionActions.onOpenMany(toOpen);
            }}
          >
            {left > 0
              ? `Open first ${MAX_OPEN_AT_ONCE.toString()} in tabs`
              : 'Open selected in tabs'}
          </button>
          <button
            type="button"
            className="button"
            disabled={chosen.length === 0}
            onClick={() => {
              actions.onRemove(chosen);
              setSelected(new Set());
            }}
          >
            Remove selected
          </button>
          <button type="button" className="button button--primary" onClick={onClose}>
            Close
          </button>
        </div>
      </div>
    </div>
  );
}
