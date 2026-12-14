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

/** A residue picked in the view, as the viewer reports it (the model's own numbering). */
export interface PickedResidue {
  /** Three-letter residue name as the model file has it, e.g. `GLY`. */
  readonly name: string;
  readonly number: number;
  /** pLDDT, the B-factor of an AlphaFold file. */
  readonly plddt: number;
}

/**
 * The label of a picked residue: its name and number, the protein's own
 * number when the model's differs (`offset` is the model number less the
 * protein's; `null` when the two cannot be matched), and its confidence.
 * `protein` is the protein's residue itself when an insertion or deletion
 * means the offset does not hold (#506): `null` when it has none.
 */
export function describePick(
  pick: PickedResidue,
  offset: number | null,
  band: string,
  protein?: number | null,
): string {
  const name = pick.name.charAt(0).toUpperCase() + pick.name.slice(1).toLowerCase();
  let own = '';
  if (protein === null) own = ' (no matching residue in this protein)';
  else if (protein !== undefined) {
    if (protein !== pick.number) own = ` (residue ${String(protein)} of this protein)`;
  } else if (offset !== null && offset !== 0) {
    own = ` (residue ${String(pick.number - offset)} of this protein)`;
  }
  return `${name} ${String(pick.number)}${own} · pLDDT ${pick.plddt.toFixed(0)}, ${band}`;
}
