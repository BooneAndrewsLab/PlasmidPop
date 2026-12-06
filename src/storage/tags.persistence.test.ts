// @vitest-environment jsdom
import 'fake-indexeddb/auto';

import { zipSync, strToU8 } from 'fflate';

import { SeqDocument } from '@/core';
import U49845 from '@/io/fixtures/U49845.gb?raw';

import { createBackup, restoreBackup } from './backup';
import { PlasmidPopDb } from './db';
import { DocumentRepository } from './documentRepository';
import { MAX_TAGS_PER_DOCUMENT } from './tags';

let counter = 0;
function fresh(name = `tags-${Date.now()}-${counter++}`): {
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

const tagsOf = async (t: ReturnType<typeof fresh>, id: string) => ({
  row: (await t.db.documents.get(id))?.tags,
  summary: (await t.db.summaries.get(id))?.tags,
  listed: (await t.repo.list()).find((d) => d.id === id)?.tags,
});

const NONE = { row: undefined, summary: undefined, listed: undefined };

describe('tagging documents (#491)', () => {
  it('adds a tag to documents, on the row, the summary and the listing alike, and gives what each had', async () => {
    const t = await seed();
    const first = await t.repo.addTag(['a', 'b'], 'part');
    expect([...first.changed]).toEqual([
      ['a', []],
      ['b', []],
    ]);
    expect(first.full).toBe(0);
    const second = await t.repo.addTag(['a', 'c'], 'Project X');
    expect([...second.changed]).toEqual([
      ['a', ['part']],
      ['c', []],
    ]);
    expect(await tagsOf(t, 'a')).toEqual({
      row: ['part', 'Project X'],
      summary: ['part', 'Project X'],
      listed: ['part', 'Project X'],
    });
    expect((await tagsOf(t, 'c')).row).toEqual(['Project X']);
    // A tag a document has is no change.
    expect([...(await t.repo.addTag(['a'], 'PART')).changed]).toEqual([]);
  });

  it('leaves the time alone, ignores ids that are gone, and reads no text to list', async () => {
    const t = await seed();
    const before = (await t.db.documents.get('a'))?.updatedAt;
    const { changed } = await t.repo.addTag(['a', 'ghost'], 'part');
    expect([...changed.keys()]).toEqual(['a']);
    expect((await t.db.documents.get('a'))?.updatedAt).toBe(before);
    expect((await t.db.summaries.get('a'))?.updatedAt).toBe(before);
    const spy = vi.spyOn(t.db.documents, 'toArray');
    await t.repo.list();
    expect(spy).not.toHaveBeenCalled();
  });

  it('leaves out a document that has the most tags, and counts it', async () => {
    const t = await seed();
    for (let i = 0; i < MAX_TAGS_PER_DOCUMENT; i++) await t.repo.addTag(['a'], `t${String(i)}`);
    expect((await t.db.documents.get('a'))?.tags).toHaveLength(MAX_TAGS_PER_DOCUMENT);
    const { changed, full } = await t.repo.addTag(['a', 'b'], 'extra');
    expect([...changed.keys()]).toEqual(['b']);
    expect(full).toBe(1);
    // One it has already is not "left out".
    expect((await t.repo.addTag(['a'], 't3')).full).toBe(0);
  });

  it('takes a tag off, and the last one takes the field off both rows', async () => {
    const t = await seed();
    await t.repo.addTag(['a', 'b'], 'part');
    await t.repo.addTag(['a'], 'x');
    const was = await t.repo.removeTag(['a', 'b', 'c'], 'PART');
    expect([...was].sort()).toEqual([
      ['a', ['part', 'x']],
      ['b', ['part']],
    ]);
    expect((await tagsOf(t, 'a')).row).toEqual(['x']);
    expect(await tagsOf(t, 'b')).toEqual(NONE);
    expect(Object.keys((await t.db.documents.get('b')) ?? {})).not.toContain('tags');
    expect(Object.keys((await t.db.summaries.get('b')) ?? {})).not.toContain('tags');
  });

  it('survives saving the document: a save or a rename keeps its tags', async () => {
    const t = await seed();
    await t.repo.addTag(['a'], 'part');
    await t.repo.addTag(['a'], 'x');
    await t.repo.save('a', doc('alpha edited'), 'a.gb');
    expect((await tagsOf(t, 'a')).row).toEqual(['part', 'x']);
    expect((await tagsOf(t, 'a')).summary).toEqual(['part', 'x']);
    expect(await t.repo.rename('a', 'alpha renamed')).toBe(true);
    expect((await tagsOf(t, 'a')).listed).toEqual(['part', 'x']);
  });

  it('gives each document the tags paired with it, which is what Undo does', async () => {
    const t = await seed();
    await t.repo.addTag(['a'], 'part');
    await t.repo.addTag(['b'], 'x');
    await t.repo.assignTags([
      ['a', []],
      ['b', ['part', 'y']],
      ['c', ['x']],
      ['ghost', ['z']],
    ]);
    expect((await tagsOf(t, 'a')).row).toBeUndefined();
    expect((await tagsOf(t, 'b')).row).toEqual(['part', 'y']);
    expect((await tagsOf(t, 'c')).row).toEqual(['x']);
  });

  it('finds the documents of a tag by the index, in any case', async () => {
    const t = await seed();
    await t.repo.addTag(['a', 'b'], 'Parts');
    await t.repo.addTag(['b'], 'x');
    expect((await t.repo.withTag('parts')).sort()).toEqual(['a', 'b']);
    expect(await t.repo.withTag('x')).toEqual(['b']);
    expect(await t.repo.withTag('Part')).toEqual([]);
    expect(await t.db.documents.where('tags').equals('Parts').count()).toBe(2);
    expect(await t.db.summaries.where('tags').equals('x').count()).toBe(1);
  });

  it('renames a tag on all its documents, and joins one that has the name', async () => {
    const t = await seed();
    await t.repo.addTag(['a', 'b'], 'Parts');
    await t.repo.addTag(['b', 'c'], 'Vectors');
    expect(await t.repo.renameTag('Parts', 'Inserts')).toBe(2);
    expect((await tagsOf(t, 'a')).row).toEqual(['Inserts']);
    expect((await tagsOf(t, 'b')).summary).toEqual(['Inserts', 'Vectors']);
    expect(await t.repo.withTag('Parts')).toEqual([]);
    // b has both: it ends with one.
    expect(await t.repo.renameTag('Inserts', 'Vectors')).toBe(2);
    expect((await tagsOf(t, 'a')).row).toEqual(['Vectors']);
    expect((await tagsOf(t, 'b')).row).toEqual(['Vectors']);
    expect((await t.repo.withTag('Vectors')).sort()).toEqual(['a', 'b', 'c']);
    expect(await t.repo.renameTag('Vectors', 'Vectors')).toBe(0);
    expect(await t.repo.renameTag('Nothing', 'Else')).toBe(0);
  });

  it('deletes a tag from its documents, removing none, and gives what each had', async () => {
    const t = await seed();
    await t.repo.addTag(['a', 'b'], 'Parts');
    await t.repo.addTag(['b', 'c'], 'Vectors');
    const was = await t.repo.deleteTag('parts');
    expect([...was].sort()).toEqual([
      ['a', ['Parts']],
      ['b', ['Parts', 'Vectors']],
    ]);
    expect((await t.repo.list()).map((d) => [d.id, d.tags]).sort()).toEqual([
      ['a', undefined],
      ['b', ['Vectors']],
      ['c', ['Vectors']],
    ]);
    expect(await t.db.documents.count()).toBe(3);
    expect((await t.repo.deleteTag('Parts')).size).toBe(0);
  });
});

describe('a backup carries the tags (#491)', () => {
  it('restores each document with its tags, and the untagged ones untagged', async () => {
    const a = await seed();
    await a.repo.addTag(['a', 'b'], 'Parts');
    await a.repo.addTag(['a'], 'Project X');
    await a.repo.addTag(['c'], 'Final constructs');
    await a.repo.removeTag(['c'], 'Final constructs');
    const { bytes } = await createBackup(a.db, 1);
    const b = fresh();
    expect(await restoreBackup(bytes, b.db)).toMatchObject({ added: 3, skipped: [] });
    expect((await b.repo.list()).map((d) => [d.id, d.tags]).sort()).toEqual([
      ['a', ['Parts', 'Project X']],
      ['b', ['Parts']],
      ['c', undefined],
    ]);
    expect((await tagsOf(b, 'a')).summary).toEqual(['Parts', 'Project X']);
    expect(await b.repo.withTag('Parts')).toHaveLength(2);
  });

  it('restores a backup from before tags, every document untagged', async () => {
    const a = await seed();
    const { bytes } = await createBackup(a.db, 1);
    const b = fresh();
    expect(await restoreBackup(bytes, b.db)).toMatchObject({ added: 3, skipped: [] });
    expect((await b.repo.list()).every((d) => d.tags === undefined)).toBe(true);
    expect(Object.keys((await b.db.documents.get('a')) ?? {})).not.toContain('tags');
  });

  it('keeps a document with the tags it has here when the local copy is the same or newer', async () => {
    const a = await seed();
    await a.repo.addTag(['a'], 'From backup');
    const { bytes } = await createBackup(a.db, 1);
    const b = fresh();
    await b.repo.save('a', doc('alpha'), 'a.gb');
    await b.repo.addTag(['a'], 'Mine');
    await touch(b, 'a', 1e15);
    expect(await restoreBackup(bytes, b.db)).toMatchObject({ kept: 1 });
    expect((await tagsOf(b, 'a')).row).toEqual(['Mine']);
  });

  describe('a backup row written by hand', () => {
    const stored = async () => {
      const a = await seed();
      return JSON.parse(JSON.stringify(await a.db.documents.get('a'))) as Record<string, unknown>;
    };
    const restored = async (extra: Record<string, unknown>) => {
      const row = { ...(await stored()), ...extra };
      const bytes = zipSync({
        'plasmidpop-backup.json': strToU8(
          JSON.stringify({ format: 'plasmidpop-backup', version: 1, createdAt: 1 }),
        ),
        'documents/0001.json': strToU8(JSON.stringify({ document: row })),
      });
      const t = fresh();
      expect(await restoreBackup(bytes, t.db)).toMatchObject({ added: 1, skipped: [] });
      return { t, ...(await tagsOf(t, 'a')) };
    };

    it('restores an old backup with a folder as one tag, and the field is not kept', async () => {
      const { t, row, summary, listed } = await restored({ folder: '  My   parts ' });
      expect({ row, summary, listed }).toEqual({
        row: ['My parts'],
        summary: ['My parts'],
        listed: ['My parts'],
      });
      expect(Object.keys((await t.db.documents.get('a')) ?? {})).not.toContain('folder');
      expect(await t.repo.withTag('my parts')).toEqual(['a']);
    });

    it('tidies tags: names normalised, one of each case, sorted, at most the cap', async () => {
      const many = Array.from({ length: MAX_TAGS_PER_DOCUMENT + 3 }, (_, i) => `n${String(i)}`);
      expect((await restored({ tags: ['  b  c ', 'A', 'a', '', 7, null, 'b c'] })).row).toEqual([
        'A',
        'b c',
      ]);
      expect((await restored({ tags: many })).row).toHaveLength(MAX_TAGS_PER_DOCUMENT);
    });

    it('reads tags that are not usable as untagged', async () => {
      for (const bad of ['', '   ', 5, null, ['x'], {}]) {
        expect(await restored({ folder: bad })).toMatchObject(NONE);
      }
      for (const bad of ['part', 5, null, {}, [], ['', ' ']]) {
        expect(await restored({ tags: bad })).toMatchObject(NONE);
      }
    });
  });
});

/** Seeds an IndexedDB at a Dexie version (IndexedDB's is ten times it) with the stores of that version. */
async function seedOld(
  name: string,
  version: number,
  indexes: { documents: [string, boolean][]; summaries: [string, boolean][] },
  rows: { documents: Record<string, unknown>[]; summaries: Record<string, unknown>[] },
): Promise<void> {
  const open = indexedDB.open(name, version * 10);
  open.onupgradeneeded = () => {
    const created = open.result;
    const docs = created.createObjectStore('documents', { keyPath: 'id' });
    for (const [index, multi] of indexes.documents) {
      docs.createIndex(index, index, { multiEntry: multi });
    }
    const summaries = created.createObjectStore('summaries', { keyPath: 'id' });
    for (const [index, multi] of indexes.summaries) {
      summaries.createIndex(index, index, { multiEntry: multi });
    }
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
    for (const r of rows.documents) tx.objectStore('documents').put(r);
    for (const r of rows.summaries) tx.objectStore('summaries').put(r);
    tx.oncomplete = () => {
      resolve();
    };
    tx.onerror = () => {
      reject(tx.error ?? new Error('Could not seed the database'));
    };
  });
  old.close();
}

