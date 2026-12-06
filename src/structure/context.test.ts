import {
  accessibleSurface,
  contextLines,
  describeChange,
  oneLetter,
  parseModel,
  residueContext,
  substitutionName,
} from './context';

/** One ATOM line, in the PDB's fixed columns. */
function atom(
  serial: number,
  name: string,
  res: string,
  number: number,
  [x, y, z]: readonly [number, number, number],
  b: number,
): string {
  const f = (v: number, w: number): string => v.toFixed(3).padStart(w);
  return `ATOM  ${String(serial).padStart(5)}  ${name.padEnd(3)} ${res} A${String(number).padStart(4)}    ${f(x, 8)}${f(y, 8)}${f(z, 8)}  1.00${b.toFixed(2).padStart(6)}           ${name.charAt(0)}`;
}

// Residue 1: LEU with a side chain (CB, CG) and its backbone, at the origin.
// Residue 2: GLY two angstrom away from CB, so it is next in sequence.
// Residue 5: VAL whose atoms ring CG at 3.5 A, so it is a neighbour.
// Residue 9: ASP 30 A away, in no one's neighbourhood.
const FRAGMENT = [
  atom(1, 'N', 'LEU', 1, [-1.5, 0, 0], 95),
  atom(2, 'CA', 'LEU', 1, [0, 0, 0], 95),
  atom(3, 'C', 'LEU', 1, [1, 1.2, 0], 95),
  atom(4, 'O', 'LEU', 1, [1, 2.4, 0], 95),
  atom(5, 'CB', 'LEU', 1, [0, -1.5, 0.5], 95),
  atom(6, 'CG', 'LEU', 1, [0, -3, 0], 95),
  atom(7, 'CA', 'GLY', 2, [2, 2, 0], 80),
  atom(8, 'CB', 'VAL', 5, [3.5, -3, 0], 60),
  atom(9, 'CA', 'ASP', 9, [30, 0, 0], 40),
  'END',
].join('\n');

describe('parsing a model', () => {
  it('reads residues, their pLDDT (the B-factor) and atoms', () => {
    const model = parseModel(FRAGMENT);
    expect(model.residues.map((r) => [r.number, r.name, r.atoms.length])).toEqual([
      [1, 'LEU', 6],
      [2, 'GLY', 1],
      [5, 'VAL', 1],
      [9, 'ASP', 1],
    ]);
    expect(model.byNumber.get(1)?.plddt).toBe(95);
    expect(model.byNumber.get(9)?.plddt).toBe(40);
  });
  it('skips hydrogens, other chains and lines that do not parse', () => {
    const model = parseModel(
      [
        atom(1, 'CA', 'ALA', 1, [0, 0, 0], 90),
        'ATOM      2  H   ALA A   1       1.000   1.000   1.000  1.00 90.00           H',
        'ATOM      3  CA  ALA B   2       1.000   1.000   1.000  1.00 90.00           C',
        'ATOM      junk',
        'ENDMDL',
        atom(4, 'CA', 'ALA', 3, [9, 9, 9], 90),
      ].join('\n'),
    );
    expect(model.residues.map((r) => [r.number, r.atoms.length])).toEqual([[1, 1]]);
  });
});

describe('accessible surface', () => {
  const lone = { name: 'C', x: 0, y: 0, z: 0, r: 1.7 };
  it('is the whole sphere of radius r + probe for an atom alone', () => {
    expect(accessibleSurface([lone], [])).toBeCloseTo(4 * Math.PI * 3.1 ** 2, 5);
  });
  it('is nothing for an atom ringed by neighbours on every side', () => {
    const ring = [
      [1.5, 0, 0],
      [-1.5, 0, 0],
      [0, 1.5, 0],
      [0, -1.5, 0],
      [0, 0, 1.5],
      [0, 0, -1.5],
    ].map(([x, y, z]) => ({ name: 'C', x: x ?? 0, y: y ?? 0, z: z ?? 0, r: 1.7 }));
    expect(accessibleSurface([lone], ring)).toBe(0);
  });
  it('is partly hidden by one close neighbour: between none and all', () => {
    const area = accessibleSurface([lone], [{ name: 'C', x: 2.5, y: 0, z: 0, r: 1.7 }]);
    expect(area).toBeGreaterThan(0.3 * 4 * Math.PI * 3.1 ** 2);
    expect(area).toBeLessThan(0.9 * 4 * Math.PI * 3.1 ** 2);
  });
});

