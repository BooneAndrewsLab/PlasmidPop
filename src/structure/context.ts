/**
 * What a residue sits among, read from the model's own coordinates (#503,
 * item 304): pLDDT, how exposed it is, which residues lie within 5 angstrom
 * of its side chain, and, for a substitution, how the new amino acid differs
 * in size, charge and hydrophobicity. Context, not a prediction: the model is
 * the unmutated fold, and nothing here says what a mutation does to it.
 *
 * Exposure is the Shrake-Rupley solvent-accessible surface of the residue
 * (1.4 angstrom probe, Bondi radii, heavy atoms as the AlphaFold files have
 * them) over the residue's maximum in a Gly-X-Gly extended tripeptide (Tien
 * et al. 2013, theoretical values). It is computed for the one residue asked
 * about, against every other atom, so it costs a pass over the atoms.
 */

import { plddtBand } from './plddt';

export interface ModelAtom {
  readonly name: string;
  readonly x: number;
  readonly y: number;
  readonly z: number;
  /** van der Waals radius, angstrom. */
  readonly r: number;
}

export interface ModelResidue {
  readonly number: number;
  /** Three-letter name as the file has it, upper case. */
  readonly name: string;
  /** The B-factor of the first atom: pLDDT in an AlphaFold file. */
  readonly plddt: number;
  readonly atoms: readonly ModelAtom[];
}

export interface ParsedModel {
  /** In file order. */
  readonly residues: readonly ModelResidue[];
  readonly byNumber: ReadonlyMap<number, ModelResidue>;
}

const RADII: Readonly<Record<string, number>> = { C: 1.7, N: 1.55, O: 1.52, S: 1.8 };

/**
 * Reads the ATOM records of the first chain of a PDB file (columns as the
 * format fixes them). Hydrogens and records that do not parse are skipped.
 */
export function parseModel(pdb: string): ParsedModel {
  const residues: ModelResidue[] = [];
  const byNumber = new Map<number, ModelResidue>();
  let chain: string | null = null;
  let current = null as { number: number; name: string; plddt: number; atoms: ModelAtom[] } | null;
  const flush = (): void => {
    if (current === null) return;
    const done: ModelResidue = current;
    residues.push(done);
    byNumber.set(done.number, done);
    current = null;
  };
  for (const line of pdb.split('\n')) {
    if (line.startsWith('ENDMDL')) break;
    if (!line.startsWith('ATOM')) continue;
    const atomName = line.slice(12, 16).trim();
    const element = (line.slice(76, 78).trim() || atomName.replace(/^\d+/, '').charAt(0)).charAt(0);
    if (element === 'H' || element === 'D') continue;
    const ch = line.charAt(21);
    chain ??= ch;
    if (ch !== chain) continue;
    const number = Number.parseInt(line.slice(22, 26), 10);
    const x = Number.parseFloat(line.slice(30, 38));
    const y = Number.parseFloat(line.slice(38, 46));
    const z = Number.parseFloat(line.slice(46, 54));
    if ([number, x, y, z].some((v) => Number.isNaN(v))) continue;
    if (current?.number !== number) {
      flush();
      const b = Number.parseFloat(line.slice(60, 66));
      current = {
        number,
        name: line.slice(17, 20).trim().toUpperCase(),
        plddt: Number.isNaN(b) ? 0 : b,
        atoms: [],
      };
    }
    current.atoms.push({ name: atomName, x, y, z, r: RADII[element.toUpperCase()] ?? 1.7 });
  }
  flush();
  return { residues, byNumber };
}

const PROBE = 1.4;
const POINTS = 128;

/** Points spread evenly on the unit sphere (golden spiral). */
const SPHERE: readonly (readonly [number, number, number])[] = Array.from(
  { length: POINTS },
  (_, i) => {
    const y = 1 - (2 * (i + 0.5)) / POINTS;
    const radius = Math.sqrt(1 - y * y);
    const phi = i * Math.PI * (3 - Math.sqrt(5));
    return [Math.cos(phi) * radius, y, Math.sin(phi) * radius] as const;
  },
);

/** The solvent-accessible surface of a set of atoms among others, in square angstrom. */
export function accessibleSurface(
  atoms: readonly ModelAtom[],
  others: readonly ModelAtom[],
): number {
  let area = 0;
  const all = atoms.concat(others);
  for (const a of atoms) {
    const reach = a.r + PROBE;
    // Only atoms that can touch this atom's probe sphere can bury a point of it.
    const near = all.filter((b) => {
      if (b === a) return false;
      const d = reach + b.r + PROBE;
      const dx = a.x - b.x;
      const dy = a.y - b.y;
      const dz = a.z - b.z;
      return dx * dx + dy * dy + dz * dz < d * d;
    });
    let open = 0;
    for (const [ux, uy, uz] of SPHERE) {
      const px = a.x + ux * reach;
      const py = a.y + uy * reach;
      const pz = a.z + uz * reach;
      const buried = near.some((b) => {
        const rr = b.r + PROBE;
        const dx = px - b.x;
        const dy = py - b.y;
        const dz = pz - b.z;
        return dx * dx + dy * dy + dz * dz < rr * rr;
      });
      if (!buried) open++;
    }
    area += (open / POINTS) * 4 * Math.PI * reach * reach;
  }
  return area;
}

