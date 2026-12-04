// @vitest-environment jsdom
import { act, fireEvent, render, screen, within } from '@testing-library/react';

import { type DocumentSummary } from '@/storage';

import { editorStore } from '../state/editorStore';
import { persistence } from '../state/persistence';
import { MAX_OPEN_AT_ONCE } from './BrowseFilesDialog';
import { EmptyState } from './EmptyState';

const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.now();

function row(id: string, over: Partial<DocumentSummary> = {}): DocumentSummary {
  return {
    id,
    name: id,
    fileName: null,
    length: 100,
    topology: 'circular',
    alphabet: 'nucleotide',
    featureCount: 0,
    kind: 'file',
    updatedAt: Date.now() - 1000,
    ...over,
  };
}

async function browse(rows: DocumentSummary[]): Promise<HTMLElement> {
  vi.spyOn(persistence, 'pruneScratch').mockResolvedValue(0);
  vi.spyOn(persistence, 'listStored').mockResolvedValue(rows);
  render(<EmptyState />);
  await act(() => Promise.resolve());
  await act(() => Promise.resolve());
  fireEvent.click(screen.getByRole('button', { name: 'Browse all files…' }));
  return screen.getByRole('dialog', { name: 'All files' });
}

const tick = (dialog: HTMLElement, name: string, init: MouseEventInit = {}): void => {
  fireEvent.click(within(dialog).getByLabelText(`Select ${name}`), init);
};

/** The documents whose boxes are ticked, in the order listed. */
const ticked = (dialog: HTMLElement): string[] =>
  within(dialog)
    .getAllByRole('checkbox')
    .filter((c) => (c as HTMLInputElement).checked)
    .map((c) => (c.getAttribute('aria-label') ?? '').replace('Select ', ''));

const press = (dialog: HTMLElement, name: string | RegExp): void => {
  fireEvent.click(within(dialog).getByRole('button', { name }));
};

// Newest first: a is the newest, e the oldest.
const five = ['a', 'b', 'c', 'd', 'e'].map((id, i) => row(id, { updatedAt: NOW - i * 1000 }));

afterEach(() => {
  vi.restoreAllMocks();
  editorStore.dismissRemovalNotice();
});

describe('Browse all files: selection that scales (#491, stage B)', () => {
  it('says how many of those shown are selected, and says nothing with none', async () => {
    const dialog = await browse(five);
    expect(within(dialog).getByRole('status')).not.toHaveTextContent('selected');
    tick(dialog, 'b');
    tick(dialog, 'c');
    expect(within(dialog).getByRole('status')).toHaveTextContent('2 of 5 selected');
    fireEvent.change(within(dialog).getByRole('searchbox'), { target: { value: 'b' } });
    expect(within(dialog).getByRole('status')).toHaveTextContent('1 of 1 selected');
  });

  it('ticks a range with Shift-click, from the last row ticked, either way round', async () => {
    const dialog = await browse(five);
    tick(dialog, 'b');
    tick(dialog, 'd', { shiftKey: true });
    expect(ticked(dialog)).toEqual(['b', 'c', 'd']);
    // The range now starts at d: Shift-click above it ticks up to b..a.
    tick(dialog, 'a', { shiftKey: true });
    expect(ticked(dialog)).toEqual(['a', 'b', 'c', 'd']);
  });

  it('unticks a range when the row clicked is being unticked', async () => {
    const dialog = await browse(five);
    press(dialog, 'Select all shown');
    tick(dialog, 'b');
    tick(dialog, 'd', { shiftKey: true });
    expect(ticked(dialog)).toEqual(['a', 'e']);
  });

  it('takes a Shift-click with nothing ticked before it as one row', async () => {
    const dialog = await browse(five);
    tick(dialog, 'c', { shiftKey: true });
    expect(ticked(dialog)).toEqual(['c']);
  });

  it('follows the rows as sorted', async () => {
    const lengths = [10, 50, 20, 40, 30];
    const dialog = await browse(five.map((d, i) => ({ ...d, length: lengths[i] ?? 0 })));
    // By size, largest first: b, d, e, c, a.
    fireEvent.change(within(dialog).getByRole('combobox', { name: 'Sort by' }), {
      target: { value: 'size' },
    });
    tick(dialog, 'b');
    tick(dialog, 'e', { shiftKey: true });
    expect(ticked(dialog).sort()).toEqual(['b', 'd', 'e']);
  });

  it('runs through a group of products in the order shown', async () => {
    const made = (id: string, updatedAt: number) =>
      row(id, {
        kind: 'scratch',
        fileName: null,
        updatedAt,
        parentChecksum: 'cdseguid=P',
        parentName: 'P',
      });
    const dialog = await browse([
      row('top', { updatedAt: NOW }),
      made('m1', NOW - 1),
      made('m2', NOW - 2),
      row('tail', { updatedAt: NOW - 3 }),
    ]);
    tick(dialog, 'top');
    tick(dialog, 'tail', { shiftKey: true });
    // The box of the group is ticked with its products.
    expect(ticked(dialog).sort()).toEqual(['m1', 'm2', 'tail', 'the 2 products of P', 'top']);
    expect(within(dialog).getByRole('status')).toHaveTextContent('4 of 4 selected');
  });

  it('inverts the selection of what is shown', async () => {
    const dialog = await browse(five);
    tick(dialog, 'a');
    tick(dialog, 'b');
    press(dialog, 'Invert selection');
    expect(ticked(dialog)).toEqual(['c', 'd', 'e']);
    press(dialog, 'Invert selection');
    expect(ticked(dialog)).toEqual(['a', 'b']);
  });

  it('inverts only within a search, leaving the rest alone', async () => {
    const dialog = await browse(five);
    tick(dialog, 'a');
    fireEvent.change(within(dialog).getByRole('searchbox'), { target: { value: 'b' } });
    press(dialog, 'Invert selection');
    fireEvent.change(within(dialog).getByRole('searchbox'), { target: { value: '' } });
    expect(ticked(dialog)).toEqual(['a', 'b']);
  });

  it('selects the unkept documents, adding to what is ticked', async () => {
    const rows = [
      row('k1'),
      row('s1', { kind: 'scratch', fileName: null }),
      row('k2'),
      row('s2', { kind: 'scratch', fileName: null }),
    ];
    const dialog = await browse(rows);
    tick(dialog, 'k1');
    press(dialog, 'Select unkept');
    expect(ticked(dialog)).toEqual(['k1', 's1', 's2']);
  });

  it('has nothing to select unkept or old when there are none', async () => {
    const dialog = await browse(five);
    expect(within(dialog).getByRole('button', { name: 'Select unkept' })).toBeDisabled();
    expect(
      within(dialog).getByRole('button', { name: /Select not updated in 30 days/ }),
    ).toBeDisabled();
  });

  it('selects what was last updated 30 days ago or more', async () => {
    const dialog = await browse([
      row('fresh'),
      row('month', { updatedAt: Date.now() - 31 * DAY }),
      row('year', { updatedAt: Date.now() - 400 * DAY }),
    ]);
    press(dialog, /Select not updated in 30 days/);
    expect(ticked(dialog)).toEqual(['month', 'year']);
  });

  it('acts only on rows that are shown: a tick the search hides is not removed', async () => {
    const remove = vi.spyOn(persistence, 'removeStoredWithUndo').mockResolvedValue(1);
    const dialog = await browse(five);
    tick(dialog, 'a');
    tick(dialog, 'b');
    fireEvent.change(within(dialog).getByRole('searchbox'), { target: { value: 'b' } });
    press(dialog, 'Remove selected');
    await act(() => Promise.resolve());
    await act(() => Promise.resolve());
    expect(remove).toHaveBeenCalledWith(['b'], 'Removed "b".');
  });

  it('clears the ticks and the range start when the folder in view changes', async () => {
    const rows = [row('a', { folder: 'F' }), row('b', { folder: 'F' }), row('c'), row('d')];
    const dialog = await browse(rows);
    tick(dialog, 'c');
    fireEvent.click(within(dialog).getByRole('button', { name: /^F\d/ }));
    expect(ticked(dialog)).toEqual([]);
    fireEvent.click(within(dialog).getByRole('button', { name: /^All/ }));
    // The range has no start now: a Shift-click is the one row.
    tick(dialog, 'd', { shiftKey: true });
    expect(ticked(dialog)).toEqual(['d']);
  });
});

