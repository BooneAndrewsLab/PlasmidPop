import { type ChangeEvent, type RefObject, useRef, useState } from 'react';
import { pickerAccept } from '../pickerAccept';

import { type SeqDocument, describeEnds, formatLength, hasTool } from '@/core';

import { analytics } from '../analytics';
import { compareWithFile } from '../compare';
import { EXAMPLES } from '../examples';
import { SEQUENCE_FILE_ACCEPT, openExample, openFiles } from '../openFile';
import { persistence } from '../state/persistence';
import { HelpButton } from '../help/HelpButton';
import { CompareChooser } from './CompareChooser';
import { EditsMenu } from './EditsMenu';
import { FileMenu } from './FileMenu';
import { FormatMenu } from './FormatMenu';
import { useAltKey, useBindingLabel } from './useAltKey';
import { HistoryMenu } from './HistoryMenu';
import { ToolbarContent } from './ToolbarIcon';
import { InlineRename } from './InlineRename';
import { Logo } from './Logo';
import { renameNote, topologyNote } from '../editsView';
import { useIdentityChange } from '../state/editDiff';
import { editorStore, effectiveEditsBaseline } from '../state/editorStore';
import { PHONE_QUERY, SHOW_IN_FORMAT_QUERY, VIEW_MENU_QUERY } from '../state/layout';
import { useEditorState } from '../state/useEditorStore';
import { useMediaQuery } from './useMediaQuery';
import { ViewMenu } from './ViewMenu';
import { VIEWS } from './viewChoices';

interface Props {
  readonly doc: SeqDocument | null;
}

function segmentedClass(active: boolean): string {
  return `segmented__button${active ? ' segmented__button--active' : ''}`;
}

