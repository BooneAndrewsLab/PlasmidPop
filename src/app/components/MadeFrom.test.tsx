// @vitest-environment jsdom
import 'fake-indexeddb/auto';

import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';

import {
  History,
  SeqDocument,
  documentChecksum,
  documentFromFragment,
  digest,
  findCutSites,
  fragmentWithLineage,
  getEnzyme,
  ligate,
  recordLigation,
} from '@/core';
import { getDb, getRepository } from '@/storage';

import { editorStore } from '../state/editorStore';
import { persistence } from '../state/persistence';
import { HistoryPanel } from './HistoryPanel';

function filler(length: number, seed: number): string {
  let x = seed;
  let out = '';
  for (let i = 0; i < length; i++) {
    x = (x * 1103515245 + 12345) & 0x7fffffff;
    out += 'ACGT'.charAt((x >> 16) & 3);
  }
  return out;
}

const vector = SeqDocument.create({
  name: 'pVec',
  topology: 'circular',
  sequence: `GAATTC${filler(300, 1)}GGATCC${filler(2000, 2)}`,
});
const insert = SeqDocument.create({
  name: 'pIns',
  topology: 'circular',
  sequence: `GAATTC${filler(700, 3)}GGATCC${filler(1500, 4)}`,
});
const stranger = SeqDocument.create({
  name: 'pElsewhere',
  topology: 'circular',
  sequence: `GAATTC${filler(500, 5)}GGATCC${filler(900, 6)}`,
});

function pieces(doc: SeqDocument) {
  const enzymes = ['EcoRI', 'BamHI'].map((n) => {
    const e = getEnzyme(n);
    if (e === undefined) throw new Error(n);
    return e;
  });
  const out = digest(doc, findCutSites(doc.sequence.toString(), doc.topology, enzymes)).map((f) =>
    fragmentWithLineage(f, doc),
  );
  return [...out].sort((a, b) => b.sequence.length - a.sequence.length);
}

/** pVec's backbone and pIns's insert, ligated: a two-level tree. */
function product(backboneOf: SeqDocument, insertOf: SeqDocument): SeqDocument {
  const [backbone] = pieces(backboneOf);
  const [, small] = pieces(insertOf);
  if (backbone === undefined || small === undefined) throw new Error('no pieces');
  const parts = [
    { fragment: backbone, flipped: false },
    { fragment: small, flipped: false },
  ];
  return recordLigation(
    ligate(
      parts.map((p) => p.fragment),
      { name: 'pVec+pIns', circular: true },
    ),
    parts,
    true,
  );
}

/**
 * Lets the tree's lookups in storage land inside `act`: they are asked for
 * again whenever a tab opens, and storage answers in the order it was asked.
 */
async function storageSettled(): Promise<void> {
  await act(async () => {
    await persistence.findStoredByChecksums(['none']);
    await persistence.findStoredVersionsByChecksums(['none']);
  });
}

function openTree(): HTMLElement {
  fireEvent.click(screen.getByText('Made from'));
  return screen.getByRole('list', { name: 'Made from' });
}

