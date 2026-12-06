import { PLDDT_BANDS, plddtBand, plddtColour } from './plddt';

describe('plddtColour', () => {
  it.each([
    [98, '#0053d6'],
    [90.5, '#0053d6'],
    [90, '#65cbf3'],
    [75, '#65cbf3'],
    [70, '#ffdb13'],
    [55, '#ffdb13'],
    [50, '#ff7d45'],
    [20, '#ff7d45'],
    [0, '#ff7d45'],
  ])('colours pLDDT %f as %s', (value, colour) => {
    expect(plddtColour(value)).toBe(colour);
  });
  it('lists the bands highest first', () => {
    expect(PLDDT_BANDS.map((b) => b.from)).toEqual([90, 70, 50, 0]);
  });
});

describe('plddtBand', () => {
  it('names the band of a residue', () => {
    expect(plddtBand(91.2).short).toBe('very high');
    expect(plddtBand(70).short).toBe('low');
    expect(plddtBand(12).short).toBe('very low');
  });
});
