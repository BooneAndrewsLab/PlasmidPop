import { History, type LineageNode, SeqDocument } from '@/core';

import {
  type HeldVersion,
  cachedChecksum,
  findAsMade,
  mergeHeld,
  namedStateByChecksum,
  namedStates,
  versionsInTabs,
} from './madeFrom';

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

describe('named states as held versions (item 162)', () => {
  const v1 = made.insert(0, 'A');
  const v2 = made.insert(0, 'AC');
  const sum = (doc: SeqDocument): string => cachedChecksum(doc) ?? '';
  const history = History.create(made, { limit: 2 })
    .push(v1, 'Insert 1 base')
    .named(1, 'one')
    .push(v2, 'Insert 1 base')
    .push(made.insert(0, 'ACG'), 'Insert 1 base')
    .named(1, 'two');

  it('lists the kept ones first, then the named steps', () => {
    expect(history.kept.map((k) => k.name)).toEqual(['one']);
    expect(namedStates(history)).toEqual([
      { name: 'one', state: v1 },
      { name: 'two', state: v2 },
    ]);
    expect(namedStateByChecksum(history, sum(v2))).toEqual({ name: 'two', state: v2 });
    // The present and the start are not named states.
    expect(namedStateByChecksum(history, sum(history.present))).toBeNull();
    expect(namedStateByChecksum(History.create(made), sum(made))).toBeNull();
  });

  it('finds them in the tabs, the first tab winning, and only those wanted', () => {
    const tabs = [
      { documentId: 'a', history },
      { documentId: 'b', history },
      { documentId: 'c', history: History.create(made) },
    ];
    expect(versionsInTabs(tabs, [sum(v1), sum(made), 'cdseguid=none'])).toEqual(
      new Map([[sum(v1), { kind: 'version', id: 'a' }]]),
    );
    expect(versionsInTabs(tabs, [])).toEqual(new Map());
  });

  it('gives a document before a version, a tab’s version before a stored one’s, and its own', () => {
    const inTabs = new Map<string, HeldVersion>([['x', { kind: 'tab', id: 't' }]]);
    const tabVersions = new Map<string, HeldVersion>([
      ['x', { kind: 'version', id: 'own' }],
      ['y', { kind: 'version', id: 'own' }],
      ['z', { kind: 'version', id: 'a' }],
    ]);
    const held = mergeHeld(
      inTabs,
      new Map([
        ['y', 's'],
        ['w', 'own'],
      ]),
      'own',
      tabVersions,
      new Map([
        ['z', 'far'],
        ['w', 'own'],
        ['q', 'far'],
      ]),
    );
    expect(held).toEqual(
      new Map<string, HeldVersion>([
        ['x', { kind: 'tab', id: 't' }],
        ['y', { kind: 'stored', id: 's' }],
        ['z', { kind: 'version', id: 'a' }],
        // The tree's own document is never offered as itself, but a named
        // state of its history is another molecule than where you are.
        ['w', { kind: 'version', id: 'own' }],
        ['q', { kind: 'version', id: 'far' }],
      ]),
    );
    // As before without versions.
    expect(mergeHeld(inTabs, new Map([['y', 's']]), null)).toEqual(
      new Map<string, HeldVersion>([
        ['x', { kind: 'tab', id: 't' }],
        ['y', { kind: 'stored', id: 's' }],
      ]),
    );
  });
});
