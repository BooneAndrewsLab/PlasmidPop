import { describe, expect, it } from 'vitest';

import {
  type LineageNode,
  type LineageStep,
  type ProtocolOligo,
  type Route,
  SeqDocument,
  buildProtocol,
  buildRoute,
  documentChecksum,
  protocolToMarkdown,
  routeStageCount,
  routeToHtml,
  routeToMarkdown,
  uniqueOligoNames,
  withLineage,
} from '@/core';

function filler(length: number, seed: number): string {
  let x = seed;
  let out = '';
  for (let i = 0; i < length; i++) {
    x = (x * 1103515245 + 12345) & 0x7fffffff;
    out += 'ACGT'.charAt((x >> 16) & 3);
  }
  return out;
}

function must<T>(x: T | null | undefined): T {
  if (x === undefined || x === null) throw new Error('expected a value');
  return x;
}

const checksum = (doc: SeqDocument): string => must(documentChecksum(doc)).text;

const F1 = 'GGTCTCAAATGAAAGCTTGGCTAGCAAGGATCC';
const F2 = 'GGTCTCAAATGCCCGGGTTTAAACCCGGGAAA';
const R1 = 'TTGCTAGCCAAGCTTTCATTTGAGACC';

const leaf = (name: string, length: number, sum: string | null = null): LineageNode => ({
  name,
  checksum: sum,
  topology: 'circular',
  length,
  step: null,
});

const pcr = (name: string, forward: string, template: LineageNode): LineageNode => ({
  name,
  checksum: null,
  topology: 'linear',
  length: 760,
  step: {
    op: 'pcr',
    parents: [template],
    forward: { name: 'Forward', sequence: forward },
    reverse: { name: 'Reverse', sequence: R1 },
    polymerase: 'proofreading',
  },
});

const cut = (of: LineageNode): LineageNode => ({
  name: `${of.name} EcoRI-BamHI fragment`,
  checksum: null,
  topology: 'linear',
  length: 2600,
  step: {
    op: 'digest',
    parents: [of],
    enzymes: ['EcoRI', 'BamHI'],
    range: { start: 0, end: 2600 },
    uncut: 0,
  },
});

const ligation = (parents: LineageNode[]): LineageStep => ({
  op: 'ligation',
  parents,
  circular: true,
  flipped: parents.map(() => false),
});

/** The first construct, as a document the browser may hold. */
const step1Doc = SeqDocument.create({
  name: 'pStep1',
  topology: 'circular',
  sequence: `GAATTC${filler(1700, 3)}GGATCC${filler(1600, 4)}`,
});
const step1: LineageNode = {
  name: 'pStep1',
  checksum: checksum(step1Doc),
  topology: 'circular',
  length: step1Doc.length,
  step: ligation([cut(leaf('pBack', 3000)), pcr('GFP PCR', F1, leaf('pSrc', 5000))]),
};
/** pStep1 changed by hand before it went into the second round. */
const step1Edited: LineageNode = {
  name: 'pStep1',
  checksum: 'cdseguid=EDITEDEDITEDEDITEDEDITEDEDI',
  topology: 'circular',
  length: step1Doc.length + 3,
  step: { op: 'edited', parents: [step1] },
};

function finalDoc(step: LineageStep): SeqDocument {
  return withLineage(
    SeqDocument.create({
      name: 'pFinal',
      topology: 'circular',
      sequence: `GAATTC${filler(1500, 7)}GGATCC${filler(2400, 8)}`,
    }),
    step,
  );
}

/** Two rounds: pStep1 is made, edited by hand, cut, and takes a second insert. */
const twoRounds = finalDoc(ligation([cut(step1Edited), pcr('RFP PCR', F2, leaf('pSrc2', 4000))]));

const stageKinds = (r: Route): string[][] => r.stages.map((s) => s.steps.map((x) => x.kind));