/** Maximum accessible surface per amino acid (Tien et al. 2013, theoretical), square angstrom. */
const MAX_SURFACE: Readonly<Record<string, number>> = {
  A: 129,
  R: 274,
  N: 195,
  D: 193,
  C: 167,
  E: 223,
  Q: 225,
  G: 104,
  H: 224,
  I: 197,
  L: 201,
  K: 236,
  M: 224,
  F: 240,
  P: 159,
  S: 155,
  T: 172,
  W: 285,
  Y: 263,
  V: 174,
};

const THREE_OF: Readonly<Record<string, string>> = {
  A: 'Ala',
  R: 'Arg',
  N: 'Asn',
  D: 'Asp',
  C: 'Cys',
  E: 'Glu',
  Q: 'Gln',
  G: 'Gly',
  H: 'His',
  I: 'Ile',
  L: 'Leu',
  K: 'Lys',
  M: 'Met',
  F: 'Phe',
  P: 'Pro',
  S: 'Ser',
  T: 'Thr',
  W: 'Trp',
  Y: 'Tyr',
  V: 'Val',
  '*': 'Ter',
};

const ONE_OF: Readonly<Record<string, string>> = Object.fromEntries(
  Object.entries(THREE_OF).map(([one, three]) => [three.toUpperCase(), one]),
);

/** One-letter code from a model's three-letter name; `null` when it is not an amino acid. */
export function oneLetter(name: string): string | null {
  return ONE_OF[name.toUpperCase()] ?? null;
}

/** `Ala78Val`: the HGVS-style short name of a substitution (`X` for a letter with no name). */
export function substitutionName(from: string, to: string, number: number): string {
  return `${THREE_OF[from] ?? 'Xaa'}${String(number)}${THREE_OF[to] ?? 'Xaa'}`;
}

/** Zamyatnin residue volumes, cubic angstrom. */
const VOLUME: Readonly<Record<string, number>> = {
  G: 60.1,
  A: 88.6,
  S: 89.0,
  C: 108.5,
  D: 111.1,
  P: 112.7,
  N: 114.1,
  T: 116.1,
  E: 138.4,
  V: 140.0,
  Q: 143.8,
  H: 153.2,
  M: 162.9,
  I: 166.7,
  L: 166.7,
  K: 168.6,
  R: 173.4,
  F: 189.9,
  Y: 193.6,
  W: 227.8,
};

/** Kyte-Doolittle hydropathy. */
const KYTE_DOOLITTLE: Readonly<Record<string, number>> = {
  I: 4.5,
  V: 4.2,
  L: 3.8,
  F: 2.8,
  C: 2.5,
  M: 1.9,
  A: 1.8,
  G: -0.4,
  T: -0.7,
  S: -0.8,
  W: -0.9,
  Y: -1.3,
  P: -1.6,
  H: -3.2,
  E: -3.5,
  Q: -3.5,
  D: -3.5,
  N: -3.5,
  K: -3.9,
  R: -4.5,
};

/** Charge near pH 7; histidine is counted as neutral. */
function chargeOf(letter: string): number {
  if (letter === 'D' || letter === 'E') return -1;
  if (letter === 'K' || letter === 'R') return 1;
  return 0;
}

const CHARGE_WORD: Readonly<Record<number, string>> = {
  [-1]: 'negative',
  0: 'neutral',
  1: 'positive',
};

/** How a substitution changes size, charge and hydrophobicity, in words; `null` for a letter with no data. */
export function describeChange(from: string, to: string): string | null {
  const v0 = VOLUME[from];
  const v1 = VOLUME[to];
  const h0 = KYTE_DOOLITTLE[from];
  const h1 = KYTE_DOOLITTLE[to];
  if (v0 === undefined || v1 === undefined || h0 === undefined || h1 === undefined) return null;
  const dv = v1 - v0;
  const size =
    Math.abs(dv) < 10
      ? 'similar in size'
      : `${Math.abs(dv) >= 60 ? 'much ' : Math.abs(dv) < 30 ? 'slightly ' : ''}${dv > 0 ? 'larger' : 'smaller'}`;
  const c0 = chargeOf(from);
  const c1 = chargeOf(to);
  const charge =
    c0 === c1
      ? `charge unchanged (${CHARGE_WORD[c0] ?? 'neutral'})`
      : `charge from ${CHARGE_WORD[c0] ?? 'neutral'} to ${CHARGE_WORD[c1] ?? 'neutral'}`;
  const dh = h1 - h0;
  const hydro =
    Math.abs(dh) < 1
      ? 'similar hydrophobicity'
      : `${dh > 0 ? 'more hydrophobic' : 'more hydrophilic'} (Kyte-Doolittle ${h0.toFixed(1)} to ${h1.toFixed(1)})`;
  return `${size} (${v0.toFixed(0)} to ${v1.toFixed(0)} Å³), ${charge}, ${hydro}`;
}

