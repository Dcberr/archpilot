function loopbackUrl(value: string, protocol: string) {
  const url = new URL(value);
  if (url.protocol !== protocol || !['127.0.0.1', '[::1]'].includes(url.hostname) || url.search || url.hash) {
    throw new Error('Expected a literal loopback endpoint without query overrides.');
  }
  if (protocol === 'http:' && (url.username || url.password)) throw new Error('HTTP credentials are unsupported.');
  return url;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env) {
  const profile = env.APP_PROFILE ?? 'local-fast';
  if (profile !== 'local-fast' && profile !== 'local-integration') {
    throw new Error('Select local-fast or local-integration. AWS staging is not implemented.');
  }
  const port = Number(env.API_PORT ?? 18081);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Invalid API_PORT.');
  const app = loopbackUrl(env.APP_ORIGIN ?? 'http://127.0.0.1:3000', 'http:');
  if (app.pathname !== '/') throw new Error('APP_ORIGIN must be an origin.');
  const db = new URL(env.DATABASE_URL ?? 'postgresql://archpilot:archpilot@127.0.0.1:55432/archpilot');
  if (!['postgresql:', 'postgres:'].includes(db.protocol)) throw new Error('Invalid database protocol.');
  const databaseUrl = loopbackUrl(db.href, db.protocol).href;
  if (profile === 'local-fast') return { profile, port, databaseUrl, appOrigin: app.origin } as const;
  if (!env.COGNITO_ISSUER || !env.COGNITO_CLIENT_ID || !env.COGNITO_OAUTH_BASE) {
    throw new Error('Run the Floci seed and configure COGNITO_ISSUER, COGNITO_CLIENT_ID and COGNITO_OAUTH_BASE.');
  }
  const floci = loopbackUrl(env.FLOCI_ENDPOINT ?? 'http://127.0.0.1:4566', 'http:');
  const issuer = loopbackUrl(env.COGNITO_ISSUER, 'http:');
  const oauth = loopbackUrl(env.COGNITO_OAUTH_BASE, 'http:');
  const ollama = loopbackUrl(env.OLLAMA_BASE_URL ?? 'http://127.0.0.1:11434', 'http:');
  if (issuer.origin !== floci.origin || oauth.origin !== floci.origin || issuer.pathname.endsWith('/')) {
    throw new Error('Cognito issuer and OAuth base must use the configured Floci origin.');
  }
  for (const model of [env.OLLAMA_CHAT_MODEL, env.OLLAMA_EMBED_MODEL]) {
    if (model && /cloud/i.test(model)) throw new Error('Use a local Ollama model.');
  }
  return {
    profile, port, databaseUrl, appOrigin: app.origin,
    issuer: issuer.href, clientId: env.COGNITO_CLIENT_ID, oauthBase: oauth.href.replace(/\/$/, ''),
    ollamaBase: ollama.origin,
  } as const;
}
export type AppConfig = ReturnType<typeof loadConfig>;
