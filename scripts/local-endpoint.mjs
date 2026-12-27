export function localEndpoint(value) {
  const url = new URL(value);
  if (url.protocol !== 'http:' || !['127.0.0.1', '[::1]'].includes(url.hostname) ||
      url.username || url.password || url.pathname !== '/' || url.search || url.hash) {
    throw new Error('A literal loopback HTTP origin is required');
  }
  return url.origin;
}

export const flociEndpoint = localEndpoint(process.env.FLOCI_ENDPOINT ?? 'http://127.0.0.1:4566');
export const flociSdk = {
  endpoint: flociEndpoint,
  region: 'us-east-1',
  credentials: { accessKeyId: 'test', secretAccessKey: 'test' },
  maxAttempts: 1,
};
