import { UnauthorizedException } from '@nestjs/common';
import { createRemoteJWKSet, jwtVerify } from 'jose';
import type { Pool } from 'pg';
import type { AppConfig } from './config.js';

export function identity(config: AppConfig, pool: Pool) {
  const jwks = config.profile === 'local-integration'
    ? createRemoteJWKSet(new URL(config.issuer + '/.well-known/jwks.json'), { timeoutDuration: 3000 })
    : undefined;

  return async (header: string | undefined): Promise<string> => {
    const token = header?.match(/^Bearer ([^\s]+)$/i)?.[1];
    if (!token) throw new UnauthorizedException('Bearer token required.');
    let subject: string;
    let issuer: string;
    if (config.profile === 'local-fast') {
      if (token !== 'dev-alice' && token !== 'dev-bob') throw new UnauthorizedException('Invalid local identity.');
      subject = token;
      issuer = 'archpilot:local-fast';
    } else {
      issuer = config.issuer;
      try {
        const { payload } = await jwtVerify(token, jwks!, {
          issuer, algorithms: ['RS256'], requiredClaims: ['sub', 'exp', 'iat'],
        });
        if (payload.token_use !== 'access' || payload.client_id !== config.clientId ||
            typeof payload.sub !== 'string' || typeof payload.scope !== 'string' ||
            !payload.scope.split(' ').includes('openid')) throw new Error('Invalid access token claims.');
        subject = payload.sub;
      } catch {
        throw new UnauthorizedException('Invalid or expired Floci access token.');
      }
    }
    const { rows } = await pool.query<{ id: string }>(
      'INSERT INTO users (issuer, subject) VALUES ($1, $2) ON CONFLICT (issuer, subject) DO UPDATE SET subject = EXCLUDED.subject RETURNING id',
      [issuer, subject],
    );
    return rows[0].id;
  };
}
