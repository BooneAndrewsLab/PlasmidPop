// @vitest-environment jsdom
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';

import { SeqDocument, createFeature, rangeSegment } from '@/core';

import { editorStore } from '../state/editorStore';
import { describeResidues } from '@/structure/describe';

import { StructureDialog } from './StructureDialog';

const viewer = vi.hoisted(() => ({
  show: vi.fn(),
  highlight: vi.fn(),
  fit: vi.fn(),
  resize: vi.fn(),
  dispose: vi.fn(),
}));
vi.mock('@/structure/viewer', () => ({
  HIGHLIGHT_COLOUR: '#e6007e',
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

  it('with a db_xref accession searches nothing on open, sends nothing until Fetch, and marks the selection', async () => {
    const fetchMock = stubFetch('MKG');
    render(<StructureDialog />);
    expect(screen.getByLabelText('UniProt accession')).toHaveValue('P69905');
    expect(screen.getByLabelText('UniProt accession')).toHaveFocus();
    // An accession is nothing to search for: no list, no request.
    await new Promise((r) => setTimeout(r, 100));
    expect(fetchMock).not.toHaveBeenCalled();
    expect(screen.queryByRole('listbox')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Fetch' }));
    await waitFor(() => {
      expect(viewer.highlight).toHaveBeenCalledWith([2]);
    });
    expect(viewer.show).toHaveBeenCalledWith(ATOMS);
    // Only the accession went out: two GETs, no body, no sequence in any URL.
    const urls = fetchMock.mock.calls.map((c) => String(c[0]));
    expect(urls).toEqual(['https://alphafold.ebi.ac.uk/api/prediction/P69905', PDB]);
    expect(screen.getByText(/The protein is the model’s sequence/)).toBeInTheDocument();
    expect(screen.getByRole('img', { name: /3D model AF-P69905-F1/ })).toBeInTheDocument();
  });

  it('frames the model again on Reset view, and hides and shows the marks without reframing', async () => {
    stubFetch('MKG');
    render(<StructureDialog />);
    fireEvent.click(screen.getByRole('button', { name: 'Fetch' }));
    await waitFor(() => {
      expect(viewer.highlight).toHaveBeenCalledWith([2]);
    });
    expect(screen.getByText('Selected residues')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Reset view' }));
    expect(viewer.fit).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: 'Hide marks' }));
    await waitFor(() => {
      expect(viewer.highlight).toHaveBeenLastCalledWith([]);
    });
    expect(screen.queryByText('Selected residues')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Show marks' }));
    await waitFor(() => {
      expect(viewer.highlight).toHaveBeenLastCalledWith([2]);
    });
    // The model was shown once: the marks changed, the view did not.
    expect(viewer.show).toHaveBeenCalledTimes(1);
  });

  it('keeps what is sent behind a disclosure that Escape closes before the panel', () => {
    render(<StructureDialog />);
    const note = screen.getByText(/Only the accession is sent to the AlphaFold DB/);
    expect(note.closest('#structure-privacy')).not.toBeVisible();
    const toggle = screen.getByRole('button', { name: 'What is sent' });
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    expect(note.closest('#structure-privacy')).toBeVisible();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(editorStore.getState().structureDialog).toBe(true);
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(editorStore.getState().structureDialog).toBe(false);
  });

  it('gives the focus back to what opened it', () => {
    const opener = document.createElement('button');
    document.body.append(opener);
    opener.focus();
    const { unmount } = render(<StructureDialog />);
    expect(screen.getByLabelText('UniProt accession')).toHaveFocus();
    unmount();
    expect(opener).toHaveFocus();
    opener.remove();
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

  it('fills the box on Look up, by the protein_id, and does not press Fetch', async () => {
    const fetchMock = vi.fn((_url: string) =>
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
    expect(screen.getByLabelText('UniProt accession')).toHaveValue('hba');
    // The name search of the opening panel is not the lookup: let it finish.
    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalled();
    });
    const urls = (): string[] => fetchMock.mock.calls.map((c) => decodeURIComponent(c[0]));
    expect(urls().some((u) => u.includes('NP_000198'))).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: 'Look up' }));
    await waitFor(() => {
      expect(screen.getByLabelText('UniProt accession')).toHaveValue('P69905');
    });
    const lookups = urls().filter((u) => u.includes('NP_000198'));
    expect(lookups).toHaveLength(1);
    expect(lookups[0]).toMatch(/^https:\/\/rest\.uniprot\.org\//);
    expect(urls().every((u) => !u.includes('alphafold'))).toBe(true);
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

  it('searches the prefilled gene name as the panel opens, the box focused, and lists', async () => {
    const fetchMock = stubSearch();
    render(<StructureDialog />);
    const box = screen.getByLabelText('UniProt accession');
    expect(box).toHaveValue('HBA1');
    expect(box).toHaveFocus();
    // No click, no keystroke, and no wait for the typing pause.
    const options = await screen.findAllByRole('option', {}, { timeout: 300 });
    expect(box).toHaveAttribute('aria-expanded', 'true');
    // The exact-length query, then the plain one: both for one search.
    expect(fetchMock).toHaveBeenCalledTimes(2);
    const url = decodeURIComponent(String((fetchMock.mock.calls[0] as unknown[])[0]));
    expect(url).toContain('gene:HBA1*');
    expect(url).not.toContain('Homo');
    // Only UniProt was asked, and no sequence went with the name.
    for (const call of fetchMock.mock.calls) {
      const sent = decodeURIComponent(String((call as unknown[])[0]));
      expect(sent).toMatch(/^https:\/\/rest\.uniprot\.org\//);
      expect(sent).not.toContain('MKG');
    }
    // The record's organism ranks its entry first; same length is said.
    expect(options[0]).toHaveTextContent('P69905');
    expect(options[0]).toHaveTextContent('same length as this CDS');
  });

  it('picks with the keyboard, fills the box and does not press Fetch', async () => {
    const fetchMock = stubSearch();
    render(<StructureDialog />);
    const box = screen.getByLabelText('UniProt accession');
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
    // The search of the opening panel, which the first keystroke aborts.
    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });
    fireEvent.change(box, { target: { value: 'he' } });
    expect(signals[0]?.aborted).toBe(true);
    await new Promise((r) => setTimeout(r, 600));
    expect(fetchMock).toHaveBeenCalledTimes(1);
    fireEvent.change(box, { target: { value: 'hemo' } });
    await waitFor(
      () => {
        expect(fetchMock).toHaveBeenCalledTimes(2);
      },
      { timeout: 3000 },
    );
    fireEvent.change(box, { target: { value: 'hemog' } });
    await waitFor(
      () => {
        expect(fetchMock).toHaveBeenCalledTimes(3);
      },
      { timeout: 3000 },
    );
    expect(signals[1]?.aborted).toBe(true);
    expect(signals[2]?.aborted).toBe(false);
  });

  it('lets the user clear the organism ranking', async () => {
    stubSearch();
    render(<StructureDialog />);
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
