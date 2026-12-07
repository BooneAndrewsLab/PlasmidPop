import { describe, expect, it } from 'vitest';
import { residuesWithContext } from './viewer';

describe('residuesWithContext', () => {
  it('takes a window either side of one mark', () => {
    const r = residuesWithContext([100]);
    expect(r[0]).toBe(92);
    expect(r.at(-1)).toBe(108);
    expect(r).toHaveLength(17);
  });

  it('does not fill the span between marks that lie far apart', () => {
    const r = residuesWithContext([10, 400]);
    expect(r).toHaveLength(34);
    expect(r).not.toContain(200);
  });

  it('stops at residue 1 and merges overlapping windows', () => {
    const r = residuesWithContext([3, 5]);
    expect(r[0]).toBe(1);
    expect(r.at(-1)).toBe(13);
    expect(new Set(r).size).toBe(r.length);
  });
});
