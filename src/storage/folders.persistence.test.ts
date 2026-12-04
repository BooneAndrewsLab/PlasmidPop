// @vitest-environment jsdom
import 'fake-indexeddb/auto';

import { zipSync, strToU8 } from 'fflate';

import { SeqDocument } from '@/core';
import U49845 from '@/io/fixtures/U49845.gb?raw';

import { createBackup, restoreBackup } from './backup';
import { PlasmidPopDb } from './db';
import { DocumentRepository } from './documentRepository';

let counter = 0;
function fresh(name = `folders-${Date.now()}-${counter++}`): {
  db: PlasmidPopDb;
  repo: DocumentRepository;
  name: string;
} {
  const db = new PlasmidPopDb(name);
  return { db, repo: new DocumentRepository(db), name };
}

const doc = (name: string) =>
  SeqDocument.create({ name, sequence: 'ACGTACGTACGTACGTACGT', topology: 'circular' });

async function seed() {
  const t = fresh();
  await t.repo.save('a', doc('alpha'), 'a.gb');
  await t.repo.save('b', doc('beta'), 'b.gb');
  await t.repo.save('c', doc('gamma'), 'c.gb');
  return t;
}

/** Sets a document's update time on both of its rows. */
async function touch(t: ReturnType<typeof fresh>, id: string, updatedAt: number): Promise<void> {
  await t.db.documents.update(id, { updatedAt });
  await t.db.summaries.update(id, { updatedAt });
}

const folderOf = async (t: ReturnType<typeof fresh>, id: string) => ({
  row: (await t.db.documents.get(id))?.folder,
  summary: (await t.db.summaries.get(id))?.folder,
  listed: (await t.repo.list()).find((d) => d.id === id)?.folder,
});

describe('putting documents in folders (#491)', () => {
  it('moves documents in and out, on the row, the summary and the listing alike', async () => {
    const t = await seed();
    const was = await t.repo.setFolder(['a', 'b'], 'Parts');
    expect([...was]).toEqual([
      ['a', null],
      ['b', null],
    ]);
    expect(await folderOf(t, 'a')).toEqual({ row: 'Parts', summary: 'Parts', listed: 'Parts' });
    expect(await folderOf(t, 'c')).toEqual({
      row: undefined,
      summary: undefined,
      listed: undefined,
    });
    const back = await t.repo.setFolder(['a'], null);
    expect([...back]).toEqual([['a', 'Parts']]);
    const stored = await t.db.documents.get('a');
    expect(Object.keys(stored ?? {})).not.toContain('folder');
    expect(Object.keys((await t.db.summaries.get('a')) ?? {})).not.toContain('folder');
  });

  it('leaves the time alone, ignores ids that are gone, and reads no text to list', async () => {
    const t = await seed();
    const before = (await t.db.documents.get('a'))?.updatedAt;
    const was = await t.repo.setFolder(['a', 'ghost'], 'Parts');
    expect([...was.keys()]).toEqual(['a']);
    expect((await t.db.documents.get('a'))?.updatedAt).toBe(before);
    expect((await t.db.summaries.get('a'))?.updatedAt).toBe(before);
    const spy = vi.spyOn(t.db.documents, 'toArray');
    await t.repo.list();
    expect(spy).not.toHaveBeenCalled();
  });

  it('survives saving the document: a save or a rename keeps it in its folder', async () => {
    const t = await seed();
    await t.repo.setFolder(['a'], 'Parts');
    await t.repo.save('a', doc('alpha edited'), 'a.gb');
    expect((await folderOf(t, 'a')).row).toBe('Parts');
    expect((await folderOf(t, 'a')).summary).toBe('Parts');
    expect(await t.repo.rename('a', 'alpha renamed')).toBe(true);
    expect(await folderOf(t, 'a')).toEqual({ row: 'Parts', summary: 'Parts', listed: 'Parts' });
  });

  it('assigns a different folder to each document, which is what Undo does', async () => {
    const t = await seed();
    await t.repo.setFolder(['a'], 'Parts');
    await t.repo.setFolder(['b'], 'Vectors');
    await t.repo.assignFolders([
      ['a', null],
      ['b', 'Parts'],
      ['c', 'Vectors'],
    ]);
    expect((await folderOf(t, 'a')).row).toBeUndefined();
    expect((await folderOf(t, 'b')).row).toBe('Parts');
    expect((await folderOf(t, 'c')).row).toBe('Vectors');
  });

  it('renames a folder for all its documents, and joins one that has the name', async () => {
    const t = await seed();
    await t.repo.setFolder(['a', 'b'], 'Parts');
    await t.repo.setFolder(['c'], 'Vectors');
    expect(await t.repo.renameFolder('Parts', 'Inserts')).toBe(2);
    expect((await folderOf(t, 'a')).row).toBe('Inserts');
    expect((await folderOf(t, 'b')).summary).toBe('Inserts');
    expect(await t.repo.inFolder('Parts')).toEqual([]);
    expect(await t.repo.renameFolder('Inserts', 'Vectors')).toBe(2);
    expect((await t.repo.inFolder('Vectors')).sort()).toEqual(['a', 'b', 'c']);
    expect(await t.repo.renameFolder('Vectors', 'Vectors')).toBe(0);
    expect(await t.repo.renameFolder('Nothing', 'Else')).toBe(0);
  });

  it('deletes a folder by making its documents unfiled, removing none', async () => {
    const t = await seed();
    await t.repo.setFolder(['a', 'b'], 'Parts');
    await t.repo.setFolder(['c'], 'Vectors');
    const was = await t.repo.deleteFolder('Parts');
    expect([...was].sort()).toEqual([
      ['a', 'Parts'],
      ['b', 'Parts'],
    ]);
    expect((await t.repo.list()).map((d) => [d.id, d.folder]).sort()).toEqual([
      ['a', undefined],
      ['b', undefined],
      ['c', 'Vectors'],
    ]);
    expect(await t.db.documents.count()).toBe(3);
    expect((await t.repo.deleteFolder('Parts')).size).toBe(0);
  });
});

