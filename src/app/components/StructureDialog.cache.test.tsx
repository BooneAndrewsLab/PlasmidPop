// @vitest-environment jsdom
import 'fake-indexeddb/auto';

import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';

import { SeqDocument, createFeature, rangeSegment } from '@/core';
import { clearStructureCache, getDb, structureCacheStats } from '@/storage';

import { editorStore } from '../state/editorStore';
import { StructureDialog } from './StructureDialog';

vi.mock('@/structure/viewer', () => ({
  HIGHLIGHT_COLOUR: '#e6007e',
  CHANGED_COLOUR: '#00a651',
  createStructureViewer: () =>
    Promise.resolve({
      show: vi.fn(),
      highlight: vi.fn(),
      fit: vi.fn(),
      frameResidues: vi.fn(),
      setPan: vi.fn(),
      resize: vi.fn(),
      dispose: vi.fn(),
    }),
}));

const ATOMS = 'ATOM  1  N   MET A   1       0.0   0.0   0.0  1.00 98.00           N\nEND\n';
const PDB = 'https://alphafold.ebi.ac.uk/files/AF-P69905-F1-model_v6.pdb';

function stubFetch(): ReturnType<typeof vi.fn> {
  const fetchMock = vi.fn((url: string) =>
    Promise.resolve(
      url.includes('/api/prediction/')
        ? new Response(
            JSON.stringify([
              { entryId: 'AF-P69905-F1', sequence: 'MKG', sequenceStart: 1, pdbUrl: PDB },
            ]),
          )
        : new Response(ATOMS),
    ),
  );
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

const doc = SeqDocument.create({
  name: 'p',
  sequence: 'ATGAAAGGGTGACCC',
  topology: 'linear',
  features: [
    createFeature({
      id: 'c',
      type: 'CDS',
      name: 'hba',
      segments: [rangeSegment(0, 12)],
      qualifiers: [{ name: 'db_xref', value: 'UniProtKB/Swiss-Prot:P69905' }],
    }),
  ],
});

describe('StructureDialog model cache (#502)', () => {
  beforeEach(async () => {
    await clearStructureCache(getDb());
    act(() => {
      editorStore.openDocument(doc);
      editorStore.setSelection({ start: 3, end: 6 });
      editorStore.requestStructure();
    });
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    act(() => {
      editorStore.dismissStructure();
      while (editorStore.getState().documents.length > 0) editorStore.closeDocument();
    });
  });

  it('opens a model seen before with no request, says so, and Refresh asks again', async () => {
    const first = stubFetch();
    const { unmount } = render(<StructureDialog />);
    fireEvent.click(screen.getByRole('button', { name: 'Fetch' }));
    await waitFor(() => {
      expect(screen.getByRole('img', { name: /3D model AF-P69905-F1/ })).toBeInTheDocument();
    });
    expect(first).toHaveBeenCalledTimes(2);
    expect(screen.queryByText(/From this browser’s copy/)).toBeNull();
    await waitFor(async () => {
      expect((await structureCacheStats(getDb())).models).toBe(1);
    });
    unmount();

    // Offline: any request would throw.
    const second = vi.fn(() => Promise.reject(new TypeError('offline')));
    vi.stubGlobal('fetch', second);
    render(<StructureDialog />);
    fireEvent.click(screen.getByRole('button', { name: 'Fetch' }));
    await waitFor(() => {
      expect(screen.getByText(/From this browser’s copy, so nothing was sent/)).toBeInTheDocument();
    });
    expect(second).not.toHaveBeenCalled();

    const third = stubFetch();
    fireEvent.click(screen.getByRole('button', { name: 'Refresh' }));
    await waitFor(() => {
      expect(screen.queryByText(/From this browser’s copy/)).toBeNull();
    });
    expect(third).toHaveBeenCalledTimes(2);
  });

  it('keeps the offline message when offline and nothing is cached', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.reject(new TypeError('offline'))),
    );
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    render(<StructureDialog />);
    fireEvent.click(screen.getByRole('button', { name: 'Fetch' }));
    await waitFor(() => {
      expect(
        screen.getByText(/You are offline, so the model cannot be fetched/),
      ).toBeInTheDocument();
    });
    vi.restoreAllMocks();
  });
});
