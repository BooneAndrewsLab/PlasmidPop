// @vitest-environment jsdom
import { act, fireEvent, render, screen, within } from '@testing-library/react';

import { type DocumentSummary } from '@/storage';

import { persistence } from '../state/persistence';
import { EmptyState } from './EmptyState';

function made(id: string, parent: string): DocumentSummary {
  return {
    id,
    name: id,
    fileName: null,
    length: 100,
    topology: 'circular',
    alphabet: 'nucleotide',
    featureCount: 0,
    kind: 'scratch',
    updatedAt: 5,
    parentChecksum: `cdseguid=${parent}`,
    parentName: parent,
  };
}

function groupOf(dialog: HTMLElement): HTMLDetailsElement {
  const details = within(dialog).getByText('2 products of A').closest('details');
  if (details === null) throw new Error('the group is not a details element');
  return details;
}

async function settle(): Promise<void> {
  await act(() => Promise.resolve());
  await act(() => Promise.resolve());
}

async function browse(): Promise<HTMLElement> {
  vi.spyOn(persistence, 'pruneScratch').mockResolvedValue(0);
  vi.spyOn(persistence, 'listStored').mockResolvedValue([made('p1', 'A'), made('p2', 'A')]);
  render(<EmptyState />);
  await act(() => Promise.resolve());
  await act(() => Promise.resolve());
  fireEvent.click(screen.getByRole('button', { name: 'Browse all files…' }));
  await settle();
  return screen.getByRole('dialog', { name: 'All files' });
}

describe('the group header shows its actions (#491 follow-up)', () => {
  it('has the four buttons in the summary while the group is closed, and they do not open it', async () => {
    const keep = vi.spyOn(persistence, 'keepStored').mockResolvedValue();
    const dialog = await browse();
    const details = groupOf(dialog);
    const summary = details.querySelector('summary');
    if (summary === null) throw new Error('the group has no summary');
    expect(details.open).toBe(false);
    for (const name of ['Keep all', 'Open all', 'Tag family', 'Remove all']) {
      expect(within(summary).getByRole('button', { name })).toBeInTheDocument();
    }
    fireEvent.click(within(summary).getByRole('button', { name: 'Keep all' }));
    await settle();
    expect(keep).toHaveBeenCalledWith(['p1', 'p2']);
    expect(details.open).toBe(false);
  });

  it('does not open the group when its checkbox is clicked, and opens on the summary', async () => {
    const dialog = await browse();
    const details = groupOf(dialog);
    fireEvent.click(within(dialog).getByLabelText('Select the 2 products of A'));
    expect(details.open).toBe(false);
    fireEvent.click(within(details).getByText('2 products of A'));
    expect(details.open).toBe(true);
  });
});
