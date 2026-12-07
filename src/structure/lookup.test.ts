import {
  geneQuery,
  identifierQuery,
  lookupAccession,
  parseSearch,
  pickCandidate,
  proteinIdentifier,
  parseSuggestions,
  rankSuggestions,
  searchUrl,
  suggestAccessions,
  suggestQuery,
  speciesOf,
} from './lookup';

function entry(accession: string, sequence: string, reviewed: boolean): unknown {
  return {
    entryType: reviewed ? 'UniProtKB reviewed (Swiss-Prot)' : 'UniProtKB unreviewed (TrEMBL)',
    primaryAccession: accession,
    sequence: { value: sequence },
  };
}

function answer(...entries: unknown[]): Response {
  return new Response(JSON.stringify({ results: entries }));
}

const HINTS = { proteinId: 'NP_000198.2', gene: 'INS', organism: 'Homo sapiens (human)' };

describe('lookup queries', () => {
  it('drops the version and refuses what is not an identifier', () => {
    expect(proteinIdentifier('NP_000198.2')).toBe('NP_000198');
    expect(proteinIdentifier('aaa52044.1')).toBe('AAA52044');
    expect(proteinIdentifier('NP_1 OR x')).toBeNull();
    expect(proteinIdentifier('')).toBeNull();
    expect(identifierQuery('NP_000198.2')).toBe('xref:refseq-NP_000198 OR xref:embl-NP_000198');
    expect(identifierQuery('bad id')).toBeNull();
  });

  it('builds a gene and species query with nothing that can break out of the quotes', () => {
    expect(speciesOf('Homo sapiens (human)')).toBe('Homo sapiens');
    expect(speciesOf('Escherichia coli str. K-12 substr. MG1655')).toBe('Escherichia coli');
    expect(speciesOf('()')).toBeNull();
    expect(geneQuery('lacZ', 'Escherichia coli K-12')).toBe(
      '(gene_exact:"lacZ") AND (organism_name:"Escherichia coli")',
    );
    expect(geneQuery('a" OR gene:"b', 'Homo sapiens')).toBe(
      '(gene_exact:"a OR gene b") AND (organism_name:"Homo sapiens")',
    );
    expect(geneQuery('"', 'Homo sapiens')).toBeNull();
  });

  it('asks for accession, sequence and review status only, as JSON', () => {
    const url = new URL(searchUrl('xref:refseq-NP_000198'));
    expect(url.origin).toBe('https://rest.uniprot.org');
    expect(url.pathname).toBe('/uniprotkb/search');
    expect(url.searchParams.get('fields')).toBe('accession,sequence,reviewed');
    expect(url.searchParams.get('format')).toBe('json');
  });
});

describe('parseSearch and pickCandidate', () => {
  it('skips entries that are malformed', () => {
    expect(parseSearch(null)).toEqual([]);
    expect(parseSearch({ results: 3 })).toEqual([]);
    const got = parseSearch({
      results: [
        entry('P01308', 'MKG', true),
        entry('bad', 'MKG', true),
        { primaryAccession: 'P01308' },
        7,
      ],
    });
    expect(got).toEqual([{ accession: 'P01308', reviewed: true, sequence: 'MKG' }]);
  });

  it('prefers a reviewed match, takes TrEMBL only without one', () => {
    const swiss = { accession: 'P01308', reviewed: true, sequence: 'MKG' };
    const trembl = { accession: 'I3WAC9', reviewed: false, sequence: 'MKG' };
    expect(pickCandidate('MKG', [trembl, swiss])).toEqual({ accession: 'P01308', reviewed: true });
    expect(pickCandidate('MKG', [trembl])).toEqual({ accession: 'I3WAC9', reviewed: false });
  });

  it('is ambiguous with two matches in the best tier, and null with none', () => {
    const a = { accession: 'P01308', reviewed: true, sequence: 'MKG' };
    const b = { accession: 'P01309', reviewed: true, sequence: 'MKG' };
    expect(pickCandidate('MKG', [a, b])).toBe('ambiguous');
    expect(pickCandidate('MKG', [{ ...a, sequence: 'WWW' }])).toBeNull();
    expect(pickCandidate('MKG', [])).toBeNull();
  });

  it('accepts a point mutant by the panel’s own rule', () => {
    const protein = 'MKGAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA';
    const mutant = `${protein.slice(0, 5)}W${protein.slice(6)}`;
    expect(
      pickCandidate(protein, [{ accession: 'P01308', reviewed: true, sequence: mutant }]),
    ).toEqual({
      accession: 'P01308',
      reviewed: true,
    });
  });
});

