/**
 * AlphaFold's pLDDT confidence bands and colours (#363, item 304), the ones
 * the AlphaFold DB itself draws with; the model file carries pLDDT in the
 * B-factor column.
 */

export interface PlddtBand {
  readonly label: string;
  /** The band holds pLDDT values above this one. */
  readonly from: number;
  readonly colour: string;
}

/** Highest band first. */
export const PLDDT_BANDS: readonly PlddtBand[] = [
  { label: 'Very high (pLDDT > 90)', from: 90, colour: '#0053d6' },
  { label: 'Confident (70 to 90)', from: 70, colour: '#65cbf3' },
  { label: 'Low (50 to 70)', from: 50, colour: '#ffdb13' },
  { label: 'Very low (pLDDT < 50)', from: 0, colour: '#ff7d45' },
];

/** The colour for a pLDDT value; a value below every band takes the lowest. */
export function plddtColour(plddt: number): string {
  for (const band of PLDDT_BANDS) {
    if (plddt > band.from) return band.colour;
  }
  return PLDDT_BANDS[PLDDT_BANDS.length - 1]?.colour ?? '#ff7d45';
}