describe('residue context', () => {
  const model = parseModel(FRAGMENT);
  it('names pLDDT, the neighbours within 5 A of the side chain, and skips the next residue in sequence', () => {
    const ctx = residueContext(model, 1);
    expect(ctx?.plddt).toBe(95);
    expect(ctx?.band).toBe('very high');
    // GLY 2 is next in sequence, ASP 9 is far: only VAL 5 is a neighbour.
    expect(ctx?.neighbours).toEqual([{ number: 5, name: 'VAL' }]);
  });
  it('calls a lone exposed residue exposed and a residue with no entry null', () => {
    const lone = parseModel(atom(1, 'CA', 'GLY', 1, [0, 0, 0], 99));
    const ctx = residueContext(lone, 1);
    expect(ctx?.exposure).toBe('exposed');
    expect(ctx?.relativeSurface).toBeGreaterThan(0.5);
    expect(ctx?.neighbours).toEqual([]);
    expect(residueContext(lone, 7)).toBeNull();
  });
  it('calls a residue packed all round buried', () => {
    // GLY 1's alpha carbon at the origin, wrapped by twelve residues' atoms.
    const lines = [atom(1, 'CA', 'GLY', 1, [0, 0, 0], 99)];
    const dirs: [number, number, number][] = [
      [1, 0, 0],
      [-1, 0, 0],
      [0, 1, 0],
      [0, -1, 0],
      [0, 0, 1],
      [0, 0, -1],
      [1, 1, 1],
      [-1, 1, 1],
      [1, -1, 1],
      [1, 1, -1],
      [-1, -1, 1],
      [-1, 1, -1],
      [1, -1, -1],
      [-1, -1, -1],
    ];
    dirs.forEach(([x, y, z], i) => {
      const n = Math.hypot(x, y, z);
      lines.push(
        atom(2 + i, 'CB', 'ALA', 10 + i, [(x / n) * 3.5, (y / n) * 3.5, (z / n) * 3.5], 90),
      );
    });
    const ctx = residueContext(parseModel(lines.join('\n')), 1);
    expect(ctx?.exposure).toBe('buried');
    expect(ctx?.neighbours).toHaveLength(14);
  });
});

describe('words for a substitution', () => {
  it('names it', () => {
    expect(substitutionName('A', 'V', 78)).toBe('Ala78Val');
    expect(substitutionName('W', '*', 5)).toBe('Trp5Ter');
    expect(oneLetter('ala')).toBe('A');
    expect(oneLetter('HOH')).toBeNull();
  });
  it('says size, charge and hydrophobicity', () => {
    // Ala to Val: a little larger (88.6 to 140), neutral both, similar-ish; KD 1.8 to 4.2.
    expect(describeChange('A', 'V')).toBe(
      'larger (89 to 140 Å³), charge unchanged (neutral), more hydrophobic (Kyte-Doolittle 1.8 to 4.2)',
    );
    expect(describeChange('D', 'K')).toContain('charge from negative to positive');
    expect(describeChange('G', 'W')).toMatch(/^much larger/);
    expect(describeChange('I', 'L')).toMatch(/^similar in size .*similar hydrophobicity$/);
    expect(describeChange('L', 'D')).toMatch(/smaller.*neutral to negative.*more hydrophilic/);
    expect(describeChange('A', '*')).toBeNull();
  });
  it('lays the block out, with the caveat and no prediction', () => {
    const ctx = residueContext(parseModel(FRAGMENT), 1);
    expect(ctx).not.toBeNull();
    if (ctx === null) return;
    const lines = contextLines(ctx, { from: 'L', to: 'D' });
    expect(lines.place).toMatch(/^Leu1: pLDDT 95 \(very high\)/);
    expect(lines.place).toContain('1 residues within 5 Å of its side chain: Val5.');
    expect(lines.change).toMatch(/^Leu to Asp: /);
    expect(lines.caveat).toContain('does not predict');
    expect(contextLines(ctx, null).change).toBeNull();
  });
});
