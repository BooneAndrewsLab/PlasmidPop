import { type SeqDocument } from '../document';
import { type LineageNode, editedSinceMade } from '../lineage';
import {
  type ColonyPcrCheck,
  type DiagnosticDigest,
  type ProtocolOligo,
  type ProtocolOptions,
  type ProtocolStep,
  EDITED_CAVEAT,
  addCheckOligos,
  diagnosticDigests,
  elidedCaveat,
  protocolStepFor,
  treeOligos,
} from './protocol';

/**
 * A route protocol (#480, item 162): the record of how a product was made
 * (item 52) written as stages, one per construct that is made and checked
 * before the next step uses it, with one list of the oligos to order.
 *
 * It is the same record the protocol of item 78 reads, and adds no model of
 * its own: nothing is simulated again, and what the record or the browser
 * does not hold is said rather than made up.
 */

/** How a stage's product is checked, or why this browser cannot say. */
export type RouteCheck =
  /** The browser holds the molecule: its diagnostic digests, clearest first. */
  | { readonly kind: 'digests'; readonly diagnostics: readonly DiagnosticDigest[] }
  /** Nothing in the browser is this molecule, so its bases are not known here. */
  | { readonly kind: 'not-held'; readonly checksum: string }
  /** The record has no checksum for it (SnapGene's keep none), so it cannot be looked for. */
  | { readonly kind: 'no-checksum' };

/** A product of an earlier stage that a stage starts from. */
export interface RouteInput {
  /** The stage that made it, counting from 1. */
  readonly stage: number;
  readonly name: string;
}

export interface RouteStage {
  /** Its place in the order to work in, counting from 1. */
  readonly number: number;
  readonly product: string;
  readonly length: number;
  readonly topology: 'circular' | 'linear';
  readonly checksum: string | null;
  /** The reactions that make it from its inputs, in order. */
  readonly steps: readonly ProtocolStep[];
  /** The earlier stages whose products go into it, each once. */
  readonly uses: readonly RouteInput[];
  /** What the record cannot say about it: an input edited by hand, a pruned branch. */
  readonly notes: readonly string[];
  readonly check: RouteCheck;
}

export interface Route {
  readonly product: string;
  readonly length: number;
  readonly topology: 'circular' | 'linear';
  /** In the order to make them; the last is the document itself. */
  readonly stages: readonly RouteStage[];
  /** Every oligo of the route, each sequence once, under the name the stages use for it. */
  readonly oligos: readonly ProtocolOligo[];
  /** The wrong clones the last stage's digests are ranked against (item 132). */
  readonly wrongClones: readonly {
    readonly label: string;
    readonly name: string;
    readonly why: string;
  }[];
  /** Colony-PCR pairs designed for the document, as given. */
  readonly colonyPcr: readonly ColonyPcrCheck[];
  readonly caveats: readonly string[];
}

export interface RouteOptions extends ProtocolOptions {
  /**
   * The document the browser holds for a checksum, if any: an open tab, a
   * stored document or a named version (item 162). Without it, or where it
   * gives null, a stage's check says the molecule is not held.
   */
  readonly held?: (checksum: string) => SeqDocument | null;
}

/**
 * Whether a molecule below the root is a stage of its own: a circle that a
 * reaction made, which is transformed and checked before it is used. A
 * linear intermediate (a PCR product, a fragment) belongs to the stage that
 * uses it; an `edited` node is the stage's product changed by hand, not a
 * construct that was made; a digest or a phosphatase treatment makes no
 * construct either.
 */
function isStage(node: LineageNode): boolean {
  const op = node.step?.op;
  return (
    node.topology === 'circular' &&
    (op === 'ligation' ||
      op === 'golden-gate' ||
      op === 'gibson' ||
      op === 'gateway' ||
      op === 'mutagenesis' ||
      op === 'other')
  );
}

/** How many stages a lineage has as a route; one means the protocol already is the route. */
export function routeStageCount(root: LineageNode): number {
  const seen = new Set<string>();
  let count = 1;
  const walk = (node: LineageNode, top: boolean): void => {
    if (!top && isStage(node)) {
      if (node.checksum !== null) {
        if (seen.has(node.checksum)) return;
        seen.add(node.checksum);
      }
      count++;
    }
    for (const p of node.step?.parents ?? []) walk(p, false);
  };
  walk(root, true);
  return count;
}

/**
 * The checksums of the stages below the document, each once: the molecules
 * `RouteOptions.held` will be asked for, so a caller can fetch only those.
 */
export function routeStageChecksums(root: LineageNode): string[] {
  const out = new Set<string>();
  const walk = (node: LineageNode, top: boolean): void => {
    if (!top && isStage(node) && node.checksum !== null) out.add(node.checksum);
    for (const p of node.step?.parents ?? []) walk(p, false);
  };
  walk(root, true);
  return [...out];
}

const keyOf = (sequence: string): string => sequence.toUpperCase();

/**
 * A name for each oligo that no other oligo of the list has: the name the
 * record gives it, and where two different oligos share one (every PCR's
 * "Forward"), that name with the product it makes, numbered if even that is
 * taken. From the list's order alone, so the same record names them the
 * same way every time.
 */
