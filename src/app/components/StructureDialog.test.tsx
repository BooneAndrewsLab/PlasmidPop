// @vitest-environment jsdom
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';

import { SeqDocument, createFeature, rangeSegment } from '@/core';

import { editorStore } from '../state/editorStore';
import { describeResidues } from '@/structure/describe';

import { StructureDialog } from './StructureDialog';

const viewer = vi.hoisted(() => ({
  show: vi.fn(),
  highlight: vi.fn(),
  resize: vi.fn(),
  dispose: vi.fn(),
}));
vi.mock('@/structure/viewer', () => ({
  createStructureViewer: () => Promise.resolve(viewer),
}));

const ATOMS = 'ATOM  1  N   MET A   1       0.0   0.0   0.0  1.00 98.00           N\nEND\n';
const PDB = 'https://alphafold.ebi.ac.uk/files/AF-P69905-F1-model_v6.pdb';

function stubFetch(sequence: string): ReturnType<typeof vi.fn> {
  const fetchMock = vi.fn((url: string) =>
    Promise.resolve(
      url.includes('/api/prediction/')
        ? new Response(
            JSON.stringify([{ entryId: 'AF-P69905-F1', sequence, sequenceStart: 1, pdbUrl: PDB }]),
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

describe('StructureDialog', () => {
  beforeEach(() => {
    vi.clearAllMocks();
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

  it('sends nothing until Fetch, prefills the accession and marks the selection', async () => {
    const fetchMock = stubFetch('MKG');
    render(<StructureDialog />);
    expect(screen.getByLabelText('UniProt accession')).toHaveValue('P69905');
    expect(fetchMock).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Fetch' }));
    await waitFor(() => {
      expect(viewer.highlight).toHaveBeenCalledWith([2]);
    });
    expect(viewer.show).toHaveBeenCalledWith(ATOMS);
    // Only the accession went out: two GETs, no body, no sequence in any URL.
    const urls = fetchMock.mock.calls.map((c) => String(c[0]));
    expect(urls).toEqual(['https://alphafold.ebi.ac.uk/api/prediction/P69905', PDB]);
    expect(screen.getByText(/The protein is the model’s sequence/)).toBeInTheDocument();
  });

  it('says a different protein is different and highlights nothing', async () => {
    stubFetch('WWWWWWWWWWWW');
    render(<StructureDialog />);
    fireEvent.click(screen.getByRole('button', { name: 'Fetch' }));
    await screen.findByText(/cannot be matched|nothing is highlighted/);
    await waitFor(() => {
      expect(viewer.highlight).toHaveBeenCalledWith([]);
    });
  });

  it('refuses a malformed accession without a request', () => {
    const fetchMock = stubFetch('MKG');
    render(<StructureDialog />);
    fireEvent.change(screen.getByLabelText('UniProt accession'), { target: { value: 'NP_0005' } });
    expect(screen.getByRole('button', { name: 'Fetch' })).toBeDisabled();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('reports no model on a 404', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.resolve(new Response('', { status: 404 }))),
    );
    render(<StructureDialog />);
    fireEvent.click(screen.getByRole('button', { name: 'Fetch' }));
    await screen.findByText(/has no model for P69905/);
    expect(viewer.show).not.toHaveBeenCalled();
  });

  it('closes on Escape', () => {
    render(<StructureDialog />);
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(editorStore.getState().structureDialog).toBe(false);
  });
});

describe('describeResidues', () => {
  it('writes runs as ranges', () => {
    expect(describeResidues([12, 14, 15, 16, 20])).toBe('12, 14 to 16, 20');
    expect(describeResidues([])).toBe('');
  });
});
