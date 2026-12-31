// @vitest-environment node
import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { enforceRequiredMfaRequest } from '../required-mfa-runtime';

const mocks = vi.hoisted(() => ({
  approval: vi.fn(),
  getClaims: vi.fn(),
  getUser: vi.fn(),
}));
vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: async () => {
    const query: Record<string, unknown> = { maybeSingle: mocks.approval };
    for (const method of ['select', 'eq', 'not', 'order', 'limit'])
      query[method] = () => query;
    return {
      auth: { getClaims: mocks.getClaims, getUser: mocks.getUser },
      from: () => query,
    };
  },
}));

const SESSION = 'eyJsession';
const cookie = `sb-project-auth-token=base64-${Buffer.from(
  JSON.stringify({ access_token: SESSION })
).toString('base64url')}`;

function request(headers: HeadersInit, path = '/api/v1/workspaces') {
  return new NextRequest(`https://tuturuuu.com${path}`, { headers });
}
function session(aal: 'aal1' | 'aal2', status = 'verified') {
  mocks.getUser.mockResolvedValue({
    data: {
      user: {
        id: 'actor',
        app_metadata: {},
        factors: [{ factor_type: 'totp', status }],
      },
    },
    error: null,
  });
  mocks.getClaims.mockResolvedValue({
    data: { claims: { sub: 'actor', aal, session_id: 'session' } },
    error: null,
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://project.supabase.co');
  mocks.approval.mockResolvedValue({ data: null, error: null });
  session('aal1');
});

describe('second step for accounts with an authenticator app', () => {
  const carriers: [string, Record<string, string>][] = [
    ['a browser session', { cookie }],
    ['a sign-in token', { authorization: `Bearer ${SESSION}` }],
    [
      'a key beside a browser session',
      { authorization: 'Bearer ttr_x', cookie },
    ],
  ];

  it.each(carriers)('checks writes with %s', async (_name, headers) => {
    const write = () =>
      new NextRequest('https://tuturuuu.com/api/v1/workspaces', {
        headers,
        method: 'POST',
      });
    const response = await enforceRequiredMfaRequest(write());
    expect(response?.status).toBe(403);
    expect(await response?.json()).toMatchObject({ code: 'MFA_REQUIRED' });
    session('aal2');
    expect(await enforceRequiredMfaRequest(write())).toBeNull();
  });

  it.each(carriers)('asks for it with %s', async (_name, headers) => {
    const response = await enforceRequiredMfaRequest(request(headers));
    expect(response?.status).toBe(403);
    expect(await response?.json()).toMatchObject({ code: 'MFA_REQUIRED' });
    // The session stays, so the step can be completed.
    expect(response?.headers.getSetCookie()).toEqual([]);
    expect(mocks.getUser).toHaveBeenCalledExactlyOnceWith(SESSION);
  });

  it.each(carriers)('passes %s once it is done', async (_name, headers) => {
    session('aal2');
    expect(await enforceRequiredMfaRequest(request(headers))).toBeNull();
    expect(mocks.approval).not.toHaveBeenCalled();
  });

  it.each(carriers)(
    'passes %s after an approval on the phone',
    async (_name, headers) => {
      mocks.approval.mockResolvedValue({
        data: {
          approved_at: new Date(Date.now() - 5000).toISOString(),
          approval_metadata: {
            mobileMfaValidUntil: new Date(Date.now() + 60_000).toISOString(),
          },
        },
        error: null,
      });
      expect(await enforceRequiredMfaRequest(request(headers))).toBeNull();
    }
  );

  it('opens one POST for the app and nothing beside it', async () => {
    const status = async (path: string, method = 'POST') => {
      const response = await enforceRequiredMfaRequest(
        new NextRequest(`https://tuturuuu.com${path}`, {
          headers: { cookie },
          method,
        })
      );
      return response?.status ?? 200;
    };
    const path = '/api/v1/auth/mfa/totp/complete';
    expect(await status(path)).toBe(200);
    for (const method of ['GET', 'HEAD', 'PUT', 'DELETE'])
      expect(await status(path, method)).toBe(403);
    for (const other of [
      `${path}/`,
      `${path}/anything`,
      '/api/v1/auth/mfa/totp/COMPLETE',
      '/api/auth/mfa/totp/factors',
      '/api/auth/mfa/totp/challenge',
      '/api/auth/mfa/totp/challenge/verify',
      '/api/v1/users/me',
    ])
      expect(await status(other)).toBe(403);
  });

  it('changes nothing for a half-added authenticator', async () => {
    session('aal1', 'unverified');
    expect(await enforceRequiredMfaRequest(request({ cookie }))).toBeNull();
    expect(mocks.getClaims).not.toHaveBeenCalled();
  });

  it.each(['Bearer ttr_x', 'Bearer machine-key'])(
    'leaves %s alone to its own check',
    async (authorization) => {
      expect(
        await enforceRequiredMfaRequest(request({ authorization }))
      ).toBeNull();
      expect(mocks.getUser).not.toHaveBeenCalled();
    }
  );

  it.each([
    '/api/auth/callback',
    '/api/auth/logout',
    '/api/v1/auth/accounts/logout',
    '/api/v1/auth/cross-app-return',
    '/api/v1/auth/login-view',
    '/api/v1/auth/mfa/devices',
    '/api/v1/auth/mfa/mobile/challenges',
    '/api/v1/auth/mfa/mobile/challenges/00000000-0000-4000-8000-000000000001',
    '/api/v1/auth/recovery/consume',
  ])('keeps %s open so the step or a sign-out can finish', async (path) => {
    expect(
      await enforceRequiredMfaRequest(request({ cookie }, path))
    ).toBeNull();
  });

  it.each([
    ['no connection', { name: 'AuthRetryableFetchError', status: 0 }],
    ['a rate limit', { status: 429 }],
    ['a server error', { status: 503 }],
  ])('answers %s with a retryable error', async (_name, error) => {
    mocks.getUser.mockResolvedValue({ data: { user: null }, error });
    const response = await enforceRequiredMfaRequest(request({ cookie }));
    expect(response?.status).toBe(503);
    expect(await response?.json()).toMatchObject({ code: 'AUTH_UNAVAILABLE' });
    expect(response?.headers.getSetCookie()).toEqual([]);
  });

  it('answers a refused session with 401', async () => {
    mocks.getUser.mockResolvedValue({
      data: { user: null },
      error: { code: 'session_not_found', status: 403 },
    });
    expect((await enforceRequiredMfaRequest(request({ cookie })))?.status).toBe(
      401
    );
  });
});