export function uniqueOligoNames(oligos: readonly ProtocolOligo[]): Map<string, string> {
  const count = new Map<string, number>();
  for (const o of oligos) count.set(o.name, (count.get(o.name) ?? 0) + 1);
  const taken = new Set<string>();
  const names = new Map<string, string>();
  for (const o of oligos) {
    let name = o.name;
    if ((count.get(o.name) ?? 0) > 1 || taken.has(name)) {
      const base = `${o.name} (${o.usedFor[0] ?? 'oligo'})`;
      name = base;
      for (let n = 2; taken.has(name); n++) name = `${base} ${String(n)}`;
    }
    taken.add(name);
    names.set(keyOf(o.sequence), name);
  }
  return names;
}

function renamed(step: ProtocolStep, names: ReadonlyMap<string, string>): ProtocolStep {
  if (step.kind !== 'pcr') return step;
  const rename = (o: ProtocolOligo): ProtocolOligo => ({
    ...o,
    name: names.get(keyOf(o.sequence)) ?? o.name,
  });
  return { ...step, forward: rename(step.forward), reverse: rename(step.reverse) };
}

/** The route for a document made here, or null when it carries no record of how. */
export function buildRoute(doc: SeqDocument, options: RouteOptions = {}): Route | null {
  const root = doc.metadata.lineage;
  if (root === null) return null;

  const oligos = treeOligos(root, options.collection);
  addCheckOligos(oligos, options);
  const names = uniqueOligoNames(oligos);

  const stages: RouteStage[] = [];
  /** The stage that makes each molecule already written, by checksum. */
  const stageOf = new Map<string, number>();
  /** Molecules whose reaction is already written, in whichever stage came first. */
  const made = new Set<string>();

  const check = (node: LineageNode): RouteCheck => {
    if (node.checksum === null) return { kind: 'no-checksum' };
    const held = options.held?.(node.checksum) ?? null;
    return held === null
      ? { kind: 'not-held', checksum: node.checksum }
      : {
          kind: 'digests',
          diagnostics: diagnosticDigests(held, options.gel, options.diagnosticCount ?? 3),
        };
  };

  const stageFor = (node: LineageNode, final: boolean): number => {
    const known = node.checksum === null ? undefined : stageOf.get(node.checksum);
    if (!final && known !== undefined) return known;
    const steps: ProtocolStep[] = [];
    const uses: RouteInput[] = [];
    const notes: string[] = [];

    const gather = (n: LineageNode, top: boolean): void => {
      const step = n.step;
      if (step === null) return;
      if (step.op === 'elided') {
        notes.push(elidedCaveat(n, step.nodes));
        return;
      }
      if (!top && isStage(n)) {
        const from = stageFor(n, false);
        if (!uses.some((u) => u.stage === from)) uses.push({ stage: from, name: n.name });
        return;
      }
      if (step.op === 'edited') {
        // The molecule as made is its own stage or reaction; the edit is not
        // a reaction, and the record does not keep what it was.
        const before = step.parents[0];
        if (before !== undefined) gather(before, false);
        const madeAs = before?.checksum ?? null;
        const from = madeAs === null ? undefined : stageOf.get(madeAs);
        notes.push(
          `${n.name} was edited by hand after ${
            from === undefined ? 'it was made' : `stage ${String(from)} made it`
          }, and the record does not say how: what went into this stage is the edited molecule${
            n.checksum === null ? '' : ` (${n.checksum})`
          }, not the one the reactions above give.`,
        );
        return;
      }
      // A molecule made once is written once, here or in an earlier stage.
      if (!top && n.checksum !== null) {
        if (made.has(n.checksum)) return;
        made.add(n.checksum);
      }
      for (const p of step.parents) gather(p, false);
      const reaction = protocolStepFor(n, options);
      if (reaction !== null) steps.push(renamed(reaction, names));
    };
    gather(node, true);

    const number = stages.length + 1;
    stages.push({
      number,
      product: final ? doc.name : node.name,
      length: final ? doc.length : node.length,
      topology: final ? (doc.isCircular ? 'circular' : 'linear') : node.topology,
      checksum: node.checksum,
      steps,
      uses,
      notes,
      check: final
        ? {
            kind: 'digests',
            diagnostics: diagnosticDigests(
              doc,
              options.gel,
              options.diagnosticCount ?? 3,
              options.wrongClones ?? [],
            ),
          }
        : check(node),
    });
    if (node.checksum !== null) stageOf.set(node.checksum, number);
    return number;
  };
  stageFor(root, true);

  return {
    product: doc.name,
    length: doc.length,
    topology: doc.isCircular ? 'circular' : 'linear',
    stages,
    oligos: oligos.map((o) => ({ ...o, name: names.get(keyOf(o.sequence)) ?? o.name })),
    wrongClones: (options.wrongClones ?? []).map((w) => ({
      label: w.label,
      name: w.name,
      why: w.why,
    })),
    colonyPcr: options.colonyPcr ?? [],
    caveats: editedSinceMade(doc) ? [EDITED_CAVEAT] : [],
  };
}
