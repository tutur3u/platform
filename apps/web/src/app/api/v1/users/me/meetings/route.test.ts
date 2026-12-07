vi.mock('server-only', () => ({}));

import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  load: vi.fn(),
  captured: { options: undefined as unknown },
}));

vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: async () => ({ kind: 'admin' }),
}));
vi.mock('next/server', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/server')>()),
  connection: async () => {},
}));
// The wrapper owns suspension, IP-block, abuse and rate-limit checks; the
// route must reach its handler only through it.
vi.mock('@/lib/api-auth', () => ({
  withSessionAuth: (
    handler: (
      request: Request,
      context: { user: { id: string }; supabase: unknown }
    ) => Promise<Response>,
    options: unknown
  ) => {
    mocks.captured.options = options;
    return (request: Request) =>
      handler(request, {
        supabase: { kind: 'session' },
        user: { id: 'actor' },
      });
  },
}));
vi.mock('./member-meetings', () => ({ loadMemberMeetings: mocks.load }));

import { GET } from './route';

const request = (query = '') =>
  new NextRequest(`https://example.test/api/v1/users/me/meetings${query}`);

beforeEach(() => {
  mocks.load.mockReset();
  mocks.load.mockResolvedValue({ meetings: [], ok: true, totalCount: 0 });
});

describe('GET /api/v1/users/me/meetings', () => {
  it('runs behind the session wrapper for the Meet app with a read rate limit', () => {
    expect(mocks.captured.options).toEqual({
      allowAppSessionAuth: { targetApp: 'meet' },
      rateLimit: { maxRequests: 120, windowMs: 60_000 },
    });
  });

  it('scopes the read to the authenticated caller and is never cached', async () => {
    const response = await GET(request('?filter=past&page=2&pageSize=20'));
    expect(response.status).toBe(200);
    expect(response.headers.get('Cache-Control')).toBe('private, no-store');
    expect(mocks.load).toHaveBeenCalledWith(
      expect.objectContaining({
        db: { kind: 'session' },
        filter: 'past',
        page: 2,
        pageSize: 20,
        userId: 'actor',
      })
    );
    expect(await response.json()).toMatchObject({
      filter: 'past',
      meetings: [],
      page: 2,
      totalCount: 0,
    });
  });

  it.each([
    '?filter=all',
    '?page=0',
    '?page=1001',
    '?page=1e30',
    '?page=1.5',
    '?page=-1',
    '?pageSize=101',
  ])('rejects %s without reading and without caching', async (query) => {
    const response = await GET(request(query));
    expect(response.status).toBe(400);
    expect(response.headers.get('Cache-Control')).toBe('private, no-store');
    expect(mocks.load).not.toHaveBeenCalled();
  });

  it('accepts the last allowed page', async () => {
    expect((await GET(request('?page=1000'))).status).toBe(200);
  });

  it('reports a failed membership lookup instead of an empty list', async () => {
    mocks.load.mockResolvedValue({ ok: false, reason: 'memberships' });
    const response = await GET(request());
    expect(response.status).toBe(500);
    expect(response.headers.get('Cache-Control')).toBe('private, no-store');
  });
});
