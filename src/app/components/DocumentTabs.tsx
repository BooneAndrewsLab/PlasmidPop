import { type DragEvent, useEffect, useRef, useState } from 'react';

import { type TabCloseAction, type TabInfo, dirtyAmong, tabsToClose } from '../tabClose';
import { type DocumentState, editorStore, isDirty } from '../state/editorStore';
import { PHONE_QUERY } from '../state/layout';
import { useEditorState } from '../state/useEditorStore';
import { useMediaQuery } from './useMediaQuery';
import { useMenu } from './useMenu';

/**
 * One tab per open document under the toolbar, with the file list as a
 * fixed first tab and the Cloning Bench as a fixed second one, so several
 * constructs can be open at once and a piece cut from one can be carried to
 * another. It stays up with no document open, so the file list and the
 * Bench can always be reached. Closing a tab keeps the document in local
 * storage, like Show files always has. The phone reader has no Bench (item 49).
 * A right click on a tab, and a small menu at the strip's end, close several
 * tabs at once (#490).
 */
export function DocumentTabs() {
  const { documents, documentId, front, shelf, shelfUndo } = useEditorState();
  const phone = useMediaQuery(PHONE_QUERY);
  // The count pulses when a part arrives, so an Add in the sidebar shows
  // where it went (#81). A shelf restored at load has no undo step and is
  // not an arrival; the pulse is a remount of the badge, keyed by this nonce.
  const lastCount = useRef(shelf.length);
  const [pulse, setPulse] = useState(0);
  useEffect(() => {
    if (shelf.length > lastCount.current && shelfUndo !== null) setPulse((n) => n + 1);
    lastCount.current = shelf.length;
  }, [shelf.length, shelfUndo]);
  // A tab being dragged to a new place (#33), and the gap it would drop into:
  // 0 before the first document tab, `documents.length` after the last.
  const [drag, setDrag] = useState<{ readonly id: string; readonly gap: number | null } | null>(
    null,
  );
  // The close menu opened on a tab by a right click (or a long press), and
  // a bulk close waiting for its answer because a tab holds unsent edits.
  const [menu, setMenu] = useState<{ id: string; x: number; y: number } | null>(null);
  const [asking, setAsking] = useState<{ ids: readonly string[]; dirty: number } | null>(null);
  const infos: readonly TabInfo[] = documents.map((d) => ({
    id: d.documentId,
    unkept: d.scratch,
    dirty: isDirty(d),
  }));
  const run = (action: TabCloseAction, target: string | null): void => {
    const ids = tabsToClose(action, infos, target);
    if (ids.length === 0) return;
    const dirty = dirtyAmong(infos, ids);
    if (dirty > 0) setAsking({ ids, dirty });
    else closeTabs(ids);
  };
  // On a desktop the strip is always there, so closing the last tab does not
  // take Files and the Bench away with it. The phone reader has no Bench and
  // shows the strip only while a document is open (item 15).
  if (phone && documents.length === 0) return null;
  return (
    <nav className="doctabs">
      <div className="doctabs__list" role="tablist" aria-label="Open documents">
        <div className={tabClass(front === 'files')}>
          <button
            type="button"
            role="tab"
            className="doctabs__name"
            aria-selected={front === 'files'}
            data-tip="The files stored in this browser"
            onClick={() => {
              editorStore.showFiles();
            }}
          >
            Files
          </button>
        </div>
        {!phone && (
          <div className={tabClass(front === 'bench')}>
            <button
              type="button"
              role="tab"
              className="doctabs__name"
              aria-selected={front === 'bench'}
              data-tip="The Cloning Bench: the shelf, and reactions that join parts from any tab"
              onClick={() => {
                editorStore.showBench('tab');
              }}
            >
              Bench
              {shelf.length > 0 && (
                <span
                  key={pulse}
                  className={`doctabs__count${pulse > 0 ? ' doctabs__count--pulse' : ''}`}
                  aria-label={`, ${String(shelf.length)} ${shelf.length === 1 ? 'part' : 'parts'} on the shelf`}
                >
                  {shelf.length}
                </span>
              )}
            </button>
          </div>
        )}
        {documents.map((d, i) => (
          <DocumentTab
            key={d.documentId}
            state={d}
            active={d.documentId === documentId}
            drop={drag?.gap === i ? 'before' : drag?.gap === i + 1 ? 'after' : null}
            onDragStart={() => {
              setDrag({ id: d.documentId, gap: null });
            }}
            onDragOver={(after) => {
              if (drag !== null) setDrag({ ...drag, gap: after ? i + 1 : i });
            }}
            onDrop={() => {
              if (drag?.gap == null) return;
              const from = documents.findIndex((x) => x.documentId === drag.id);
              // The gap is counted with the dragged tab still in place.
              editorStore.moveDocument(drag.id, from < drag.gap ? drag.gap - 1 : drag.gap);
              setDrag(null);
            }}
            onDragEnd={() => {
              setDrag(null);
            }}
            onMenu={(x, y) => {
              setMenu({ id: d.documentId, x, y });
            }}
          />
        ))}
      </div>
      <button
        type="button"
        className="doctabs__new"
        data-tip="Start an empty sequence in a new tab"
        aria-label="New sequence"
        onClick={() => {
          editorStore.requestNewDocument();
        }}
      >
        +
      </button>
      <CloseMenu infos={infos} target={front === 'document' ? documentId : null} onChoose={run} />
      {menu !== null && (
        <TabContextMenu
          menu={menu}
          infos={infos}
          onChoose={(action) => {
            setMenu(null);
            run(action, menu.id);
          }}
          onClose={() => {
            setMenu(null);
          }}
        />
      )}
      {asking !== null && (
        <ConfirmClose
          count={asking.ids.length}
          dirty={asking.dirty}
          onCancel={() => {
            setAsking(null);
          }}
          onConfirm={() => {
            closeTabs(asking.ids);
            setAsking(null);
          }}
        />
      )}
    </nav>
  );
}

