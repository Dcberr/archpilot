import { readdir, readFile } from 'node:fs/promises';
import { pool } from './database.mjs';

try {
  const db = await pool.connect();
  try {
    await db.query('BEGIN');
    await db.query('SELECT pg_advisory_xact_lock(370100)');
    await db.query('CREATE TABLE IF NOT EXISTS schema_migrations (name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())');
    const migrations = new URL('../db/migrations/', import.meta.url);
    for (const name of (await readdir(migrations)).filter(name => name.endsWith('.sql')).sort()) {
      if ((await db.query('SELECT 1 FROM schema_migrations WHERE name = $1', [name])).rowCount) continue;
      await db.query(await readFile(new URL(name, migrations), 'utf8'));
      await db.query('INSERT INTO schema_migrations(name) VALUES ($1)', [name]);
      console.log('Applied', name);
    }
    await db.query('COMMIT');
    console.log((await db.query("SELECT extversion, '[1,2]'::vector <-> '[1,3]'::vector AS distance FROM pg_extension WHERE extname = 'vector'")).rows[0]);
  } catch (error) {
    await db.query('ROLLBACK');
    throw error;
  } finally {
    db.release();
  }
} finally {
  await pool.end();
}