describe('a backup carries the folders (#491)', () => {
  it('restores each document in its folder, and the unfiled ones unfiled', async () => {
    const a = await seed();
    await a.repo.setFolder(['a', 'b'], 'Parts');
    await a.repo.setFolder(['c'], 'Final constructs');
    await a.repo.setFolder(['c'], null);
    const { bytes } = await createBackup(a.db, 1);
    const b = fresh();
    expect(await restoreBackup(bytes, b.db)).toMatchObject({ added: 3, skipped: [] });
    expect((await b.repo.list()).map((d) => [d.id, d.folder]).sort()).toEqual([
      ['a', 'Parts'],
      ['b', 'Parts'],
      ['c', undefined],
    ]);
    expect((await folderOf(b, 'a')).summary).toBe('Parts');
    expect(await b.repo.inFolder('Parts')).toHaveLength(2);
  });

  it('restores a backup from before folders, every document unfiled', async () => {
    const a = await seed();
    const { bytes } = await createBackup(a.db, 1);
    const b = fresh();
    expect(await restoreBackup(bytes, b.db)).toMatchObject({ added: 3, skipped: [] });
    expect((await b.repo.list()).every((d) => d.folder === undefined)).toBe(true);
    expect(Object.keys((await b.db.documents.get('a')) ?? {})).not.toContain('folder');
  });

  it('keeps a document in the folder it is in here when the local copy is the same or newer', async () => {
    const a = await seed();
    await a.repo.setFolder(['a'], 'From backup');
    const { bytes } = await createBackup(a.db, 1);
    const b = fresh();
    await b.repo.save('a', doc('alpha'), 'a.gb');
    await b.repo.setFolder(['a'], 'Mine');
    await touch(b, 'a', 1e15);
    expect(await restoreBackup(bytes, b.db)).toMatchObject({ kept: 1 });
    expect((await folderOf(b, 'a')).row).toBe('Mine');
  });

  it('reads a folder name that is not usable as unfiled, and tidies one that is', async () => {
    const a = await seed();
    const stored = JSON.parse(JSON.stringify(await a.db.documents.get('a'))) as Record<
      string,
      unknown
    >;
    const zipWith = (folder: unknown) =>
      zipSync({
        'plasmidpop-backup.json': strToU8(
          JSON.stringify({ format: 'plasmidpop-backup', version: 1, createdAt: 1 }),
        ),
        'documents/0001.json': strToU8(JSON.stringify({ document: { ...stored, folder } })),
      });
    const restored = async (folder: unknown) => {
      const t = fresh();
      expect(await restoreBackup(zipWith(folder), t.db)).toMatchObject({ added: 1, skipped: [] });
      return folderOf(t, 'a');
    };
    expect(await restored('  My   parts ')).toEqual({
      row: 'My parts',
      summary: 'My parts',
      listed: 'My parts',
    });
    for (const bad of ['', '   ', 5, null, ['x'], {}]) {
      expect(await restored(bad)).toEqual({
        row: undefined,
        summary: undefined,
        listed: undefined,
      });
    }
  });
});

