import { createClient } from '@supabase/supabase-js';
import type { Database } from '@tuturuuu/types';
import { ROOT_WORKSPACE_ID } from '@tuturuuu/utils/constants';
import { NextRequest, NextResponse } from 'next/server';
import { beforeEach, expect, it, vi } from 'vitest';

const actorId = '8ea00000-0000-4000-8000-000000000001';
const mocks = vi.hoisted(() => ({
  admin: vi.fn(),
  fetch: vi.fn<(input: RequestInfo | URL) => Promise<Response>>(),
  mfa: vi.fn(),
  permissions: vi.fn(),
  rateLimit: vi.fn(),
  room: vi.fn(),
  sessionRefusal: vi.fn(),
}));

vi.mock('next/server', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/server')>()),
  connection: async () => {},
}));
vi.mock('@/lib/api-auth', () => ({
  withSessionAuth:
    (
      handle: (
        request: NextRequest,
        context: unknown,
        params: unknown
      ) => unknown
    ) =>
    async (request: NextRequest, route: { params: Promise<unknown> }) =>
      mocks.sessionRefusal() ??
      handle(request, { user: { id: actorId } }, await route.params),
}));
vi.mock('@/lib/rate-limit', () => ({ checkRateLimitRedis: mocks.rateLimit }));
vi.mock('@tuturuuu/utils/workspace-helper', () => ({
  getPermissions: mocks.permissions,
}));
vi.mock('@tuturuuu/utils/required-mfa-request', () => ({
  checkRequiredAccountMfa: mocks.mfa,
}));
vi.mock('@tuturuuu/utils/meet-event-rooms-server', () => ({
  readMeetEventRooms: mocks.room,
}));
vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: mocks.admin,
}));

import { GET } from './[slug]/route';

function lookup(query?: string, extraQuery = '') {
  const url = new URL(
    'https://tuturuuu.com/api/v1/admin/meet/event-rooms/people'
  );
  if (query !== undefined) url.searchParams.set('query', query);
  url.search += extraQuery;
  return GET(new NextRequest(url), {
    params: Promise.resolve({ slug: 'people' }),
  });
}

beforeEach(() => {
  vi.resetAllMocks();
  mocks.permissions.mockResolvedValue({
    membershipType: 'MEMBER',
    containsPermission: (permission: string) => permission === 'admin',
  });
  mocks.mfa.mockResolvedValue({ status: 'allowed' });
  mocks.rateLimit.mockResolvedValue({ allowed: true });
  mocks.admin.mockResolvedValue(
    createClient<Database>(
      'https://directory.example.test',
      'fixture-service-key',
      {
        auth: { persistSession: false, autoRefreshToken: false },
        global: { fetch: mocks.fetch },
      }
    )
  );
  mocks.fetch.mockImplementation(async () => Response.json([]));
  mocks.room.mockResolvedValue(null);
});

it('checks the admin session, root permission and MFA before directory access', async () => {
  mocks.sessionRefusal.mockReturnValueOnce(
    NextResponse.json({}, { status: 401 })
  );
  expect((await lookup('ada')).status).toBe(401);
  expect(mocks.permissions).not.toHaveBeenCalled();

  mocks.permissions.mockResolvedValueOnce({
    membershipType: 'MEMBER',
    containsPermission: () => false,
  });
  expect((await lookup('ada')).status).toBe(403);
  expect(mocks.permissions).toHaveBeenCalledWith({
    user: { id: actorId },
    wsId: ROOT_WORKSPACE_ID,
  });
  expect(mocks.mfa).not.toHaveBeenCalled();

  const untrusted = await GET(
    new NextRequest(
      'https://tuturuuu.com/api/v1/admin/meet/event-rooms/people?query=ada',
      {
        headers: { authorization: 'Bearer untrusted' },
      }
    ),
    { params: Promise.resolve({ slug: 'people' }) }
  );
  expect(untrusted.status).toBe(401);

  mocks.mfa.mockResolvedValueOnce({ status: 'required' });
  expect(await (await lookup('ada')).json()).toEqual({ error: 'mfa_required' });
  expect(mocks.rateLimit).not.toHaveBeenCalled();
  expect(mocks.admin).not.toHaveBeenCalled();
});

