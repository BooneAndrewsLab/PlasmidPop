// @vitest-environment jsdom
import { act, fireEvent, render, screen, within } from '@testing-library/react';

import { SeqDocument } from '@/core';

import { editorStore } from '../state/editorStore';
import { DocumentTabs } from './DocumentTabs';

/** The tab strip's close menus (#490). */

function doc(name: string): SeqDocument {
  return SeqDocument.create({ name, sequence: 'ACGTACGTACGT', topology: 'linear' });
}

function names(): string[] {
  return editorStore.getState().documents.map((d) => d.history.present.name);
}

function edit(id: string): void {
  act(() => {
    editorStore.activateDocument(id);
    editorStore.apply({ type: 'insert', position: 1, text: 'TT' });
  });
}

let ids: { a: string; b: string; c: string; d: string };

beforeEach(() => {
  act(() => {
    editorStore.closeAllDocuments();
    ids = {
      a: editorStore.openDocument(doc('a'), 'a.gb'),
      b: editorStore.openDocument(doc('b'), 'b.gb', [], { scratch: true }),
      c: editorStore.openDocument(doc('c'), 'c.gb'),
      d: editorStore.openDocument(doc('d'), 'd.gb', [], { scratch: true }),
    };
    editorStore.activateDocument(ids.c);
  });
});

function contextMenu(name: string): HTMLElement {
  fireEvent.contextMenu(screen.getByRole('tab', { name: new RegExp(`^${name}`) }));
  return screen.getByRole('menu', { name: 'Tab' });
}

describe('the tab context menu', () => {
  it('opens on a right click and closes the tabs to the right', () => {
    render(<DocumentTabs />);
    fireEvent.click(
      within(contextMenu('b')).getByRole('menuitem', { name: 'Close tabs to the right' }),
    );
    expect(names()).toEqual(['a', 'b']);
    expect(screen.queryByRole('menu')).toBeNull();
  });

  it('closes other tabs and leaves the stored documents alone', () => {
    render(<DocumentTabs />);
    fireEvent.click(within(contextMenu('a')).getByRole('menuitem', { name: 'Close other tabs' }));
    expect(names()).toEqual(['a']);
    expect(editorStore.getState().documentId).toBe(ids.a);
  });

  it('closes unkept tabs only', () => {
    render(<DocumentTabs />);
    fireEvent.click(within(contextMenu('a')).getByRole('menuitem', { name: 'Close unkept tabs' }));
    expect(names()).toEqual(['a', 'c']);
  });

  it('closes just the one tab without asking when it has no edits', () => {
    render(<DocumentTabs />);
    fireEvent.click(within(contextMenu('b')).getByRole('menuitem', { name: 'Close tab' }));
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(names()).toEqual(['a', 'c', 'd']);
  });

  it('asks before Close tab on a tab with unsent edits', () => {
    edit(ids.b);
    render(<DocumentTabs />);
    fireEvent.click(within(contextMenu('b')).getByRole('menuitem', { name: 'Close tab' }));
    const ask = screen.getByRole('alertdialog');
    expect(ask).toHaveTextContent('Close this tab?');
    expect(ask).toHaveTextContent('It has changes');
    fireEvent.click(within(ask).getByRole('button', { name: 'Cancel' }));
    expect(names()).toHaveLength(4);
    fireEvent.click(within(contextMenu('b')).getByRole('menuitem', { name: 'Close tab' }));
    fireEvent.click(screen.getByRole('button', { name: 'Close tab' }));
    expect(names()).toEqual(['a', 'c', 'd']);
  });

  it('disables what has nothing to close', () => {
    render(<DocumentTabs />);
    const m = contextMenu('d');
    expect(within(m).getByRole('menuitem', { name: 'Close tabs to the right' })).toBeDisabled();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('menu')).toBeNull();
  });

  it('closes without asking when no closing tab holds unsent edits', () => {
    render(<DocumentTabs />);
    fireEvent.click(within(contextMenu('a')).getByRole('menuitem', { name: 'Close all tabs' }));
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(names()).toEqual([]);
  });

  it('asks first when a closing tab holds unsent edits, and Cancel keeps all', () => {
    edit(ids.b);
    render(<DocumentTabs />);
    fireEvent.click(within(contextMenu('a')).getByRole('menuitem', { name: 'Close other tabs' }));
    const ask = screen.getByRole('alertdialog');
    expect(ask).toHaveTextContent('1 of them has changes');
    fireEvent.click(within(ask).getByRole('button', { name: 'Cancel' }));
    expect(names()).toHaveLength(4);
    fireEvent.click(within(contextMenu('a')).getByRole('menuitem', { name: 'Close other tabs' }));
    fireEvent.click(screen.getByRole('button', { name: 'Close tabs' }));
    expect(names()).toEqual(['a']);
  });
});

describe('the menu at the end of the strip', () => {
  it('acts on the tab in front', () => {
    render(<DocumentTabs />);
    fireEvent.click(screen.getByRole('button', { name: 'Close several tabs' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Close tabs to the right' }));
    expect(names()).toEqual(['a', 'b', 'c']);
  });

  it('offers only the whole-strip actions while the file list is in front', () => {
    act(() => {
      editorStore.showFiles();
    });
    render(<DocumentTabs />);
    fireEvent.click(screen.getByRole('button', { name: 'Close several tabs' }));
    expect(screen.getByRole('menuitem', { name: 'Close other tabs' })).toBeDisabled();
    fireEvent.click(screen.getByRole('menuitem', { name: 'Close all tabs' }));
    expect(names()).toEqual([]);
  });
});

describe('closeDocuments', () => {
  it('brings the nearest tab left standing forward when the front one goes', () => {
    act(() => {
      editorStore.activateDocument(ids.b);
      editorStore.closeDocuments([ids.b, ids.c]);
    });
    expect(editorStore.getState().documentId).toBe(ids.d);
    act(() => {
      editorStore.closeDocuments([ids.d]);
    });
    expect(editorStore.getState().documentId).toBe(ids.a);
  });
});