describe('lookupAccession', () => {
  it('finds by protein_id and stops there', async () => {
    const fetchMock = vi.fn(() => Promise.resolve(answer(entry('P01308', 'MKG', true))));
    const out = await lookupAccession('MKG', HINTS, { fetch: fetchMock });
    expect(out).toEqual({ kind: 'found', accession: 'P01308', reviewed: true, via: 'protein_id' });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toContain('xref%3Arefseq-NP_000198');
    expect(url).not.toContain('MKG');
    expect(init.credentials).toBe('omit');
    expect(init.referrerPolicy).toBe('no-referrer');
  });

  it('falls back to gene and organism when the identifier gives nothing usable', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(answer(entry('P01308', 'WWW', true)))
      .mockResolvedValueOnce(answer(entry('P01308', 'MKG', true)));
    const out = await lookupAccession('MKG', HINTS, { fetch: fetchMock });
    expect(out).toMatchObject({ kind: 'found', via: 'gene' });
    expect(String((fetchMock.mock.calls[1] as unknown[])[0])).toContain('gene_exact');
  });

  it('reports no confident match, naming ambiguity, and sends nothing without hints', async () => {
    const two = answer(entry('P01308', 'MKG', true), entry('P01309', 'MKG', true));
    const out = await lookupAccession(
      'MKG',
      { proteinId: 'NP_000198.2', gene: null, organism: null },
      { fetch: () => Promise.resolve(two) },
    );
    expect(out).toMatchObject({
      kind: 'none',
      reason: expect.stringContaining('several') as string,
    });
    const none = vi.fn();
    const empty = await lookupAccession(
      'MKG',
      { proteinId: null, gene: 'INS', organism: null },
      { fetch: none },
    );
    expect(empty.kind).toBe('none');
    expect(none).not.toHaveBeenCalled();
  });

  it('gives up on a host that does not answer, but stays silent for the user’s own abort', async () => {
    const hang = (_url: string | URL | Request, init?: RequestInit): Promise<Response> =>
      new Promise((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => {
          reject(new DOMException('aborted', 'AbortError'));
        });
      });
    const timedOut = await lookupAccession('MKG', HINTS, { fetch: hang, timeoutMs: 20 }).catch(
      (e: unknown) => e,
    );
    expect(timedOut).toMatchObject({ kind: 'network' });
    expect((timedOut as Error).message).toContain('in time');
    const user = new AbortController();
    const pending = lookupAccession('MKG', HINTS, {
      fetch: hang,
      timeoutMs: 5000,
      signal: user.signal,
    });
    user.abort();
    await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
  });

  it('throws a StructureError for network, server and bad answers', async () => {
    await expect(
      lookupAccession('MKG', HINTS, { fetch: () => Promise.reject(new TypeError('x')) }),
    ).rejects.toMatchObject({ kind: 'network' });
    await expect(
      lookupAccession('MKG', HINTS, {
        fetch: () => Promise.resolve(new Response('', { status: 500 })),
      }),
    ).rejects.toMatchObject({ kind: 'server' });
    await expect(
      lookupAccession('MKG', HINTS, { fetch: () => Promise.resolve(new Response('<html>')) }),
    ).rejects.toMatchObject({ kind: 'bad-answer' });
  });
});

function hit(
  accession: string,
  name: string,
  gene: string,
  organism: string,
  length: number,
  reviewed: boolean,
): unknown {
  return {
    entryType: reviewed ? 'UniProtKB reviewed (Swiss-Prot)' : 'UniProtKB unreviewed (TrEMBL)',
    primaryAccession: accession,
    organism: { scientificName: organism },
    proteinDescription: { recommendedName: { fullName: { value: name } } },
    genes: [{ geneName: { value: gene } }],
    sequence: { length },
  };
}

