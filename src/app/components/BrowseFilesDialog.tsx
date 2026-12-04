import { useEffect, useRef, useState } from 'react';

import {
  type BrowseFilters,
  type DocumentSummary,
  type TagFilter,
  type MoleculeFilter,
  type SortKey,
  type TopologyFilter,
  type UpdatedFilter,
  ALL_FILES,
  NO_FILTERS,
  STALE_DAYS,
  activeFilterCount,
  applyFilters,
  capOpen,
  displayOrder,
  effectiveFamily,
  familiesOf,
  effectiveTagFilter,
  filterByTags,
  groupByParent,
  idsBetween,
  invertWithin,
  hasTag,
  resolveTagName,
  searchRows,
  sameTag,
  sortRows,
  staleIds,
  tagCounts,
  toggleTagInFilter,
  toggleUntaggedInFilter,
  unkeptIds,
} from '@/storage';

import { InlineRename } from './InlineRename';
import { type RowActions, StoredList } from './StoredRow';

/** What the browse panel does with tags (#491); the page decides how they are stored. */
export interface TagActions {
  /** Adds a tag (a name as typed or chosen) to documents. */
  readonly onAddTag: (docs: readonly DocumentSummary[], tag: string) => void;
  /** Takes a tag off documents. */
  readonly onRemoveTag: (docs: readonly DocumentSummary[], tag: string) => void;
  readonly onRenameTag: (from: string, to: string) => void;
  readonly onDeleteTag: (name: string, count: number) => void;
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
  readonly actions: Omit<
    RowActions,
    'selected' | 'onSelect' | 'openGroups' | 'showTags' | 'hideTags'
  >;
  readonly tagActions: TagActions;
  readonly selectionActions: SelectionActions;
  readonly onClose: () => void;
}

/** The Add tag… menu's values: a tag is `tag:` and its name, so no name can be mistaken for New tag…. */
const TAG_NEW = 'new';
const TAG_PREFIX = 'tag:';

const SORTS: readonly { readonly key: SortKey; readonly label: string }[] = [
  { key: 'updated', label: 'Last updated' },
  { key: 'name', label: 'Name' },
  { key: 'size', label: 'Size' },
];

/** The filter menus' choices, in the order shown; the first of each is "no filter". */
const MOLECULES: readonly { readonly value: MoleculeFilter; readonly label: string }[] = [
  { value: 'any', label: 'DNA and protein' },
  { value: 'dna', label: 'DNA' },
  { value: 'protein', label: 'Protein' },
];
const TOPOLOGIES: readonly { readonly value: TopologyFilter; readonly label: string }[] = [
  { value: 'any', label: 'Any' },
  { value: 'circular', label: 'Circular (plasmids)' },
  { value: 'linear', label: 'Linear DNA' },
];
const UPDATES: readonly { readonly value: UpdatedFilter; readonly label: string }[] = [
  { value: 'any', label: 'Any time' },
  { value: 'day', label: 'Past day' },
  { value: 'week', label: 'Past 7 days' },
  { value: 'month', label: 'Past 30 days' },
  { value: 'older', label: 'Older than 30 days' },
];
const FAMILY_ANY = '';

const count = (n: number): string => `${n.toLocaleString()} ${n === 1 ? 'document' : 'documents'}`;

/**
 * Every stored document, kept and unkept (item 111): search by name or file
 * name, sort by update, name or size, tick several and Remove or Keep them
 * at once. The scratch products of one parent are one collapsed line.
 */
