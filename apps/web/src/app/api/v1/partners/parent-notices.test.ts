// @vitest-environment node
import { NextRequest, NextResponse } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { POST as removeDevice } from './easy/parent/devices/remove/route';
import { POST as saveDevice } from './easy/parent/devices/route';
import { POST as markRead } from './easy/parent/notifications/read/route';
import { GET as list } from './easy/parent/notifications/route';

const mocks = vi.hoisted(() => ({
  rpc: vi.fn(),
  claims: vi.fn(),
  options: [] as {
    rateLimit?: unknown;
    stepUpExempt?: (user: object) => Promise<boolean>;
  }[],
  user: { id: '01000000-0000-4000-8000-000000000001' } as object,
}));

vi.mock('next/server', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/server')>()),
  connection: async () => undefined,
}));
vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: async () => ({ schema: () => ({ rpc: mocks.rpc }) }),
}));
vi.mock('@tuturuuu/utils/required-mfa-supabase-session', () => ({
  resolveVerifiedSupabaseMfa: async () => ({
    status: 'allowed',
    userId: parent,
    proof: null,
  }),
}));
// Session admission itself is covered by parent-portal.test.ts.
vi.mock('@/lib/api-auth', () => ({
  withSessionAuth:
    (
      handle: (...args: unknown[]) => Promise<NextResponse>,
      options: (typeof mocks.options)[number]
    ) =>
    (request: NextRequest) => {
      mocks.options.push(options);
      return handle(
        request,
        {
          user: mocks.user,
          supabase: { auth: { getClaims: mocks.claims } },
        },
        {}
      );
    },
}));

const parent = '01000000-0000-4000-8000-000000000001';
const id = '01000000-0000-4000-8000-000000000009';
const token = 'synthetic-device-token:1';
const common = { id, createdAt: '2026-12-24T01:00:00+00:00', read: false };
const report = {
  ...common,
  kind: 'report',
  updated: false,
  childId: id,
  childName: 'Sam',
  count: 1,
  itemId: id,
  title: 'December',
  amount: null,
  currency: null,
};
const homework = { ...report, kind: 'homework', title: 'Unit 4' };
const message = {
  ...common,
  kind: 'announcement',
  title: 'Holiday',
  body: 'Closed on Friday.',
};

function request(body?: unknown, headers: Record<string, string> = {}) {
  return new NextRequest('https://example.test/api', {
    method: body === undefined ? 'GET' : 'POST',
    headers: { authorization: 'Bearer test-session', ...headers },
    ...(body !== undefined && {
      body: typeof body === 'string' ? body : JSON.stringify(body),
    }),
  });
}

const routes = [
  ['list', list, undefined],
  ['mark read', markRead, { ids: [id] }],
  ['save device', saveDevice, { token, platform: 'ios', language: 'vi' }],
  ['remove device', removeDevice, { token }],
] as const;

describe('EASY parent notices', () => {
  beforeEach(() => {
    mocks.rpc.mockReset();
    mocks.claims.mockReset().mockResolvedValue({
      data: {
        claims: {
          sub: parent,
          session_id: 'synthetic',
          role: 'authenticated',
          aal: 'aal1',
        },
      },
      error: null,
    });
  });

  it('waives the browser challenge for the writes of the parent app only', async () => {
    mocks.rpc.mockResolvedValue({ data: true, error: null });
    for (const [name, handler, body] of routes) {
      mocks.options.length = 0;
      await handler(request(body));
      const [options] = mocks.options;
      expect(options?.rateLimit).toEqual({ windowMs: 60_000, maxRequests: 60 });
      if (name === 'list') {
        expect(options?.stepUpExempt).toBeUndefined();
        continue;
      }
      expect(await options?.stepUpExempt?.({ id: parent })).toBe(true);
      expect(
        await options?.stepUpExempt?.({ id: parent, is_anonymous: true })
      ).toBe(false);
    }
  });

  it('lists notices of the verified parent only', async () => {
    mocks.rpc.mockResolvedValue({
      data: { notices: [report, homework, message] },
      error: null,
    });
    const response = await list(request());
    expect(await response.json()).toEqual({
      notices: [report, homework, message],
    });
    expect(response.headers.get('cache-control')).toBe('private, no-store');
    expect(mocks.rpc).toHaveBeenCalledWith('read_partner_parent_notices', {
      p_partner: 'easy',
      p_parent_id: parent,
    });
  });

  it.each([
    ['an unreviewed field', { ...report, note: 'staff only' }],
    ['a message with a child', { ...message, childName: 'Sam' }],
    ['an unknown kind', { ...message, kind: 'chat' }],
  ])('sends nothing when the data has %s', async (_, notice) => {
    mocks.rpc.mockResolvedValue({ data: { notices: [notice] }, error: null });
    expect((await list(request())).status).toBe(503);
  });

  it.each(routes)('%s refuses cookies and other sessions', async (...route) => {
    const [, handler, body] = route;
    expect((await handler(request(body, { cookie: 'a=b' }))).status).toBe(401);
    mocks.claims.mockResolvedValue({
      data: { claims: { sub: id, role: 'authenticated', session_id: 's' } },
      error: null,
    });
    expect((await handler(request(body))).status).toBe(401);
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it.each(routes)(
    '%s is unavailable before the migration',
    async (...route) => {
      const [, handler, body] = route;
      mocks.rpc.mockResolvedValue({ data: null, error: { code: 'PGRST202' } });
      expect((await handler(request(body))).status).toBe(503);
    }
  );

  it('writes for the signed-in parent, whatever the body says', async () => {
    mocks.rpc.mockResolvedValue({ data: true, error: null });
    for (const [, handler, body] of routes.slice(1)) {
      expect((await handler(request(body))).status).toBe(200);
      expect((await handler(request({ ...body, parentId: id }))).status).toBe(
        400
      );
    }
    const owner = { p_partner: 'easy', p_parent_id: parent };
    expect(mocks.rpc.mock.calls).toEqual([
      ['mark_partner_parent_notices_read', { ...owner, p_ids: [id] }],
      [
        'save_partner_parent_device',
        { ...owner, p_token: token, p_platform: 'ios', p_language: 'vi' },
      ],
      ['remove_partner_parent_device', { ...owner, p_token: token }],
    ]);
  });

  it.each([
    ['not JSON', markRead, '{'],
    ['no IDs', markRead, { ids: [] }],
    ['too many IDs', markRead, { ids: Array(51).fill(id) }],
    ['a short token', removeDevice, { token: 'short' }],
    ['markup in a token', removeDevice, { token: `<${'a'.repeat(30)}>` }],
    [
      'an unknown language',
      saveDevice,
      { token, platform: 'ios', language: 'fr' },
    ],
    ['a huge body', markRead, `{"ids":["${id}"]${' '.repeat(5000)}}`],
  ])('refuses %s', async (_, handler, body) => {
    expect((await handler(request(body))).status).toBe(400);
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it('registers no phone for an account without a child', async () => {
    mocks.rpc.mockResolvedValue({ data: false, error: null });
    const response = await saveDevice(
      request({ token, platform: 'android', language: 'en' })
    );
    expect(response.status).toBe(404);
  });
});