describe('coming up from the version before folders (#491)', () => {
  it('opens a version 15 database with its documents unfiled, and then files them', async () => {
    const name = `folders-v15-${Date.now()}`;
    // Dexie's version 15 is IndexedDB's 150.
    const open = indexedDB.open(name, 150);
    open.onupgradeneeded = () => {
      const created = open.result;
      const docs = created.createObjectStore('documents', { keyPath: 'id' });
      docs.createIndex('updatedAt', 'updatedAt');
      docs.createIndex('name', 'name');
      docs.createIndex('checksum', 'checksum');
      docs.createIndex('kind', 'kind');
      docs.createIndex('versions', 'versions', { multiEntry: true });
      const summaries = created.createObjectStore('summaries', { keyPath: 'id' });
      summaries.createIndex('updatedAt', 'updatedAt');
      created.createObjectStore('histories', { keyPath: 'id' });
    };
    const old = await new Promise<IDBDatabase>((resolve, reject) => {
      open.onsuccess = () => {
        resolve(open.result);
      };
      open.onerror = () => {
        reject(open.error ?? new Error('Could not seed the database'));
      };
    });
    await new Promise<void>((resolve, reject) => {
      const tx = old.transaction(['documents', 'summaries'], 'readwrite');
      tx.objectStore('documents').put({
        id: 'old',
        name: 'SCU49845',
        fileName: 'U49845.gb',
        text: U49845,
        length: 5028,
        topology: 'linear',
        featureCount: 9,
        kind: 'file',
        createdAt: 1,
        updatedAt: 2,
      });
      tx.objectStore('summaries').put({
        id: 'old',
        name: 'SCU49845',
        fileName: 'U49845.gb',
        length: 5028,
        topology: 'linear',
        featureCount: 9,
        kind: 'file',
        updatedAt: 2,
      });
      tx.oncomplete = () => {
        resolve();
      };
      tx.onerror = () => {
        reject(tx.error ?? new Error('Could not seed the database'));
      };
    });
    old.close();

    const t = fresh(name);
    expect(await t.repo.list()).toMatchObject([{ id: 'old', name: 'SCU49845' }]);
    expect((await t.repo.list())[0]?.folder).toBeUndefined();
    expect(await t.repo.inFolder('Parts')).toEqual([]);
    expect(Array.from((await t.db.documents.get('old'))?.text ?? '').length).toBeGreaterThan(0);
    await t.repo.setFolder(['old'], 'Parts');
    expect(await t.repo.inFolder('Parts')).toEqual(['old']);
    expect(await t.db.documents.where('folder').equals('Parts').count()).toBe(1);
    // The upgrade rewrote nothing: the one document is as it was.
    expect((await t.db.documents.get('old'))?.updatedAt).toBe(2);
  });
});
