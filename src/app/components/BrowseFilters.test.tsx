// @vitest-environment jsdom
import { says } from '@/test/tagMessage';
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
    updatedAt: NOW - 1000,
    ...over,
  };
}

const made = (id: string, parent: string, over: Partial<DocumentSummary> = {}): DocumentSummary =>
  row(id, {
    kind: 'scratch',
    parentChecksum: `cdseguid=${parent}`,
    parentName: parent,
    ...over,
  });

async function browse(rows: DocumentSummary[]): Promise<HTMLElement> {
  vi.spyOn(persistence, 'pruneScratch').mockResolvedValue(0);
  vi.spyOn(persistence, 'listStored').mockResolvedValue(rows);
  render(<EmptyState />);
  await act(() => Promise.resolve());
  await act(() => Promise.resolve());
  fireEvent.click(screen.getByRole('button', { name: 'Browse all files…' }));
  return screen.getByRole('dialog', { name: 'All files' });
}

const press = (dialog: HTMLElement, name: string | RegExp): void => {
  fireEvent.click(within(dialog).getByRole('button', { name }));
};

/** Opens the Filters panel and sets one of its menus by its label. */
const filterBy = (dialog: HTMLElement, label: string, value: string): void => {
  if (within(dialog).queryByRole('group', { name: 'Filters' }) === null) press(dialog, /^Filters/);
  fireEvent.change(within(dialog).getByRole('combobox', { name: label }), { target: { value } });
};

/** Lets what a click set going (a store call, then the list read again) finish inside act. */
const settle = async (): Promise<void> => {
  for (let i = 0; i < 3; i++) await act(() => Promise.resolve());
};

const listed = (dialog: HTMLElement): string[] =>
  within(dialog)
    .getAllByRole('checkbox')
    .map((c) => (c.getAttribute('aria-label') ?? '').replace('Select ', ''));

const lib = [
  row('plasmid', { updatedAt: NOW - 2 * DAY }),
  row('plasmid2', { updatedAt: NOW - 40 * DAY }),
  row('linear', { topology: 'linear', updatedAt: NOW - 10 * DAY }),
  row('prot', { alphabet: 'protein', topology: 'linear', updatedAt: NOW - 3 * DAY }),
];

afterEach(() => {
  vi.restoreAllMocks();
  editorStore.dismissRemovalNotice();
});

