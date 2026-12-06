import { type PlasmidPopDb, type StoredStructureModel, getDb } from './db';

/**
 * The cache of AlphaFold models (#502, item 304). A model seen once opens
 * again with no request, offline too. It holds public third-party data only
 * (the prediction record's fields and the PDB text), never a sequence of the
 * user's, so it is left out of backups (`backup.ts` lists its tables) and out
 * of the document list.
 *
 * A cached model is used as it is (a model is a published version, and the
 * viewer's Refresh asks the AlphaFold DB again). The cache is capped, and the
 * model opened longest ago goes first. Every function fails soft: a private
 * window, a full disk or a blocked database makes the cache empty, and the
 * caller falls back to the network.
 */

export const STRUCTURE_CACHE_MAX_MODELS = 50;
export const STRUCTURE_CACHE_MAX_BYTES = 100 * 1024 * 1024;

export type CachedModel = Pick<StoredStructureModel, 'model' | 'pdb' | 'storedAt'>;

const idOf = (accession: string, entryId: string): string => `${accession}|${entryId}`;

/** The newest cached model of `accession`, marked as just used; null when there is none or the store fails. */
export async function getCachedModel(
  accession: string,
  db: PlasmidPopDb = getDb(),
  now = Date.now(),
): Promise<CachedModel | null> {
  try {
    const rows = await db.structureCache.where('accession').equals(accession).toArray();
    const row = rows.sort((a, b) => b.storedAt - a.storedAt)[0];
    if (row === undefined) return null;
    await db.structureCache.update(row.id, { lastUsedAt: now }).catch(() => 0);
    return { model: row.model, pdb: row.pdb, storedAt: row.storedAt };
  } catch {
    return null;
  }
}

/**
 * Evicts, oldest use first, until at most `maxModels` rows and `maxBytes`
 * remain (the newest row is always kept).
 */
export async function evictStructureCache(
  db: PlasmidPopDb = getDb(),
  maxModels = STRUCTURE_CACHE_MAX_MODELS,
  maxBytes = STRUCTURE_CACHE_MAX_BYTES,
): Promise<void> {
  const rows = await db.structureCache.orderBy('lastUsedAt').toArray();
  let count = rows.length;
  let bytes = rows.reduce((n, r) => n + r.size, 0);
  const drop: string[] = [];
  for (const row of rows.slice(0, -1)) {
    if (count <= maxModels && bytes <= maxBytes) break;
    drop.push(row.id);
    count -= 1;
    bytes -= row.size;
  }
  if (drop.length > 0) await db.structureCache.bulkDelete(drop);
}

/**
 * Keeps a model (replacing older versions of the same accession), then
 * evicts to the cap. Returns whether it was kept; a quota error or a failing
 * IndexedDB returns false and is otherwise silent.
 */
export async function putCachedModel(
  model: StoredStructureModel['model'],
  pdb: string,
  db: PlasmidPopDb = getDb(),
  now = Date.now(),
  limits: { readonly maxModels?: number; readonly maxBytes?: number } = {},
): Promise<boolean> {
  try {
    const id = idOf(model.accession, model.entryId);
    if (pdb.length > (limits.maxBytes ?? STRUCTURE_CACHE_MAX_BYTES)) return false;
    await db.transaction('rw', db.structureCache, async () => {
      const older = await db.structureCache
        .where('accession')
        .equals(model.accession)
        .primaryKeys();
      await db.structureCache.bulkDelete(older.filter((k) => k !== id));
      await db.structureCache.put({
        id,
        accession: model.accession,
        entryId: model.entryId,
        model,
        pdb,
        size: pdb.length,
        storedAt: now,
        lastUsedAt: now,
      });
      await evictStructureCache(db, limits.maxModels, limits.maxBytes);
    });
    return true;
  } catch {
    return false;
  }
}

export interface StructureCacheStats {
  readonly models: number;
  readonly bytes: number;
}

/** How many models are cached and their size; zero when the store fails. */
export async function structureCacheStats(
  db: PlasmidPopDb = getDb(),
): Promise<StructureCacheStats> {
  try {
    const rows = await db.structureCache.toArray();
    return { models: rows.length, bytes: rows.reduce((n, r) => n + r.size, 0) };
  } catch {
    return { models: 0, bytes: 0 };
  }
}

/** Empties the cache; returns whether it worked. */
export async function clearStructureCache(db: PlasmidPopDb = getDb()): Promise<boolean> {
  try {
    await db.structureCache.clear();
    return true;
  } catch {
    return false;
  }
}
