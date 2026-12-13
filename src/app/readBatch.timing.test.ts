import { alignEitherStrand, reverseComplement } from '@/core';
import { randomDna, randomInt, seededRandom } from '@/test/random';

import { type BatchRead, runReadBatch } from './readBatch';

/**
 * A plate of Sanger reads against its plasmid (#59): 96 reads of 700–900
 * bases, poor for their first 30 bases and last 80, with a 1% error rate
 * in between, half of them reversed and some through the origin, against
 * a 5 kb circular plasmid, aligned locally as the Align tab does. The
 * worker runs the same code; `docs/perf-notes.md` has the measurement.
 */
function plate(size = 5000, count = 96): { plasmid: string; reads: BatchRead[] } {
  const rand = seededRandom(96);
  const plasmid = randomDna(rand, size);
  const circle = plasmid + plasmid;
  const reads: BatchRead[] = [];
  for (let r = 0; r < count; r++) {
    const length = randomInt(rand, 700, 900);
    const start = randomInt(rand, 0, plasmid.length);
    let bases = '';
    const q: number[] = [];
    for (let i = 0; i < length; i++) {
      const poor = i < 30 || i >= length - 80;
      const error = rand() < (poor ? 0.2 : 0.01);
      const base = circle.charAt(start + i);
      bases += error ? 'ACGT'.charAt(randomInt(rand, 0, 4)) : base;
      q.push(
        poor ? randomInt(rand, 3, 15) : error ? randomInt(rand, 8, 20) : randomInt(rand, 35, 60),
      );
    }
    const reverse = r % 2 === 1;
    reads.push({
      name: `well${r}`,
      sequence: reverse ? reverseComplement(bases) : bases,
      read: { qualities: Uint8Array.from(reverse ? q.reverse() : q), trace: null },
    });
  }
  return { plasmid, reads };
}

describe('a plate of reads', () => {
  it('aligns a slice of Sanger reads against a 5 kb plasmid', async () => {
    // No wall-clock budget: a CI runner took 20 s for the 96-read plate that
    // takes about 1.2 s here (#498). A slice of 12 asserts the behaviour; the
    // 96-read time is a local measurement in docs/perf-notes.md.
    const { plasmid, reads } = plate(5000, 12);
    const { rows } = await runReadBatch(
      reads,
      { sequence: plasmid, offset: 0, wrap: plasmid.length },
      (a, b, options) => Promise.resolve(alignEitherStrand(a, b, options)),
      { options: { fast: true }, mode: 'local', trimCutoff: 0.05 },
    );
    expect(rows.length).toBe(12);
    expect(rows.every((r) => r.status === 'aligned' && r.result.alignment.identity > 0.95)).toBe(
      true,
    );
  }, 60_000);

  it('aligns reads against a 300 kb circle without indexing it for each read (#170)', async () => {
    const { plasmid, reads } = plate(300_000, 12);
    // The reference's word index puts one entry in a Map for each distinct
    // word of the circle (about 300 000), so counting `Map.set`
    // calls counts index builds without a wall-clock budget, which a CI
    // runner 3-9x slower than this machine cannot meet. An index built per
    // read would make 12 times that; one for the batch, about once.
    const set = vi.spyOn(Map.prototype, 'set');
    let sets: number;
    let rows;
    try {
      ({ rows } = await runReadBatch(
        reads,
        { sequence: plasmid, offset: 0, wrap: plasmid.length },
        (a, b, options) => Promise.resolve(alignEitherStrand(a, b, options)),
        { options: { fast: true }, mode: 'local', trimCutoff: 0.05 },
      ));
    } finally {
      sets = set.mock.calls.length;
      set.mockRestore();
    }
    const aligned = rows.filter((r) => r.status === 'aligned');
    expect(aligned.length).toBe(rows.length);
    expect(aligned.every((r) => r.result.alignment.identity > 0.9)).toBe(true);
    expect(sets).toBeGreaterThan(200_000); // the spy sees the index at all
    expect(sets).toBeLessThan(2 * 300_000);
  }, 120_000);

  it('aligns a read whose words are in both copies of the repeated circle (#225)', async () => {
    // Read 16 of this plate starts 1.5 kb into the circle, so each of its
    // words is found twice in the reference the Align tab builds (the circle
    // and its repeat). The longest chain of words started in one copy and
    // finished in the next, a band across 300 000 rows: 163 million cells.
    const { plasmid, reads } = plate(300_000, 17);
    const read = reads[16];
    if (read === undefined) throw new Error('no read');
    const { rows } = await runReadBatch(
      [read],
      { sequence: plasmid, offset: 0, wrap: plasmid.length },
      (a, b, options) => Promise.resolve(alignEitherStrand(a, b, options)),
      { options: { fast: true }, mode: 'local', trimCutoff: 0.05 },
    );
    const row = rows[0];
    expect(row?.status === 'failed' ? row.message : row?.status).toBe('aligned');
    if (row?.status === 'aligned') expect(row.result.alignment.identity).toBeGreaterThan(0.9);
  }, 120_000);
});