describe('Browse all files: filters (#491, stage C)', () => {
  it('keeps the filters behind a Filters button, and says how many are on', async () => {
    const dialog = await browse(lib);
    expect(within(dialog).queryByRole('group', { name: 'Filters' })).toBeNull();
    expect(within(dialog).queryByRole('button', { name: 'Clear filters' })).toBeNull();
    press(dialog, 'Filters');
    expect(within(dialog).getByRole('button', { name: 'Filters' })).toHaveAttribute(
      'aria-expanded',
      'true',
    );
    fireEvent.change(within(dialog).getByRole('combobox', { name: 'Molecule' }), {
      target: { value: 'protein' },
    });
    expect(within(dialog).getByRole('button', { name: 'Filters (1)' })).toBeInTheDocument();
    expect(listed(dialog)).toEqual(['prot']);
    expect(within(dialog).getByRole('status')).toHaveTextContent('1 document of 4');
  });

  it('filters by molecule and topology, proteins out of a topology', async () => {
    const dialog = await browse(lib);
    filterBy(dialog, 'Molecule', 'dna');
    expect(listed(dialog).sort()).toEqual(['linear', 'plasmid', 'plasmid2']);
    filterBy(dialog, 'Molecule', 'any');
    filterBy(dialog, 'Topology', 'circular');
    expect(listed(dialog).sort()).toEqual(['plasmid', 'plasmid2']);
    filterBy(dialog, 'Topology', 'linear');
    expect(listed(dialog)).toEqual(['linear']);
  });

  it('filters by when a document was last updated', async () => {
    const dialog = await browse(lib);
    filterBy(dialog, 'Last updated', 'week');
    expect(listed(dialog).sort()).toEqual(['plasmid', 'prot']);
    filterBy(dialog, 'Last updated', 'older');
    expect(listed(dialog)).toEqual(['plasmid2']);
  });

  it('filters to one made-from family, kept and unkept, and offers only families of two or more', async () => {
    const dialog = await browse([
      made('u1', 'A'),
      made('u2', 'A'),
      row('kept', { parentChecksum: 'cdseguid=A', parentName: 'A' }),
      made('b1', 'B'),
      row('free'),
    ]);
    press(dialog, 'Filters');
    const menu = within(dialog).getByRole('combobox', { name: 'Made from' });
    expect(
      within(menu)
        .getAllByRole('option')
        .map((o) => o.textContent),
    ).toEqual(['Any parent', 'A (3)']);
    fireEvent.change(menu, { target: { value: 'cdseguid=A' } });
    // The two unkept products group (the group's own box is listed first), the kept one is a row.
    expect(listed(dialog).sort()).toEqual(['kept', 'the 2 products of A', 'u1', 'u2']);
  });

  it('has no Made from menu while no two documents share a parent', async () => {
    const dialog = await browse([made('b1', 'B'), row('free')]);
    press(dialog, 'Filters');
    expect(within(dialog).queryByRole('combobox', { name: 'Made from' })).toBeNull();
  });

  it('combines with the search and the sort', async () => {
    const dialog = await browse(lib);
    filterBy(dialog, 'Topology', 'circular');
    fireEvent.change(within(dialog).getByRole('searchbox'), { target: { value: '2' } });
    expect(listed(dialog)).toEqual(['plasmid2']);
    fireEvent.change(within(dialog).getByRole('searchbox'), { target: { value: 'lin' } });
    expect(within(dialog).getByText('No document matches.')).toBeInTheDocument();
    fireEvent.change(within(dialog).getByRole('searchbox'), { target: { value: '' } });
    fireEvent.change(within(dialog).getByRole('combobox', { name: 'Sort by' }), {
      target: { value: 'name' },
    });
    expect(listed(dialog)).toEqual(['plasmid', 'plasmid2']);
  });

  it('combines with the tag chips, counts staying for the whole library', async () => {
    const dialog = await browse([
      row('a', { tags: ['Vectors'] }),
      row('b', { tags: ['Vectors'], topology: 'linear' }),
      row('c'),
    ]);
    press(dialog, 'Vectors2');
    filterBy(dialog, 'Topology', 'linear');
    expect(listed(dialog)).toEqual(['b']);
    expect(within(dialog).getByRole('status')).toHaveTextContent('1 document of 3');
    expect(within(dialog).getByRole('button', { name: 'Vectors2' })).toBeInTheDocument();
  });

  it('clears the search, the filters and the tags with Clear filters', async () => {
    const dialog = await browse([
      row('a', { tags: ['Vectors'] }),
      row('b', { tags: ['Vectors'], topology: 'linear' }),
      row('c', { topology: 'linear' }),
    ]);
    press(dialog, 'Vectors2');
    filterBy(dialog, 'Topology', 'linear');
    fireEvent.change(within(dialog).getByRole('searchbox'), { target: { value: 'b' } });
    expect(listed(dialog)).toEqual(['b']);
    press(dialog, 'Clear filters');
    expect(listed(dialog).sort()).toEqual(['a', 'b', 'c']);
    expect(within(dialog).getByRole('searchbox')).toHaveValue('');
    expect(within(dialog).getByRole('combobox', { name: 'Topology' })).toHaveValue('any');
    expect(within(dialog).getByRole('button', { name: 'Filters' })).toBeInTheDocument();
    expect(within(dialog).queryByRole('button', { name: 'Clear filters' })).toBeNull();
    expect(within(dialog).getByRole('status')).toHaveTextContent(/^3 documents$/);
  });

  it('never lets an action reach a row the filters hide', async () => {
    const remove = vi.spyOn(persistence, 'removeStoredWithUndo').mockResolvedValue(1);
    const dialog = await browse(lib);
    press(dialog, 'Select all shown');
    filterBy(dialog, 'Molecule', 'protein');
    expect(within(dialog).getByRole('status')).toHaveTextContent('1 of 1 selected');
    press(dialog, 'Remove selected');
    await settle();
    expect(remove).toHaveBeenCalledWith(['prot'], 'Removed "prot".');
    // Select all shown, too, adds only what is in view.
    filterBy(dialog, 'Molecule', 'any');
    expect(listed(dialog)).toHaveLength(4);
  });

  it('forgets a family once its documents have gone, instead of showing nothing', async () => {
    const rows = [made('u1', 'A'), made('u2', 'A'), row('free')];
    vi.spyOn(persistence, 'pruneScratch').mockResolvedValue(0);
    const list = vi.spyOn(persistence, 'listStored').mockResolvedValue(rows);
    vi.spyOn(persistence, 'removeStoredWithUndo').mockImplementation(() => {
      list.mockResolvedValue(rows.filter((r) => r.id !== 'u2'));
      return Promise.resolve(1);
    });
    render(<EmptyState />);
    await act(() => Promise.resolve());
    await act(() => Promise.resolve());
    fireEvent.click(screen.getByRole('button', { name: 'Browse all files…' }));
    const dialog = screen.getByRole('dialog', { name: 'All files' });
    filterBy(dialog, 'Made from', 'cdseguid=A');
    expect(listed(dialog).sort()).toEqual(['the 2 products of A', 'u1', 'u2']);
    press(dialog, 'Remove all');
    await act(() => Promise.resolve());
    await act(() => Promise.resolve());
    await act(() => Promise.resolve());
    expect(listed(dialog).sort()).toEqual(['free', 'u1']);
    expect(within(dialog).getByRole('button', { name: 'Filters' })).toBeInTheDocument();
  });
});