describe('Made from, in the History tab (#67)', () => {
  afterEach(() => {
    act(() => {
      editorStore.closeAllDocuments();
    });
  });

  it('shows nothing for a document that was not made here', () => {
    act(() => {
      editorStore.openDocument(vector);
    });
    render(<HistoryPanel />);
    expect(screen.queryByText('Made from')).toBeNull();
  });

  it('draws the product, its fragments and the documents they were cut from, level by level', () => {
    act(() => {
      editorStore.openDocument(product(vector, insert));
    });
    render(<HistoryPanel />);
    // The summary says how it was made before it is opened.
    const summary = screen.getByText('Made from').closest('summary');
    expect(summary?.textContent).toContain('Ligation of 2 parts, circular');
    const tree = openTree();
    const [root] = within(tree).getAllByRole('listitem');
    if (root === undefined) throw new Error('no root');
    expect(within(root).getByText('pVec+pIns')).toBeTruthy();
    expect(within(root).getByText('this document')).toBeTruthy();
    const fragments = within(root).getAllByRole('list')[0];
    if (fragments === undefined) throw new Error('no second level');
    const second = within(fragments)
      .getAllByRole('listitem')
      .filter((li) => li.parentElement === fragments);
    expect(second).toHaveLength(2);
    expect(within(second[0] ?? root).getAllByText(/^Digest with BamHI and EcoRI · /)).toHaveLength(
      1,
    );
    expect(within(second[0] ?? root).getByText('pVec')).toBeTruthy();
    expect(within(second[1] ?? root).getByText('pIns')).toBeTruthy();
    // Its checksum's short form, and the size, on each molecule.
    expect(within(tree).getAllByText(/cdseguid /).length).toBeGreaterThan(0);
    expect(within(tree).getAllByText(/bp, circular/).length).toBeGreaterThan(0);
  });

  it('opens a molecule an open tab holds, and says so of one the browser does not hold', () => {
    let vectorId = '';
    act(() => {
      vectorId = editorStore.openDocument(vector);
      editorStore.openDocument(product(vector, insert));
    });
    render(<HistoryPanel />);
    const tree = openTree();
    fireEvent.click(within(tree).getByRole('button', { name: 'Open pVec' }));
    expect(editorStore.getState().documentId).toBe(vectorId);
    act(() => {
      editorStore.activateDocument(editorStore.getState().documents[1]?.documentId ?? null);
    });
    expect(
      within(screen.getByRole('list', { name: 'Made from' })).getAllByText('not in this browser')
        .length,
    ).toBeGreaterThan(0);
    expect(screen.queryByRole('button', { name: 'Open pIns' })).toBeNull();
  });

  it('opens a molecule kept in storage whose tab is closed', async () => {
    await getRepository().save('stored-insert', insert, 'pIns.gb');
    act(() => {
      editorStore.openDocument(product(stranger, insert));
    });
    render(<HistoryPanel />);
    const tree = openTree();
    const button = await waitFor(() => within(tree).getByRole('button', { name: 'Open pIns' }));
    fireEvent.click(button);
    await waitFor(() => {
      expect(editorStore.getState().documentId).toBe('stored-insert');
    });
    expect(editorStore.document?.name).toBe('pIns');
  });

  it('falls back to a name and checksum for a parent whose unkept row has been removed (item 110)', async () => {
    const repo = getRepository();
    await repo.save('scratch-insert', insert, null, {
      origin: null,
      derived: false,
      kind: 'scratch',
    });
    const made = product(stranger, insert);
    act(() => {
      editorStore.openDocument(made);
    });
    const { unmount } = render(<HistoryPanel />);
    let tree = openTree();
    await waitFor(() => within(tree).getByRole('button', { name: 'Open pIns' }));
    unmount();
    // Past its thirty days, with no tab holding it.
    await repo.pruneScratch(new Set(), Date.now() + 31 * 24 * 60 * 60 * 1000);
    render(<HistoryPanel />);
    tree = screen.getByRole('list', { name: 'Made from' });
    await waitFor(() => {
      expect(within(tree).queryByRole('button', { name: 'Open pIns' })).toBeNull();
    });
    expect(within(tree).getAllByText('pIns').length).toBeGreaterThan(0);
    expect(within(tree).getAllByText('not in this browser').length).toBeGreaterThan(0);
    expect(tree.textContent).toContain('cdseguid');
  });

  it('opens a named state of an open tab’s history that is the molecule, as a document of its own (item 162)', async () => {
    for (const d of await getRepository().list()) await getRepository().remove(d.id);
    // pIns has moved on since it was used, but the state that was used has a name.
    let insertId = '';
    act(() => {
      insertId = editorStore.openDocument(insert);
      editorStore.apply({ type: 'insert', position: 0, text: 'T' });
      editorStore.apply({ type: 'delete', range: { start: 0, end: 1 } });
      editorStore.apply({ type: 'insert', position: 20, text: 'AAA' });
    });
    const moved = editorStore.getState().history?.present;
    act(() => {
      editorStore.openDocument(product(stranger, insert));
    });
    render(<HistoryPanel />);
    let tree = openTree();
    // The section's toggle event is a task of its own; let it land.
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    // Unnamed, the state is not looked at: its history is not hashed.
    expect(within(tree).queryByRole('button', { name: /pIns/ })).toBeNull();
    act(() => {
      editorStore.activateDocument(insertId);
      editorStore.nameHistoryState(2, 'as used');
      editorStore.activateDocument(editorStore.getState().documents[1]?.documentId ?? null);
    });
    tree = screen.getByRole('list', { name: 'Made from' });
    fireEvent.click(within(tree).getByRole('button', { name: 'Open version pIns' }));
    expect(editorStore.document?.name).toBe('pIns (as used)');
    expect(editorStore.document?.sequence.toString()).toBe(insert.sequence.toString());
    expect(editorStore.getState().documents).toHaveLength(3);
    // pIns itself has not moved.
    expect(editorStore.documentState(insertId)?.history.present).toBe(moved);
    await storageSettled();
  });

  it('opens a named state of a stored document’s history, and a document of its own wins over one', async () => {
    // What the tests above left in storage holds pIns as a document.
    for (const d of await getRepository().list()) await getRepository().remove(d.id);
    const edited = insert.insert(20, 'AAA');
    const history = History.create(stranger.insert(0, 'T'))
      .push(insert, 'Paste')
      .named(1, 'as used')
      .push(edited, 'Insert 3 bases');
    await getRepository().save('moved-insert', edited, 'pIns.gb', undefined, {
      history,
      opened: insert,
      saved: null,
      origin: null,
    });
    act(() => {
      editorStore.openDocument(product(stranger, insert));
    });
    const { unmount } = render(<HistoryPanel />);
    let tree = openTree();
    const button = await waitFor(() =>
      within(tree).getByRole('button', { name: 'Open version pIns' }),
    );
    fireEvent.click(button);
    await waitFor(() => {
      expect(editorStore.document?.name).toBe('pIns (as used)');
    });
    expect(editorStore.document?.sequence.toString()).toBe(insert.sequence.toString());
    // The stored document was not opened in its place.
    expect(editorStore.documentState('moved-insert')).toBeNull();
    unmount();

    // With the molecule stored as a document too, that is what Open gives.
    await getRepository().save('whole-insert', insert, 'pIns.gb');
    act(() => {
      editorStore.closeAllDocuments();
      editorStore.openDocument(product(stranger, insert));
    });
    render(<HistoryPanel />);
    tree = openTree();
    await waitFor(() => within(tree).getByRole('button', { name: 'Open pIns' }));
    expect(within(tree).queryByRole('button', { name: 'Open version pIns' })).toBeNull();
    await getRepository().remove('whole-insert');
    await getRepository().remove('moved-insert');
  });

  it('says so when the stored history no longer has the named state', async () => {
    const repo = getRepository();
    const edited = insert.insert(20, 'AAA');
    const history = History.create(insert).push(edited, 'Insert 3 bases');
    await repo.save('lost-insert', edited, 'pIns.gb', undefined, {
      history,
      opened: insert,
      saved: null,
      origin: null,
    });
    // The index says a named state is this molecule; the history has no name.
    const checksum = documentChecksum(insert)?.text ?? '';
    await getDb().documents.update('lost-insert', { versions: [checksum] });
    expect(await persistence.openVersion('lost-insert', checksum)).toBe(false);
    expect(editorStore.getState().error).toContain('no longer in the history');
    expect(editorStore.getState().documents).toHaveLength(0);
    await repo.remove('lost-insert');
  });

  it('says the document has been edited since it was made', () => {
    act(() => {
      editorStore.openDocument(product(vector, insert));
      editorStore.apply({ type: 'insert', position: 10, text: 'AAA' });
    });
    render(<HistoryPanel />);
    const tree = openTree();
    expect(within(tree).getByText('edited since')).toBeTruthy();
  });

  it('shows what changed since it was made, from the state its history still holds (item 162)', () => {
    act(() => {
      editorStore.openDocument(product(vector, insert));
      editorStore.apply({ type: 'insert', position: 10, text: 'AAA' });
    });
    const now = editorStore.getState().history?.present;
    render(<HistoryPanel />);
    const tree = openTree();
    fireEvent.click(within(tree).getByRole('button', { name: 'What changed' }));
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByRole('heading', { level: 2 }).textContent).toBe(
      'Changed since it was made',
    );
    expect(dialog.textContent).toContain('where the list starts');
    expect(dialog.querySelector('.save-review__summary')?.textContent).toBe('+3 bp');
    // Looking moves nothing.
    expect(editorStore.getState().history?.present).toBe(now);
    fireEvent.click(within(dialog).getByRole('button', { name: 'Close' }));
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('says so when the history no longer holds the molecule as made, and guesses nothing', () => {
    // Opened already edited, as a file read back would be: no state of it is as made.
    act(() => {
      editorStore.openDocument(product(vector, insert).insert(10, 'AAA'));
    });
    render(<HistoryPanel />);
    const tree = openTree();
    expect(within(tree).queryByRole('status')).toBeNull();
    fireEvent.click(within(tree).getByRole('button', { name: 'What changed' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(within(tree).getByRole('status').textContent).toContain(
      'no longer in this document’s history',
    );
  });

  it('does not call a tree without checksums edited, and offers no comparison', () => {
    const made = product(vector, insert);
    const lineage = made.metadata.lineage;
    if (lineage === null) throw new Error('no lineage');
    act(() => {
      editorStore.openDocument(made.setMetadata({ lineage: { ...lineage, checksum: null } }));
    });
    render(<HistoryPanel />);
    const tree = openTree();
    expect(within(tree).getByText('this document')).toBeTruthy();
    expect(within(tree).queryByRole('button', { name: 'What changed' })).toBeNull();
  });

  it('offers the route protocol only for a tree with more than one construct (#480)', () => {
    act(() => {
      editorStore.openDocument(product(vector, insert));
    });
    render(<HistoryPanel />);
    openTree();
    expect(screen.getByRole('button', { name: 'Protocol…' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Route protocol…' })).toBeNull();
  });

  it('writes a two-round product as a route, checking the first construct where the browser holds it', async () => {
    for (const d of await getRepository().list()) await getRepository().remove(d.id);
    const first = product(vector, insert);
    const second = product(first, stranger);
    act(() => {
      editorStore.openDocument(second);
    });
    render(<HistoryPanel />);
    openTree();
    // The section's toggle event is a task of its own; let it land, and the lookups it starts.
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    await storageSettled();
    const page = (): string =>
      screen.getByTitle('Route protocol preview').getAttribute('srcdoc') ?? '';
    fireEvent.click(screen.getByRole('button', { name: 'Route protocol…' }));
    expect(screen.getByRole('heading', { level: 2 }).textContent).toBe(
      'Route protocol for pVec+pIns',
    );
    expect(page()).toContain('<h2>Stage 1 of 2: pVec+pIns</h2>');
    expect(page()).toContain('Starts from pVec+pIns (stage 1).');
    // Nothing in the browser is the first construct: said, not invented.
    expect(page()).toContain('Cannot be worked out here');
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));

    // Kept in this browser, its digest is worked out once storage answers.
    await getRepository().save('first-construct', first, null);
    fireEvent.click(screen.getByRole('button', { name: 'Route protocol…' }));
    await waitFor(() => {
      expect(page()).not.toContain('Cannot be worked out');
    });
    expect(page().match(/<h3>Expected diagnostic digest<\/h3>/g)).toHaveLength(2);
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    await getRepository().remove('first-construct');

    // Or held as a named state of a tab that has moved on.
    let firstId = '';
    act(() => {
      firstId = editorStore.openDocument(first);
      editorStore.apply({ type: 'insert', position: 5, text: 'T' });
      editorStore.apply({ type: 'delete', range: { start: 5, end: 6 } });
      editorStore.apply({ type: 'insert', position: 30, text: 'AAA' });
      editorStore.nameHistoryState(2, 'as cloned');
      editorStore.activateDocument(
        editorStore.getState().documents.find((d) => d.documentId !== firstId)?.documentId ?? null,
      );
    });
    fireEvent.click(screen.getByRole('button', { name: 'Route protocol…' }));
    expect(page()).not.toContain('Cannot be worked out');
    await storageSettled();
  });

  it('shows the lineage an opened fragment carries', () => {
    const [backbone] = pieces(vector);
    if (backbone === undefined) throw new Error('no backbone');
    act(() => {
      editorStore.openDocument(documentFromFragment(backbone));
    });
    render(<HistoryPanel />);
    const summary = screen.getByText('Made from').closest('summary');
    expect(summary?.textContent).toMatch(/Digest with BamHI and EcoRI · \d/);
  });
});
