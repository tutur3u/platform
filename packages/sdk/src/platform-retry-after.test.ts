import { createInternalApiClient } from '@tuturuuu/internal-api/client';
import { describe, expect, it, vi } from 'vitest';
import { TuturuuuUserClient } from './platform';

const limited = () =>
  new Response('{"error":"Too Many Requests"}', {
    headers: { 'Retry-After': '0' },
    status: 429,
  });

function cliClient(responses: Response[]) {
  const fetchMock = vi.fn<typeof fetch>(
    async () => responses.shift() ?? Response.json({ ok: true })
  );
  const user = new TuturuuuUserClient({
    accessToken: 'ttr_app_access-token',
    baseUrl: 'https://tuturuuu.com',
    fetch: fetchMock,
  });
  return {
    api: createInternalApiClient(user.getClientOptions()),
    fetchMock,
  };
}

// The path ttr uses: TuturuuuUserClient options inside the internal API
// client, whose single Retry-After layer must bound every request (GH-1677).
describe('TuturuuuUserClient Retry-After through the internal API client', () => {
  it('sends a limited read at most three times and returns the last 429', async () => {
    const { api, fetchMock } = cliClient([limited(), limited(), limited()]);
    const response = await api.fetch('/api/v1/workspaces', { method: 'GET' });
    expect(response.status).toBe(429);
    expect(fetchMock).toHaveBeenCalledTimes(3);
    for (const [, init] of fetchMock.mock.calls)
      expect(new Headers(init?.headers).get('authorization')).toBe(
        'Bearer ttr_app_access-token'
      );
  });

  it('returns the success after a Retry-After wait', async () => {
    const { api, fetchMock } = cliClient([limited()]);
    const response = await api.fetch('/api/v1/workspaces');
    expect(response.status).toBe(200);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it.each([
    ['GET', '/api/v1/workspaces/ws/tasks/schedule-batch'],
    ['POST', '/api/v1/workspaces/ws/tasks/bulk'],
    ['POST', '/api/v1/workspaces/ws/tasks'],
    ['PATCH', '/api/v1/workspaces/ws/tasks/task-id'],
  ])('sends a %s to %s once', async (method, path) => {
    const { api, fetchMock } = cliClient([limited()]);
    const response = await api.fetch(path, {
      method,
      ...(method === 'GET' ? {} : { body: '{}' }),
    });
    expect(response.status).toBe(429);
    expect(fetchMock).toHaveBeenCalledOnce();
  });
});