/** The context menu's width plus a margin (measured about 200 px; styles.css caps it at 20rem). */
const MENU_WIDTH = 220;

function closeTabs(ids: readonly string[]): void {
  if (ids.length === 1) editorStore.closeDocument(ids[0]);
  else editorStore.closeDocuments(ids);
}

const ITEMS: readonly (readonly [TabCloseAction, string])[] = [
  ['tab', 'Close tab'],
  ['others', 'Close other tabs'],
  ['right', 'Close tabs to the right'],
  ['all', 'Close all tabs'],
  ['unkept', 'Close unkept tabs'],
];

/** Whether an action has anything to close from this tab. */
function available(action: TabCloseAction, infos: readonly TabInfo[], target: string | null) {
  return tabsToClose(action, infos, target).length > 0;
}

function CloseItems({
  infos,
  target,
  onChoose,
}: {
  readonly infos: readonly TabInfo[];
  readonly target: string | null;
  readonly onChoose: (action: TabCloseAction) => void;
}) {
  return (
    <>
      {ITEMS.map(([action, label]) => (
        <button
          key={action}
          type="button"
          role="menuitem"
          className="menu__item"
          disabled={!available(action, infos, target)}
          onClick={() => {
            onChoose(action);
          }}
        >
          {label}
        </button>
      ))}
    </>
  );
}

/** The small menu at the end of the strip, acting on the tab in front. */
function CloseMenu({
  infos,
  target,
  onChoose,
}: {
  readonly infos: readonly TabInfo[];
  readonly target: string | null;
  readonly onChoose: (action: TabCloseAction, target: string | null) => void;
}) {
  const { open, toggle, close, ref } = useMenu();
  return (
    <div className="menu doctabs__more" ref={ref}>
      <button
        type="button"
        className="doctabs__new"
        data-tip="Close several tabs at once"
        aria-label="Close several tabs"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={toggle}
      >
        ▾
      </button>
      {open && (
        <div className="menu__list doctabs__menu" role="menu" aria-label="Close several tabs">
          <CloseItems
            infos={infos}
            target={target}
            onChoose={(action) => {
              close();
              onChoose(action, target);
            }}
          />
        </div>
      )}
    </div>
  );
}

/** The menu a right click on a tab opens, at the pointer. */
function TabContextMenu({
  menu,
  infos,
  onChoose,
  onClose,
}: {
  readonly menu: { readonly id: string; readonly x: number; readonly y: number };
  readonly infos: readonly TabInfo[];
  readonly onChoose: (action: TabCloseAction) => void;
  readonly onClose: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    ref.current?.querySelector<HTMLElement>('button:not(:disabled)')?.focus();
    const away = (e: MouseEvent): void => {
      if (ref.current !== null && !ref.current.contains(e.target as Node)) onClose();
    };
    const esc = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('mousedown', away);
    document.addEventListener('keydown', esc);
    window.addEventListener('resize', onClose);
    window.addEventListener('blur', onClose);
    return () => {
      document.removeEventListener('mousedown', away);
      document.removeEventListener('keydown', esc);
      window.removeEventListener('resize', onClose);
      window.removeEventListener('blur', onClose);
    };
  }, [onClose]);
  // Kept inside the window: a tab at the right edge would open it off-screen.
  const left = Math.max(8, Math.min(menu.x, window.innerWidth - MENU_WIDTH));
  const top = Math.max(8, Math.min(menu.y, window.innerHeight - 200));
  return (
    <div
      ref={ref}
      className="menu__list doctabs__menu doctabs__menu--context"
      role="menu"
      aria-label="Tab"
      style={{ left, top }}
    >
      <CloseItems infos={infos} target={menu.id} onChoose={onChoose} />
    </div>
  );
}

