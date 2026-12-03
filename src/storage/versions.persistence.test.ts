// @vitest-environment jsdom
import 'fake-indexeddb/auto';

import { History, SeqDocument, documentChecksum } from '@/core';
import { writeGenBank } from '@/io';

import { createBackup, restoreBackup } from './backup';
import { PlasmidPopDb } from './db';
import { DocumentRepository, versionChecksums } from './documentRepository';

let counter = 0;

function fresh(): { repo: DocumentRepository; db: PlasmidPopDb } {
  const db = new PlasmidPopDb(`versions-${Date.now()}-${counter++}`);
  return { repo: new DocumentRepository(db), db };
}

function checksum(doc: SeqDocument): string {
  const c = documentChecksum(doc)?.text;
  if (c === undefined) throw new Error('no checksum');
  return c;
}

const v0 = SeqDocument.create({
  name: 'pVer',
  sequence: 'GAATTCAAAAGGATCCTTTTAAGCTTACGT',
  topology: 'circular',
});
const v1 = v0.insert(3, 'CC');
const v2 = v1.insert(9, 'GGG');
const v3 = v2.delete({ start: 0, end: 2 });

/** v0 → v1 (named) → v2 → v3, at v3. */
function history(): History<SeqDocument> {
  return History.create(v0, { at: 1 })
    .push(v1, 'Insert 2 bases', 2)
    .push(v2, 'Insert 3 bases', 3)
    .push(v3, 'Delete 2 bases', 4)
    .named(1, 'v1, with Cs');
}

const stored = (h: History<SeqDocument>) => ({ history: h, opened: v0, saved: null, origin: null });

describe('versionChecksums (item 162)', () => {
  it('lists the named steps, applied or undone, and the kept states, each once', () => {
    const h = history();
    expect(versionChecksums(h)).toEqual([checksum(v1)]);
    expect(versionChecksums(History.create(v0))).toEqual([]);
    // Undone is still a step; typed over, it is kept.
    const undone = h.named(3, 'trimmed').jumpTo(2);
    expect(versionChecksums(undone).sort()).toEqual([checksum(v1), checksum(v3)].sort());
    const over = undone.push(v2.insert(0, 'T'), 'Insert 1 base', 5);
    expect(over.kept.map((k) => k.name)).toEqual(['trimmed']);
    expect(versionChecksums(over).sort()).toEqual([checksum(v1), checksum(v3)].sort());
    // Two names for one molecule are one checksum.
    const twice = History.create(v0)
      .push(v1, 'a')
      .push(v0, 'b')
      .push(v1, 'c')
      .named(1, 'one')
      .named(3, 'again');
    expect(versionChecksums(twice)).toEqual([checksum(v1)]);
  });
});

describe('finding a named state of a stored history by its checksum (item 162)', () => {
  it('finds the document whose history names the molecule, and not an unnamed state', async () => {
    const { repo, db } = fresh();
    const h = history();
    await repo.save('d', h.present, null, undefined, stored(h));
    expect((await db.documents.get('d'))?.versions).toEqual([checksum(v1)]);
    const found = await repo.findVersionsByChecksums([checksum(v1), checksum(v2), checksum(v3)]);
    // v2 is an unnamed step; v3 is the present, which `findByChecksums` finds.
    expect(found).toEqual(new Map([[checksum(v1), 'd']]));
    expect(await repo.findByChecksums([checksum(v1), checksum(v3)])).toEqual(
      new Map([[checksum(v3), 'd']]),
    );
    expect(await repo.findVersionsByChecksums([])).toEqual(new Map());
    // And the state is there to open: the stored history reads back with it.
    const back = (await repo.load('d'))?.history()?.history;
    const named = back?.steps.find((s) => s.name === 'v1, with Cs');
    expect(named === undefined ? null : writeGenBank(named.state)).toBe(writeGenBank(v1));
  });

  it('follows the names: cleared, the document is no longer found', async () => {
    const { repo, db } = fresh();
    const h = history();
    await repo.save('d', h.present, null, undefined, stored(h));
    const cleared = h.named(1, '');
    await repo.save('d', cleared.present, null, undefined, stored(cleared));
    expect(await repo.findVersionsByChecksums([checksum(v1)])).toEqual(new Map());
    expect('versions' in ((await db.documents.get('d')) ?? {})).toBe(false);
  });

  it('keeps them with a history left alone, and drops them with one deleted', async () => {
    const { repo } = fresh();
    const h = history();
    await repo.save('d', h.present, null, undefined, stored(h));
    // No history given: the stored one, and what it names, stay.
    await repo.save('d', h.present, 'pVer.gb');
    expect(await repo.findVersionsByChecksums([checksum(v1)])).toEqual(
      new Map([[checksum(v1), 'd']]),
    );
    await repo.save('d', h.present, null, undefined, null);
    expect(await repo.findVersionsByChecksums([checksum(v1)])).toEqual(new Map());
    expect(await repo.hasHistory('d')).toBe(false);
  });

  it('gives the document written last when two name the same molecule', async () => {
    const { repo, db } = fresh();
    const h = history();
    await repo.save('first', h.present, null, undefined, stored(h));
    await repo.save('second', h.present, null, undefined, stored(h));
    await db.documents.update('first', { updatedAt: 10 });
    await db.documents.update('second', { updatedAt: 20 });
    expect(await repo.findVersionsByChecksums([checksum(v1)])).toEqual(
      new Map([[checksum(v1), 'second']]),
    );
    await db.documents.update('first', { updatedAt: 30 });
    expect(await repo.findVersionsByChecksums([checksum(v1)])).toEqual(
      new Map([[checksum(v1), 'first']]),
    );
  });

  it('travels in a backup, and a backup’s field that is not a list of strings does not', async () => {
    const a = fresh();
    const h = history();
    await a.repo.save('d', h.present, null, undefined, stored(h));
    await a.repo.save('e', v0, null);
    // What only a damaged or foreign backup could hold.
    await a.db.documents.update('e', { versions: [7, checksum(v2)] });
    const { bytes } = await createBackup(a.db, 1);
    const b = fresh();
    await restoreBackup(bytes, b.db);
    expect(await b.repo.findVersionsByChecksums([checksum(v1), checksum(v2)])).toEqual(
      new Map([
        [checksum(v1), 'd'],
        [checksum(v2), 'e'],
      ]),
    );
    expect((await b.db.documents.get('e'))?.versions).toEqual([checksum(v2)]);
  });
});

