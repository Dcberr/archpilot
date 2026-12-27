import { NotFoundException } from '@nestjs/common';
import { serviceCatalog, seedCatalog, seedPrices, digest, type ServiceCatalog, type PriceRow } from '@archpilot/model';
import type { Pool, PoolClient } from 'pg';

type Database = Pool | PoolClient;
type Release = { id: string; payload: unknown; published_at: Date };
const cache = new Map<string, Release>();
function freeze<T>(value: T): T {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    for (const child of Object.values(value)) freeze(child);
    Object.freeze(value);
  }
  return value;
}
async function release(db: Database, kind: string, id?: string): Promise<Release | undefined> {
  const key = kind + ':' + id;
  if (id && cache.has(key)) return cache.get(key);
  const query = id
    ? 'SELECT id,payload,published_at FROM data_releases WHERE kind=$1 AND id=$2'
    : 'SELECT r.id,r.payload,r.published_at FROM data_releases r JOIN data_release_pointers p ON p.kind=r.kind AND p.release_id=r.id WHERE r.kind=$1';
  const result = (await db.query<Release>(query, id ? [kind, id] : [kind])).rows[0];
  if (!result) return undefined;
  const pinned = kind + ':' + result.id;
  if (cache.has(pinned)) return cache.get(pinned);
  freeze(result.payload);
  if (cache.size >= 16) cache.delete(cache.keys().next().value!);
  cache.set(pinned, result);
  return result;
}

export async function catalogFor(db: Database, version?: string): Promise<ServiceCatalog> {
  if (version === serviceCatalog.version) return serviceCatalog;
  const row = await release(db, 'catalog', version);
  const catalog = row?.payload as ServiceCatalog | undefined;
  if (!catalog || catalog.version !== row?.id || !catalog.version.startsWith(serviceCatalog.version + '@')) {
    if (version) throw new NotFoundException('Catalog version not found.');
    return serviceCatalog;
  }
  return catalog;
}
export async function pricingFor(db: Database, id?: string) {
  const fallbackId = digest(seedPrices);
  const row = await release(db, 'pricing', id);
  if (!row && id && id !== fallbackId) throw new NotFoundException('Pricing snapshot not found.');
  return { id: row?.id ?? fallbackId, prices: (row?.payload ?? freeze(seedPrices)) as PriceRow[],
    publishedAt: row?.published_at ?? null, source: row ? 'published-capture' : 'bundled-capture' };
}
export async function catalogEvidence(db: Database, version?: string) {
  const catalog = await catalogFor(db, version);
  return { version: catalog.version, releaseId: catalog.version, evidence: catalog.evidence ?? seedCatalog, options: catalog.options ?? [] };
}
