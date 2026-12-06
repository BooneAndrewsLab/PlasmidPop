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

describe('StructureDialog lookup', () => {
  const bare = SeqDocument.create({
    name: 'p',
    sequence: 'ATGAAAGGGTGACCC',
    topology: 'linear',
    metadata: { organism: 'Homo sapiens' },
    features: [
      createFeature({
        id: 'c',
        type: 'CDS',
        name: 'hba',
        segments: [rangeSegment(0, 12)],
        qualifiers: [{ name: 'protein_id', value: 'NP_000198.2' }],
      }),
    ],
  });
  beforeEach(() => {
    vi.clearAllMocks();
    act(() => {
      editorStore.openDocument(bare);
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

  it('sends nothing on open, fills the box on Look up and does not press Fetch', async () => {
    const fetchMock = vi.fn(() =>
      Promise.resolve(
        new Response(
          JSON.stringify({
            results: [
              {
                entryType: 'UniProtKB reviewed (Swiss-Prot)',
                primaryAccession: 'P69905',
                sequence: { value: 'MKG' },
              },
            ],
          }),
        ),
      ),
    );
    vi.stubGlobal('fetch', fetchMock);
    render(<StructureDialog />);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(screen.getByLabelText('UniProt accession')).toHaveValue('hba');
    fireEvent.click(screen.getByRole('button', { name: 'Look up' }));
    await waitFor(() => {
      expect(screen.getByLabelText('UniProt accession')).toHaveValue('P69905');
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(String((fetchMock.mock.calls[0] as unknown[])[0])).toMatch(
      /^https:\/\/rest\.uniprot\.org\//,
    );
  });

  it('fills nothing when the sequence does not match', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(() =>
        Promise.resolve(
          new Response(
            JSON.stringify({
              results: [
                {
                  entryType: 'UniProtKB reviewed (Swiss-Prot)',
                  primaryAccession: 'P69905',
                  sequence: { value: 'WWWWWWWW' },
                },
              ],
            }),
          ),
        ),
      ),
    );
    render(<StructureDialog />);
    fireEvent.click(screen.getByRole('button', { name: 'Look up' }));
    await screen.findByText(/No confident match/);
    expect(screen.getByLabelText('UniProt accession')).toHaveValue('hba');
  });

  it('says so when UniProt cannot be reached', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.reject(new TypeError('down'))),
    );
    render(<StructureDialog />);
    fireEvent.click(screen.getByRole('button', { name: 'Look up' }));
    await screen.findByText(/UniProt could not be reached/);
  });
});

describe('StructureDialog autocomplete', () => {
  const named = SeqDocument.create({
    name: 'p',
    sequence: 'ATGAAAGGGTGACCC',
    topology: 'linear',
    metadata: { organism: 'Homo sapiens' },
    features: [
      createFeature({
        id: 'c',
        type: 'CDS',
        name: 'hba',
        segments: [rangeSegment(0, 12)],
        qualifiers: [
          { name: 'product', value: 'hemoglobin subunit alpha' },
          { name: 'gene', value: 'HBA1' },
        ],
      }),
    ],
  });
  const row = (
    accession: string,
    organism: string,
    reviewed: boolean,
    length: number,
  ): unknown => ({
    entryType: reviewed ? 'UniProtKB reviewed (Swiss-Prot)' : 'UniProtKB unreviewed (TrEMBL)',
    primaryAccession: accession,
    organism: { scientificName: organism },
    proteinDescription: { recommendedName: { fullName: { value: 'Hemoglobin alpha' } } },
    genes: [{ geneName: { value: 'HBA1' } }],
    sequence: { length },
  });
  beforeEach(() => {
    vi.clearAllMocks();
    act(() => {
      editorStore.openDocument(named);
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

  function stubSearch(): ReturnType<typeof vi.fn> {
    const fetchMock = vi.fn(() =>
      Promise.resolve(
        new Response(
          JSON.stringify({
            results: [
              row('P00001', 'Mus musculus', true, 3),
              row('P69905', 'Homo sapiens', true, 3),
            ],
          }),
        ),
      ),
    );
    vi.stubGlobal('fetch', fetchMock);
    return fetchMock;
  }

  it('prefills the gene name, sends nothing until the box is focused, then lists', async () => {
    const fetchMock = stubSearch();
    render(<StructureDialog />);
    const box = screen.getByLabelText('UniProt accession');
    expect(box).toHaveValue('HBA1');
    await new Promise((r) => setTimeout(r, 600));
    expect(fetchMock).not.toHaveBeenCalled();
    fireEvent.focus(box);
    const options = await screen.findAllByRole('option', {}, { timeout: 3000 });
    // The exact-length query, then the plain one: both for one search.
    expect(fetchMock).toHaveBeenCalledTimes(2);
    const url = decodeURIComponent(String((fetchMock.mock.calls[0] as unknown[])[0]));
    expect(url).toContain('gene:HBA1*');
    expect(url).not.toContain('Homo');
    // The record's organism ranks its entry first; same length is said.
    expect(options[0]).toHaveTextContent('P69905');
    expect(options[0]).toHaveTextContent('same length as this CDS');
  });

  it('picks with the keyboard, fills the box and does not press Fetch', async () => {
    const fetchMock = stubSearch();
    render(<StructureDialog />);
    const box = screen.getByLabelText('UniProt accession');
    fireEvent.focus(box);
    await screen.findAllByRole('option', {}, { timeout: 3000 });
    fireEvent.keyDown(box, { key: 'ArrowDown' });
    expect(screen.getAllByRole('option')[1]).toHaveAttribute('aria-selected', 'true');
    fireEvent.keyDown(box, { key: 'Enter' });
    expect(box).toHaveValue('P00001');
    expect(screen.queryByRole('listbox')).toBeNull();
    // The exact-length query, then the plain one: both for one search.
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(editorStore.getState().structureDialog).toBe(true);
  });

  it('closes the list on Escape without closing the panel', async () => {
    stubSearch();
    render(<StructureDialog />);
    const box = screen.getByLabelText('UniProt accession');
    fireEvent.focus(box);
    await screen.findAllByRole('option', {}, { timeout: 3000 });
    fireEvent.keyDown(box, { key: 'Escape' });
    expect(screen.queryByRole('listbox')).toBeNull();
    expect(editorStore.getState().structureDialog).toBe(true);
  });

  it('aborts a search a newer keystroke supersedes, and sends nothing under three characters', async () => {
    const signals: AbortSignal[] = [];
    const fetchMock = vi.fn((_url: string, init?: RequestInit) => {
      if (init?.signal) signals.push(init.signal);
      return new Promise<Response>(() => undefined);
    });
    vi.stubGlobal('fetch', fetchMock);
    render(<StructureDialog />);
    const box = screen.getByLabelText('UniProt accession');
    fireEvent.change(box, { target: { value: 'he' } });
    await new Promise((r) => setTimeout(r, 600));
    expect(fetchMock).not.toHaveBeenCalled();
    fireEvent.change(box, { target: { value: 'hemo' } });
    await waitFor(
      () => {
        expect(fetchMock).toHaveBeenCalledTimes(1);
      },
      { timeout: 3000 },
    );
    fireEvent.change(box, { target: { value: 'hemog' } });
    await waitFor(
      () => {
        expect(fetchMock).toHaveBeenCalledTimes(2);
      },
      { timeout: 3000 },
    );
    expect(signals[0]?.aborted).toBe(true);
    expect(signals[1]?.aborted).toBe(false);
  });

  it('lets the user clear the organism ranking', async () => {
    stubSearch();
    render(<StructureDialog />);
    fireEvent.focus(screen.getByLabelText('UniProt accession'));
    await screen.findAllByRole('option', {}, { timeout: 3000 });
    fireEvent.click(screen.getByRole('checkbox', { name: /Homo sapiens first/ }));
    expect(screen.getAllByRole('option')[0]).toHaveTextContent('P00001');
  });
});

describe('describeResidues', () => {
  it('writes runs as ranges', () => {
    expect(describeResidues([12, 14, 15, 16, 20])).toBe('12, 14 to 16, 20');
    expect(describeResidues([])).toBe('');
  });
});
