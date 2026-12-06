/**
 * AlphaFold's pLDDT confidence bands and colours (#363, item 304), the ones
 * the AlphaFold DB itself draws with; the model file carries pLDDT in the
 * B-factor column.
 */

export interface PlddtBand {
  readonly label: string;
  /** The band in a few words, for a single residue. */
  readonly short: string;
  /** The band holds pLDDT values above this one. */
  readonly from: number;
  readonly colour: string;
}

const LOWEST: PlddtBand = {
  label: 'Very low (pLDDT < 50)',
  short: 'very low',
  from: 0,
  colour: '#ff7d45',
};

/** Highest band first. */
export const PLDDT_BANDS: readonly PlddtBand[] = [
  { label: 'Very high (pLDDT > 90)', short: 'very high', from: 90, colour: '#0053d6' },
  { label: 'Confident (70 to 90)', short: 'confident', from: 70, colour: '#65cbf3' },
  { label: 'Low (50 to 70)', short: 'low', from: 50, colour: '#ffdb13' },
  LOWEST,
];

/** The band of a pLDDT value; a value below every band takes the lowest. */
export function plddtBand(plddt: number): PlddtBand {
  return PLDDT_BANDS.find((band) => plddt > band.from) ?? LOWEST;
}

/** The colour for a pLDDT value. */
export function plddtColour(plddt: number): string {
  return plddtBand(plddt).colour;
}
