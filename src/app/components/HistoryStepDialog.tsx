import { useEffect, useMemo, useRef } from 'react';
import { createPortal } from 'react-dom';

import { type SeqDocument, diffDocuments, isUnchanged } from '@/core';

import { DiffReview } from './DiffReview';

interface Props {
  /** The state before the step. */
  readonly before: SeqDocument;
  /** The state the step led to, whose coordinates the review is in. */
  readonly after: SeqDocument;
  /** Which step it is: its number, and its name when it has one. */
  readonly title: string;
  /** What the step was, as the History list labels it. */
  readonly label: string;
  /**
   * What the pair is: one `step` (before it against after it), a state
   * against the document `now`, or the molecule as `made` against the
   * document now (item 162). `title` then names the state.
   */
  readonly mode?: 'step' | 'now' | 'made';
  readonly onClose: () => void;
}

/**
 * What one step of the History changed (#4): the state before it against the
 * state after it, read as the download review and Compare with… read a pair
 * of documents, through the same `DiffReview`. Nothing is changed and nothing
 * is jumped to; Close or Escape puts it away.
 */
export function HistoryStepDialog({ before, after, title, label, mode = 'step', onClose }: Props) {
  const closeRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    closeRef.current?.focus();
    const esc = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', esc);
    return () => {
      document.removeEventListener('keydown', esc);
    };
  }, [onClose]);

  const diff = useMemo(() => diffDocuments(before, after), [before, after]);
  const changes = isUnchanged(diff) ? null : diff;

  // Out of the sidebar, so nothing it sets on its boxes can hold the dialog in.
  return createPortal(
    <div className="dialog-backdrop">
      <div
        className="dialog dialog--wide"
        role="dialog"
        aria-modal="true"
        aria-labelledby="history-step-title"
        aria-describedby="history-step-body"
      >
        <h2 id="history-step-title" className="dialog__title">
          {mode === 'step'
            ? `What ${title} changed`
            : mode === 'now'
              ? `Changed since ${title}`
              : 'Changed since it was made'}
        </h2>
        <p id="history-step-body" className="dialog__body">
          {mode === 'step' ? (
            <>
              <strong>{label}</strong>: the document just before this step compared with just after
              it, in the coordinates of after.
            </>
          ) : mode === 'now' ? (
            <>
              <strong>{label}</strong>: the document as it was in that state compared with the
              document now, in the coordinates of now.
            </>
          ) : (
            <>
              <strong>{label}</strong>: the molecule as it was made, found in this document’s
              history ({title}), compared with the document now, in the coordinates of now.
            </>
          )}{' '}
          Nothing is changed or undone by looking.
        </p>
        <div className="save-review">
          {changes === null ? (
            <p className="save-review__empty">
              Nothing that the review shows: the same {after.length.toLocaleString()} bp, the same
              features and the same name.{' '}
              {mode === 'step'
                ? 'The step changed something else about the document, such as its description or its ends.'
                : 'If the two differ, it is in something else about the document, such as its description or its ends.'}
            </p>
          ) : (
            <DiffReview doc={after} baseline={before} diff={changes} />
          )}
        </div>
        <div className="dialog__actions">
          <button ref={closeRef} type="button" className="button button--primary" onClick={onClose}>
            Close
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
