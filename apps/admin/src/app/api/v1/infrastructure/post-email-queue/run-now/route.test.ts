import { NextRequest, NextResponse } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { fetchMock, requireRootAdminMock } = vi.hoisted(() => ({
  fetchMock: vi.fn(),
  requireRootAdminMock: vi.fn(),
}));

vi.mock('@tuturuuu/internal-api/client', () => ({
  getConfiguredInternalApiBaseUrl: () => 'https://web.example.test',
}));

vi.mock('../auth', () => ({
  requirePostEmailQueueRootAdmin: requireRootAdminMock,
}));

import { POST } from './route';

describe('post email queue run-now route', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubGlobal('fetch', fetchMock);
    vi.stubEnv('CRON_SECRET', 'server-cron-secret');
    vi.stubEnv('VERCEL_CRON_SECRET', '');
    requireRootAdminMock.mockResolvedValue({ user: { id: 'root-user' } });
    fetchMock.mockResolvedValue(
      NextResponse.json({
        claimed: 1,
        ok: true,
        processed: 1,
      })
    );
  });

  afterEach(() => vi.unstubAllGlobals());

  it('uses the server cron secret and clamps operator-provided limits', async () => {
    const response = await POST(
      new NextRequest(
        'http://localhost/api/v1/infrastructure/post-email-queue/run-now',
        {
          body: JSON.stringify({ limit: 9999, sendLimit: 9999 }),
          headers: { 'content-type': 'application/json' },
          method: 'POST',
        }
      )
    );

    expect(response.status).toBe(200);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, options] = fetchMock.mock.calls[0] ?? [];
    expect(url.origin).toBe('https://web.example.test');
    expect(url.pathname).toBe('/api/cron/process-post-email-queue');
    expect(options).toMatchObject({
      headers: { Authorization: 'Bearer server-cron-secret' },
      redirect: 'error',
    });
    expect(url.searchParams.get('limit')).toBe('500');
    expect(url.searchParams.get('sendLimit')).toBe('200');
    expect(url.searchParams.get('debug')).toBe('1');
  });
});
