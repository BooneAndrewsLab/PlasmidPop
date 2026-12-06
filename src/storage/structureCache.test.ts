// @vitest-environment jsdom
import 'fake-indexeddb/auto';

import { zipSync } from 'fflate';
import { describe, expect, it, vi } from 'vitest';

import { readZip } from '@/io';

import { createBackup, restoreBackup } from './backup';
import { PlasmidPopDb } from './db';
import { DocumentRepository } from './documentRepository';
import {
  STRUCTURE_CACHE_MAX_MODELS,
  clearStructureCache,
  getCachedModel,
  putCachedModel,
  structureCacheStats,
} from './structureCache';

let counter = 0;
const fresh = (): PlasmidPopDb => new PlasmidPopDb(`structure-${Date.now()}-${counter++}`);

const model = (accession: string, entryId = `AF-${accession}-F1`) => ({
  accession,
  entryId,
  sequence: 'MKG',
  uniprotStart: 1,
  pdbUrl: `https://alphafold.ebi.ac.uk/files/${entryId}-model_v6.pdb`,
  description: 'Globin',
  organism: 'Homo sapiens',
});
const PDB = 'ATOM  1  N   MET A   1       0.0   0.0   0.0  1.00 98.00           N\nEND\n';

describe('the AlphaFold model cache (#502)', () => {
  it('gives back what was kept, and nothing for an accession not seen', async () => {
    const db = fresh();
    expect(await getCachedModel('P1', db)).toBeNull();
    expect(await putCachedModel(model('P1'), PDB, db, 5)).toBe(true);
    expect(await getCachedModel('P1', db)).toEqual({
      model: model('P1'),
      pdb: PDB,
      storedAt: 5,
    });
    expect(await getCachedModel('P2', db)).toBeNull();
    expect(await structureCacheStats(db)).toEqual({ models: 1, bytes: PDB.length });
  });

  it('keeps one model version per accession: a new entryId replaces the old', async () => {
    const db = fresh();
    await putCachedModel(model('P1', 'AF-P1-F1'), PDB, db, 1);
    await putCachedModel(model('P1', 'AF-P1-F2'), PDB + 'X', db, 2);
    expect(await db.structureCache.count()).toBe(1);
    expect((await getCachedModel('P1', db))?.model.entryId).toBe('AF-P1-F2');
  });

  it('evicts the model used longest ago when over the count cap', async () => {
    const db = fresh();
    await putCachedModel(model('A'), PDB, db, 1, { maxModels: 2 });
    await putCachedModel(model('B'), PDB, db, 2, { maxModels: 2 });
    await getCachedModel('A', db, 3); // A is now newer than B
    await putCachedModel(model('C'), PDB, db, 4, { maxModels: 2 });
    expect((await db.structureCache.toArray()).map((r) => r.accession).sort()).toEqual(['A', 'C']);
  });

  it('evicts to the byte cap, and does not keep a model bigger than the cap', async () => {
    const db = fresh();
    const big = 'A'.repeat(60);
    await putCachedModel(model('A'), big, db, 1, { maxBytes: 100 });
    await putCachedModel(model('B'), big, db, 2, { maxBytes: 100 });
    expect((await db.structureCache.toArray()).map((r) => r.accession)).toEqual(['B']);
    expect(await putCachedModel(model('C'), 'A'.repeat(101), db, 3, { maxBytes: 100 })).toBe(false);
    expect(await db.structureCache.count()).toBe(1);
  });

  it('has a default cap of 50 models', async () => {
    expect(STRUCTURE_CACHE_MAX_MODELS).toBe(50);
    const db = fresh();
    for (let i = 0; i < 52; i++) await putCachedModel(model(`P${i}`), PDB, db, i);
    expect(await db.structureCache.count()).toBe(50);
    expect(await getCachedModel('P0', db)).toBeNull();
    expect(await getCachedModel('P51', db)).not.toBeNull();
  });

  it('clears', async () => {
    const db = fresh();
    await putCachedModel(model('P1'), PDB, db);
    expect(await clearStructureCache(db)).toBe(true);
    expect(await structureCacheStats(db)).toEqual({ models: 0, bytes: 0 });
  });

  it('fails soft when IndexedDB fails (quota, private window)', async () => {
    const db = fresh();
    vi.spyOn(db.structureCache, 'where').mockImplementation(() => {
      throw new Error('QuotaExceededError');
    });
    vi.spyOn(db, 'transaction').mockRejectedValue(new Error('QuotaExceededError'));
    expect(await getCachedModel('P1', db)).toBeNull();
    expect(await putCachedModel(model('P1'), PDB, db)).toBe(false);
    vi.spyOn(db.structureCache, 'toArray').mockRejectedValue(new Error('x'));
    expect(await structureCacheStats(db)).toEqual({ models: 0, bytes: 0 });
    vi.spyOn(db.structureCache, 'clear').mockRejectedValue(new Error('x'));
    expect(await clearStructureCache(db)).toBe(false);
  });
});

describe('the cache and backups (#502)', () => {
  it('is not in a backup, and a backup file naming it is not restored into it', async () => {
    const db = fresh();
    const repo = new DocumentRepository(db);
    await repo.putMyParts([
      { id: 'a', name: 'pA', type: 'promoter', sequence: 'ACGT', notes: '', origin: 'My parts' },
    ]);
    await putCachedModel(model('P1'), PDB, db);
    const { bytes, manifest } = await createBackup(db, 1);
    expect(readZip(bytes).entries.map((e) => e.path)).not.toContain('tables/structureCache.json');
    expect(Object.keys(manifest.tables)).not.toContain('structureCache');
    expect(JSON.stringify(manifest)).not.toContain('P1');

    const target = fresh();
    const forged = zipSync({
      'plasmidpop-backup.json': new TextEncoder().encode(
        JSON.stringify({ ...manifest, tables: {} }),
      ),
      'tables/structureCache.json': new TextEncoder().encode(
        JSON.stringify([{ id: 'P1|x', accession: 'P1' }]),
      ),
    });
    await restoreBackup(forged, target);
    expect(await target.structureCache.count()).toBe(0);
  });
});

describe('the database upgrade to version 18 (#502)', () => {
  it('opens a version-17 database, keeps its documents, and adds an empty cache', async () => {
    const name = `v17-${Date.now()}-${counter++}`;
    const seed = indexedDB.open(name, 170);
    seed.onupgradeneeded = () => {
      const docs = seed.result.createObjectStore('documents', { keyPath: 'id' });
      docs.createIndex('updatedAt', 'updatedAt');
    };
    const old = await new Promise<IDBDatabase>((resolve, reject) => {
      seed.onsuccess = () => {
        resolve(seed.result);
      };
      seed.onerror = () => {
        reject(seed.error ?? new Error('open failed'));
      };
    });
    old.close();
    const db = new PlasmidPopDb(name);
    expect(await db.structureCache.count()).toBe(0);
    await putCachedModel(model('P1'), PDB, db);
    expect(await getCachedModel('P1', db)).not.toBeNull();
    expect(db.verno).toBe(18);
    expect(db.tables.map((t) => t.name)).toContain('documents');
  });
});