describe('Browse all files: actions on a made-from group (#491, stage C)', () => {
  const group = (dialog: HTMLElement, parent: string): HTMLElement =>
    within(dialog)
      .getByText(new RegExp(`products of ${parent}$`))
      .closest('details') as HTMLElement;

  it('keeps and removes the whole group, as before', async () => {
    const keep = vi.spyOn(persistence, 'keepStored').mockResolvedValue();
    const remove = vi.spyOn(persistence, 'removeStoredWithUndo').mockResolvedValue(1);
    const dialog = await browse([made('p1', 'A'), made('p2', 'A')]);
    fireEvent.click(within(group(dialog, 'A')).getByRole('button', { name: 'Keep all' }));
    await settle();
    expect(keep).toHaveBeenCalledWith(['p1', 'p2']);
    fireEvent.click(within(group(dialog, 'A')).getByRole('button', { name: 'Remove all' }));
    await settle();
    expect(remove).toHaveBeenCalledWith(['p1', 'p2'], 'Removed 2 documents.');
  });

  it('opens every product in a tab with Open all', async () => {
    const open = vi.spyOn(persistence, 'openStoredMany').mockResolvedValue();
    const dialog = await browse([
      made('p1', 'A', { updatedAt: NOW - 1000 }),
      made('p2', 'A', { updatedAt: NOW - 2000 }),
      row('other'),
    ]);
    fireEvent.click(within(group(dialog, 'A')).getByRole('button', { name: 'Open all' }));
    await act(() => Promise.resolve());
    expect(open).toHaveBeenCalledWith(['p1', 'p2']);
  });

  it('opens only the first few of a big group, and the button says so', async () => {
    const open = vi.spyOn(persistence, 'openStoredMany').mockResolvedValue();
    const many = Array.from({ length: MAX_OPEN_AT_ONCE + 3 }, (_, i) =>
      made(`p${String(i).padStart(2, '0')}`, 'A', { updatedAt: NOW - i * 1000 }),
    );
    const dialog = await browse(many);
    const label = `Open first ${MAX_OPEN_AT_ONCE.toString()} of ${many.length.toString()}`;
    expect(within(group(dialog, 'A')).queryByRole('button', { name: 'Open all' })).toBeNull();
    fireEvent.click(within(group(dialog, 'A')).getByRole('button', { name: label }));
    await act(() => Promise.resolve());
    expect(open).toHaveBeenCalledWith(many.slice(0, MAX_OPEN_AT_ONCE).map((d) => d.id));
  });

  it('tags the products with the parent name in one click, with the Undo of a tag', async () => {
    const tagStored = vi.spyOn(persistence, 'tagStored').mockResolvedValue(1);
    const dialog = await browse([made('p1', 'pUC19'), made('p2', 'pUC19'), row('other')]);
    fireEvent.click(within(group(dialog, 'pUC19')).getByRole('button', { name: 'Tag family' }));
    await settle();
    expect(tagStored).toHaveBeenCalledWith(
      ['p1', 'p2'],
      'pUC19',
      says(2, 'Tagged 2 documents "pUC19".'),
    );
  });

  it('joins a tag already named like the parent, whatever the case', async () => {
    const tagStored = vi.spyOn(persistence, 'tagStored').mockResolvedValue(1);
    const dialog = await browse([
      made('p1', 'puc19'),
      made('p2', 'puc19'),
      row('other', { tags: ['PUC19'] }),
    ]);
    fireEvent.click(within(group(dialog, 'puc19')).getByRole('button', { name: 'Tag family' }));
    await settle();
    expect(tagStored).toHaveBeenCalledWith(
      ['p1', 'p2'],
      'PUC19',
      says(2, 'Tagged 2 documents "PUC19".'),
    );
  });

  it('acts only on the products a search leaves in the group', async () => {
    const open = vi.spyOn(persistence, 'openStoredMany').mockResolvedValue();
    const remove = vi.spyOn(persistence, 'removeStoredWithUndo').mockResolvedValue(1);
    const dialog = await browse([
      made('p1', 'A', { name: 'ligation 1' }),
      made('p2', 'A', { name: 'ligation 2' }),
      made('p3', 'A', { name: 'colony' }),
    ]);
    fireEvent.change(within(dialog).getByRole('searchbox'), { target: { value: 'ligation' } });
    fireEvent.click(within(group(dialog, 'A')).getByRole('button', { name: 'Open all' }));
    await act(() => Promise.resolve());
    expect(open).toHaveBeenCalledWith(['p1', 'p2']);
    fireEvent.click(within(group(dialog, 'A')).getByRole('button', { name: 'Remove all' }));
    await settle();
    expect(remove).toHaveBeenCalledWith(['p1', 'p2'], 'Removed 2 documents.');
  });

  it('keeps the selection when a group is tagged: tagging moves nothing', async () => {
    vi.spyOn(persistence, 'tagStored').mockResolvedValue(1);
    const dialog = await browse([made('p1', 'A'), made('p2', 'A'), row('other')]);
    fireEvent.click(within(dialog).getByLabelText('Select other'));
    fireEvent.click(within(dialog).getByLabelText('Select the 2 products of A'));
    expect(within(dialog).getByRole('status')).toHaveTextContent('3 of 3 selected');
    fireEvent.click(within(group(dialog, 'A')).getByRole('button', { name: 'Tag family' }));
    await settle();
    expect(within(dialog).getByRole('status')).toHaveTextContent('3 of 3 selected');
  });
});
