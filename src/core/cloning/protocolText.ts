import { describeBands } from '../analysis/gel';
import {
  type AssemblyStep,
  type DiagnosticDigest,
  type PcrStep,
  type Protocol,
  type ProtocolOligo,
  type ProtocolStep,
} from './protocol';
import { type Route, type RouteStage } from './route';

/** A protocol written out as a page, as Markdown or as one self-contained HTML file (#215). */

type Block =
  | { readonly t: 'h2' | 'h3' | 'h4'; readonly text: string }
  | { readonly t: 'p'; readonly text: string }
  | { readonly t: 'ul'; readonly items: readonly string[] }
  | {
      readonly t: 'table';
      readonly head: readonly string[];
      readonly rows: readonly (readonly string[])[];
    };

const dash = '–';

function bp(n: number): string {
  return `${n.toLocaleString('en-US')} bp`;
}

function temp(t: number): string {
  return Number.isNaN(t) ? dash : `${t.toFixed(1)} °C`;
}

function seconds(s: number): string {
  return s >= 90 ? `${String(Math.round((s / 60) * 10) / 10)} min` : `${String(s)} s`;
}

function pcrBlocks(step: PcrStep): Block[] {
  const proof = step.polymerase === 'proofreading';
  const ta = step.annealing === null ? 'the annealing temperature' : temp(step.annealing);
  const program = proof
    ? [
        '98 °C for 30 s',
        `30 cycles of 98 °C for 10 s, ${ta} for 20 s, 72 °C for ${seconds(step.extensionSeconds)}`,
        '72 °C for 2 min',
      ]
    : [
        '95 °C for 2 min',
        `30 cycles of 95 °C for 30 s, ${ta} for 30 s, 72 °C for ${seconds(step.extensionSeconds)}`,
        '72 °C for 5 min',
      ];
  return [
    { t: 'h3', text: `PCR: ${step.product} (${bp(step.productLength)})` },
    {
      t: 'table',
      head: ['Component', 'Amount'],
      rows: [
        [`Template: ${step.template} (${bp(step.templateLength)})`, '1–10 ng'],
        [`Forward primer ${step.forward.name}`, '0.5 µM'],
        [`Reverse primer ${step.reverse.name}`, '0.5 µM'],
        [
          proof
            ? 'Proofreading polymerase (Q5, Phusion) with its buffer'
            : 'Taq polymerase with its buffer',
          'as the supplier says',
        ],
        ['dNTPs', '200 µM each'],
      ],
    },
    {
      t: 'p',
      text: `Product ${bp(step.productLength)}. Tm of the annealing part: ${temp(step.tmForward)} forward, ${temp(
        step.tmReverse,
      )} reverse, from the 3′ end of each oligo (a 5′ tail is not counted, and the record does not say where it ends, so a primer over 30 bases is taken to anneal with its last 22). Annealing ${
        step.annealing === null ? 'could not be suggested (ambiguous bases)' : temp(step.annealing)
      }, extension ${seconds(step.extensionSeconds)}.${proof ? '' : ' Taq adds an A to each 3′ end.'}`,
    },
    { t: 'ul', items: program },
  ];
}

function amount(n: number): string {
  return String(n);
}

function assemblyBlocks(step: AssemblyStep): Block[] {
  const anyVolume = step.parts.some((p) => p.microlitres !== null);
  const title: Record<AssemblyStep['kind'], string> = {
    ligation: 'Ligation',
    'golden-gate': 'Golden Gate',
    gibson: 'Gibson / homology assembly',
  };
  const head = ['Part', 'Length', 'ng', 'pmol', ...(anyVolume ? ['µL'] : [])];
  const rows = step.parts.map((p) => [
    `${p.name} (${p.role})`,
    bp(p.length),
    amount(p.ng),
    amount(p.pmol),
    ...(anyVolume
      ? [p.microlitres === null ? 'enter a concentration' : amount(p.microlitres)]
      : []),
  ]);
  const blocks: Block[] = [
    { t: 'h3', text: `${title[step.kind]}: ${step.product} (${bp(step.productLength)})` },
    { t: 'p', text: step.description },
    { t: 'table', head, rows },
    {
      t: 'p',
      text: `Amounts give each insert ${String(step.ratio)} times the vector's molecules (660 g/mol per base pair).${
        step.enzymes.length > 0 ? ` Enzyme: ${step.enzymes.join(', ')} with T4 DNA ligase.` : ''
      }`,
    },
    { t: 'ul', items: step.program },
  ];
  return blocks;
}

