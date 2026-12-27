import { mkdir, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import {
  AdminCreateUserCommand, AdminGetUserCommand, AdminSetUserPasswordCommand, CognitoIdentityProviderClient,
  CreateUserPoolClientCommand, CreateUserPoolCommand, ListUserPoolClientsCommand, ListUserPoolsCommand,
} from '@aws-sdk/client-cognito-identity-provider';
import { flociEndpoint, flociSdk, localEndpoint } from './local-endpoint.mjs';

const client = new CognitoIdentityProviderClient(flociSdk);
const app = localEndpoint(process.env.APP_ORIGIN ?? 'http://127.0.0.1:3000');
const poolName = 'archpilot-sprint-02';
const clientName = 'archpilot-web-' + new URL(app).port;
const pools = await client.send(new ListUserPoolsCommand({ MaxResults: 60 }));
const pool = pools.UserPools?.find(item => item.Name === poolName) ??
  (await client.send(new CreateUserPoolCommand({ PoolName: poolName }))).UserPool;
const clients = await client.send(new ListUserPoolClientsCommand({ UserPoolId: pool.Id, MaxResults: 60 }));
const appClient = clients.UserPoolClients?.find(item => item.ClientName === clientName) ??
  (await client.send(new CreateUserPoolClientCommand({
    UserPoolId: pool.Id, ClientName: clientName, GenerateSecret: false, SupportedIdentityProviders: ['COGNITO'],
    AllowedOAuthFlowsUserPoolClient: true, AllowedOAuthFlows: ['code'], AllowedOAuthScopes: ['openid'],
    CallbackURLs: [app + '/auth/callback'], LogoutURLs: [app + '/projects'],
  }))).UserPoolClient;
const issuer = flociEndpoint + '/' + pool.Id;
const discovery = await fetch(issuer + '/.well-known/openid-configuration', { redirect: 'error' });
if (!discovery.ok) throw new Error('Floci OIDC discovery failed.');
const metadata = await discovery.json();
if (metadata.issuer !== issuer || !metadata.code_challenge_methods_supported?.includes('S256')) {
  throw new Error('Floci OIDC issuer or PKCE discovery mismatch.');
}
for (const user of ['alice', 'bob']) {
  try {
    await client.send(new AdminGetUserCommand({ UserPoolId: pool.Id, Username: user }));
  } catch (error) {
    if (error.name !== 'UserNotFoundException') throw error;
    await client.send(new AdminCreateUserCommand({ UserPoolId: pool.Id, Username: user, MessageAction: 'SUPPRESS' }));
    await client.send(new AdminSetUserPasswordCommand({
      UserPoolId: pool.Id, Username: user, Password: 'ArchPilot-Local-02!', Permanent: true,
    }));
  }
}
const envFile = process.env.FLOCI_ENV_FILE ?? '.local/floci.env';
await mkdir(dirname(envFile), { recursive: true });
await writeFile(envFile, [
  'APP_PROFILE=local-integration',
  'COGNITO_ISSUER=' + issuer,
  'COGNITO_CLIENT_ID=' + appClient.ClientId,
  'COGNITO_OAUTH_BASE=' + flociEndpoint + '/cognito-idp',
  '',
].join('\n'), { mode: 0o600 });
console.log('Seeded local Cognito and verified OIDC discovery.');
