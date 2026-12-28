import { readFile } from 'node:fs/promises';
import { pool } from './database.mjs';
import { digest, ruleManifest } from '../packages/model/index.mjs';
import { seedPrices } from '../packages/model/pricing.mjs';
import { seedCatalog, seedOptions, validateCandidate, buildCatalogRelease } from '../packages/model/releases.mjs';

try {
  const candidate = validateCandidate(process.argv[2]
    ? JSON.parse(await readFile(process.argv[2], 'utf8')) : { prices: seedPrices, catalog: seedCatalog, options: seedOptions });
  const db = await pool.connect();
  try {
    await db.query('BEGIN');
    await db.query('SELECT pg_advisory_xact_lock(370101)');
    const entries = [['pricing', candidate.prices], ['catalog', buildCatalogRelease(candidate)]];
    for (const [kind, payload] of entries) {
      const id = kind === 'catalog' ? payload.version : digest(payload);
      await db.query('INSERT INTO data_releases(kind,id,payload) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING', [kind,id,JSON.stringify(payload)]);
      await db.query('INSERT INTO data_release_pointers(kind,release_id) VALUES ($1,$2) ON CONFLICT(kind) DO UPDATE SET release_id=EXCLUDED.release_id', [kind,id]);
    }
    const checksum = digest(ruleManifest);
    await db.query('INSERT INTO ruleset_versions(id,manifest,checksum) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING',[ruleManifest.version,JSON.stringify(ruleManifest),checksum]);
    const existing = (await db.query('SELECT checksum FROM ruleset_versions WHERE id=$1',[ruleManifest.version])).rows[0];
    if (existing.checksum !== checksum) throw new Error('Ruleset version already published with a different manifest.');
    for (const rule of ruleManifest.rules) await db.query('INSERT INTO rule_definitions(ruleset_id,rule_id,definition) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING',[ruleManifest.version,rule.id,JSON.stringify(rule)]);
    await db.query('COMMIT');
    console.log('Published ruleset',ruleManifest.version,ruleManifest.rules.length,checksum);
    console.log('Published pricing and schema evidence', entries.map(([kind, payload]) => ({kind, id: kind === 'catalog' ? payload.version : digest(payload), rows: kind === 'catalog' ? payload.evidence.length : payload.length})));
  } catch (error) {
    await db.query('ROLLBACK');
    throw error;
  } finally { db.release(); }
} finally { await pool.end(); }
