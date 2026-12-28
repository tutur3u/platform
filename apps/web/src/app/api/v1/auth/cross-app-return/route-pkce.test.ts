import { createAppSessionToken } from '@tuturuuu/auth/app-session-core';
import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GET, HEAD, POST } from './route';

const mocks = vi.hoisted(() => ({
  getExternalAppByReturnUrl: vi.fn(),
  getSatelliteAppSessionUser: vi.fn(),
  rpc: vi.fn(),
  resolveSession: vi.fn(),
  readOutgoing: vi.fn(),
}));

vi.mock('next/server', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/server')>()),
  connection: async () => undefined,
}));

vi.mock('@tuturuuu/satellite/auth', () => ({
  getSatelliteAppSessionUser: mocks.getSatelliteAppSessionUser,
}));

vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAccountSwitchAuth: async () => ({ readOutgoing: mocks.readOutgoing }),
  createDetachedClient: () => ({ auth: { getUser: mocks.resolveSession } }),
  createAdminClient: vi.fn(async () => ({})),
  createClient: vi.fn(async () => ({
    auth: {
      getClaims: vi.fn(async () => ({ data: { claims: {} }, error: null })),
      getUser: vi.fn(async () => ({
        data: { user: { email: 'user@example.com', id: 'user-1' } },
        error: null,
      })),
    },
    rpc: mocks.rpc,
  })),
}));

vi.mock('@tuturuuu/utils/required-mfa-request', () => ({
  checkRequiredAccountMfa: vi.fn(async () => ({
    proof: null,
    status: 'allowed',
    userId: 'user-1',
  })),
}));

vi.mock('@/lib/app-coordination/external-apps', () => ({
  getExternalAppByReturnUrl: (...args: unknown[]) =>
    mocks.getExternalAppByReturnUrl(...args),
}));

vi.mock('@/lib/infrastructure/log-drain', () => ({
  withRequestLogDrain: (_metadata: unknown, handler: () => Promise<Response>) =>
    handler(),
}));

const challenge = 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM';
const callbackUrl = 'https://fysh.example/auth/callback?state=s1';
const worldsApex = 'https://tuturuuu.com/worlds';
const worldsNext = '/worlds/labs/workspace?state=fixture&lang=vi';
const worldsCallback = `${worldsApex}/verify-token?${new URLSearchParams({
  nextUrl: worldsNext,
})}`;

function registerApp({
  callbackPaths = [] as string[],
  enabled = true,
  id = 'fysh',
  requirePkce = false,
} = {}) {
  mocks.getExternalAppByReturnUrl.mockResolvedValue({
    callbackPaths,
    displayName: id,
    enabled,
    id,
    origins: ['https://fysh.example'],
    requirePkce,
  });
}

function post(body: Record<string, unknown>) {
  return POST(
    new NextRequest('http://localhost/api/v1/auth/cross-app-return', {
      body: JSON.stringify(body),
      method: 'POST',
    })
  );
}