function stepBlocks(step: ProtocolStep): Block[] {
  switch (step.kind) {
    case 'pcr':
      return pcrBlocks(step);
    case 'digest':
      return [
        { t: 'h3', text: `Digest: ${step.product} (${bp(step.productLength)})` },
        {
          t: 'p',
          text: `Cut ${step.template} (${bp(step.templateLength)}) with ${
            step.enzymes.length === 0 ? 'no enzyme (an uncut piece)' : step.enzymes.join(' and ')
          }; keep the ${bp(step.productLength)} fragment.`,
        },
        { t: 'ul', items: step.notes },
      ];
    case 'ligation':
    case 'golden-gate':
    case 'gibson':
      return assemblyBlocks(step);
    case 'other':
      return [
        { t: 'h3', text: `${step.product} (${bp(step.productLength)})` },
        { t: 'p', text: step.description },
        ...(step.parts.length > 0
          ? [{ t: 'p', text: `From: ${step.parts.join(', ')}.` } as Block]
          : []),
      ];
  }
}

/** A wrong clone's lane as a cell: its bands, "uncut" for none, and whether the product's are the same. */
function wrongCell(lane: DiagnosticDigest['wrong'][number]): string {
  const bands = lane.profile.bands.length === 0 ? 'uncut' : describeBands(lane.profile, 8);
  return lane.apart ? bands : `${bands} (same as the product)`;
}

function diagnosticRows(d: DiagnosticDigest): readonly string[] {
  return [d.enzyme, String(d.cuts), describeBands(d.profile, 8), ...d.wrong.map(wrongCell)];
}

/** The 'Oligos to order' section: a table, or the sentence that there are none. */
function oligoBlocks(oligos: readonly ProtocolOligo[], none: string): Block[] {
  const out: Block[] = [{ t: 'h2', text: 'Oligos to order' }];
  if (oligos.length === 0) out.push({ t: 'p', text: none });
  else {
    out.push({
      t: 'table',
      head: ['Name', 'Sequence (5′→3′)', 'Length', 'For', 'My primers'],
      rows: oligos.map((o) => [
        o.name,
        o.sequence,
        `${String(o.length)} nt`,
        o.usedFor.join(', '),
        o.inCollection === null ? 'order' : `already there as ${o.inCollection}`,
      ]),
    });
  }
  return out;
}

function blocks(p: Protocol): Block[] {
  const out: Block[] = [
    {
      t: 'p',
      text: `${bp(p.length)}, ${p.topology}. Built from what the product records of how it was made; the programs are the usual ones for each reaction, so follow your supplier's instructions where they differ.`,
    },
  ];
  for (const c of p.caveats) out.push({ t: 'p', text: c });
  out.push(...oligoBlocks(p.oligos, 'None: no step of this product used a primer.'));
  out.push(...reactionBlocks(p));
  return out;
}

/** What follows the oligos: the reactions, the diagnostic digest and the colony PCR check. */
function reactionBlocks(p: Protocol): Block[] {
  return [
    ...stepListBlocks(p.steps),
    ...diagnosticBlocks(p.diagnostics, p.wrongClones),
    ...colonyBlocks(p.colonyPcr),
  ];
}

/** The reactions under their heading, numbered in the order to run them. */
function stepListBlocks(steps: readonly ProtocolStep[]): Block[] {
  const out: Block[] = [{ t: 'h2', text: 'Reactions, in order' }];
  if (steps.length === 0) out.push({ t: 'p', text: 'The record names no reaction.' });
  steps.forEach((s, i) => {
    const b = stepBlocks(s);
    const first = b[0];
    if (first?.t === 'h3') b[0] = { t: 'h3', text: `${String(i + 1)}. ${first.text}` };
    out.push(...b);
  });
  return out;
}

