// @vitest-environment node

import { createServerClient } from '@supabase/ssr';
import { guardBrowserApiSession } from '@tuturuuu/utils/required-mfa-api-session';
import { enforceRequiredMfaRequest } from '@tuturuuu/utils/required-mfa-runtime';
import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GET } from '@/legacy-api-routes/v1/mira/pet/route';

// The real session renewal and the real account check run here, followed by a
// route that opens its own client on the forwarded cookies. Only the network
// and the service-role client are stand-ins.
const mocks = vi.hoisted(() => ({
  adminRpc: vi.fn(),
  forwardedCookie: '',
  needsSecondStep: true,
  renewalRefusal: 0,
}));
const URL_ = 'https://project.supabase.co';
const KEY = 'sb-project-auth-token';
const now = Math.floor(Date.now() / 1000);

function token(sub: string, exp = now + 3600) {
  const part = (value: unknown) =>
    Buffer.from(JSON.stringify(value)).toString('base64url');
  return `${part({ alg: 'HS256', typ: 'JWT' })}.${part({
    aal: 'aal1',
    amr: [{ method: 'password', timestamp: now - 60 }],
    aud: 'authenticated',
    exp,
    iat: now - 60,
    session_id: `session-of-${sub}`,
    sub,
  })}.c2lnbmF0dXJl`;
}
function claimsOf(value: string) {
  return JSON.parse(
    Buffer.from(value.split('.')[1] ?? '', 'base64url').toString()
  ) as { sub: string };
}
function userOf(value: string) {
  const id = claimsOf(value).sub;
  return {
    id,
    aud: 'authenticated',
    app_metadata:
      id === 'account' && mocks.needsSecondStep
        ? { tuturuuu_required_mfa: { required: true, verifiedAfter: 100 } }
        : {},
  };
}
function emptyQuery() {
  const builder: Record<string, unknown> = {};
  for (const method of ['select', 'eq', 'not', 'order', 'limit'])
    builder[method] = () => builder;
  builder.maybeSingle = async () => ({ data: null, error: null });
  builder.then = (resolve: (value: unknown) => void) =>
    resolve({ data: [], error: null });
  return builder;
}

vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: async () => ({
    auth: {
      getUser: async (value: string) => ({
        data: { user: userOf(value) },
        error: null,
      }),
      getClaims: async (value: string) => ({
        data: { claims: claimsOf(value) },
        error: null,
      }),
    },
    rpc: mocks.adminRpc,
    from: emptyQuery,
    schema: () => ({}),
  }),
  createClient: async () => {
    const jar = new NextRequest('https://tuturuuu.com', {
      headers: { cookie: mocks.forwardedCookie },
    }).cookies;
    const client = createServerClient(URL_, 'test-key', {
      cookies: { getAll: () => jar.getAll(), setAll() {} },
    });
    return { auth: client.auth, from: emptyQuery };
  },
}));

const network = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
  const { pathname } = new URL(input instanceof Request ? input.url : input);
  if (pathname === '/auth/v1/token') {
    if (mocks.renewalRefusal)
      return Response.json(
        { code: 'refresh_token_not_found', message: 'Refused' },
        { status: mocks.renewalRefusal }
      );
    const access = token('account');
    return Response.json({
      access_token: access,
      expires_at: now + 3600,
      expires_in: 3600,
      refresh_token: 'refresh-2',
      token_type: 'bearer',
      user: userOf(access),
    });
  }
  const bearer = new Headers(init?.headers).get('authorization') ?? '';
  return Response.json(userOf(bearer.replace('Bearer ', '')));
});
const renewals = () =>
  network.mock.calls.filter(([input]) => String(input).includes('/token'));

beforeEach(() => {
  vi.clearAllMocks();
  mocks.needsSecondStep = true;
  mocks.renewalRefusal = 0;
  mocks.forwardedCookie = '';
  mocks.adminRpc.mockResolvedValue({ data: { owner: 'any' }, error: null });
  vi.stubGlobal('fetch', network);
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', URL_);
  vi.stubEnv('SUPABASE_SERVER_URL', URL_);
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY', 'test-key');
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

async function dispatch(
  session: Record<string, unknown> | null,
  authorization?: string
) {
  const value = Buffer.from(JSON.stringify(session)).toString('base64url');
  const request = new NextRequest('https://tuturuuu.com/api/v1/mira/pet', {
    headers: {
      ...(session ? { cookie: `${KEY}=base64-${value}` } : undefined),
      ...(authorization ? { authorization } : undefined),
    },
  });
  const response = await guardBrowserApiSession(request, () =>
    enforceRequiredMfaRequest(request)
  );
  if (response.headers.get('x-middleware-next') !== '1') return response;
  mocks.forwardedCookie =
    response.headers.get('x-middleware-request-cookie') ??
    request.headers.get('cookie') ??
    '';
  return GET();
}

const stored = {
  'no access token': { access_token: null, expires_at: now - 60 },
  'the access token of another session': {
    access_token: token('other'),
    expires_at: now - 60,
  },
  'the access token of another session and an end in 95 s': {
    access_token: token('other'),
    expires_at: now + 95,
  },
};

describe('the session checked by the proxy is the one the route uses', () => {
  it.each(
    ['x', 'ttr_x', 'Bearer x', undefined].flatMap((header) =>
      (Object.keys(stored) as (keyof typeof stored)[]).map(
        (label) => [header, label] as const
      )
    )
  )(
    'asks for the second step with Authorization %s and %s',
    async (header, label) => {
      const response = await dispatch(
        { ...stored[label], refresh_token: 'refresh-1', user: null },
        header
      );
      expect(mocks.adminRpc).not.toHaveBeenCalled();
      expect(response.status).toBe(403);
      expect(await response.json()).toMatchObject({ code: 'MFA_REQUIRED' });
      expect(renewals()).toHaveLength(1);
      // The browser keeps the renewed session for the step itself.
      expect(response.headers.get('set-cookie')).toContain(KEY);
    }
  );

  it.each(['x', 'ttr_x', undefined])(
    'serves the renewed session with Authorization %s',
    async (header) => {
      mocks.needsSecondStep = false;
      const response = await dispatch(
        {
          access_token: token('account', now + 200),
          expires_at: now + 200,
          refresh_token: 'refresh-1',
          user: null,
        },
        header
      );
      expect(response.status).toBe(200);
      expect(mocks.adminRpc).toHaveBeenCalledWith('get_or_create_mira_pet', {
        p_user_id: 'account',
      });
      // Renewed once by the proxy, and not again by the route.
      expect(renewals()).toHaveLength(1);
    }
  );

  it('does not renew or look up a session for a bearer key alone', async () => {
    const response = await dispatch(null, 'Bearer ttr_key');
    expect(response.status).toBe(401);
    expect(renewals()).toHaveLength(0);
  });

  it('serves the access token until it ends when the renewal is refused', async () => {
    mocks.needsSecondStep = false;
    mocks.renewalRefusal = 400;
    const response = await dispatch({
      access_token: token('account', now + 200),
      expires_at: now + 200,
      refresh_token: 'refresh-1',
      user: null,
    });
    expect(response.status).toBe(200);
    expect(mocks.forwardedCookie).toContain(KEY);
    expect(renewals()).toHaveLength(1);
  });

  it('still asks for the second step when the renewal is refused', async () => {
    mocks.renewalRefusal = 400;
    const response = await dispatch({
      access_token: token('account', now + 200),
      expires_at: now + 200,
      refresh_token: 'refresh-1',
      user: null,
    });
    expect(response.status).toBe(403);
    expect(mocks.adminRpc).not.toHaveBeenCalled();
  });
});
