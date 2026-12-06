/** Residue numbers as ranges: 12, 14 to 16. */
export function describeResidues(residues: readonly number[]): string {
  const parts: string[] = [];
  let i = 0;
  while (i < residues.length) {
    let j = i;
    while (j + 1 < residues.length && residues[j + 1] === (residues[j] ?? 0) + 1) j++;
    const first = residues[i] ?? 0;
    const last = residues[j] ?? 0;
    parts.push(j > i ? `${String(first)} to ${String(last)}` : String(first));
    i = j + 1;
  }
  return parts.join(', ');
}
