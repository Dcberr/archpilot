import { spawn } from 'node:child_process';

const profile = process.argv[2];
if (profile !== 'local-fast' && profile !== 'local-integration') throw new Error('Unsupported dev profile.');
const child = spawn('pnpm', ['--parallel', '--filter', './apps/*', 'dev'], {
  stdio: 'inherit', env: { ...process.env, APP_PROFILE: profile, NEXT_TELEMETRY_DISABLED: '1' },
});
child.on('exit', code => { process.exitCode = code ?? 1; });
for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => child.kill(signal));
