import { pool } from './database.mjs';

try {
  await pool.query("INSERT INTO users (issuer, subject) VALUES ('archpilot:local-fast', 'dev-alice'), ('archpilot:local-fast', 'dev-bob') ON CONFLICT DO NOTHING");
  console.log('Seeded the two local-fast identities.');
} finally {
  await pool.end();
}