export function BrowseFilesDialog({
  documents,
  actions,
  tagActions,
  selectionActions,
  onClose,
}: Props) {
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState<SortKey>('updated');
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [tagFilter, setTagFilter] = useState<TagFilter>(ALL_FILES);
  const [filters, setFilters] = useState<BrowseFilters>(NO_FILTERS);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [renamingTag, setRenamingTag] = useState(false);
  const [namingTag, setNamingTag] = useState(false);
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

  const { tags, untagged } = tagCounts(documents);
  // A tag that is gone (deleted, or taken off its last document) is not one to look for.
  const filter: TagFilter = effectiveTagFilter(tagFilter, tags);
  // A family whose documents have gone is not one to look at.
  const families = familiesOf(documents);
  const active: BrowseFilters = { ...filters, family: effectiveFamily(filters.family, families) };
  const filterCount = activeFilterCount(active);
  const narrowed = query.trim() !== '' || filter.kind !== 'all' || filterCount > 0;
  const shown = sortRows(
    searchRows(applyFilters(filterByTags(documents, filter), active, openedAt), query),
    sort,
  );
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
  const look = (next: TagFilter): void => {
    setTagFilter(next);
    setRenamingTag(false);
    setSelected(new Set());
    anchor.current = null;
  };

  const tagNames = tags.map((t) => t.name);
  // What the ticked documents carry, for Remove tag…, each with how many of them.
  const chosenTags = tagCounts(chosen).tags;

  const setFilter = (change: Partial<BrowseFilters>): void => {
    setFilters({ ...active, ...change });
  };
  // Everything that narrows the list goes: search, the filters and the tags chosen.
  const clearFilters = (): void => {
    setQuery('');
    setFilters(NO_FILTERS);
    if (filter.kind !== 'all') look(ALL_FILES);
  };

  // A made-from group's own actions (#491, stage C): they act on the group's
  // rows as shown, never on a member the search or a filter has hidden.
  const groupActions = {
    openLimit: MAX_OPEN_AT_ONCE,
    onOpenGroup: (docs: readonly DocumentSummary[]): void => {
      selectionActions.onOpenMany(capOpen(docs, MAX_OPEN_AT_ONCE).open);
    },
    onTagGroup: (docs: readonly DocumentSummary[], parentName: string): void => {
      const to = resolveTagName(tagNames, parentName);
      if (to === null) return;
      tagActions.onAddTag(docs, to);
    },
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
          <button
            type="button"
            className="button button--small browse__filter-toggle"
            aria-expanded={filtersOpen}
            aria-controls="browse-filters"
            data-tip="Narrow the list by molecule, topology, last update or made-from family"
            onClick={() => {
              setFiltersOpen(!filtersOpen);
            }}
          >
            {filterCount > 0 ? `Filters (${filterCount.toString()})` : 'Filters'}
          </button>
          {narrowed && (
            <button
              type="button"
              className="button button--quiet button--small browse__clear"
              data-tip="Show every document again: clears the search, the filters and the tags chosen"
              onClick={clearFilters}
            >
              Clear filters
            </button>
          )}
        </div>
        {filtersOpen && (
          <div id="browse-filters" className="browse__filters" role="group" aria-label="Filters">
            <label className="browse__filter">
              <span>Molecule</span>
              <select
                className="panel__select"
                value={active.molecule}
                onChange={(e) => {
                  setFilter({
                    molecule: MOLECULES.find((m) => m.value === e.target.value)?.value ?? 'any',
                  });
                }}
              >
                {MOLECULES.map((m) => (
                  <option key={m.value} value={m.value}>
                    {m.label}
                  </option>
                ))}
              </select>
            </label>
            <label className="browse__filter">
              <span>Topology</span>
              <select
                className="panel__select"
                value={active.topology}
                onChange={(e) => {
                  setFilter({
                    topology: TOPOLOGIES.find((t) => t.value === e.target.value)?.value ?? 'any',
                  });
                }}
              >
                {TOPOLOGIES.map((t) => (
                  <option key={t.value} value={t.value}>
                    {t.label}
                  </option>
                ))}
              </select>
            </label>
            <label
              className="browse__filter"
              data-tip="Storage keeps when a document last changed, not when it was made"
            >
              <span>Last updated</span>
              <select
                className="panel__select"
                value={active.updated}
                onChange={(e) => {
                  setFilter({
                    updated: UPDATES.find((u) => u.value === e.target.value)?.value ?? 'any',
                  });
                }}
              >
                {UPDATES.map((u) => (
                  <option key={u.value} value={u.value}>
                    {u.label}
                  </option>
                ))}
              </select>
            </label>
            {families.length > 0 && (
              <label
                className="browse__filter"
                data-tip="The documents made from one parent, kept and unkept"
              >
                <span>Made from</span>
                <select
                  className="panel__select"
                  value={active.family ?? FAMILY_ANY}
                  onChange={(e) => {
                    setFilter({ family: e.target.value === FAMILY_ANY ? null : e.target.value });
                  }}
                >
                  <option value={FAMILY_ANY}>Any parent</option>
                  {families.map((f) => (
                    <option key={f.parentChecksum} value={f.parentChecksum}>
                      {f.parentName} ({f.count})
                    </option>
                  ))}
                </select>
              </label>
            )}
          </div>
        )}
        {(tags.length > 0 || filter.kind !== 'all') && (
          <div className="browse__tags" role="group" aria-label="Tags">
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
              aria-pressed={filter.kind === 'untagged'}
              onClick={() => {
                look(toggleUntaggedInFilter(filter));
              }}
            >
              <span className="features__chip-type">Untagged</span>
              <span className="features__chip-count">{untagged.toLocaleString()}</span>
            </button>
            {tags.map((t) => (
              <button
                key={t.name}
                type="button"
                className="button button--small button--toggle features__chip"
                aria-pressed={filter.kind === 'tags' && hasTag(filter.names, t.name)}
                data-tip="Show the documents with this tag; choose several to show those with all of them"
                onClick={() => {
                  look(toggleTagInFilter(filter, t.name));
                }}
              >
                <span className="features__chip-type">{t.name}</span>
                <span className="features__chip-count">{t.count.toLocaleString()}</span>
              </button>
            ))}
          </div>
        )}
        {filter.kind === 'tags' && filter.names.length === 1 && filter.names[0] !== undefined && (
          <div className="browse__tag-tools">
            {renamingTag ? (
              <InlineRename
                value={filter.names[0]}
                label="Tag name"
                className="recent__rename browse__tag-name"
                onCommit={(to) => {
                  const from = filter.names[0] ?? '';
                  tagActions.onRenameTag(from, to);
                  // The tag stays chosen under its new name, or the one it joined.
                  const others = tagNames.filter((n) => !sameTag(n, from));
                  const name = resolveTagName(others, to);
                  if (name !== null) setTagFilter({ kind: 'tags', names: [name] });
                }}
                onDone={() => {
                  setRenamingTag(false);
                }}
              />
            ) : (
              <>
                <span className="browse__tag-title">Tag {filter.names[0]}</span>
                <button
                  type="button"
                  className="button button--quiet button--small"
                  data-tip="Give this tag a different name on every document that has it; a name that is already a tag joins it"
                  onClick={() => {
                    setRenamingTag(true);
                  }}
                >
                  Rename tag
                </button>
                <button
                  type="button"
                  className="button button--quiet button--small"
                  data-tip="Delete the tag from every document that has it; no document is removed"
                  onClick={() => {
                    const name = filter.names[0] ?? '';
                    tagActions.onDeleteTag(
                      name,
                      tags.find((t) => sameTag(t.name, name))?.count ?? 0,
                    );
                    look(ALL_FILES);
                  }}
                >
                  Delete tag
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
                showTags: true,
                hideTags: filter.kind === 'tags' ? filter.names : [],
                ...groupActions,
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
          {namingTag ? (
            <InlineRename
              value=""
              label="New tag name"
              placeholder="Tag name"
              className="recent__rename browse__new-tag"
              onCommit={(name) => {
                const to = resolveTagName(tagNames, name);
                if (to !== null) tagActions.onAddTag(chosen, to);
              }}
              onDone={() => {
                setNamingTag(false);
              }}
            />
          ) : (
            <select
              className="panel__select browse__tag-menu"
              aria-label="Add tag…"
              disabled={chosen.length === 0}
              value=""
              onChange={(e) => {
                const v = e.target.value;
                if (v === TAG_NEW) setNamingTag(true);
                else if (v.startsWith(TAG_PREFIX)) {
                  tagActions.onAddTag(chosen, v.slice(TAG_PREFIX.length));
                }
              }}
            >
              <option value="" disabled>
                Add tag…
              </option>
              {tagNames.map((name) => (
                <option key={name} value={`${TAG_PREFIX}${name}`}>
                  {name}
                </option>
              ))}
              <option value={TAG_NEW}>New tag…</option>
            </select>
          )}
          <select
            className="panel__select browse__tag-menu"
            aria-label="Remove tag…"
            disabled={chosenTags.length === 0}
            value=""
            onChange={(e) => {
              const v = e.target.value;
              if (v.startsWith(TAG_PREFIX))
                tagActions.onRemoveTag(chosen, v.slice(TAG_PREFIX.length));
            }}
          >
            <option value="" disabled>
              Remove tag…
            </option>
            {chosenTags.map((t) => (
              <option key={t.name} value={`${TAG_PREFIX}${t.name}`}>
                {t.name} ({t.count.toLocaleString()})
              </option>
            ))}
          </select>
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
