// @vitest-environment jsdom
import 'fake-indexeddb/auto';

import { SeqDocument } from '@/core';
import { parseGenBank, readZip } from '@/io';
import { DocumentRepository, PlasmidPopDb } from '@/storage';

import type * as SaveFile from '../saveFile';
import { downloadBlob } from '../saveFile';
import { editorStore } from './editorStore';
import { PersistenceService } from './persistence';

vi.mock('../saveFile', async (importOriginal) => ({
  ...(await importOriginal<typeof SaveFile>()),
  downloadBlob: vi.fn(),
}));

const doc = (name: string, sequence: string) => SeqDocument.create({ name, sequence });

let n = 0;
async function setup() {
  const db = new PlasmidPopDb(`browse-selection-${Date.now()}-${n++}`);
  const repo = new DocumentRepository(db);
  const service = new PersistenceService(repo);
  await repo.save('a', doc('alpha', 'ACGTACGTAC'), 'a.gb');
  await repo.save('b', doc('beta', 'GGGGCCCCAA'), 'b.gb');
  await repo.save('c', doc('alpha', 'TTTTAAAATT'), 'c.gb');
  return { repo, service };
}

function closeAll(): void {
  for (const d of editorStore.getState().documents) editorStore.closeDocument(d.documentId);
}

beforeEach(() => {
  localStorage.clear();
  vi.mocked(downloadBlob).mockClear();
});

afterEach(closeAll);

/** The file name and the entries of the ZIP the last download was handed. */
async function lastZip() {
  const call = vi.mocked(downloadBlob).mock.calls.at(-1);
  if (call === undefined) throw new Error('nothing was downloaded');
  const [fileName, blob] = call;
  const bytes = new Uint8Array(await blob.arrayBuffer());
  return { fileName, entries: readZip(bytes).entries };
}

describe('Download as ZIP (#491, stage B)', () => {
  it('downloads the stored documents as GenBank files, same names kept apart', async () => {
    const { repo, service } = await setup();
    const listed = await repo.list();
    const name = await service.downloadStoredZip(listed);
    expect(name).toMatch(/^plasmidpop-files-\d{4}-\d{2}-\d{2}\.zip$/);
    const { fileName, entries } = await lastZip();
    expect(fileName).toBe(name);
    expect(entries.map((e) => e.path).sort()).toEqual(['alpha.gb', 'alpha_2.gb', 'beta.gb']);
    const bases = entries.map((e) =>
      parseGenBank(new TextDecoder().decode(e.data)).documents[0]?.sequence.toString(),
    );
    expect(bases.sort()).toEqual(['ACGTACGTAC', 'GGGGCCCCAA', 'TTTTAAAATT']);
  });

  it('takes only the documents given', async () => {
    const { repo, service } = await setup();
    const listed = (await repo.list()).filter((d) => d.id === 'b');
    await service.downloadStoredZip(listed);
    expect((await lastZip()).entries.map((e) => e.path)).toEqual(['beta.gb']);
  });

  it('writes a document open in a tab as it is now, not as last saved', async () => {
    const { repo, service } = await setup();
    const id = editorStore.openDocument(doc('open one', 'AAAA'), 'o.gb');
    await service.autosave();
    editorStore.apply({ type: 'insert', position: 0, text: 'CC' }, undefined, id);
    const listed = (await repo.list()).filter((d) => d.id === id);
    await service.downloadStoredZip(listed);
    const [entry] = (await lastZip()).entries;
    expect(
      parseGenBank(new TextDecoder().decode(entry?.data)).documents[0]?.sequence.toString(),
    ).toBe('CCAAAA');
  });

  it('downloads nothing, and says so, when the documents are gone', async () => {
    const { repo, service } = await setup();
    const listed = await repo.list();
    for (const d of listed) await repo.remove(d.id);
    expect(await service.downloadStoredZip(listed)).toBeNull();
    expect(downloadBlob).not.toHaveBeenCalled();
    expect(editorStore.getState().error).toMatch(/no longer in local storage/);
  });
});

describe('Open selected in tabs (#491, stage B)', () => {
  it('opens each document in a tab and leaves the first in front', async () => {
    const { service } = await setup();
    await service.openStoredMany(['b', 'a', 'c']);
    expect(editorStore.getState().documents.map((d) => d.documentId)).toEqual(['b', 'a', 'c']);
    expect(editorStore.getState().documentId).toBe('b');
  });

  it('does nothing for no documents', async () => {
    const { service } = await setup();
    await service.openStoredMany([]);
    expect(editorStore.getState().documents).toEqual([]);
  });
});