describe('cross-app return PKCE binding', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv('NEXT_PUBLIC_TUTURUUU_ACTIVE_APP_MOUNTS', '');
    vi.stubEnv('NEXT_PUBLIC_TUTURUUU_SHARED_COOKIE_DOMAIN', '');
    vi.stubEnv('NEXT_PUBLIC_TUTURUUU_INTERNAL_APP_DOMAINS', '');
    mocks.getExternalAppByReturnUrl.mockResolvedValue(null);
    mocks.getSatelliteAppSessionUser.mockResolvedValue({ id: 'user-1' });
    mocks.rpc.mockResolvedValue({ data: 'handoff-token', error: null });
  });

  afterEach(() => vi.unstubAllEnvs());

  it.each([
    ['user-1', 'user-1', 204],
    ['user-1', 'user-2', 401],
    ['user-1', null, 401],
    ['user-1', 'offline', 503],
    ['user-1', 'expired', 401],
    ['user-1', 'error-500', 503],
    ['user-1', 'stale-web-cookie', 401],
  ] as const)(
    'checks the Worlds subject %s against Web %s without minting',
    async (userId, web, expected) => {
      vi.stubEnv(
        'TUTURUUU_APP_COORDINATION_SECRET',
        'synthetic-test-worlds-account-secret-1234'
      );
      const { token } = createAppSessionToken({
        targetApp: 'worlds',
        userId,
        expiresInSeconds: 60,
      });
      const stale = web === 'stale-web-cookie';
      const cookie = stale
        ? '; tuturuuu_web_app_session=' +
          createAppSessionToken({
            targetApp: 'web',
            userId: 'user-2',
            expiresInSeconds: 60,
          }).token
        : '';
      mocks.readOutgoing.mockResolvedValue(
        web ? { access_token: 'fixture-access' } : null
      );
      mocks.resolveSession.mockResolvedValue({
        data: { user: web ? { id: stale ? userId : web } : null },
        error:
          web === 'expired'
            ? Object.assign(new Error('expired'), { status: 401 })
            : web === 'offline'
              ? new Error('offline')
              : web === 'error-500'
                ? Object.assign(new Error('unavailable'), { status: 500 })
                : null,
      });
      const response = await HEAD(
        new NextRequest('https://tuturuuu.com/api/v1/auth/cross-app-return', {
          method: 'HEAD',
          headers: { cookie: '__Secure-worlds_session=' + token + cookie },
        })
      );
      if (web && !stale)
        expect(mocks.resolveSession).toHaveBeenCalledWith('fixture-access');
      else expect(mocks.resolveSession).not.toHaveBeenCalled();
      expect(response.status).toBe(expected);
      expect(response.headers.get('Cache-Control')).toContain('no-store');
      expect(response.body).toBeNull();
      expect(mocks.rpc).not.toHaveBeenCalled();
    }
  );

  it('mints a challenge-bound Worlds handoff for the verified Web actor', async () => {
    mocks.getSatelliteAppSessionUser.mockResolvedValue({ id: 'user-1' });
    const response = await post({
      returnUrl:
        'https://worlds.tuturuuu.com/verify-token?nextUrl=%2F%3Fstate%3Dfixture',
      codeChallenge: challenge,
      codeChallengeMethod: 'S256',
    });

    expect(response.status).toBe(200);
    expect(mocks.getSatelliteAppSessionUser).toHaveBeenCalledWith('web');
    expect(mocks.rpc).toHaveBeenCalledWith(
      'generate_cross_app_token_pkce',
      expect.objectContaining({
        p_target_app: 'worlds',
        p_user_id: 'user-1',
        p_code_challenge: challenge,
      })
    );
    const callback = new URL((await response.json()).returnUrl);
    expect(callback.origin).toBe('https://worlds.tuturuuu.com');
    expect(callback.pathname).toBe('/verify-token');
    expect(callback.searchParams.get('nextUrl')).toBe('/?state=fixture');
    expect(callback.searchParams.get('targetApp')).toBe('worlds');
  });

  it.each([
    [worldsApex, '/worlds'],
    [`https://tuturuuu.com${worldsNext}`, worldsNext],
    [worldsCallback, worldsNext],
  ])(
    'mints a PKCE handoff on the Worlds mount for %s',
    async (returnUrl, nextUrl) => {
      const response = await post({
        returnUrl,
        codeChallenge: challenge,
        codeChallengeMethod: 'S256',
      });
      expect(response.status).toBe(200);
      const callback = new URL((await response.json()).returnUrl);
      expect(callback.origin).toBe('https://tuturuuu.com');
      expect(callback.pathname).toBe('/worlds/verify-token');
      expect(callback.searchParams.get('nextUrl')).toBe(nextUrl);
      expect(callback.searchParams.get('targetApp')).toBe('worlds');
      expect(mocks.rpc).toHaveBeenCalledWith(
        'generate_cross_app_token_pkce',
        expect.objectContaining({
          p_target_app: 'worlds',
          p_code_challenge: challenge,
        })
      );
    }
  );

  it('continues the signed-in Worlds Worker navigation with its state intact', async () => {
    const params = new URLSearchParams({
      returnUrl: worldsCallback,
      code_challenge: challenge,
      code_challenge_method: 'S256',
    });
    const response = await GET(
      new NextRequest(
        `https://tuturuuu.com/api/v1/auth/cross-app-return?${params}`,
        {
          headers: {
            'sec-fetch-dest': 'document',
            'sec-fetch-mode': 'navigate',
          },
        }
      )
    );
    expect(response.status).toBe(303);
    const callback = new URL(response.headers.get('location') ?? 'about:blank');
    expect(callback.origin + callback.pathname).toBe(
      `${worldsApex}/verify-token`
    );
    expect(callback.searchParams.get('nextUrl')).toBe(worldsNext);
    expect(callback.searchParams.get('token')).toBe('handoff-token');
  });

  it.each([
    '/other',
    '/worlds-team',
    '/worlds/%2e%2e/other',
    'https://evil.com/worlds',
  ])('rejects a destination outside the Worlds mount (%s)', async (nextUrl) => {
    const returnUrl = `${worldsApex}/verify-token?${new URLSearchParams({ nextUrl })}`;
    expect(
      (
        await post({
          returnUrl,
          codeChallenge: challenge,
          codeChallengeMethod: 'S256',
        })
      ).status
    ).toBe(400);
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it.each([undefined, 'plain'])(
    'requires S256 on the apex (%s)',
    async (method) => {
      vi.stubEnv('NEXT_PUBLIC_TUTURUUU_ACTIVE_APP_MOUNTS', 'worlds');
      const response = await post({
        returnUrl: worldsCallback,
        ...(method
          ? { codeChallenge: challenge, codeChallengeMethod: method }
          : {}),
      });
      expect(response.status).toBe(400);
      await expect(response.json()).resolves.toMatchObject({
        code: method ? 'INVALID_CODE_CHALLENGE' : 'PKCE_REQUIRED',
      });
      expect(mocks.rpc).not.toHaveBeenCalled();
    }
  );

  it('denies Worlds minting for a mismatched actor or missing challenge', async () => {
    const returnUrl = 'https://worlds.tuturuuu.com/verify-token';
    mocks.getSatelliteAppSessionUser.mockResolvedValue({ id: 'other-user' });
    const mismatch = await post({
      returnUrl,
      codeChallenge: challenge,
      codeChallengeMethod: 'S256',
    });
    expect(mismatch.status).toBe(401);
    mocks.getSatelliteAppSessionUser.mockResolvedValue({ id: 'user-1' });
    expect((await post({ returnUrl })).status).toBe(400);
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it('refuses a Worlds handoff to a foreign registry origin', async () => {
    vi.stubEnv('NEXT_PUBLIC_TUTURUUU_ACTIVE_APP_MOUNTS', 'worlds');
    registerApp({ id: 'worlds' });
    const response = await post({
      returnUrl: 'https://evil.com/worlds',
      codeChallenge: challenge,
      codeChallengeMethod: 'S256',
    });
    expect(response.status).toBe(400);
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it('keeps legacy registry apps unchanged without a challenge', async () => {
    registerApp({ id: 'yashie' });
    const response = await post({ returnUrl: callbackUrl });

    expect(response.status).toBe(200);
    const args = mocks.rpc.mock.calls[0]?.[1] as Record<string, unknown>;
    expect(mocks.rpc).toHaveBeenCalledWith(
      'generate_cross_app_token',
      expect.objectContaining({ p_target_app: 'yashie' })
    );
    expect(args).not.toHaveProperty('p_code_challenge');
  });

  it('binds an optional challenge for a legacy app', async () => {
    registerApp();
    const response = await post({
      codeChallenge: challenge,
      codeChallengeMethod: 'S256',
      returnUrl: callbackUrl,
    });

    expect(response.status).toBe(200);
    expect(mocks.rpc).toHaveBeenCalledWith(
      'generate_cross_app_token_pkce',
      expect.objectContaining({
        p_code_challenge: challenge,
        p_code_challenge_method: 'S256',
        p_target_app: 'fysh',
      })
    );
  });

  it('refuses to mint for a PKCE app without a challenge', async () => {
    registerApp({ requirePkce: true });
    const response = await post({ returnUrl: callbackUrl });

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toMatchObject({
      code: 'PKCE_REQUIRED',
    });
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it.each([
    [
      'plain method',
      { codeChallenge: challenge, codeChallengeMethod: 'plain' },
    ],
    ['missing method', { codeChallenge: challenge }],
    ['short challenge', { codeChallenge: 'abc', codeChallengeMethod: 'S256' }],
    [
      'non-base64url challenge',
      {
        codeChallenge: `${challenge.slice(0, 42)}+`,
        codeChallengeMethod: 'S256',
      },
    ],
  ])('rejects a %s', async (_label, pkce) => {
    registerApp({ requirePkce: true });
    const response = await post({ ...pkce, returnUrl: callbackUrl });

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toMatchObject({
      code: 'INVALID_CODE_CHALLENGE',
    });
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it('mints a challenge-bound token for a PKCE app', async () => {
    registerApp({ callbackPaths: ['/auth/callback'], requirePkce: true });
    const response = await post({
      codeChallenge: challenge,
      codeChallengeMethod: 'S256',
      returnUrl: callbackUrl,
    });

    expect(response.status).toBe(200);
    const body = (await response.json()) as { returnUrl: string };
    const returnUrl = new URL(body.returnUrl);
    expect(returnUrl.pathname).toBe('/auth/callback');
    expect(returnUrl.searchParams.get('token')).toBe('handoff-token');
    expect(returnUrl.searchParams.get('state')).toBe('s1');
    expect(mocks.rpc).toHaveBeenCalledWith(
      'generate_cross_app_token_pkce',
      expect.objectContaining({ p_code_challenge: challenge })
    );
  });

  it('pins return URLs to registered callback paths', async () => {
    registerApp({ callbackPaths: ['/auth/callback'], requirePkce: true });

    for (const generateToken of [false, true]) {
      const response = await post({
        codeChallenge: challenge,
        codeChallengeMethod: 'S256',
        generateToken,
        returnUrl: 'https://fysh.example/open-redirect?next=evil',
      });
      expect(response.status).toBe(400);
      await expect(response.json()).resolves.toEqual({
        error: 'Invalid returnUrl',
        ...(!generateToken && {
          registeredOriginFallback: {
            appName: 'fysh',
            origin: 'https://fysh.example',
          },
        }),
      });
      expect(response.headers.get('Location')).toBeNull();
    }
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it.each([
    ['https://fysh.example.evil.test/admin', true],
    ['https://fysh.example:8443/admin', true],
    ['https://user@fysh.example/admin', true],
    ['https://fysh.example/admin', false],
  ])('rejects recovery for %s (enabled: %s)', async (returnUrl, enabled) => {
    registerApp({ callbackPaths: ['/auth/callback'], enabled });
    const response = await post({ generateToken: false, returnUrl });

    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: 'Invalid returnUrl' });
    expect(response.headers.get('Location')).toBeNull();
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it('does not bind challenges to internal app verifiers', async () => {
    const response = await post({
      codeChallenge: challenge,
      codeChallengeMethod: 'S256',
      returnUrl: 'https://tasks.tuturuuu.localhost/login',
    });

    expect(response.status).toBe(200);
    const args = mocks.rpc.mock.calls[0]?.[1] as Record<string, unknown>;
    expect(args).toMatchObject({ p_target_app: 'tasks' });
    expect(args).not.toHaveProperty('p_code_challenge');
    expect(mocks.getExternalAppByReturnUrl).not.toHaveBeenCalled();
  });
});