export function Toolbar({ doc }: Props) {
  const state = useEditorState();
  const { showComplement, showTranslations, showCutSites, view, dirty, front, documents } = state;
  // A rename or a change of topology marks no base, so the toolbar, where the
  // name and the shape are written, is where the edit marks say so (#31).
  const identity = useIdentityChange();
  const comparedName =
    effectiveEditsBaseline(state) === 'compared' ? (state.compared?.name ?? null) : null;
  const nameWas = identity?.nameWas ?? null;
  const topologyWas = identity?.topologyWas ?? null;
  const renamedNote = nameWas === null ? null : renameNote(nameWas, comparedName);
  const shapeNote = topologyWas === null ? null : topologyNote(topologyWas, comparedName);
  const inputRef = useRef<HTMLInputElement>(null);
  const compareRef = useRef<HTMLInputElement>(null);
  /** The picker where it exists, the hidden input where it does not. */
  const pickFile = (
    handle: (files: File[]) => Promise<unknown>,
    fallback: RefObject<HTMLInputElement | null>,
    multiple = false,
  ): void => {
    persistence
      .openWithPicker(handle, multiple)
      .then((handled) => {
        if (!handled) fallback.current?.click();
      })
      .catch((e: unknown) => {
        editorStore.fail(e instanceof Error ? e.message : String(e));
      });
  };
  const openViaPicker = (): void => {
    pickFile(openFiles, inputRef, true);
  };
  const compareViaPicker = (): void => {
    pickFile(async ([file]) => {
      if (file !== undefined) await compareWithFile(file);
    }, compareRef);
  };
  // With another tab open there is a choice to make first (#37); with none,
  // the only thing to compare with is a file, and the picker is the question.
  const compare = (): void => {
    if (documents.length > 1) editorStore.requestComparison();
    else compareViaPicker();
  };
  // Alt+K: Compare with…, while there is a document to compare (#34).
  const viewKey = useBindingLabel('cycle-view');
  useAltKey(
    'compare-with',
    doc === null
      ? null
      : () => {
          analytics.shortcut('alt+k');
          compare();
        },
  );
  const [renaming, setRenaming] = useState(false);
  // A phone's toolbar is the name and the File menu. The view switcher is
  // the shell's own bar there, and the toggles, Format, Edits and History
  // are for editing, which a phone does not do.
  const phone = useMediaQuery(PHONE_QUERY);
  // Where the three toggles would take a row of their own (a stacked
  // window, a phone on its side) they are items in Format instead (#296).
  const showInFormat = useMediaQuery(SHOW_IN_FORMAT_QUERY);
  // Below 900 px the three-way view switch is one menu button (#495); the
  // toolbar renders one or the other, never both with one hidden by CSS.
  const viewAsMenu = useMediaQuery(VIEW_MENU_QUERY);

  /** The hidden inputs' handler; `handle` is what to do with the file picked. */
  const onPick =
    (handle: (file: File) => Promise<unknown>) =>
    (e: ChangeEvent<HTMLInputElement>): void => {
      const file = e.target.files?.[0];
      if (file !== undefined) void handle(file);
      e.target.value = '';
    };
  /** The same for the Open input, which takes several files at once (#213). */
  const onPickMany = (e: ChangeEvent<HTMLInputElement>): void => {
    const files = Array.from(e.target.files ?? []);
    if (files.length > 0) void openFiles(files);
    e.target.value = '';
  };

  const example = EXAMPLES[0];

  return (
    <header className="toolbar">
      <h1 className="toolbar__brand">
        {/* Logo as home: back to the file list, like a site's logo goes to its
            front page — from a document and from the Bench alike. On the file
            list it is still a live button, as a site's logo is on its own
            front page; there it simply stays put. */}
        <button
          type="button"
          className="toolbar__home"
          data-tip={
            front === 'files' ? 'PlasmidPop: the file list' : 'Show files (the open tabs stay open)'
          }
          onClick={() => {
            editorStore.showFiles();
          }}
        >
          <Logo />
        </button>
      </h1>
      {doc !== null && (
        <div className="toolbar__doc">
          {renaming ? (
            <InlineRename
              value={doc.name}
              label="Document name"
              className="toolbar__rename"
              onCommit={(name) => {
                editorStore.apply({ type: 'rename', name });
              }}
              onDone={() => {
                setRenaming(false);
              }}
            />
          ) : (
            <button
              type="button"
              className={`toolbar__name${renamedNote === null ? '' : ' toolbar__name--changed'}`}
              data-tip={`${renamedNote === null ? '' : `${renamedNote}\n`}${doc.metadata.description === '' ? '' : `${doc.metadata.description}\n`}Click to rename “${doc.name}”`}
              onClick={() => {
                setRenaming(true);
              }}
            >
              {doc.name}
              {dirty && (
                <span className="toolbar__dirty" data-tip="Changed since the last download">
                  {' '}
                  •
                </span>
              )}
            </button>
          )}
          <span className="toolbar__meta">
            {formatLength(doc.length, doc.alphabet)},{' '}
            {shapeNote === null ? (
              doc.isProtein ? (
                'protein'
              ) : (
                doc.topology
              )
            ) : (
              <span className="toolbar__changed" data-tip={shapeNote}>
                {doc.topology}
              </span>
            )}
            {/* Only a molecule something has cut has ends worth naming. */}
            {doc.ends !== null && (
              <span data-tip={`Ends: ${describeEnds(doc.ends)}`}> · {describeEnds(doc.ends)}</span>
            )}
          </span>
        </div>
      )}
      {/* The actions and the ? are one flex item, so a row that cannot hold them
          breaks before both and the ? is never left alone on a row (#494). */}
      <div className="toolbar__end">
        <div className="toolbar__actions">
          {doc === null ? (
            <div className="toolbar__group">
              {/* On the Bench, Undo and Redo are the shelf's (item 49). */}
              {front === 'bench' && !phone && <HistoryMenu />}
              <button
                type="button"
                className="button"
                data-tip="Start an empty sequence to type or paste into"
                onClick={() => {
                  editorStore.requestNewDocument();
                }}
              >
                New
              </button>
              {example !== undefined && (
                <button
                  type="button"
                  className="button toolbar__example"
                  onClick={() => {
                    openExample(example);
                  }}
                >
                  Open example
                </button>
              )}
              <button
                type="button"
                className="button"
                data-tip="Fetch GenBank or GenPept records by accession number. Only the accessions are sent, to NCBI."
                onClick={() => {
                  editorStore.requestNcbi();
                }}
              >
                From NCBI…
              </button>
              <button type="button" className="button button--primary" onClick={openViaPicker}>
                Open file
              </button>
            </div>
          ) : phone ? (
            <FileMenu doc={doc} onOpenFile={openViaPicker} onCompare={compare} />
          ) : (
            <>
              <FileMenu doc={doc} onOpenFile={openViaPicker} onCompare={compare} />
              <HistoryMenu />
              {/* A protein has no map to show beside its residues (#66). */}
              {hasTool(doc, 'circular') && viewAsMenu && <ViewMenu />}
              {hasTool(doc, 'circular') && !viewAsMenu && (
                <div
                  className="segmented"
                  role="group"
                  aria-label="View"
                  data-tip={`${viewKey} steps through the three`}
                >
                  {VIEWS.map(({ mode, label }) => (
                    <button
                      key={mode}
                      type="button"
                      className={segmentedClass(view === mode)}
                      aria-pressed={view === mode}
                      onClick={() => {
                        analytics.trackOnce('view', 'mode', mode);
                        editorStore.setView(mode);
                      }}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              )}
              {/* A protein has one strand, no CDS under it and no sites to cut (#66). */}
              {hasTool(doc, 'complement') && !showInFormat && (
                <div className="segmented toolbar__show" role="group" aria-label="Show">
                  <button
                    type="button"
                    className={segmentedClass(showComplement)}
                    aria-pressed={showComplement}
                    aria-label="Complement"
                    data-tip="Show the complement strand (Alt+C)"
                    onClick={() => {
                      analytics.trackOnce('view', 'toggle', 'complement');
                      editorStore.setShowComplement(!showComplement);
                    }}
                  >
                    <ToolbarContent icon="complement">Complement</ToolbarContent>
                  </button>
                  <button
                    type="button"
                    className={segmentedClass(showTranslations)}
                    aria-pressed={showTranslations}
                    aria-label="Translations"
                    data-tip="Show amino acids under CDS features (Alt+T)"
                    onClick={() => {
                      analytics.trackOnce('view', 'toggle', 'translations');
                      editorStore.setShowTranslations(!showTranslations);
                    }}
                  >
                    <ToolbarContent icon="translations">Translations</ToolbarContent>
                  </button>
                  <button
                    type="button"
                    className={segmentedClass(showCutSites)}
                    aria-pressed={showCutSites}
                    aria-label="Cut sites"
                    data-tip="Show cut sites of the enzymes ticked in the Enzymes tab; hiding them keeps the ticks (Alt+R)"
                    onClick={() => {
                      analytics.trackOnce('view', 'toggle', 'cut-sites');
                      editorStore.setShowCutSites(!showCutSites);
                    }}
                  >
                    <ToolbarContent icon="cutSites">Cut sites</ToolbarContent>
                  </button>
                </div>
              )}
              <FormatMenu viewToggles={showInFormat && hasTool(doc, 'complement')} />
              <EditsMenu />
            </>
          )}
          <input
            ref={inputRef}
            type="file"
            accept={pickerAccept(SEQUENCE_FILE_ACCEPT)}
            multiple
            hidden
            onChange={onPickMany}
          />
          <input
            ref={compareRef}
            type="file"
            accept={pickerAccept(SEQUENCE_FILE_ACCEPT)}
            aria-label="File to compare with"
            hidden
            onChange={onPick(compareWithFile)}
          />
          {doc !== null && <CompareChooser onPickFile={compareViaPicker} />}
        </div>
        <HelpButton />
      </div>
    </header>
  );
}