describe('suggestions', () => {
  it('builds a query from words of three or more characters only', () => {
    expect(suggestQuery('ab')).toBeNull();
    expect(suggestQuery('  ')).toBeNull();
    expect(suggestQuery('P69905')).toBeNull();
    expect(suggestQuery('insulin')).toBe('(gene:insulin* OR protein_name:insulin*)');
    expect(suggestQuery('insulin recep')).toBe(
      '(gene:insulin* OR protein_name:insulin*) AND (gene:recep* OR protein_name:recep*)',
    );
    expect(suggestQuery('a) OR (x')).toBe(
      '(gene:a* OR protein_name:a*) AND (gene:OR* OR protein_name:OR*) AND (gene:x* OR protein_name:x*)',
    );
  });

  it('parses entries and skips malformed ones', () => {
    const got = parseSuggestions({
      results: [
        hit('P01308', 'Insulin', 'INS', 'Homo sapiens', 110, true),
        { primaryAccession: 'nope' },
        4,
      ],
    });
    expect(got).toEqual([
      {
        accession: 'P01308',
        reviewed: true,
        proteinName: 'Insulin',
        gene: 'INS',
        organism: 'Homo sapiens',
        length: 110,
      },
    ]);
    expect(parseSuggestions('x')).toEqual([]);
  });

  it('lists reviewed first, then the record’s organism, then UniProt’s order', () => {
    const mk = (accession: string, organism: string, reviewed: boolean) => ({
      accession,
      reviewed,
      proteinName: '',
      gene: '',
      organism,
      length: 1,
    });
    const all = [
      mk('A0A024R4E5', 'Homo sapiens', false),
      mk('P00001', 'Mus musculus', true),
      mk('P00002', 'Homo sapiens', true),
      mk('A0A0B4J2F0', 'Mus musculus', false),
    ];
    expect(rankSuggestions(all, 'Homo sapiens (human)').map((s) => s.accession)).toEqual([
      'P00002',
      'P00001',
      'A0A024R4E5',
      'A0A0B4J2F0',
    ]);
    expect(rankSuggestions(all, null).map((s) => s.accession)[0]).toBe('P00001');
  });

  it('sends only the typed words, and nothing for text that is too short', async () => {
    const fetchMock = vi.fn(() =>
      Promise.resolve(answer(hit('P01308', 'Insulin', 'INS', 'Homo sapiens', 110, true))),
    );
    expect(await suggestAccessions('in', { fetch: fetchMock })).toEqual([]);
    expect(fetchMock).not.toHaveBeenCalled();
    const got = await suggestAccessions('insulin', { fetch: fetchMock });
    expect(got).toHaveLength(1);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(decodeURIComponent(url)).toContain('gene:insulin*');
    expect(init.credentials).toBe('omit');
  });
});

describe('ranking by length', () => {
  const entry = (accession: string, organism: string, reviewed: boolean, length: number) => ({
    accession,
    reviewed,
    proteinName: '',
    gene: '',
    organism,
    length,
  });
  it('puts the entry of the CDS’s length first, though a longer human one matches the text better', () => {
    const all = [
      entry('Q9H3S5', 'Homo sapiens', true, 1795),
      entry('Q6N021', 'Homo sapiens', true, 1921),
      entry('A0A0A0', 'Escherichia coli', false, 396),
      entry('P02981', 'Escherichia coli', true, 396),
    ];
    expect(rankSuggestions(all, 'Homo sapiens', 396).map((s) => s.accession)).toEqual([
      'P02981',
      'A0A0A0',
      'Q9H3S5',
      'Q6N021',
    ]);
  });

  it('puts the tet gene above other entries of the same length that only share a prefix', () => {
    const e = (accession: string, proteinName: string, gene: string, length: number) => ({
      accession,
      reviewed: true,
      proteinName,
      gene,
      organism: 'X',
      length,
    });
    const all = [
      e('Q7ZU91', 'Inositol-tetrakisphosphate 1-kinase', 'itpk1', 396),
      e('P02981', 'Tetracycline resistance protein, class C', 'tet', 396),
      e('Q0W644', 'Bifunctional enzyme Fae/Hps', 'fae-hps', 396),
    ];
    expect(
      rankSuggestions(all, null, 396, { text: 'tet', product: null }).map((s) => s.accession)[0],
    ).toBe('P02981');
    expect(
      rankSuggestions(all, null, 396, { text: 'tet', product: 'tetracycline resistance' }).map(
        (s) => s.accession,
      )[0],
    ).toBe('P02981');
  });

  it('asks the exact-length query first, then the plain one, without duplicates', async () => {
    const human = hit(
      'Q9H3S5',
      'Methylcytosine dioxygenase TET3',
      'TET3',
      'Homo sapiens',
      1795,
      true,
    );
    const ecoli = hit(
      'P02981',
      'Tetracycline resistance protein',
      'tet',
      'Escherichia coli',
      396,
      true,
    );
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(answer(ecoli))
      .mockResolvedValueOnce(answer(human, ecoli));
    const got = await suggestAccessions('tet', { fetch: fetchMock, length: 396 });
    expect(got.map((s) => s.accession)).toEqual(['P02981', 'Q9H3S5']);
    expect(
      new URL(String((fetchMock.mock.calls[0] as unknown[])[0])).searchParams.get('query'),
    ).toContain('length:[396 TO 396]');
    expect(
      new URL(String((fetchMock.mock.calls[1] as unknown[])[0])).searchParams.get('query'),
    ).not.toContain('length:[');
  });

  it('searches the product text too when given', () => {
    expect(suggestQuery('tet', 'tetracycline resistance')).toBe(
      '((gene:tet* OR protein_name:tet*)) OR ((gene:tetracycline* OR protein_name:tetracycline*) AND (gene:resistance* OR protein_name:resistance*))',
    );
  });
});