/** The digests to check a molecule by under their heading, beside the wrong clones' lanes when there are any. */
function diagnosticBlocks(
  diagnostics: readonly DiagnosticDigest[],
  wrong: Protocol['wrongClones'],
): Block[] {
  const out: Block[] = [{ t: 'h2', text: 'Expected diagnostic digest' }];
  if (diagnostics.length === 0) {
    out.push({
      t: 'p',
      text: 'No enzyme in the set in use cuts the product between once and six times.',
    });
  } else {
    out.push({
      t: 'table',
      head:
        wrong.length === 0
          ? ['Enzyme', 'Cuts', 'Bands']
          : ['Enzyme', 'Cuts', 'Product', ...wrong.map((w) => w.name)],
      rows: diagnostics.map(diagnosticRows),
    });
    if (wrong.length === 0) {
      out.push({
        t: 'p',
        text: 'Clearest first. Band sizes are of the fragments the product gives; a circle left uncut runs supercoiled, not at its size.',
      });
    } else {
      out.push({
        t: 'p',
        text: 'Ranked by how well each enzyme tells the product from every wrong clone the reaction may give, best first. A lane that matches a wrong column is that clone; a column marked "same as the product" is one this enzyme cannot tell from it. A circle left uncut runs supercoiled, not at its size.',
      });
      out.push({
        t: 'ul',
        items: wrong.map((w) => `${w.name}: ${w.why}`),
      });
    }
  }
  return out;
}

/** The colony PCR check under its heading; nothing when no pair was designed. */
function colonyBlocks(colonyPcr: Protocol['colonyPcr']): Block[] {
  const out: Block[] = [];
  if (colonyPcr.length > 0) {
    const sizes = (bands: readonly number[] | null): string =>
      bands === null ? 'n/a' : bands.length === 0 ? 'no band' : bands.map(bp).join(' + ');
    out.push({ t: 'h2', text: 'Colony PCR check' });
    out.push({
      t: 'table',
      head: ['Spans', 'Forward', 'Reverse', 'Clone', 'Empty vector', 'Insert reversed'],
      rows: colonyPcr.map((c) => [
        c.spans,
        `${c.forward.name}: ${c.forward.sequence}`,
        `${c.reverse.name}: ${c.reverse.sequence}`,
        sizes(c.clone),
        sizes(c.empty),
        sizes(c.flipped),
      ]),
    });
    out.push({
      t: 'p',
      text: 'A pair across a junction gives a band only with the insert, in this orientation; a flanking pair gives one size with the insert and another without. Bands are what the PCR simulation gives on each molecule; "n/a" is a molecule the method has none of. Pick a colony, boil it in water, and use the lysate as the template.',
    });
  }
  return out;
}

const mdCell = (s: string): string => s.replace(/\|/g, '\\|');

function markdownOf(title: string, page: readonly Block[]): string {
  const lines: string[] = [`# ${title}`, ''];
  for (const b of page) {
    switch (b.t) {
      case 'h2':
        lines.push(`## ${b.text}`, '');
        break;
      case 'h3':
        lines.push(`### ${b.text}`, '');
        break;
      case 'h4':
        lines.push(`#### ${b.text}`, '');
        break;
      case 'p':
        lines.push(b.text, '');
        break;
      case 'ul':
        lines.push(...b.items.map((i) => `- ${i}`), '');
        break;
      case 'table':
        lines.push(
          `| ${b.head.map(mdCell).join(' | ')} |`,
          `| ${b.head.map(() => '---').join(' | ')} |`,
          ...b.rows.map((r) => `| ${r.map(mdCell).join(' | ')} |`),
          '',
        );
        break;
    }
  }
  return `${lines.join('\n').trimEnd()}\n`;
}

/** The protocol as Markdown. */
export function protocolToMarkdown(p: Protocol): string {
  return markdownOf(`Protocol: ${p.product}`, blocks(p));
}

const esc = (s: string): string =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