const BACKBONE = new Set(['N', 'CA', 'C', 'O', 'OXT']);

/** A residue's side chain; glycine has none, so its alpha carbon stands for it. */
function sideChain(residue: ModelResidue): readonly ModelAtom[] {
  const atoms = residue.atoms.filter((a) => !BACKBONE.has(a.name));
  if (atoms.length > 0) return atoms;
  return residue.atoms.filter((a) => a.name === 'CA');
}

export type Exposure = 'buried' | 'partly exposed' | 'exposed';

export interface ResidueContext {
  readonly number: number;
  readonly name: string;
  readonly plddt: number;
  readonly band: string;
  /** Accessible surface over the amino acid's maximum, 0 to about 1; `null` for a non-amino-acid. */
  readonly relativeSurface: number | null;
  readonly exposure: Exposure | null;
  /** Residues (not the two next in sequence) with an atom within the radius of the side chain. */
  readonly neighbours: readonly { readonly number: number; readonly name: string }[];
}

/** The radius, angstrom, of the neighbourhood of a side chain. */
export const NEIGHBOUR_RADIUS = 5;

/** The context of one residue (the model's own number); `null` when the model has none by it. */
export function residueContext(model: ParsedModel, number: number): ResidueContext | null {
  const residue = model.byNumber.get(number);
  if (residue === undefined) return null;
  const letter = oneLetter(residue.name);
  const max = letter === null ? undefined : MAX_SURFACE[letter];
  const others = model.residues.filter((r) => r !== residue).flatMap((r) => r.atoms);
  const relativeSurface = max === undefined ? null : accessibleSurface(residue.atoms, others) / max;
  const exposure: Exposure | null =
    relativeSurface === null
      ? null
      : relativeSurface < 0.2
        ? 'buried'
        : relativeSurface < 0.5
          ? 'partly exposed'
          : 'exposed';
  const chain = sideChain(residue);
  const limit = NEIGHBOUR_RADIUS * NEIGHBOUR_RADIUS;
  const neighbours = model.residues
    .filter(
      (r) =>
        Math.abs(r.number - number) > 1 &&
        r.atoms.some((b) =>
          chain.some((a) => (a.x - b.x) ** 2 + (a.y - b.y) ** 2 + (a.z - b.z) ** 2 <= limit),
        ),
    )
    .map((r) => ({ number: r.number, name: r.name }));
  return {
    number,
    name: residue.name,
    plddt: residue.plddt,
    band: plddtBand(residue.plddt).short,
    relativeSurface,
    exposure,
    neighbours,
  };
}

function nameOf(name: string, number: number): string {
  const cased = name.charAt(0).toUpperCase() + name.slice(1).toLowerCase();
  return `${cased}${String(number)}`;
}

const LISTED = 12;

/** The lines of the context block: what the residue sits in, the change if any, and the caveat. */
export function contextLines(
  context: ResidueContext,
  change: { readonly from: string; readonly to: string } | null,
): { readonly place: string; readonly change: string | null; readonly caveat: string } {
  const surface =
    context.relativeSurface === null || context.exposure === null
      ? ''
      : `, ${context.exposure} (${(context.relativeSurface * 100).toFixed(0)}% of its surface accessible)`;
  const listed = context.neighbours.slice(0, LISTED).map((n) => nameOf(n.name, n.number));
  const more = context.neighbours.length - listed.length;
  const around =
    context.neighbours.length === 0
      ? 'no other residue within 5 Å of its side chain'
      : `${String(context.neighbours.length)} residues within 5 Å of its side chain: ${listed.join(', ')}${more > 0 ? ` and ${String(more)} more` : ''}`;
  const place = `${nameOf(context.name, context.number)}: pLDDT ${context.plddt.toFixed(0)} (${context.band})${surface}; ${around}.`;
  const words = change === null ? null : describeChange(change.from, change.to);
  return {
    place,
    change:
      change === null
        ? null
        : words === null
          ? `${THREE_OF[change.from] ?? 'Xaa'} to ${THREE_OF[change.to] ?? 'Xaa'}: no size, charge or hydrophobicity comparison for this letter.`
          : `${THREE_OF[change.from] ?? 'Xaa'} to ${THREE_OF[change.to] ?? 'Xaa'}: ${words}.`,
    caveat:
      'Context only: the model shows the unchanged fold, and this does not predict the effect of the mutation.',
  };
}