function request<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => {
      resolve(req.result);
    };
    req.onerror = () => {
      reject(req.error ?? new Error('IndexedDB request failed'));
    };
  });
}

describe('coming up from version 14 (item 162)', () => {
  it('keeps every row as it was, and finds a named state once the document is saved again', async () => {
    // A version 14 database as that build left it: written by today's code,
    // then put back to 14's shape by hand (no `versions`, no index on it).
    const name = `versions-v14-${Date.now()}`;
    const h = history();
    const text = writeGenBank(h.present);
    const seed = new PlasmidPopDb(`${name}-seed`);
    await new DocumentRepository(seed).save('d', h.present, null, undefined, stored(h));
    const { versions: _versions, ...row14 } = (await seed.documents.get('d')) ?? {};
    const history14 = await seed.histories.get('d');
    const summary14 = await seed.summaries.get('d');
    seed.close();

    // Dexie's version 14 is IndexedDB's 140.
    const open = indexedDB.open(name, 140);
    open.onupgradeneeded = () => {
      const created = open.result;
      const docs = created.createObjectStore('documents', { keyPath: 'id' });
      for (const index of ['updatedAt', 'name', 'checksum', 'kind']) docs.createIndex(index, index);
      created.createObjectStore('histories', { keyPath: 'id' });
      created
        .createObjectStore('summaries', { keyPath: 'id' })
        .createIndex('updatedAt', 'updatedAt');
    };
    const raw = await request(open);
    await new Promise<void>((resolve, reject) => {
      const tx = raw.transaction(['documents', 'histories', 'summaries'], 'readwrite');
      tx.objectStore('documents').put(row14);
      tx.objectStore('histories').put(history14);
      tx.objectStore('summaries').put(summary14);
      tx.oncomplete = () => {
        resolve();
      };
      tx.onerror = () => {
        reject(tx.error ?? new Error('Could not seed the database'));
      };
    });
    raw.close();

    const db = new PlasmidPopDb(name);
    const repo = new DocumentRepository(db);
    // Nothing rewritten, nothing lost: the row, its text and its history.
    expect(await db.documents.get('d')).toEqual(row14);
    const loaded = await repo.load('d');
    expect(loaded === null ? null : writeGenBank(loaded.doc)).toBe(text);
    expect(loaded?.historyStatus()).toBe('restored');
    expect(loaded?.history()?.history.steps.map((s) => s.name)).toEqual([
      'v1, with Cs',
      undefined,
      undefined,
    ]);
    expect((await repo.list()).map((d) => d.id)).toEqual(['d']);
    // Not found by a named state yet, and found by its own checksum as before.
    expect(await repo.findVersionsByChecksums([checksum(v1)])).toEqual(new Map());
    expect(await repo.findByChecksums([checksum(v3)])).toEqual(new Map([[checksum(v3), 'd']]));
    // The next save with its history indexes it.
    const back = loaded?.history();
    if (loaded === null || back == null) throw new Error('no history');
    await repo.save('d', back.history.present, null, undefined, {
      history: back.history,
      opened: back.opened,
      saved: back.saved,
      origin: null,
    });
    expect(await repo.findVersionsByChecksums([checksum(v1)])).toEqual(
      new Map([[checksum(v1), 'd']]),
    );
  });
});
