import { fileURLToPath } from 'node:url';

const apiPort = process.env.API_PORT ?? '18081';
export default {
  turbopack: { root: fileURLToPath(new URL('../..', import.meta.url)) },
  async rewrites() {
    return [{ source: '/api/v1/:path*', destination: `http://127.0.0.1:${apiPort}/api/v1/:path*` }];
  },
};
