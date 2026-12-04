// @vitest-environment jsdom
import { act, fireEvent, render, screen } from '@testing-library/react';

import { SeqDocument } from '@/core';

import { editorStore } from '../state/editorStore';
import { PHONE_QUERY, VIEW_MENU_QUERY } from '../state/layout';
import { useEditorState } from '../state/useEditorStore';
import { useViewShortcuts } from '../state/useViewShortcuts';
import { Toolbar } from './Toolbar';

const PLASMID = SeqDocument.create({
  name: 'pTest',
  sequence: 'ATGCGTACGTTAGCCATGGATCCGAATTCAAGCTTGGTACC',
  topology: 'circular',
});

/** The toolbar and the Alt shortcuts over whatever document is in front, as the app has them. */
function Bar() {
  const state = useEditorState();
  useViewShortcuts();
  return <Toolbar doc={state.history?.present ?? null} />;
}

/** Answers the media queries named in `matching` and no others. */
function mockMedia(matching: readonly string[]): void {
  Object.defineProperty(window, 'matchMedia', {
    value: (query: string): MediaQueryList =>
      ({
        matches: matching.includes(query),
        media: query,
        onchange: null,
        addEventListener: () => undefined,
        removeEventListener: () => undefined,
        addListener: () => undefined,
        removeListener: () => undefined,
        dispatchEvent: () => false,
      }) as MediaQueryList,
    configurable: true,
    writable: true,
  });
}

const real = Object.getOwnPropertyDescriptor(window, 'matchMedia');

function open(doc: SeqDocument = PLASMID): void {
  act(() => {
    editorStore.closeAllDocuments();
    editorStore.openDocument(doc, 'pTest.gb');
    editorStore.setView('both');
  });
}

afterEach(() => {
  if (real === undefined) Reflect.deleteProperty(window, 'matchMedia');
  else Object.defineProperty(window, 'matchMedia', real);
});

describe('the view switch below 900 px is a menu (#495)', () => {
  beforeEach(() => {
    mockMedia([VIEW_MENU_QUERY]);
    open();
  });

  it('is one button named for the view in front, and no three-way control', () => {
    render(<Bar />);
    expect(screen.queryByRole('group', { name: 'View' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Sequence' })).toBeNull();
    const button = screen.getByRole('button', { name: 'View: Both' });
    expect(button).toHaveAttribute('aria-haspopup', 'menu');
    expect(button).toHaveAttribute('aria-expanded', 'false');
    expect(button.querySelector('svg.toolbar__icon')).not.toBeNull();
    expect(button.getAttribute('data-tip')).toMatch(
      /^View: Both\..*Alt\+V steps through the three/,
    );
    expect(screen.queryByRole('menu', { name: 'View' })).toBeNull();
  });

  it('lists Sequence, Map and Both with a check on the current one', () => {
    render(<Bar />);
    fireEvent.click(screen.getByRole('button', { name: 'View: Both' }));
    expect(screen.getByRole('button', { name: 'View: Both' })).toHaveAttribute(
      'aria-expanded',
      'true',
    );
    const items = screen.getAllByRole('menuitemradio');
    expect(items.map((i) => i.textContent)).toEqual(['Sequence', 'Map', 'Both✓']);
    expect(items.map((i) => i.getAttribute('aria-checked'))).toEqual(['false', 'false', 'true']);
    expect(screen.getByRole('menu', { name: 'View' })).toHaveTextContent('Alt+V steps through');
  });

  it('chooses a view, closes, and the button follows', () => {
    render(<Bar />);
    fireEvent.click(screen.getByRole('button', { name: 'View: Both' }));
    fireEvent.click(screen.getByRole('menuitemradio', { name: 'Map' }));
    expect(editorStore.getState().view).toBe('map');
    expect(screen.queryByRole('menu', { name: 'View' })).toBeNull();
    expect(screen.getByRole('button', { name: 'View: Map' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'View: Map' }));
    expect(screen.getByRole('menuitemradio', { name: /^Map/ })).toHaveAttribute(
      'aria-checked',
      'true',
    );
  });

  it('draws a different icon for each view', () => {
    render(<Bar />);
    const iconFor = (name: string): string | null =>
      screen
        .getByRole('button', { name })
        .querySelector('svg.toolbar__icon path')
        ?.getAttribute('d') ?? null;
    const drawn = [iconFor('View: Both')];
    act(() => {
      editorStore.setView('map');
    });
    drawn.push(iconFor('View: Map'));
    act(() => {
      editorStore.setView('sequence');
    });
    drawn.push(iconFor('View: Sequence'));
    expect(new Set(drawn).size).toBe(3);
    expect(drawn).not.toContain(null);
  });

  it('closes with Escape and is reached by Tab and Enter like the other menus', () => {
    render(<Bar />);
    const button = screen.getByRole('button', { name: 'View: Both' });
    fireEvent.click(button);
    expect(screen.getByRole('menu', { name: 'View' })).toBeInTheDocument();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('menu', { name: 'View' })).toBeNull();
    // Its items are buttons, so Enter or Space on one is a click.
    for (const item of ['Sequence', 'Map', 'Both']) {
      fireEvent.click(screen.getByRole('button', { name: /^View:/ }));
      expect(screen.getByRole('menuitemradio', { name: new RegExp(`^${item}`) }).tagName).toBe(
        'BUTTON',
      );
      fireEvent.keyDown(document, { key: 'Escape' });
    }
  });

  it('keeps Alt+V stepping through the three, and the button follows', () => {
    render(<Bar />);
    const alt = (): boolean => fireEvent.keyDown(window, { code: 'KeyV', altKey: true });
    alt();
    expect(editorStore.getState().view).toBe('sequence');
    expect(screen.getByRole('button', { name: 'View: Sequence' })).toBeInTheDocument();
    alt();
    expect(editorStore.getState().view).toBe('map');
    alt();
    expect(editorStore.getState().view).toBe('both');
    expect(screen.getByRole('button', { name: 'View: Both' })).toBeInTheDocument();
  });

  it('is left out for a protein, which has no map to choose', () => {
    open(SeqDocument.create({ name: 'pProt', sequence: 'MKVLAAGIVG', alphabet: 'protein' }));
    render(<Bar />);
    expect(screen.queryByRole('button', { name: /^View:/ })).toBeNull();
    expect(screen.queryByRole('group', { name: 'View' })).toBeNull();
  });
});

describe('the view switch from 900 px up is the three-way control (#495)', () => {
  it('has the three buttons and no menu', () => {
    mockMedia([]);
    open();
    render(<Bar />);
    expect(screen.getByRole('group', { name: 'View' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Both' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.queryByRole('button', { name: /^View:/ })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Map' }));
    expect(editorStore.getState().view).toBe('map');
  });

  it('keeps Alt+V working with the three buttons', () => {
    mockMedia([]);
    open();
    render(<Bar />);
    fireEvent.keyDown(window, { code: 'KeyV', altKey: true });
    expect(screen.getByRole('button', { name: 'Sequence' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
  });
});

describe('the phone keeps its own tabs (#495)', () => {
  it('has neither the control nor the menu in its toolbar', () => {
    mockMedia([PHONE_QUERY, VIEW_MENU_QUERY]);
    open();
    render(<Bar />);
    expect(screen.queryByRole('group', { name: 'View' })).toBeNull();
    expect(screen.queryByRole('button', { name: /^View:/ })).toBeNull();
  });
});

describe('the query is where the stylesheet has the toolbar change', () => {
  it('stops one pixel under the 900 px the three-way control returns at', () => {
    expect(VIEW_MENU_QUERY).toBe('(max-width: 899px)');
  });
});