const oldRow = (id: string, extra: Record<string, unknown> = {}) => ({
  id,
  name: `SC${id}`,
  fileName: `${id}.gb`,
  length: 5028,
  topology: 'linear',
  featureCount: 9,
  kind: 'file',
  updatedAt: 2,
  ...extra,
});

const V15_DOCUMENTS: [string, boolean][] = [
  ['updatedAt', false],
  ['name', false],
  ['checksum', false],
  ['kind', false],
  ['versions', true],
];

describe('coming up from the versions before tags (#491)', () => {
  it('opens a version 15 database with its documents untagged, and then tags them', async () => {
    const name = `tags-v15-${Date.now()}`;
    await seedOld(
      name,
      15,
      { documents: V15_DOCUMENTS, summaries: [['updatedAt', false]] },
      {
        documents: [{ ...oldRow('old', { text: U49845, createdAt: 1 }) }],
        summaries: [oldRow('old')],
      },
    );
    const t = fresh(name);
    expect(await t.repo.list()).toMatchObject([{ id: 'old', name: 'SCold' }]);
    expect((await t.repo.list())[0]?.tags).toBeUndefined();
    expect(await t.repo.withTag('Parts')).toEqual([]);
    expect(Array.from((await t.db.documents.get('old'))?.text ?? '').length).toBeGreaterThan(0);
    await t.repo.addTag(['old'], 'Parts');
    expect(await t.repo.withTag('Parts')).toEqual(['old']);
    expect(await t.db.documents.where('tags').equals('Parts').count()).toBe(1);
    // The upgrade rewrote nothing: the one document is as it was.
    expect((await t.db.documents.get('old'))?.updatedAt).toBe(2);
  });

  it('turns the folder of a version 16 database into a tag, on the documents and the summaries', async () => {
    const name = `tags-v16-${Date.now()}`;
    await seedOld(
      name,
      16,
      {
        documents: [...V15_DOCUMENTS, ['folder', false]],
        summaries: [
          ['updatedAt', false],
          ['folder', false],
        ],
      },
      {
        documents: [
          oldRow('in', { text: U49845, createdAt: 1, folder: '  Cloning   series ' }),
          oldRow('plain', { text: U49845, createdAt: 1 }),
          oldRow('blank', { text: U49845, createdAt: 1, folder: '   ' }),
        ],
        summaries: [
          oldRow('in', { folder: '  Cloning   series ' }),
          oldRow('plain'),
          oldRow('blank', { folder: '   ' }),
        ],
      },
    );
    const t = fresh(name);
    expect((await t.repo.list()).map((d) => [d.id, d.tags]).sort()).toEqual([
      ['blank', undefined],
      ['in', ['Cloning series']],
      ['plain', undefined],
    ]);
    expect(t.db.verno).toBe(18);
    // Gone from both tables, not just ignored.
    for (const id of ['in', 'plain', 'blank']) {
      expect(Object.keys((await t.db.documents.get(id)) ?? {})).not.toContain('folder');
      expect(Object.keys((await t.db.summaries.get(id)) ?? {})).not.toContain('folder');
    }
    expect((await t.db.documents.get('in'))?.tags).toEqual(['Cloning series']);
    // The text, the times and the rest of the row are as they were.
    expect((await t.db.documents.get('in'))?.updatedAt).toBe(2);
    expect(Array.from((await t.db.documents.get('in'))?.text ?? '').length).toBeGreaterThan(0);
    // The old index is gone and the multi-value one answers.
    expect(t.db.documents.schema.idxByName['folder']).toBeUndefined();
    expect(t.db.summaries.schema.idxByName['folder']).toBeUndefined();
    expect(await t.repo.withTag('cloning series')).toEqual(['in']);
    expect(await t.db.documents.where('tags').equals('Cloning series').count()).toBe(1);
    // And a document can now carry more than the one it came with.
    await t.repo.addTag(['in'], 'part');
    expect((await t.db.summaries.get('in'))?.tags).toEqual(['Cloning series', 'part']);
  });
});
