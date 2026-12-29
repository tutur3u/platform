// @vitest-environment node

import { guardBrowserApiSession } from '@tuturuuu/utils/required-mfa-api-session';
import { enforceRequiredMfaRequest } from '@tuturuuu/utils/required-mfa-runtime';
import { NextRequest } from 'next/server';
import { beforeEach, expect, it, vi } from 'vitest';
import { GET } from '@/legacy-api-routes/v1/mira/pet/route';

const mocks = vi.hoisted(() => ({
  adminRpc: vi.fn(),
  getUser: vi.fn(),
  updateSession: vi.fn(),
  required: true,
}));
vi.mock('@tuturuuu/supabase/next/proxy', () => ({
  updateSession: mocks.updateSession,
}));
vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: async () => ({
    auth: {
      getUser: mocks.getUser,
      getClaims: async () => ({
        data: {
          claims: { sub: 'cookie-user', aal: 'aal1', session_id: 'session' },
        },
        error: null,
      }),
    },
    rpc: mocks.adminRpc,
    from: emptyQuery,
    schema: () => ({}),
  }),
  // The real legacy route deliberately ignores the incoming Bearer header.
  createClient: async () => ({
    auth: { getUser: () => mocks.getUser('eyJcookie') },
    from: emptyQuery,
  }),
}));
function emptyQuery() {
  const builder: Record<string, unknown> = {};
  for (const method of ['select', 'eq', 'not', 'order', 'limit'])
    builder[method] = () => builder;
  builder.maybeSingle = async () => ({ data: null, error: null });
  builder.then = (resolve: (value: unknown) => void) =>
    resolve({ data: [], error: null });
  return builder;
}
beforeEach(() => {
  vi.clearAllMocks();
  mocks.required = true;
  vi.stubEnv('SUPABASE_SERVER_URL', 'http://internal:8001');
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://project.supabase.co');
  mocks.getUser.mockImplementation(async (token: string) => ({
    data: {
      user: {
        id: token === 'eyJcookie' ? 'cookie-user' : 'bearer-user',
        app_metadata:
          token === 'eyJcookie' && mocks.required
            ? { tuturuuu_required_mfa: { required: true, verifiedAfter: 100 } }
            : {},
      },
    },
    error: null,
  }));
  mocks.adminRpc.mockResolvedValue({
    data: { owner: 'cookie-user' },
    error: null,
  });
});
async function dispatch(
  authorization: string,
  cookieKey = 'sb-project-auth-token'
) {
  const req = new NextRequest('https://tuturuuu.com/api/v1/mira/pet', {
    headers: {
      authorization,
      cookie: `${cookieKey}=${JSON.stringify({ access_token: 'eyJcookie' })}`,
    },
  });
  const response = await guardBrowserApiSession(req, () =>
    enforceRequiredMfaRequest(req)
  );
  return response.headers.get('x-middleware-next') === '1' ? GET() : response;
}
it.each(['Bearer opaque', 'Bearer eyJoptional'])(
  'rejects cookie-principal access despite unrelated %s',
  async (authorization) => {
    const response = await dispatch(authorization);
    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({ code: 'MFA_REQUIRED' });
    expect(mocks.adminRpc).not.toHaveBeenCalled();
  }
);
it('keeps the real cookie-only route working for optional policy', async () => {
  mocks.required = false;
  const response = await dispatch('Bearer opaque');
  expect(response.status).toBe(200);
  expect(mocks.adminRpc).toHaveBeenCalledWith('get_or_create_mira_pet', {
    p_user_id: 'cookie-user',
  });
});

it('checks an internal provider-cookie alias before the cookie-only route', async () => {
  const response = await dispatch('Bearer opaque', 'sb-internal-auth-token');
  expect(response.status).toBe(403);
  expect(mocks.adminRpc).not.toHaveBeenCalled();
});

it.each([
  [true, true],
  [true, false],
  [false, true],
  [false, false],
] as const)(
  'checks assurance without refreshing the Worlds identity probe (required %s, header %s)',
  async (required, withHeader) => {
    mocks.required = required;
    const request = new NextRequest(
      'https://tuturuuu.com/api/v1/auth/cross-app-return',
      {
        method: 'HEAD',
        headers: {
          ...(withHeader ? { authorization: 'Bearer opaque' } : {}),
          cookie:
            'sb-project-auth-token=' +
            JSON.stringify({ access_token: 'eyJcookie' }),
        },
      }
    );
    const original = request.headers.get('cookie');
    const response = await guardBrowserApiSession(request, () =>
      enforceRequiredMfaRequest(request)
    );
    expect(request.headers.get('cookie')).toBe(original);
    expect(mocks.updateSession).not.toHaveBeenCalled();
    expect(mocks.getUser).toHaveBeenCalledWith('eyJcookie');
    expect(response.status).toBe(required ? 403 : 200);
    expect(response.headers.getSetCookie()).toEqual([]);
  }
);

it.each([
  ['GET', '/api/v1/auth/cross-app-return'],
  ['POST', '/api/v1/auth/cross-app-return'],
  ['HEAD', '/api/v1/auth/cross-app-return-other'],
])('keeps provider renewal on %s %s', async (method, path) => {
  const request = new NextRequest('https://tuturuuu.com' + path, {
    method,
    headers: { cookie: 'sb-project-auth-token=fixture' },
  });
  mocks.updateSession.mockResolvedValueOnce({
    claims: null,
    res: new Response(null, {
      headers: { 'set-cookie': 'sb-project-auth-token=new; Path=/' },
    }),
  });
  const response = await guardBrowserApiSession(request, async () => null);
  expect(mocks.updateSession).toHaveBeenCalledOnce();
  expect(response.headers.getSetCookie()).toEqual([
    'sb-project-auth-token=new; Path=/',
  ]);
});

it.each([true, false])(
  'defers a Worlds probe near renewal without changing credentials (header %s)',
  async (withHeader) => {
    const session = {
      access_token: 'eyJcookie',
      refresh_token: 'fixture',
      expires_at: Math.floor(Date.now() / 1000) + 30,
    };
    const request = new NextRequest(
      'https://tuturuuu.com/api/v1/auth/cross-app-return',
      {
        method: 'HEAD',
        headers: {
          ...(withHeader ? { authorization: 'Bearer opaque' } : {}),
          cookie:
            'sb-project-auth-token=base64-' +
            Buffer.from(JSON.stringify(session)).toString('base64url'),
        },
      }
    );
    const original = request.headers.get('cookie');
    const response = await guardBrowserApiSession(request, () =>
      enforceRequiredMfaRequest(request)
    );
    expect(response.status).toBe(503);
    expect(response.headers.getSetCookie()).toEqual([]);
    expect(request.headers.get('cookie')).toBe(original);
    expect(mocks.updateSession).not.toHaveBeenCalled();
    expect(mocks.getUser).not.toHaveBeenCalled();
  }
);