function htmlOf(title: string, page: readonly Block[]): string {
  const body: string[] = [`<h1>${esc(title)}</h1>`];
  for (const b of page) {
    switch (b.t) {
      case 'h2':
      case 'h3':
      case 'h4':
        body.push(`<${b.t}>${esc(b.text)}</${b.t}>`);
        break;
      case 'p':
        body.push(`<p>${esc(b.text)}</p>`);
        break;
      case 'ul':
        body.push(`<ul>${b.items.map((i) => `<li>${esc(i)}</li>`).join('')}</ul>`);
        break;
      case 'table':
        body.push(
          `<table><thead><tr>${b.head.map((h) => `<th>${esc(h)}</th>`).join('')}</tr></thead><tbody>${b.rows
            .map((r) => `<tr>${r.map((c) => `<td>${esc(c)}</td>`).join('')}</tr>`)
            .join('')}</tbody></table>`,
        );
        break;
    }
  }
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)}</title>
<style>body{font:15px/1.5 system-ui,sans-serif;max-width:60rem;margin:2rem auto;padding:0 1rem;color:#1b1b1b}
table{border-collapse:collapse;margin:.5rem 0 1rem}th,td{border:1px solid #bbb;padding:.25rem .6rem;text-align:left;vertical-align:top}
td:nth-child(2){font-family:ui-monospace,monospace;word-break:break-all}h2{margin-top:2rem;border-bottom:1px solid #bbb}</style>
</head><body>
${body.join('\n')}
</body></html>
`;
}

/** The protocol as one HTML page with its own styles, ready to print. */
export function protocolToHtml(p: Protocol): string {
  return htmlOf(`Protocol: ${p.product}`, blocks(p));
}

// ------------------------------------------------------------------ a batch of constructs

/**
 * The oligos of several protocols as one list, each sequence once (#360, item
 * 141): two constructs that need the same bases need one order. The first
 * name is kept, `usedFor` gathers every product it serves, and a sequence
 * already in My primers under any of its protocols says so.
 */
export function mergeOligos(protocols: readonly Protocol[]): ProtocolOligo[] {
  const merged = new Map<string, ProtocolOligo>();
  for (const p of protocols) {
    for (const o of p.oligos) {
      const key = o.sequence.toUpperCase();
      const before = merged.get(key);
      merged.set(
        key,
        before === undefined
          ? o
          : {
              ...before,
              usedFor: [...new Set([...before.usedFor, ...o.usedFor])],
              inCollection: before.inCollection ?? o.inCollection,
            },
      );
    }
  }
  return [...merged.values()];
}

/** What a batch protocol says of the constructs it has no protocol for: a name each. */
function batchBlocks(protocols: readonly Protocol[], without: readonly string[]): Block[] {
  const merged = mergeOligos(protocols);
  const out: Block[] = [
    {
      t: 'p',
      text: `${String(protocols.length)} ${protocols.length === 1 ? 'construct' : 'constructs'}, each built from what it records of how it was made; the programs are the usual ones for each reaction, so follow your supplier's instructions where they differ. The oligos of all of them are in one table below, each sequence once.`,
    },
  ];
  if (without.length > 0) {
    out.push({
      t: 'p',
      text: `No protocol for ${without.join(', ')}: ${without.length === 1 ? 'it has' : 'they have'} no construct or no record of how ${without.length === 1 ? 'it was' : 'they were'} made.`,
    });
  }
  out.push(...oligoBlocks(merged, 'None: no step of these constructs used a primer.'), {
    t: 'p',
    text: `${String(merged.length)} ${merged.length === 1 ? 'oligo' : 'oligos'} for ${String(protocols.length)} ${protocols.length === 1 ? 'construct' : 'constructs'}.`,
  });
  protocols.forEach((p, i) => {
    out.push({ t: 'h2', text: `Construct ${String(i + 1)}: ${p.product}` });
    out.push({ t: 'p', text: `${bp(p.length)}, ${p.topology}.` });
    for (const c of p.caveats) out.push({ t: 'p', text: c });
    // The oligo table above serves every construct, so this one's own is left out.
    for (const b of reactionBlocks(p)) {
      out.push(b.t === 'h2' ? { ...b, t: 'h3' } : b.t === 'h3' ? { ...b, t: 'h4' } : b);
    }
  });
  return out;
}

