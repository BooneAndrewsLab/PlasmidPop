// @vitest-environment jsdom
import { says } from '@/test/tagMessage';
import { act, fireEvent, render, screen, within } from '@testing-library/react';

import { type DocumentSummary } from '@/storage';

import { editorStore } from '../state/editorStore';
import { persistence } from '../state/persistence';
import { EmptyState } from './EmptyState';

function row(id: string, tags: string[] = []): DocumentSummary {
  return {
    id,
    name: id,
    fileName: null,
    length: 100,
    topology: 'circular',
    alphabet: 'nucleotide',
    featureCount: 0,
    kind: 'file',
    updatedAt: 1000,
    ...(tags.length === 0 ? {} : { tags }),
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

const chip = (dialog: HTMLElement, label: string): HTMLElement =>
  within(within(dialog).getByRole('group', { name: 'Tags' })).getByRole('button', {
    name: new RegExp(`^${label}\\d`),
  });

const listed = (dialog: HTMLElement): string[] =>
  within(dialog)
    .queryAllByRole('listitem')
    .map((li) => li.querySelector('.recent__title-text')?.textContent ?? '');

const library = [
  row('both', ['part', 'Project X']),
  row('part only', ['part']),
  row('x only', ['Project X']),
  row('plain'),
];

describe('several tags at once in the browse panel (#491)', () => {
  it('combines the chips chosen with AND, and a second click on a chip lets it go', async () => {
    const dialog = await browse(library);
    fireEvent.click(chip(dialog, 'part'));
    expect(listed(dialog).sort()).toEqual(['both', 'part only']);
    fireEvent.click(chip(dialog, 'Project X'));
    expect(listed(dialog)).toEqual(['both']);
    expect(chip(dialog, 'part')).toHaveAttribute('aria-pressed', 'true');
    expect(chip(dialog, 'Project X')).toHaveAttribute('aria-pressed', 'true');
    expect(within(dialog).getByRole('status')).toHaveTextContent('1 document of 4');
    // The counts on the chips stay those of the whole library.
    expect(chip(dialog, 'Project X')).toHaveTextContent('2');
    fireEvent.click(chip(dialog, 'part'));
    expect(listed(dialog).sort()).toEqual(['both', 'x only']);
    fireEvent.click(chip(dialog, 'Project X'));
    expect(chip(dialog, 'All')).toHaveAttribute('aria-pressed', 'true');
    expect(listed(dialog)).toHaveLength(4);
  });

  it('shows the tags that are not already chosen on each row', async () => {
    const dialog = await browse(library);
    const badges = (): (string | null)[] =>
      [...dialog.querySelectorAll('.recent__badge--tag')].map((b) => b.textContent);
    expect(badges()).toEqual(['part', 'Project X', 'part', 'Project X']);
    fireEvent.click(chip(dialog, 'part'));
    expect(badges()).toEqual(['Project X']);
  });

  it('replaces the tags chosen with Untagged, and All clears every tag at once', async () => {
    const dialog = await browse(library);
    fireEvent.click(chip(dialog, 'part'));
    fireEvent.click(chip(dialog, 'Project X'));
    fireEvent.click(chip(dialog, 'Untagged'));
    expect(listed(dialog)).toEqual(['plain']);
    expect(chip(dialog, 'part')).toHaveAttribute('aria-pressed', 'false');
    fireEvent.click(chip(dialog, 'Untagged'));
    expect(chip(dialog, 'All')).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(chip(dialog, 'part'));
    fireEvent.click(chip(dialog, 'Project X'));
    fireEvent.click(chip(dialog, 'All'));
    expect(listed(dialog)).toHaveLength(4);
    expect(chip(dialog, 'part')).toHaveAttribute('aria-pressed', 'false');
  });

  it('clears every chosen tag with Clear filters', async () => {
    const dialog = await browse(library);
    fireEvent.click(chip(dialog, 'part'));
    fireEvent.click(chip(dialog, 'Project X'));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Clear filters' }));
    expect(listed(dialog)).toHaveLength(4);
    expect(chip(dialog, 'All')).toHaveAttribute('aria-pressed', 'true');
    expect(within(dialog).queryByRole('button', { name: 'Clear filters' })).toBeNull();
  });

  it('offers Rename tag and Delete tag for one chosen tag only', async () => {
    const dialog = await browse(library);
    fireEvent.click(chip(dialog, 'part'));
    expect(within(dialog).getByRole('button', { name: 'Rename tag' })).toBeInTheDocument();
    fireEvent.click(chip(dialog, 'Project X'));
    expect(within(dialog).queryByRole('button', { name: 'Rename tag' })).toBeNull();
    expect(within(dialog).queryByRole('button', { name: 'Delete tag' })).toBeNull();
  });

  it('drops a chosen tag that has gone and still narrows by the other', async () => {
    const list = vi.spyOn(persistence, 'listStored');
    const dialog = await browse(library);
    fireEvent.click(chip(dialog, 'part'));
    fireEvent.click(chip(dialog, 'Project X'));
    expect(listed(dialog)).toEqual(['both']);
    // The listing the page reads next has no document with "part".
    list.mockResolvedValue(
      library.map((r) => ({ ...r, tags: (r.tags ?? []).filter((t) => t !== 'part') })),
    );
    act(() => {
      editorStore.noteRemoval(1, 'Changed.');
    });
    await act(() => Promise.resolve());
    await act(() => Promise.resolve());
    expect(listed(dialog).sort()).toEqual(['both', 'x only']);
    expect(chip(dialog, 'Project X')).toHaveAttribute('aria-pressed', 'true');
    act(() => {
      editorStore.dismissRemovalNotice();
    });
    await act(() => Promise.resolve());
  });
});

describe('Remove tag… in the browse panel (#491)', () => {
  it('lists the tags on the ticked documents, each with how many of them carry it', async () => {
    const untag = vi.spyOn(persistence, 'untagStored').mockResolvedValue(1);
    const dialog = await browse(library);
    const select = within(dialog).getByLabelText('Remove tag…');
    expect(select).toBeDisabled();
    fireEvent.click(within(dialog).getByLabelText('Select plain'));
    // Ticked, but with no tag on it there is nothing to take off.
    expect(select).toBeDisabled();
    fireEvent.click(within(dialog).getByLabelText('Select both'));
    fireEvent.click(within(dialog).getByLabelText('Select part only'));
    expect(select).toBeEnabled();
    expect(
      within(select)
        .getAllByRole('option')
        .map((o) => o.textContent),
    ).toEqual(['Remove tag…', 'part (2)', 'Project X (1)']);
    fireEvent.change(select, { target: { value: 'tag:part' } });
    await act(() => Promise.resolve());
    await act(() => Promise.resolve());
    // It goes to all the ticked documents; those without the tag are no change.
    expect(untag).toHaveBeenCalledWith(
      ['both', 'part only', 'plain'],
      'part',
      says(3, 'Took "part" off 3 documents.'),
    );
  });

  it('names the one document in the message', async () => {
    const untag = vi.spyOn(persistence, 'untagStored').mockResolvedValue(1);
    const dialog = await browse(library);
    fireEvent.click(within(dialog).getByLabelText('Select x only'));
    fireEvent.change(within(dialog).getByLabelText('Remove tag…'), {
      target: { value: 'tag:Project X' },
    });
    await act(() => Promise.resolve());
    await act(() => Promise.resolve());
    expect(untag).toHaveBeenCalledWith(
      ['x only'],
      'Project X',
      says(1, 'Took "Project X" off "x only".'),
    );
  });
});