function ConfirmClose({
  count,
  dirty,
  onCancel,
  onConfirm,
}: {
  readonly count: number;
  readonly dirty: number;
  readonly onCancel: () => void;
  readonly onConfirm: () => void;
}) {
  const cancel = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    cancel.current?.focus();
    const esc = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') onCancel();
    };
    document.addEventListener('keydown', esc);
    return () => {
      document.removeEventListener('keydown', esc);
    };
  }, [onCancel]);
  return (
    <div className="dialog-backdrop">
      <div
        className="dialog"
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="close-tabs-title"
        aria-describedby="close-tabs-body"
      >
        <h2 id="close-tabs-title" className="dialog__title">
          {count === 1 ? 'Close this tab?' : `Close ${String(count)} tabs?`}
        </h2>
        <p id="close-tabs-body" className="dialog__body">
          {count === 1 ? 'It has' : dirty === 1 ? '1 of them has' : `${String(dirty)} of them have`}{' '}
          changes that were not downloaded (the dot after the name). Closing keeps the work in this
          browser, under Recent files, but it is not in a file until you download it.
        </p>
        <div className="dialog__actions">
          <button ref={cancel} type="button" className="button" onClick={onCancel}>
            Cancel
          </button>
          <button type="button" className="button button--primary" onClick={onConfirm}>
            {count === 1 ? 'Close tab' : 'Close tabs'}
          </button>
        </div>
      </div>
    </div>
  );
}

function tabClass(active: boolean): string {
  return `doctabs__tab${active ? ' doctabs__tab--active' : ''}`;
}

interface TabProps {
  readonly state: DocumentState;
  readonly active: boolean;
  /** Which side of this tab a dragged one would land on, if on this tab. */
  readonly drop: 'before' | 'after' | null;
  readonly onDragStart: () => void;
  readonly onDragOver: (after: boolean) => void;
  readonly onDrop: () => void;
  readonly onDragEnd: () => void;
  /** The close menu was asked for at this point (right click or long press). */
  readonly onMenu: (x: number, y: number) => void;
}

/** The MIME type a dragged tab carries, so nothing else dropped here is taken for one. */
const TAB_TYPE = 'application/x-plasmidpop-tab';

function DocumentTab({
  state,
  active,
  drop,
  onDragStart,
  onDragOver,
  onDrop,
  onDragEnd,
  onMenu,
}: TabProps) {
  const name = state.history.present.name;
  const dirty = isDirty(state);
  const isTab = (e: DragEvent): boolean => e.dataTransfer.types.includes(TAB_TYPE);
  return (
    <div
      className={`${tabClass(active)}${drop === null ? '' : ` doctabs__tab--drop-${drop}`}`}
      draggable
      onDragStart={(e) => {
        e.dataTransfer.setData(TAB_TYPE, state.documentId);
        e.dataTransfer.effectAllowed = 'move';
        onDragStart();
      }}
      onDragOver={(e) => {
        if (!isTab(e)) return;
        // Claimed, so the app does not take it for a file being dropped.
        e.preventDefault();
        e.dataTransfer.dropEffect = 'move';
        const box = e.currentTarget.getBoundingClientRect();
        onDragOver(e.clientX > box.left + box.width / 2);
      }}
      onDrop={(e) => {
        if (!isTab(e)) return;
        e.preventDefault();
        onDrop();
      }}
      onDragEnd={onDragEnd}
      onContextMenu={(e) => {
        e.preventDefault();
        onMenu(e.clientX, e.clientY);
      }}
    >
      <button
        type="button"
        role="tab"
        className={`doctabs__name${state.scratch ? ' doctabs__name--unkept' : ''}`}
        aria-selected={active}
        data-tip={
          (state.fileName === null ? name : `${name}\n${state.fileName}`) +
          (state.scratch
            ? '\nUnkept: removed after a while unless you edit, download or keep it (File ▸ Keep)'
            : '')
        }
        onClick={() => {
          editorStore.activateDocument(state.documentId);
        }}
      >
        {name}
        {dirty && (
          <span className="doctabs__dirty" data-tip="Changed since the last download">
            {' '}
            •
          </span>
        )}
      </button>
      <button
        type="button"
        className="doctabs__close"
        aria-label={`Close ${name}`}
        data-tip="Close this tab (the document stays stored in this browser)"
        onClick={() => {
          editorStore.closeDocument(state.documentId);
        }}
      >
        <svg viewBox="0 0 16 16" aria-hidden="true">
          <path d="M4.5 4.5l7 7M11.5 4.5l-7 7" />
        </svg>
      </button>
    </div>
  );
}