/** The protocols of a batch of constructs as Markdown, with one table of the oligos to order. */
export function batchProtocolToMarkdown(
  protocols: readonly Protocol[],
  without: readonly string[] = [],
): string {
  return markdownOf('Batch protocol', batchBlocks(protocols, without));
}

/** The protocols of a batch of constructs as one HTML page, with one table of the oligos to order. */
export function batchProtocolToHtml(
  protocols: readonly Protocol[],
  without: readonly string[] = [],
): string {
  return htmlOf('Batch protocol', batchBlocks(protocols, without));
}

// ------------------------------------------------------------------ a route, in stages

/** A stage's blocks one level down, so its sections sit under the stage's own heading. */
function demoted(page: readonly Block[]): Block[] {
  return page.map((b) => (b.t === 'h2' ? { ...b, t: 'h3' } : b.t === 'h3' ? { ...b, t: 'h4' } : b));
}

/** How a stage's product is checked: its digests, or why none can be suggested here. */
function stageCheckBlocks(stage: RouteStage, route: Route, last: boolean): Block[] {
  const check = stage.check;
  switch (check.kind) {
    case 'digests':
      return [
        ...diagnosticBlocks(check.diagnostics, last ? route.wrongClones : []),
        ...(last ? colonyBlocks(route.colonyPcr) : []),
      ];
    case 'not-held':
      return [
        { t: 'h2', text: 'Expected diagnostic digest' },
        {
          t: 'p',
          text: `Cannot be worked out here: no open tab, kept file or named version in this browser is this molecule (${check.checksum}), and the record of how it was made holds its name and size, not its bases. Open the file that holds it and use Protocol… there.`,
        },
      ];
    case 'no-checksum':
      return [
        { t: 'h2', text: 'Expected diagnostic digest' },
        {
          t: 'p',
          text: 'Cannot be worked out: the record has no checksum for this molecule (a history read from a SnapGene file keeps none), so it cannot be matched to a file, and the record holds its name and size, not its bases.',
        },
      ];
  }
}

function routeBlocks(r: Route): Block[] {
  const n = r.stages.length;
  const out: Block[] = [
    {
      t: 'p',
      text: `${bp(r.length)}, ${r.topology}. A route of ${String(n)} ${n === 1 ? 'stage' : 'stages'}, built from what the product records of how it was made: each stage is a construct to make and check before the next one uses it. The programs are the usual ones for each reaction, so follow your supplier's instructions where they differ. The oligos of every stage are in one table below, each sequence once.`,
    },
  ];
  for (const c of r.caveats) out.push({ t: 'p', text: c });
  out.push(...oligoBlocks(r.oligos, 'None: no step of this route used a primer.'));
  if (r.oligos.length > 0) {
    out.push({
      t: 'p',
      text: `${String(r.oligos.length)} ${r.oligos.length === 1 ? 'oligo' : 'oligos'} for ${String(n)} ${n === 1 ? 'stage' : 'stages'}. Two different oligos the record gives one name are told apart by the product they make.`,
    });
  }
  r.stages.forEach((stage, i) => {
    const last = i === n - 1;
    out.push({
      t: 'h2',
      text: `Stage ${String(stage.number)} of ${String(n)}: ${stage.product}`,
    });
    out.push({
      t: 'p',
      text: `${bp(stage.length)}, ${stage.topology}${stage.checksum === null ? '' : `, ${stage.checksum}`}.${
        stage.uses.length === 0
          ? ''
          : ` Starts from ${stage.uses
              .map((u) => `${u.name} (stage ${String(u.stage)})`)
              .join(' and ')}.`
      }`,
    });
    for (const note of stage.notes) out.push({ t: 'p', text: note });
    out.push(...demoted([...stepListBlocks(stage.steps), ...stageCheckBlocks(stage, r, last)]));
  });
  return out;
}

/** The route as Markdown. */
export function routeToMarkdown(r: Route): string {
  return markdownOf(`Route protocol: ${r.product}`, routeBlocks(r));
}

/** The route as one HTML page with its own styles, ready to print. */
export function routeToHtml(r: Route): string {
  return htmlOf(`Route protocol: ${r.product}`, routeBlocks(r));
}