describe('Browse all files: Download as ZIP and Open in tabs (#491, stage B)', () => {
  it('are off with nothing selected', async () => {
    const dialog = await browse(five);
    expect(within(dialog).getByRole('button', { name: 'Download as ZIP' })).toBeDisabled();
    expect(within(dialog).getByRole('button', { name: 'Open selected in tabs' })).toBeDisabled();
  });

  it('downloads the selected documents as a ZIP, in the order shown', async () => {
    const zip = vi.spyOn(persistence, 'downloadStoredZip').mockResolvedValue('x.zip');
    const notice = vi.spyOn(editorStore, 'noteDownload');
    const dialog = await browse(five);
    tick(dialog, 'd');
    tick(dialog, 'b');
    press(dialog, 'Download as ZIP');
    await act(() => Promise.resolve());
    expect(zip.mock.calls[0]?.[0].map((d) => d.id)).toEqual(['b', 'd']);
    expect(notice).toHaveBeenCalledWith('x.zip');
  });

  it('reports a ZIP that could not be made', async () => {
    vi.spyOn(persistence, 'downloadStoredZip').mockRejectedValue(new Error('disk full'));
    const dialog = await browse(five);
    tick(dialog, 'a');
    press(dialog, 'Download as ZIP');
    await act(() => Promise.resolve());
    await act(() => Promise.resolve());
    expect(editorStore.getState().error).toBe('Could not make the ZIP: disk full');
    act(() => {
      editorStore.dismissError();
    });
  });

  it('opens the selected documents in tabs', async () => {
    const open = vi.spyOn(persistence, 'openStoredMany').mockResolvedValue();
    const dialog = await browse(five);
    tick(dialog, 'c');
    tick(dialog, 'a');
    press(dialog, 'Open selected in tabs');
    await act(() => Promise.resolve());
    expect(open).toHaveBeenCalledWith(['a', 'c']);
    expect(within(dialog).queryByText(/Narrow the selection/)).toBeNull();
  });

  it('opens only the first few of a large selection, and says so before it does', async () => {
    const open = vi.spyOn(persistence, 'openStoredMany').mockResolvedValue();
    const many = Array.from({ length: MAX_OPEN_AT_ONCE + 2 }, (_, i) =>
      row(`d${String(i).padStart(2, '0')}`, { updatedAt: NOW - i * 1000 }),
    );
    const dialog = await browse(many);
    press(dialog, 'Select all shown');
    expect(dialog).toHaveTextContent(
      `Open selected in tabs opens the first ${MAX_OPEN_AT_ONCE.toString()} of the ${many.length.toString()} selected`,
    );
    press(dialog, `Open first ${MAX_OPEN_AT_ONCE.toString()} in tabs`);
    await act(() => Promise.resolve());
    expect(open).toHaveBeenCalledWith(many.slice(0, MAX_OPEN_AT_ONCE).map((d) => d.id));
  });
});
