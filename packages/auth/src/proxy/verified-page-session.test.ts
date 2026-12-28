// @vitest-environment node
import { NextRequest, NextResponse } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const LOGIN = 'sb-project-auth-token';
const mocks = vi.hoisted(() => ({
  factors: [] as { factor_type: string; status: string }[],
  updateSession: vi.fn(),
  getClaims: vi.fn(),
  approval: vi.fn(),
}));

vi.mock('@tuturuuu/supabase/next/proxy', () => ({
  updateSession: mocks.updateSession,
}));
vi.mock('@tuturuuu/supabase/next/server', () => {
  const user = () => ({
    app_metadata: {},
    factors: mocks.factors,
    id: 'person',
  });
  const query = {
    select: () => query,
    eq: () => query,
    not: () => query,
    order: () => query,
    limit: () => query,
    maybeSingle: mocks.approval,
  };
  return {
    createAdminClient: async () => ({
      from: (table: string) => {
        if (table !== 'qr_login_challenges')
          throw new Error('Unexpected table');
        return query;
      },
      auth: {
        getClaims: mocks.getClaims,
        admin: {
          getUserById: async () => ({ data: { user: user() }, error: null }),
        },
        getUser: async () => ({ data: { user: user() }, error: null }),
      },
    }),
    createClient: async () => ({
      auth: {
        mfa: {
          listFactors: async () => ({
            data: { all: mocks.factors, totp: mocks.factors },
            error: null,
          }),
        },
      },
    }),
  };
});

import { peekVerifiedPageSession } from '@tuturuuu/utils/verified-page-session';
import { refreshAppSessionForRequest } from './index';

const now = Math.floor(Date.now() / 1000);
// The assurance check reads the access token out of the login cookie.
const session = `base64-${Buffer.from(
  JSON.stringify({ access_token: 'access-token' })
).toString('base64url')}`;
let claims: Record<string, unknown> | null;
/** What the provider leaves in the cookie; `undefined` keeps what it read. */
let renewed: string | undefined;

function requestWith(cookie: string, headers: Record<string, string> = {}) {
  return new NextRequest('https://tuturuuu.com/finance/alpha', {
    headers: { cookie, ...headers },
    nextConfig: { basePath: '/finance' },
  });
}

async function refresh(
  request: NextRequest,
  sessionMode: 'supabase-first' | 'supabase-only' = 'supabase-first'
) {
  const result = await refreshAppSessionForRequest(request, {
    sessionMode,
    targetApp: 'finance',
  });
  return { result, session: peekVerifiedPageSession(request) };
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://project.supabase.co');
  vi.stubEnv('TUTURUUU_APP_COORDINATION_SECRET', 'page-session-test');
  mocks.factors = [];
  renewed = undefined;
  claims = {
    aal: 'aal1',
    email: 'person@example.com',
    exp: now + 600,
    iat: now - 10,
    session_id: 'session-1',
    sub: 'person',
  };
  mocks.getClaims.mockImplementation(async () => ({
    data: { claims },
    error: null,
  }));
  mocks.approval.mockResolvedValue({ data: null, error: null });
  mocks.updateSession.mockImplementation(async (request: NextRequest) => {
    if (renewed !== undefined) request.cookies.set(LOGIN, renewed);
    return { claims, res: NextResponse.next({ request }) };
  });
});

describe('the session a proxy pass verified', () => {
  it('names the person, the session and the token issued for them', async () => {
    const { result, session } = await refresh(requestWith(`${LOGIN}=one`));
    expect(result.ok).toBe(true);
    const issued = result.ok
      ? result.requestHeaders?.get('authorization')
      : null;
    expect(issued).toMatch(/^Bearer ttr_app_/u);
    expect(session).toMatchObject({
      authorization: issued,
      login: { name: LOGIN, values: ['one', 'one'] },
      sessionId: 'session-1',
      userId: 'person',
    });
  });

  it('keeps both values of a renewed login', async () => {
    renewed = 'two';
    const { session } = await refresh(requestWith(`${LOGIN}=one`));
    expect(session?.login.values).toEqual(['one', 'two']);
  });

  it('issues no token under a mounted app', async () => {
    const { result, session: noted } = await refresh(
      requestWith(`${LOGIN}=${session}`),
      'supabase-only'
    );
    expect(result.ok).toBe(true);
    expect(noted).toMatchObject({
      authorization: null,
      login: { name: LOGIN, values: [session, session] },
      sessionId: 'session-1',
      userId: 'person',
    });
  });

  it.each(['supabase-first', 'supabase-only'] as const)(
    'is absent while a second step is still required (%s)',
    async (mode) => {
      mocks.factors = [{ factor_type: 'totp', status: 'verified' }];
      const { result, session: noted } = await refresh(
        requestWith(`${LOGIN}=${session}`),
        mode
      );
      expect(result).toMatchObject({ ok: false, error: 'MFA required' });
      // The provider-first path already has claims from updateSession.
      if (mode === 'supabase-only')
        expect(mocks.getClaims).toHaveBeenCalledWith('access-token');
      else expect(mocks.getClaims).not.toHaveBeenCalled();
      expect(mocks.approval).toHaveBeenCalled();
      expect(noted).toBeUndefined();
    }
  );

  it.each([
    ['a missing session id', `${LOGIN}=one`, { session_id: undefined }],
    ['an empty session id', `${LOGIN}=one`, { session_id: '' }],
    ['a repeated login cookie', `${LOGIN}=one; ${LOGIN}=two`, {}],
    ['a second login cookie', `${LOGIN}=one; sb-other-auth-token=two`, {}],
  ])('is absent with %s', async (_, cookie, change) => {
    claims = { ...claims, ...change };
    const { session } = await refresh(requestWith(cookie));
    expect(session).toBeUndefined();
  });

  it('is absent when the provider verified nobody', async () => {
    claims = null;
    const { session } = await refresh(
      requestWith(`${LOGIN}=one`, {
        authorization: 'Bearer forged',
        'x-verified-page-session': 'person session-1',
      })
    );
    expect(session).toBeUndefined();
  });
});