it.each(['', '  ab  ', 'a'.repeat(161), '***', 'a\u0000da'])(
  'rejects invalid search text %j before touching the directory',
  async (query) => {
    const response = await lookup(query);
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: 'invalid_input' });
    expect(mocks.admin).not.toHaveBeenCalled();
  }
);

it('keeps the people slug available for ordinary room detail reads', async () => {
  expect(await (await lookup()).json()).toEqual({ error: 'not_found' });
  expect(mocks.room).toHaveBeenCalledWith({ p_slug: 'people' });
  expect(mocks.fetch).not.toHaveBeenCalled();
});

it('blocks directory reads when the account is rate limited or the limiter is unavailable', async () => {
  mocks.rateLimit.mockResolvedValueOnce({
    allowed: false,
    reset: Math.floor(Date.now() / 1000) + 60,
  });
  const response = await lookup('ada');
  expect(response.status).toBe(429);
  expect(response.headers.get('Retry-After')).toMatch(/^\d+$/u);
  expect(await response.json()).toEqual({ error: 'rate_limited' });
  expect(mocks.rateLimit).toHaveBeenCalledWith(
    `meet:event-room-people:${actorId}`,
    { maxRequests: 30, windowMs: 60_000 },
    { failClosed: true }
  );

  mocks.rateLimit.mockResolvedValueOnce({ allowed: false, unavailable: true });
  expect((await lookup('ada')).status).toBe(503);
  expect(mocks.admin).not.toHaveBeenCalled();
});

it('queries literal email and display-name matches and returns only 20 unique account projections', async () => {
  const accounts = Array.from({ length: 40 }, (_, index) => ({
    user_id: `8ea00000-0000-4000-8000-${String(index).padStart(12, '0')}`,
    email: `ada-${index}@example.test`,
    users: { display_name: `Ada ${index}`, bio: 'private fixture' },
    new_email: 'private@example.test',
  }));
  mocks.fetch.mockImplementation(async (input) => {
    expect(input).toBeTypeOf('string');
    const { pathname, searchParams } = new URL(String(input));
    expect(pathname).toBe('/rest/v1/user_private_details');
    expect(searchParams.get('select')).toBe(
      'user_id,email,users!inner(display_name)'
    );
    expect(searchParams.get('deleted')).toBe('not.is.true');
    expect(searchParams.get('order')).toBe('user_id.asc');
    expect(searchParams.get('limit')).toBe('20');
    expect(searchParams.has('offset')).toBe(false);
    const email = searchParams.get('or');
    const name = searchParams.get('users.or');
    const pattern = String.raw`"%a\\_\\%,()\"d%"`;
    expect(email ?? name).toBe(
      `(${email ? 'email' : 'display_name'}.ilike.${pattern})`
    );
    return Response.json(email ? accounts.slice(0, 12) : accounts.slice(8, 28));
  });

  const response = await lookup('  a_%,()"d  ', '&offset=20&limit=50');
  expect(response.status).toBe(200);
  expect(response.headers.get('cache-control')).toBe('private, no-store');
  expect(mocks.fetch).toHaveBeenCalledTimes(2);
  expect(await response.json()).toEqual({
    people: accounts.slice(0, 20).map(({ user_id, email, users }) => ({
      id: user_id,
      displayName: users.display_name,
      email,
    })),
  });
});

it('returns an empty list for a valid query without matches', async () => {
  expect(await (await lookup('ada')).json()).toEqual({ people: [] });
});

it('masks directory transport errors and avoids returning partial results', async () => {
  mocks.fetch.mockImplementationOnce(async () =>
    Response.json({ message: 'private database error' }, { status: 400 })
  );
  const response = await lookup('ada');
  expect(response.status).toBe(503);
  expect(await response.json()).toEqual({ error: 'unavailable' });
});