describe('buildRoute (#480, item 162)', () => {
  it('is null for a document with no record, and one stage for a one-round product', () => {
    expect(buildRoute(SeqDocument.create({ name: 'x', sequence: 'ACGT' }))).toBeNull();
    const single = finalDoc(must(step1.step));
    const route = must(buildRoute(single));
    expect(route.stages).toHaveLength(1);
    expect(stageKinds(route)).toEqual([['digest', 'pcr', 'ligation']]);
    expect(routeStageCount(must(single.metadata.lineage))).toBe(1);
    // The same reactions the protocol lists.
    expect(route.stages[0]?.steps).toEqual(must(buildProtocol(single)).steps);
  });

  it('writes each construct as a stage, parents first, each with its own reactions', () => {
    const route = must(buildRoute(twoRounds));
    expect(routeStageCount(must(twoRounds.metadata.lineage))).toBe(2);
    expect(route.stages.map((s) => [s.number, s.product, s.length, s.topology])).toEqual([
      [1, 'pStep1', step1Doc.length, 'circular'],
      [2, 'pFinal', twoRounds.length, 'circular'],
    ]);
    expect(stageKinds(route)).toEqual([
      ['digest', 'pcr', 'ligation'],
      ['digest', 'pcr', 'ligation'],
    ]);
    expect(route.stages[0]?.uses).toEqual([]);
    expect(route.stages[1]?.uses).toEqual([{ stage: 1, name: 'pStep1' }]);
    // The last stage is the document: its checksum, and its digests.
    expect(route.stages[1]?.checksum).toBe(checksum(twoRounds));
    expect(route.stages[1]?.check.kind).toBe('digests');
    expect(route.caveats).toEqual([]);
  });

  it('says an input was edited by hand rather than listing the edit as a reaction', () => {
    const route = must(buildRoute(twoRounds));
    expect(route.stages[0]?.notes).toEqual([]);
    expect(route.stages[1]?.notes).toEqual([
      'pStep1 was edited by hand after stage 1 made it, and the record does not say how: what went into this stage is the edited molecule (cdseguid=EDITEDEDITEDEDITEDEDITEDEDI), not the one the reactions above give.',
    ]);
    expect(route.stages.flatMap((s) => s.steps).some((s) => s.kind === 'other')).toBe(false);
    // Edited, of a linear product no stage makes.
    const amplicon = pcr('GFP PCR', F1, leaf('pSrc', 5000));
    const edited: LineageNode = {
      ...amplicon,
      length: 762,
      step: { op: 'edited', parents: [amplicon] },
    };
    const route2 = must(buildRoute(finalDoc(ligation([leaf('pBack', 3000), edited]))));
    expect(stageKinds(route2)).toEqual([['pcr', 'ligation']]);
    expect(route2.stages[0]?.notes[0]).toMatch(
      /^GFP PCR was edited by hand after it was made, .* the edited molecule, not/,
    );
  });

  it('checks a stage by the molecule the browser holds, and says so when it holds none', () => {
    const asked: string[] = [];
    const held = must(
      buildRoute(twoRounds, {
        held: (sum) => {
          asked.push(sum);
          return sum === checksum(step1Doc) ? step1Doc : null;
        },
      }),
    );
    // Only the earlier stage is looked up: the last one is the document.
    expect(asked).toEqual([checksum(step1Doc)]);
    const check = must(held.stages[0]).check;
    if (check.kind !== 'digests') throw new Error(check.kind);
    expect(check.diagnostics.length).toBeGreaterThan(0);
    expect(check.diagnostics.every((d) => d.wrong.length === 0)).toBe(true);

    // Nothing holds it: said, with which molecule, and nothing made up.
    expect(must(buildRoute(twoRounds)).stages[0]?.check).toEqual({
      kind: 'not-held',
      checksum: checksum(step1Doc),
    });
    expect(must(buildRoute(twoRounds, { held: () => null })).stages[0]?.check.kind).toBe(
      'not-held',
    );
    // A record without checksums, as SnapGene's are, cannot even be looked for.
    const bare = finalDoc(ligation([cut({ ...step1, checksum: null }), leaf('insert', 700)]));
    const route = must(buildRoute(bare, { held: () => step1Doc }));
    expect(route.stages[0]?.check).toEqual({ kind: 'no-checksum' });
  });

  it('makes a molecule once however many branches use it', () => {
    // Both pieces of the final ligation are cut from the same pStep1.
    const twice = finalDoc(ligation([cut(step1), cut(step1)]));
    expect(routeStageCount(must(twice.metadata.lineage))).toBe(2);
    const route = must(buildRoute(twice));
    expect(stageKinds(route)).toEqual([
      ['digest', 'pcr', 'ligation'],
      ['digest', 'digest', 'ligation'],
    ]);
    expect(route.stages[1]?.uses).toEqual([{ stage: 1, name: 'pStep1' }]);
    // The flat protocol lists pStep1's reactions for each branch.
    expect(must(buildProtocol(twice)).steps.map((s) => s.kind)).toEqual([
      'digest',
      'pcr',
      'ligation',
      'digest',
      'digest',
      'pcr',
      'ligation',
      'digest',
      'ligation',
    ]);
    // A linear intermediate with a checksum is made once too.
    const amplicon: LineageNode = {
      ...pcr('GFP PCR', F1, leaf('pSrc', 5000)),
      checksum: 'ldseguid=AMPLICONAMPLICONAMPLICONAMP',
    };
    const shared = must(buildRoute(finalDoc(ligation([amplicon, amplicon]))));
    expect(stageKinds(shared)).toEqual([['pcr', 'ligation']]);
    // Without one there is nothing to say two nodes are the same molecule.
    const bare = pcr('GFP PCR', F1, leaf('pSrc', 5000));
    expect(stageKinds(must(buildRoute(finalDoc(ligation([bare, bare])))))).toEqual([
      ['pcr', 'pcr', 'ligation'],
    ]);
  });

  it('only makes a stage of a circle a reaction made', () => {
    const count = (step: LineageStep): number =>
      routeStageCount(must(finalDoc(step).metadata.lineage));
    const stageOf = (node: LineageNode): number => count(ligation([cut(node)]));
    expect(stageOf(leaf('pBack', 3000))).toBe(1);
    expect(stageOf({ ...step1, topology: 'linear' })).toBe(1);
    expect(stageOf(step1Edited)).toBe(2);
    expect(stageOf({ ...leaf('p', 3000), step: { op: 'elided', parents: [], nodes: 4 } })).toBe(1);
    expect(
      stageOf({
        ...leaf('p', 3000),
        step: { op: 'phosphates', parents: [leaf('q', 3000)], removed: true },
      }),
    ).toBe(1);
    expect(
      stageOf({
        ...leaf('pMut', 3000),
        step: {
          op: 'mutagenesis',
          parents: [leaf('q', 3000)],
          change: 'A12T',
          method: 'back-to-back',
          primers: [F1, R1],
        },
      }),
    ).toBe(2);
  });

  it('carries a pruned branch as a note of the stage it is in', () => {
    const pruned: LineageNode = {
      ...step1,
      step: ligation([
        { ...leaf('pBack', 3000), step: { op: 'elided', parents: [], nodes: 9 } },
        leaf('insert', 700),
      ]),
    };
    const route = must(buildRoute(finalDoc(ligation([cut(pruned), leaf('i2', 500)]))));
    expect(route.stages[0]?.notes).toEqual([
      '9 earlier molecule(s) below pBack were left out of the record to keep it small.',
    ]);
    expect(route.stages[1]?.notes).toEqual([]);
  });

  it('gives the document’s caveat, wrong clones and colony check to the last stage only', () => {
    const edited = twoRounds.insert(0, 'ACGT');
    const check = {
      spans: 'insert',
      forward: { name: 'chk-F', sequence: 'ACGTACGTACGTACGTACGT' },
      reverse: { name: 'chk-R', sequence: R1 },
      clone: [500],
      empty: [],
      flipped: null,
    };
    const route = must(buildRoute(edited, { colonyPcr: [check], held: () => step1Doc }));
    expect(route.caveats.join(' ')).toContain('edited since it was made');
    expect(route.colonyPcr).toEqual([check]);
    // The check primers are ordered with the rest; one is an oligo of the route already.
    expect(route.oligos.map((o) => o.name)).toContain('chk-F');
    expect(must(route.oligos.find((o) => o.sequence === R1)).usedFor).toEqual([
      'GFP PCR',
      'RFP PCR',
      'colony PCR check',
    ]);
    const md = routeToMarkdown(route);
    expect(md.match(/### Colony PCR check/g)).toHaveLength(1);
    expect(md.indexOf('### Colony PCR check')).toBeGreaterThan(md.indexOf('## Stage 2 of 2'));
  });
});

describe('the oligos of a route', () => {
  it('lists an identical oligo once, and tells apart two that share a name', () => {
    const route = must(buildRoute(twoRounds));
    expect(route.oligos.map((o) => [o.name, o.sequence, o.usedFor])).toEqual([
      ['Forward (GFP PCR)', F1, ['GFP PCR']],
      // The same bases in both rounds: one oligo, under the one name it has.
      ['Reverse', R1, ['GFP PCR', 'RFP PCR']],
      ['Forward (RFP PCR)', F2, ['RFP PCR']],
    ]);
    // The reactions call each oligo what the list calls it.
    const pcrs = route.stages.flatMap((s) => s.steps).filter((s) => s.kind === 'pcr');
    expect(pcrs.map((s) => [s.forward.name, s.reverse.name])).toEqual([
      ['Forward (GFP PCR)', 'Reverse'],
      ['Forward (RFP PCR)', 'Reverse'],
    ]);
    // The same record, the same names.
    expect(must(buildRoute(twoRounds)).oligos).toEqual(route.oligos);
  });

  it('marks an oligo already in My primers, whatever it is called there', () => {
    const route = must(
      buildRoute(twoRounds, { collection: [{ name: 'oMU12', sequence: F2.toLowerCase() }] }),
    );
    expect(route.oligos.map((o) => o.inCollection)).toEqual([null, null, 'oMU12']);
  });

  const oligo = (name: string, sequence: string, product: string): ProtocolOligo => ({
    name,
    sequence,
    length: sequence.length,
    usedFor: [product],
    inCollection: null,
  });

  it('keeps a name nobody else has, and numbers what the product does not tell apart', () => {
    const names = uniqueOligoNames([
      oligo('GFP-F', 'AAAA', 'GFP PCR'),
      oligo('Forward', 'CCCC', 'GFP PCR'),
      oligo('Forward', 'GGGG', 'GFP PCR'),
      oligo('Forward', 'TTTT', 'RFP PCR'),
      // Already called what a qualified name would be.
      oligo('Forward (GFP PCR) 2', 'ACAC', 'x'),
    ]);
    expect([...names]).toEqual([
      ['AAAA', 'GFP-F'],
      ['CCCC', 'Forward (GFP PCR)'],
      ['GGGG', 'Forward (GFP PCR) 2'],
      ['TTTT', 'Forward (RFP PCR)'],
      ['ACAC', 'Forward (GFP PCR) 2 (x)'],
    ]);
    expect(new Set(names.values()).size).toBe(5);
    expect(uniqueOligoNames([])).toEqual(new Map());
  });
});

describe('route text', () => {
  it('writes the oligos once, then each stage with its reactions and its check', () => {
    const route = must(
      buildRoute(twoRounds, { held: (sum) => (sum === checksum(step1Doc) ? step1Doc : null) }),
    );
    const md = routeToMarkdown(route);
    expect(md.startsWith('# Route protocol: pFinal\n')).toBe(true);
    expect(md).toContain('A route of 2 stages');
    expect(md.match(/^## Oligos to order$/gm)).toHaveLength(1);
    expect(md).toContain('3 oligos for 2 stages.');
    expect(md).toContain(
      `| Forward (GFP PCR) | ${F1} | ${String(F1.length)} nt | GFP PCR | order |`,
    );
    expect(md).toContain(`## Stage 1 of 2: pStep1\n\n3,312 bp, circular, ${checksum(step1Doc)}.\n`);
    expect(md).toContain(
      `## Stage 2 of 2: pFinal\n\n3,912 bp, circular, ${checksum(twoRounds)}. Starts from pStep1 (stage 1).\n`,
    );
    // Sections sit under the stage: reactions numbered from 1 in each.
    expect(md.match(/^### Reactions, in order$/gm)).toHaveLength(2);
    expect(md.match(/^#### 1\. Digest: /gm)).toHaveLength(2);
    expect(md.match(/^#### 3\. Ligation: /gm)).toHaveLength(2);
    expect(md).toContain('| Forward primer Forward (RFP PCR) | 0.5 µM |');
    expect(md.match(/^### Expected diagnostic digest$/gm)).toHaveLength(2);
    expect(md).not.toContain('Cannot be worked out');
    expect(md).toContain('pStep1 was edited by hand after stage 1 made it');

    const html = routeToHtml(route);
    expect(html).toContain('<h1>Route protocol: pFinal</h1>');
    expect(html).toContain('<h2>Stage 1 of 2: pStep1</h2>');
    expect(html).toContain('<h3>Reactions, in order</h3>');
    expect(html.match(/<h4>1\. Digest: /g)).toHaveLength(2);
  });

  it('says a stage’s digest cannot be worked out, and why, instead of giving one', () => {
    const md = routeToMarkdown(must(buildRoute(twoRounds)));
    expect(md).toContain(
      `Cannot be worked out here: no open tab, kept file or named version in this browser is this molecule (${checksum(step1Doc)}), and the record of how it was made holds its name and size, not its bases.`,
    );
    // The document's own digest is still there.
    expect(md.match(/^\| Enzyme \| Cuts \| Bands \|$/gm)).toHaveLength(1);
    const bare = finalDoc(ligation([cut({ ...step1, checksum: null }), leaf('insert', 700)]));
    expect(routeToMarkdown(must(buildRoute(bare)))).toContain(
      'Cannot be worked out: the record has no checksum for this molecule',
    );
  });

  it('says stage and oligo in the singular for one, and says so when no step used a primer (mutation triage 1.28.0)', () => {
    // Forward and reverse primers with one sequence are one oligo.
    const same = finalDoc(
      ligation([cut(leaf('pBack', 3000)), pcr('GFP PCR', R1, leaf('pSrc', 5000))]),
    );
    const one = must(buildRoute(same));
    expect(one.stages).toHaveLength(1);
    expect(one.oligos).toHaveLength(1);
    const md = routeToMarkdown(one);
    expect(md).toContain('A route of 1 stage, built from');
    expect(md).toContain('\n1 oligo for 1 stage. Two different oligos');
    expect(md).not.toContain('stages');
    expect(md).not.toContain('oligos for');
    expect(md).not.toContain('None: no step of this route used a primer.');
    // Several of each keep the plural.
    expect(routeToMarkdown(must(buildRoute(twoRounds)))).toContain('\n3 oligos for 2 stages. Two');

    // No primer anywhere: the table gives way to a sentence, and there is no count line.
    const bare = finalDoc(ligation([cut(leaf('pBack', 3000)), leaf('insert', 700)]));
    const none = must(buildRoute(bare));
    expect(none.oligos).toEqual([]);
    const text = routeToMarkdown(none);
    expect(text).toContain('## Oligos to order\n\nNone: no step of this route used a primer.\n');
    expect(text).not.toContain('0 oligos');
    expect(text).not.toContain('Two different oligos');
    expect(routeToHtml(none)).toContain('<p>None: no step of this route used a primer.</p>');
  });

  it('writes the document’s caveats as paragraphs before the oligos (mutation triage 1.28.0)', () => {
    const route = must(buildRoute(twoRounds.insert(0, 'ACGT')));
    expect(route.caveats).toHaveLength(1);
    const md = routeToMarkdown(route);
    const caveat = must(route.caveats[0]);
    expect(md).toContain(`${caveat}\n\n## Oligos to order`);
    expect(routeToHtml(route)).toContain(`<p>${caveat}</p>`);
  });

  it('heads the digest of a stage it cannot work out, and writes a stage with no checksum without one (mutation triage 1.28.0)', () => {
    const md = routeToMarkdown(must(buildRoute(twoRounds)));
    expect(md).toContain(
      '### Expected diagnostic digest\n\nCannot be worked out here: no open tab',
    );
    const bare = finalDoc(ligation([cut({ ...step1, checksum: null }), leaf('insert', 700)]));
    const text = routeToMarkdown(must(buildRoute(bare)));
    expect(text).toContain(
      '### Expected diagnostic digest\n\nCannot be worked out: the record has no checksum',
    );
    // The line under the stage heading has no checksum to give, and no stray comma.
    expect(text).toContain('## Stage 1 of 2: pStep1\n\n3,312 bp, circular.\n');
    expect(routeToHtml(must(buildRoute(bare)))).toContain('<h3>Expected diagnostic digest</h3>');
  });

  it('names every earlier stage a stage starts from, joined by "and" (mutation triage 1.28.0)', () => {
    const other: LineageNode = {
      ...step1,
      name: 'pStep1b',
      checksum: 'cdseguid=OTHEROTHEROTHEROTHEROTHERO',
    };
    const route = must(buildRoute(finalDoc(ligation([cut(step1), cut(other)]))));
    expect(route.stages).toHaveLength(3);
    const md = routeToMarkdown(route);
    expect(md).toContain('Starts from pStep1 (stage 1) and pStep1b (stage 2).');
    // A stage that starts from nothing earlier says nothing of the kind.
    expect(md).toContain('## Stage 1 of 3: pStep1\n\n3,312 bp, circular, cdseguid=');
    expect(md).not.toMatch(/## Stage 1 of 3[^#]*Starts from/);
  });

  it('leaves the one-product protocol as it was', () => {
    const md = protocolToMarkdown(must(buildProtocol(twoRounds)));
    expect(md.startsWith('# Protocol: pFinal\n')).toBe(true);
    expect(md).toContain('## Reactions, in order');
    expect(md).toContain('### 1. Digest: ');
    expect(md).not.toContain('Stage 1');
  });
});
