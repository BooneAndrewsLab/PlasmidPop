// @vitest-environment jsdom
import 'fake-indexeddb/auto';

import { SeqDocument } from '@/core';
import { DocumentRepository, PlasmidPopDb, REMOVAL_HOLD_MS } from '@/storage';

import { editorStore } from './editorStore';
import { PersistenceService } from './persistence';

const doc = (name: string) => SeqDocument.create({ name, sequence: 'ACGTACGTACGT' });

let n = 0;
async function setup() {
  const db = new PlasmidPopDb(`folder-undo-${Date.now()}-${n++}`);
  const repo = new DocumentRepository(db);
  const service = new PersistenceService(repo);
  for (const id of ['a', 'b', 'c']) await repo.save(id, doc(`doc ${id}`), null);
  return { db, repo, service };
}

const folders = async (service: PersistenceService) =>
  Object.fromEntries((await service.listStored()).map((d) => [d.id, d.folder ?? null]));

beforeEach(() => {
  editorStore.dismissRemovalNotice();
  localStorage.clear();
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
});

afterEach(() => {
  vi.useRealTimers();
});

describe('Move to a folder, with Undo (#491)', () => {
  it('moves at once, puts up the toast, and Undo gives each document the folder it had', async () => {
    const { service } = await setup();
    await service.moveStored(['a'], 'Vectors', 'Moved "doc a" to "Vectors".');
    const key = await service.moveStored(['a', 'b'], 'Parts', 'Moved 2 documents to "Parts".');
    expect(await folders(service)).toEqual({ a: 'Parts', b: 'Parts', c: null });
    expect(editorStore.getState().removalNotices.map((r) => r.message)).toEqual([
      'Moved "doc a" to "Vectors".',
      'Moved 2 documents to "Parts".',
    ]);
    expect(service.undoRemoval(key ?? -1)).toBe(true);
    await vi.advanceTimersByTimeAsync(0);
    // a was in Vectors, b was unfiled: each goes back to its own.
    expect(await folders(service)).toEqual({ a: 'Vectors', b: null, c: null });
    expect(editorStore.getState().removalNotices.map((r) => r.message)).toEqual([
      'Moved "doc a" to "Vectors".',
    ]);
    // A second Undo of the same toast does nothing.
    expect(service.undoRemoval(key ?? -1)).toBe(false);
  });

  it('takes documents out of their folder with null, and Undo puts them back', async () => {
    const { service } = await setup();
    await service.moveStored(['a', 'b'], 'Parts', 'm');
    const key = await service.moveStored(['a'], null, 'Moved "doc a" to Unfiled.');
    expect(await folders(service)).toEqual({ a: null, b: 'Parts', c: null });
    service.undoRemoval(key ?? -1);
    await vi.advanceTimersByTimeAsync(0);
    expect(await folders(service)).toEqual({ a: 'Parts', b: 'Parts', c: null });
  });

  it('tidies the name, and puts up nothing when nothing changes', async () => {
    const { service } = await setup();
    expect(await service.moveStored(['a'], '  New   set ', 'm')).not.toBeNull();
    expect((await folders(service))['a']).toBe('New set');
    editorStore.dismissRemovalNotice();
    // Already there, no documents, a blank name, or unfiling an unfiled one.
    expect(await service.moveStored(['a'], 'New set', 'm')).toBeNull();
    expect(await service.moveStored([], 'X', 'm')).toBeNull();
    expect(await service.moveStored(['b'], '   ', 'm')).toBeNull();
    expect(await service.moveStored(['b'], null, 'm')).toBeNull();
    expect(editorStore.getState().removalNotices).toEqual([]);
    expect(await folders(service)).toEqual({ a: 'New set', b: null, c: null });
  });

  it('lets the toast go when the hold runs out, the move stays, and Undo is no more', async () => {
    const { service } = await setup();
    const key = await service.moveStored(['a'], 'Parts', 'm');
    await vi.advanceTimersByTimeAsync(REMOVAL_HOLD_MS);
    expect(editorStore.getState().removalNotices).toEqual([]);
    expect(service.undoRemoval(key ?? -1)).toBe(false);
    expect((await folders(service))['a']).toBe('Parts');
  });

  it('does not touch a removal held beside it, nor is touched by one', async () => {
    const { service } = await setup();
    await service.removeStoredWithUndo(['c'], 'Removed "doc c".');
    const key = await service.moveStored(['a'], 'Parts', 'm');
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

describe('renaming and deleting a folder (#491)', () => {
  it('renames for every document, joining the spelling of a folder that is there', async () => {
    const { service } = await setup();
    await service.moveStored(['a', 'b'], 'Parts', 'm');
    await service.moveStored(['c'], 'Vectors', 'm');
    expect(await service.renameFolder('Parts', ' inserts ')).toBe(2);
    expect(await folders(service)).toEqual({ a: 'inserts', b: 'inserts', c: 'Vectors' });
    // Only the case of its own name changes: that is still a rename.
    expect(await service.renameFolder('inserts', 'Inserts')).toBe(2);
    // Another folder's name, in any case, joins that folder, with its spelling.
    expect(await service.renameFolder('Inserts', 'vectors')).toBe(2);
    expect(await folders(service)).toEqual({ a: 'Vectors', b: 'Vectors', c: 'Vectors' });
    expect(await service.renameFolder('Vectors', '  ')).toBe(0);
  });

  it('deletes a folder, nothing is removed, and Undo restores it', async () => {
    const { service } = await setup();
    await service.moveStored(['a', 'b'], 'Parts', 'm');
    editorStore.dismissRemovalNotice();
    const key = await service.deleteFolder('Parts', 'Deleted folder "Parts".');
    expect(await folders(service)).toEqual({ a: null, b: null, c: null });
    expect(editorStore.getState().removalNotices.map((r) => r.message)).toEqual([
      'Deleted folder "Parts".',
    ]);
    service.undoRemoval(key ?? -1);
    await vi.advanceTimersByTimeAsync(0);
    expect(await folders(service)).toEqual({ a: 'Parts', b: 'Parts', c: null });
    expect(await service.deleteFolder('Nothing', 'x')).toBeNull();
  });
});
