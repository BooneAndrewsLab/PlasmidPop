// @vitest-environment jsdom
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';

import { clearStructureCache, getDb } from '@/storage';
import { SeqDocument, createFeature, rangeSegment } from '@/core';

import { editorStore } from '../state/editorStore';
import { describePick, describeResidues } from '@/structure/describe';

import { StructureDialog } from './StructureDialog';

const viewer = vi.hoisted(() => ({
  show: vi.fn(),
  highlight: vi.fn(),
  fit: vi.fn(),
  frameResidues: vi.fn(),
  setPan: vi.fn(),
  picker: {
    current: null as null | ((r: { name: string; number: number; plddt: number }) => void),
  },
  resize: vi.fn(),
  dispose: vi.fn(),
}));
vi.mock('@/structure/viewer', () => ({
  HIGHLIGHT_COLOUR: '#e6007e',
  CHANGED_COLOUR: '#00a651',
  createStructureViewer: (
    _container: HTMLElement,
    onPick: (r: { name: string; number: number; plddt: number }) => void,
  ) => {
    viewer.picker.current = onPick;
    return Promise.resolve(viewer);
  },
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
  beforeEach(async () => {
    // A model fetched by an earlier test would open from the cache (#502).
    await clearStructureCache(getDb());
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
      expect(viewer.highlight).toHaveBeenCalledWith([2], []);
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
      expect(viewer.highlight).toHaveBeenCalledWith([2], []);
    });
    expect(screen.getByText('Selected residues')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Reset view' }));
    expect(viewer.fit).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: 'Hide marks' }));
    await waitFor(() => {
      expect(viewer.highlight).toHaveBeenLastCalledWith([], []);
    });
    expect(screen.queryByText('Selected residues')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Show marks' }));
    await waitFor(() => {
      expect(viewer.highlight).toHaveBeenLastCalledWith([2], []);
    });
    // The model was shown once: the marks changed, the view did not.
    expect(viewer.show).toHaveBeenCalledTimes(1);
  });

  it('centres on the marks, toggles pan, and labels a clicked residue without reframing', async () => {
    stubFetch('MKG');
    render(<StructureDialog />);
    expect(screen.queryByRole('button', { name: 'Centre on marks' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Fetch' }));
    await waitFor(() => {
      expect(viewer.highlight).toHaveBeenCalledWith([2], []);
    });
    expect(screen.getByText(/Ctrl-drag or middle-drag to pan/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Centre on marks' }));
    expect(viewer.frameResidues).toHaveBeenCalledWith([2]);
    const pan = screen.getByRole('button', { name: 'Pan' });
    expect(pan).toHaveAttribute('aria-pressed', 'false');
    fireEvent.click(pan);
    expect(viewer.setPan).toHaveBeenLastCalledWith(true);
    expect(pan).toHaveAttribute('aria-pressed', 'true');
    // A click on a residue: its name, number and confidence band.
    act(() => {
      viewer.picker.current?.({ name: 'LYS', number: 2, plddt: 91.4 });
    });
    expect(screen.getByText('Lys 2 · pLDDT 91, very high')).toBeInTheDocument();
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
      expect(viewer.highlight).toHaveBeenCalledWith([], []);
    });
  });

  it('marks what the edit changed, names it, follows the selection and the sequence, and never keeps stale marks', async () => {
    // The model has Arg at 2; the document's protein has Lys there: a point mutant.
    const atomLine = (n: number, res: string, at: string, x: number): string =>
      `ATOM  ${String(n).padStart(5)}  ${at.padEnd(3)} ${res} A${String(n).padStart(4)}    ${x.toFixed(3).padStart(8)}   0.000   0.000  1.00 91.00           C`;
    const pdb = `${atomLine(1, 'MET', 'CA', 0)}\n${atomLine(2, 'ARG', 'CA', 3.8)}\n${atomLine(3, 'GLY', 'CA', 7.6)}\nEND\n`;
    vi.stubGlobal(
      'fetch',
      vi.fn((url: string) =>
        Promise.resolve(
          url.includes('/api/prediction/')
            ? new Response(
                JSON.stringify([
                  { entryId: 'AF-P69905-F1', sequence: 'MRG', sequenceStart: 1, pdbUrl: PDB },
                ]),
              )
            : new Response(pdb),
        ),
      ),
    );
    render(<StructureDialog />);
    fireEvent.click(screen.getByRole('button', { name: 'Fetch' }));
    // Residue 2 differs from the model (changed) and is also the selection.
    await waitFor(() => {
      expect(viewer.highlight).toHaveBeenLastCalledWith([2], [2]);
    });
    expect(screen.getByText(/Differs from the model \(green\): Arg2Lys/)).toBeInTheDocument();
    expect(screen.getByText('Differs from the model')).toBeInTheDocument();
    // The context block is about the changed residue and says it is not a prediction.
    expect(screen.getByText(/^Lys2|^Arg2: pLDDT 91 \(very high\)/)).toBeInTheDocument();
    expect(screen.getByText(/^Arg to Lys: /)).toBeInTheDocument();
    expect(screen.getByText(/does not predict the effect of the mutation/)).toBeInTheDocument();
    // The selection moves while the panel is open: the marks follow it.
    act(() => {
      editorStore.setSelection({ start: 6, end: 9 });
    });
    await waitFor(() => {
      expect(viewer.highlight).toHaveBeenLastCalledWith([3], [2]);
    });
    expect(screen.getByText(/Residues 3 are marked in magenta/)).toBeInTheDocument();
    // The selection leaves the CDS: the last protein stays, with no marks and a plain note.
    act(() => {
      editorStore.setSelection({ start: 13, end: 15 });
    });
    await waitFor(() => {
      expect(viewer.highlight).toHaveBeenLastCalledWith([], []);
    });
    expect(screen.getAllByText(/selection is outside this protein/).length).toBeGreaterThan(0);
    // An Escape pressed in the editor behind the panel is the editor's.
    const behind = document.createElement('div');
    document.body.append(behind);
    fireEvent.keyDown(behind, { key: 'Escape' });
    expect(editorStore.getState().structureDialog).toBe(true);
    behind.remove();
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

describe('StructureDialog protein_id on open', () => {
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
        qualifiers: [
          { name: 'protein_id', value: 'NP_000198.2' },
          { name: 'gene', value: 'HBA1' },
        ],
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

  const hit = (sequence: string): Response =>
    new Response(
      JSON.stringify({
        results: [
          {
            entryType: 'UniProtKB reviewed (Swiss-Prot)',
            primaryAccession: 'P69905',
            sequence: { value: sequence },
          },
        ],
      }),
    );
  const urlsOf = (fetchMock: ReturnType<typeof vi.fn>): string[] =>
    fetchMock.mock.calls.map((c) => decodeURIComponent(String((c as unknown[])[0])));

  it('resolves the protein_id on open, fills the box, sends only the identifier, and does not press Fetch', async () => {
    const fetchMock = vi.fn((_url: string) => Promise.resolve(hit('MKG')));
    vi.stubGlobal('fetch', fetchMock);
    render(<StructureDialog />);
    expect(screen.queryByRole('button', { name: 'Look up' })).toBeNull();
    await waitFor(() => {
      expect(screen.getByLabelText('UniProt accession')).toHaveValue('P69905');
    });
    await screen.findByText(/Found P69905 \(reviewed\) from the protein_id/);
    // One request, with the unversioned identifier: no name, no organism, no sequence.
    await new Promise((r) => setTimeout(r, 100));
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [sent] = urlsOf(fetchMock);
    expect(sent).toMatch(/^https:\/\/rest\.uniprot\.org\//);
    expect(sent).toContain('NP_000198');
    expect(sent).not.toContain('NP_000198.2');
    for (const word of ['HBA1', 'hba', 'Homo', 'sapiens', 'MKG']) expect(sent).not.toContain(word);
    // An accession is nothing to search by name, and Fetch is still ours.
    expect(screen.queryByRole('listbox')).toBeNull();
    expect(screen.getByRole('button', { name: 'Fetch' })).toBeEnabled();
    expect(viewer.show).not.toHaveBeenCalled();
  });

  it('falls back to the name search when the sequence does not match', async () => {
    const fetchMock = vi.fn((url: string) =>
      Promise.resolve(
        decodeURIComponent(url).includes('NP_000198')
          ? hit('WWWWWWWW')
          : new Response(JSON.stringify({ results: [] })),
      ),
    );
    vi.stubGlobal('fetch', fetchMock);
    render(<StructureDialog />);
    expect(screen.getByLabelText('UniProt accession')).toHaveValue('HBA1');
    await screen.findByText(/No confident match.*listed by name/);
    await waitFor(() => {
      expect(urlsOf(fetchMock).some((u) => u.includes('gene:HBA1*'))).toBe(true);
    });
    expect(screen.getByLabelText('UniProt accession')).toHaveValue('HBA1');
    for (const u of urlsOf(fetchMock)) {
      expect(u).not.toContain('Homo');
      expect(u).not.toContain('WWWW');
    }
  });

  it('waits for the identifier before the name search, and says it is looking', async () => {
    let answer: (r: Response) => void = () => undefined;
    const fetchMock = vi.fn(
      () =>
        new Promise<Response>((resolve) => {
          answer = resolve;
        }),
    );
    vi.stubGlobal('fetch', fetchMock);
    render(<StructureDialog />);
    expect(screen.getByText(/Looking up the protein_id/)).toBeInTheDocument();
    await new Promise((r) => setTimeout(r, 100));
    expect(fetchMock).toHaveBeenCalledTimes(1);
    act(() => {
      answer(hit('MKG'));
    });
    await waitFor(() => {
      expect(screen.getByLabelText('UniProt accession')).toHaveValue('P69905');
    });
  });

  it('falls back to the name search when UniProt cannot be reached', async () => {
    const fetchMock = vi.fn((url: string) =>
      decodeURIComponent(url).includes('NP_000198')
        ? Promise.reject(new TypeError('down'))
        : Promise.resolve(new Response(JSON.stringify({ results: [] }))),
    );
    vi.stubGlobal('fetch', fetchMock);
    render(<StructureDialog />);
    await screen.findByText(/UniProt could not be reached.*listed by name/);
    await waitFor(() => {
      expect(urlsOf(fetchMock).some((u) => u.includes('gene:HBA1*'))).toBe(true);
    });
  });

  it('stops looking when the user types', async () => {
    const signals: AbortSignal[] = [];
    const fetchMock = vi.fn((_url: string, init?: RequestInit) => {
      if (init?.signal) signals.push(init.signal);
      return new Promise<Response>(() => undefined);
    });
    vi.stubGlobal('fetch', fetchMock);
    render(<StructureDialog />);
    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });
    fireEvent.change(screen.getByLabelText('UniProt accession'), { target: { value: 'P69905' } });
    expect(signals[0]?.aborted).toBe(true);
    expect(screen.queryByText(/Looking up the protein_id/)).toBeNull();
  });

  it('sends nothing for a protein_id when the record has a db_xref accession', async () => {
    const fetchMock = stubFetch('MKG');
    act(() => {
      editorStore.dismissStructure();
      editorStore.openDocument(
        SeqDocument.create({
          name: 'q',
          sequence: 'ATGAAAGGGTGACCC',
          topology: 'linear',
          features: [
            createFeature({
              id: 'c',
              type: 'CDS',
              name: 'hba',
              segments: [rangeSegment(0, 12)],
              qualifiers: [
                { name: 'protein_id', value: 'NP_000198.2' },
                { name: 'db_xref', value: 'UniProtKB/Swiss-Prot:P69905' },
              ],
            }),
          ],
        }),
      );
      editorStore.setSelection({ start: 3, end: 6 });
      editorStore.requestStructure();
    });
    render(<StructureDialog />);
    await new Promise((r) => setTimeout(r, 100));
    expect(fetchMock).not.toHaveBeenCalled();
    expect(screen.getByLabelText('UniProt accession')).toHaveValue('P69905');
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

describe('describePick', () => {
  it('names the protein’s own number only when the model’s differs', () => {
    const pick = { name: 'GLY', number: 25, plddt: 48.6 };
    expect(describePick(pick, 0, 'very low')).toBe('Gly 25 · pLDDT 49, very low');
    expect(describePick(pick, null, 'very low')).toBe('Gly 25 · pLDDT 49, very low');
    expect(describePick(pick, 2, 'very low')).toBe(
      'Gly 25 (residue 23 of this protein) · pLDDT 49, very low',
    );
  });
});

describe('describePick with an insertion or deletion', () => {
  it('names the protein’s own residue, or says it has none', () => {
    const pick = { name: 'GLY', number: 25, plddt: 48.6 };
    expect(describePick(pick, 0, 'very low', 22)).toBe(
      'Gly 25 (residue 22 of this protein) · pLDDT 49, very low',
    );
    expect(describePick(pick, 0, 'very low', 25)).toBe('Gly 25 · pLDDT 49, very low');
    expect(describePick(pick, 0, 'very low', null)).toBe(
      'Gly 25 (no matching residue in this protein) · pLDDT 49, very low',
    );
  });
});

describe('StructureDialog with an edit that changes the length (#506)', () => {
  // MKGAVLPQTYIDCHFN then a stop, as codons.
  const CODONS = [
    'ATG',
    'AAA',
    'GGG',
    'GCC',
    'GTG',
    'TTG',
    'CCC',
    'CAA',
    'ACC',
    'TAC',
    'ATC',
    'GAC',
    'TGC',
    'CAC',
    'TTC',
    'AAC',
  ];
  const MODEL = 'MKGAVLPQTYIDCHFN';
  const XREF = [{ name: 'db_xref', value: 'UniProtKB/Swiss-Prot:P69905' }];

  /** A document whose CDS is `edited`, rotated so the origin falls `k` bases into it (`k` 0: linear). */
  function open(edited: string, k: number): number {
    const l = edited.length;
    const circular = k > 0;
    const sequence = circular ? edited.slice(k) + edited.slice(0, k) : edited;
    const segments = circular
      ? [rangeSegment(l - k, l), rangeSegment(0, l - k)]
      : [rangeSegment(0, l)];
    const d = SeqDocument.create({
      name: 'p',
      sequence,
      topology: circular ? 'circular' : 'linear',
      features: [createFeature({ id: 'c', type: 'CDS', name: 'hba', segments, qualifiers: XREF })],
    });
    act(() => {
      editorStore.openDocument(d);
    });
    return l;
  }
  async function fetchModel(): Promise<void> {
    stubFetch(MODEL);
    render(<StructureDialog />);
    act(() => {
      editorStore.requestStructure();
    });
    fireEvent.click(await screen.findByRole('button', { name: 'Fetch' }));
  }

  beforeEach(async () => {
    await clearStructureCache(getDb());
    vi.clearAllMocks();
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    act(() => {
      editorStore.dismissStructure();
      while (editorStore.getState().documents.length > 0) editorStore.closeDocument();
    });
  });

  it('marks a selection across the origin of a circular CDS, and a point mutant there', async () => {
    // Gln 8 is His in the document; the origin is 6 bases into the CDS, so the
    // selection of residues 2 and 3 wraps it.
    const edited = `${CODONS.map((c, i) => (i === 7 ? 'CAC' : c)).join('')}TAA`;
    const l = open(edited, 6);
    act(() => {
      editorStore.setSelection({ start: l - 3, end: l + 3 });
    });
    await fetchModel();
    await waitFor(() => {
      expect(viewer.highlight).toHaveBeenLastCalledWith([2, 3], [8]);
    });
    expect(screen.getByText(/Differs from the model \(green\): Gln8His/)).toBeInTheDocument();
    expect(screen.getByText(/Residues 2 to 3 are marked in magenta/)).toBeInTheDocument();
  });

  it('marks across the origin of a circular CDS with a codon deleted, and names the deletion', async () => {
    // Leu 6 deleted: the origin is 30 bases in, so residues 10 and 11 of the
    // document (model 11 and 12) straddle it.
    const edited = `${CODONS.filter((_, i) => i !== 5).join('')}TAA`;
    const l = open(edited, 30);
    act(() => {
      editorStore.setSelection({ start: l - 3, end: l + 3 });
    });
    await fetchModel();
    await waitFor(() => {
      expect(viewer.highlight).toHaveBeenLastCalledWith([11, 12], [6]);
    });
    expect(
      screen.getByText(/Deleted from the protein \(green\): model residues 6\./),
    ).toBeInTheDocument();
    expect(screen.getByText(/Residues 10 to 11 are marked in magenta/)).toBeInTheDocument();
    expect(screen.getByText('Differs from the model')).toBeInTheDocument();
  });

  it('says an inserted residue has no position in the model and marks nothing for it', async () => {
    // Trp inserted after Asp 12: document residue 13 is it.
    const edited = `${CODONS.slice(0, 12).join('')}TGG${CODONS.slice(12).join('')}TAA`;
    open(edited, 0);
    act(() => {
      editorStore.setSelection({ start: 36, end: 39 });
    });
    await fetchModel();
    await waitFor(() => {
      expect(viewer.highlight).toHaveBeenLastCalledWith([], []);
    });
    expect(
      screen.getByText(/1 residue inserted \(protein residues 13\) has no position in the model/),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/1 selected residue has no position in the model, so is not marked/),
    ).toBeInTheDocument();
    // A residue after the insertion is the model's, one earlier.
    act(() => {
      editorStore.setSelection({ start: 39, end: 42 });
    });
    await waitFor(() => {
      expect(viewer.highlight).toHaveBeenLastCalledWith([13], []);
    });
  });

  it('follows a frameshift as far as it matches and says the tail cannot be matched', async () => {
    // A base inserted in the codon of Cys 13: the first twelve residues are the model's.
    const edited = `${CODONS.slice(0, 12).join('')}TGGC${CODONS.slice(13).join('')}TAA`;
    open(edited, 0);
    act(() => {
      editorStore.setSelection({ start: 3, end: 6 });
    });
    await fetchModel();
    await waitFor(() => {
      expect(viewer.highlight).toHaveBeenLastCalledWith([2], [13]);
    });
    expect(screen.getByText(/Differs from the model \(green\): Cys13Trp/)).toBeInTheDocument();
    expect(
      screen.getByText(/After residue 13 the protein no longer follows the model/),
    ).toBeInTheDocument();
  });
});
