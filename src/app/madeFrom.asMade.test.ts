import { History, type LineageNode, SeqDocument } from '@/core';

import { cachedChecksum, findAsMade } from './madeFrom';

const made = SeqDocument.create({
  name: 'pMade',
  topology: 'circular',
  sequence: 'ACGTTGCAAGGCTTAACCGG'.repeat(5),
});

function node(doc: SeqDocument): LineageNode {
  return {
    name: doc.name,
    checksum: cachedChecksum(doc),
    topology: doc.topology,
    length: doc.length,
    step: null,
  };
}

describe('findAsMade (item 162)', () => {
  it('finds the product as made at the start of its history', () => {
    const h = History.create(made).push(made.insert(0, 'A'), 'Insert 1 base');
    expect(findAsMade(h, node(made))).toEqual({ state: made, title: 'where the list starts' });
  });

  it('finds it on a step, by number, or by name when it has one', () => {
    // A mutagenesis: the template renamed, then the edit that makes the mutant.
    const template = made.replace({ start: 0, end: 1 }, 'T');
    let h = History.create(template)
      .push(made, 'Mutagenesis')
      .push(made.insert(3, 'GG'), 'Insert 2 bases');
    expect(findAsMade(h, node(made))).toEqual({ state: made, title: 'step 1' });
    h = h.named(1, 'as made');
    expect(findAsMade(h, node(made))).toEqual({ state: made, title: '“as made”' });
  });

  it('finds it among the named states kept outside the steps', () => {
    let h = History.create(made.insert(0, 'C'), { limit: 1 }).push(made, 'Delete 1 base');
    h = h.named(1, 'v1').push(made.insert(0, 'G'), 'Insert 1 base');
    h = h.push(made.insert(0, 'GG'), 'Insert 1 base');
    expect(h.kept.map((k) => k.name)).toEqual(['v1']);
    expect(findAsMade(h, node(made))).toEqual({ state: made, title: '“v1”' });
  });

  it('gives null when no state is the molecule, or the record has no checksum', () => {
    const other = made.insert(0, 'A');
    const h = History.create(other).push(other.insert(0, 'A'), 'Insert 1 base');
    expect(findAsMade(h, node(made))).toBeNull();
    // Same length, other bases: hashed and not it.
    const swapped = made.replace({ start: 0, end: 1 }, 'T');
    expect(findAsMade(History.create(swapped), node(made))).toBeNull();
    expect(findAsMade(History.create(made), { ...node(made), checksum: null })).toBeNull();
  });

  it('stops hashing unnamed steps at the budget, but always looks at named ones', () => {
    const swapped = made.replace({ start: 0, end: 1 }, 'T');
    // Two states of the right length before the one that is it.
    let h = History.create(swapped)
      .push(made.replace({ start: 1, end: 2 }, 'A'), 'Replace')
      .push(made, 'Replace')
      .push(made.insert(0, 'A'), 'Insert 1 base');
    expect(findAsMade(h, node(made), made.length * 3)?.title).toBe('step 2');
    expect(findAsMade(h, node(made), made.length * 3 - 1)).toBeNull();
    expect(findAsMade(h, node(made), 0)).toBeNull();
    h = h.named(2, 'made');
    expect(findAsMade(h, node(made), 0)?.title).toBe('“made”');
  });
});
