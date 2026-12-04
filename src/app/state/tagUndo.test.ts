// @vitest-environment jsdom
import 'fake-indexeddb/auto';

import { SeqDocument } from '@/core';
import {
  DocumentRepository,
  MAX_TAGS_PER_DOCUMENT,
  PlasmidPopDb,
  REMOVAL_HOLD_MS,
} from '@/storage';

import { editorStore } from './editorStore';
import { PersistenceService } from './persistence';

const doc = (name: string) => SeqDocument.create({ name, sequence: 'ACGTACGTACGT' });

let n = 0;
async function setup() {
  const db = new PlasmidPopDb(`tag-undo-${Date.now()}-${n++}`);
  const repo = new DocumentRepository(db);
  const service = new PersistenceService(repo);
  for (const id of ['a', 'b', 'c']) await repo.save(id, doc(`doc ${id}`), null);
  return { db, repo, service };
}

const tags = async (service: PersistenceService) =>
  Object.fromEntries((await service.listStored()).map((d) => [d.id, d.tags ?? []]));

beforeEach(() => {
  editorStore.dismissRemovalNotice();
  localStorage.clear();
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
});

afterEach(() => {
  vi.useRealTimers();
});

describe('tagging with Undo (#491)', () => {
  it('tags at once, puts up the toast, and Undo gives each document the tags it had', async () => {
    const { service } = await setup();
    await service.tagStored(['a'], 'Vectors', 'Tagged "doc a" "Vectors".');
    const key = await service.tagStored(['a', 'b'], 'Parts', 'Tagged 2 documents "Parts".');
    expect(await tags(service)).toEqual({ a: ['Parts', 'Vectors'], b: ['Parts'], c: [] });
    expect(editorStore.getState().removalNotices.map((r) => r.message)).toEqual([
      'Tagged "doc a" "Vectors".',
      'Tagged 2 documents "Parts".',
    ]);
    expect(service.undoRemoval(key ?? -1)).toBe(true);
    await vi.advanceTimersByTimeAsync(0);
    // a had Vectors, b had none: each goes back to its own.
    expect(await tags(service)).toEqual({ a: ['Vectors'], b: [], c: [] });
    expect(editorStore.getState().removalNotices.map((r) => r.message)).toEqual([
      'Tagged "doc a" "Vectors".',
    ]);
    // A second Undo of the same toast does nothing.
    expect(service.undoRemoval(key ?? -1)).toBe(false);
  });

  it('takes a tag off documents, and Undo puts it back', async () => {
    const { service } = await setup();
    await service.tagStored(['a', 'b'], 'Parts', 'm');
    await service.tagStored(['a'], 'X', 'm');
    const key = await service.untagStored(
      ['a', 'b', 'c'],
      'parts',
      'Took "Parts" off 3 documents.',
    );
    expect(await tags(service)).toEqual({ a: ['X'], b: [], c: [] });
    service.undoRemoval(key ?? -1);
    await vi.advanceTimersByTimeAsync(0);
    expect(await tags(service)).toEqual({ a: ['Parts', 'X'], b: ['Parts'], c: [] });
  });

  it('counts only the documents that carried the tag, and says nothing was held when none did', async () => {
    const { service } = await setup();
    await service.tagStored(['a', 'b', 'c'], 'x', 'm');
    await service.tagStored(['a', 'b'], 'vector', 'm');
    editorStore.dismissRemovalNotice();
    const said = (n: number): string => `Took ${n.toString()} off`;
    expect(await service.untagStored(['a', 'b', 'c'], 'vector', said)).not.toBeNull();
    expect(editorStore.getState().removalNotices.map((r) => r.message)).toEqual(['Took 2 off']);
    editorStore.dismissRemovalNotice();
    expect(await service.untagStored(['c'], 'vector', said)).toBeNull();
    expect(editorStore.getState().removalNotices).toEqual([]);
    expect(editorStore.getState().error).toContain('Nothing to take off');
  });

  it('counts only the documents a tag went on, and notes those that had it', async () => {
    const { service } = await setup();
    await service.tagStored(['a'], 'Parts', 'm');
    editorStore.dismissRemovalNotice();
    const said = (n: number): string => `Tagged ${n.toString()}.`;
    expect(await service.tagStored(['a', 'b', 'c'], 'parts', said)).not.toBeNull();
    expect(editorStore.getState().removalNotices.map((r) => r.message)).toEqual([
      'Tagged 2. 1 already has it.',
    ]);
    editorStore.dismissRemovalNotice();
    expect(await service.tagStored(['a', 'b'], 'Parts', said)).toBeNull();
    expect(editorStore.getState().removalNotices).toEqual([]);
    expect(editorStore.getState().error).toContain('has "Parts" already');
  });

  it('tidies the name, and puts up nothing when nothing changes', async () => {
    const { service } = await setup();
    expect(await service.tagStored(['a'], '  New   set ', 'm')).not.toBeNull();
    expect((await tags(service))['a']).toEqual(['New set']);
    editorStore.dismissRemovalNotice();
    // Already there, no documents, a blank name, or taking off a tag nobody has.
    expect(await service.tagStored(['a'], 'new SET', 'm')).toBeNull();
    expect(await service.tagStored([], 'X', 'm')).toBeNull();
    expect(await service.tagStored(['b'], '   ', 'm')).toBeNull();
    expect(await service.untagStored(['b'], 'New set', 'm')).toBeNull();
    expect(await service.untagStored([], 'New set', 'm')).toBeNull();
    expect(editorStore.getState().removalNotices).toEqual([]);
    expect(await tags(service)).toEqual({ a: ['New set'], b: [], c: [] });
  });

  it('leaves out a document with the most tags and says so in the toast', async () => {
    const { service } = await setup();
    for (let i = 0; i < MAX_TAGS_PER_DOCUMENT; i++) {
      await service.tagStored(['a'], `t${String(i).padStart(2, '0')}`, 'm');
    }
    editorStore.dismissRemovalNotice();
    const key = await service.tagStored(['a', 'b'], 'extra', 'Tagged 2 documents "extra".');
    expect(key).not.toBeNull();
    expect((await tags(service))['a']).toHaveLength(MAX_TAGS_PER_DOCUMENT);
    expect((await tags(service))['b']).toEqual(['extra']);
    expect(editorStore.getState().removalNotices.map((r) => r.message)).toEqual([
      'Tagged 2 documents "extra". 1 document has 20 tags already and was left out.',
    ]);
    // When no document can take it nothing is held, and the user is told.
    editorStore.dismissRemovalNotice();
    expect(await service.tagStored(['a'], 'more', 'm')).toBeNull();
    expect(editorStore.getState().removalNotices).toEqual([]);
    expect(editorStore.getState().error).toContain('left out');
  });

  it('lets the toast go when the hold runs out, the tag stays, and Undo is no more', async () => {
    const { service } = await setup();
    const key = await service.tagStored(['a'], 'Parts', 'm');
    await vi.advanceTimersByTimeAsync(REMOVAL_HOLD_MS);
    expect(editorStore.getState().removalNotices).toEqual([]);
    expect(service.undoRemoval(key ?? -1)).toBe(false);
    expect((await tags(service))['a']).toEqual(['Parts']);
  });

  it('does not touch a removal held beside it, nor is touched by one', async () => {
    const { service } = await setup();
    await service.removeStoredWithUndo(['c'], 'Removed "doc c".');
    const key = await service.tagStored(['a'], 'Parts', 'm');
    service.undoRemoval(key ?? -1);
    await vi.advanceTimersByTimeAsync(0);
    expect((await service.listStored()).map((d) => d.id).sort()).toEqual(['a', 'b']);
    expect(editorStore.getState().removalNotices.map((r) => r.message)).toEqual([
      'Removed "doc c".',
    ]);
    service.undoRemoval();
    expect((await service.listStored()).map((d) => d.id).sort()).toEqual(['a', 'b', 'c']);
  });
});

