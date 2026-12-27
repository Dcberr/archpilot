export class ApiError extends Error {
  constructor(readonly status: number, readonly result: { message?: string; code?: string; details?: unknown }) {
    super(result.message ?? 'Yêu cầu thất bại.');
  }
}
export async function studioApi<T>(path: string, token: string, method = 'GET', input?: unknown, key?: string): Promise<T> {
  const headers = new Headers({ Authorization: 'Bearer ' + token });
  if (input !== undefined) headers.set('Content-Type', 'application/json');
  if (key) headers.set('Idempotency-Key', key);
  const response = await fetch('/api/v1' + path, {
    method, headers, cache: 'no-store', body: input === undefined ? undefined : JSON.stringify(input),
  });
  const body = await response.json();
  if (!response.ok) throw new ApiError(response.status, body);
  return body as T;
}
