import pg from 'pg';

export function databaseUrl() {
  const url = new URL(process.env.DATABASE_URL ?? 'postgresql://archpilot:archpilot@127.0.0.1:55432/archpilot');
  if (!['postgresql:', 'postgres:'].includes(url.protocol) ||
      !['127.0.0.1', '[::1]'].includes(url.hostname) || url.search || url.hash) {
    throw new Error('A loopback-only PostgreSQL URL without query overrides is required');
  }
  return url.href;
}

export const pool = new pg.Pool({ connectionString: databaseUrl(), connectionTimeoutMillis: 3000 });