describe('renaming and deleting a tag (#491)', () => {
  it('renames for every document, joining the spelling of a tag that is there', async () => {
    const { service } = await setup();
    await service.tagStored(['a', 'b'], 'Parts', 'm');
    await service.tagStored(['c'], 'Vectors', 'm');
    await service.tagStored(['a'], 'Vectors', 'm');
    expect(await service.renameTag('Parts', ' inserts ')).toBe(2);
    expect(await tags(service)).toEqual({
      a: ['inserts', 'Vectors'],
      b: ['inserts'],
      c: ['Vectors'],
    });
    // Only the case of its own name changes: that is still a rename.
    expect(await service.renameTag('inserts', 'Inserts')).toBe(2);
    // Another tag's name, in any case, joins that tag, with its spelling; a has both, and keeps one.
    expect(await service.renameTag('Inserts', 'vectors')).toBe(2);
    expect(await tags(service)).toEqual({ a: ['Vectors'], b: ['Vectors'], c: ['Vectors'] });
    expect(await service.renameTag('Vectors', '  ')).toBe(0);
  });

  it('deletes a tag, nothing is removed, and Undo restores it', async () => {
    const { service } = await setup();
    await service.tagStored(['a', 'b'], 'Parts', 'm');
    await service.tagStored(['b'], 'X', 'm');
    editorStore.dismissRemovalNotice();
    const key = await service.deleteTag('Parts', 'Deleted tag "Parts".');
    expect(await tags(service)).toEqual({ a: [], b: ['X'], c: [] });
    expect(editorStore.getState().removalNotices.map((r) => r.message)).toEqual([
      'Deleted tag "Parts".',
    ]);
    service.undoRemoval(key ?? -1);
    await vi.advanceTimersByTimeAsync(0);
    expect(await tags(service)).toEqual({ a: ['Parts'], b: ['Parts', 'X'], c: [] });
    expect(await service.deleteTag('Nothing', 'x')).toBeNull();
  });
});
