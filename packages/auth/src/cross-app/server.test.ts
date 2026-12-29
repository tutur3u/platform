vi.mock('@tuturuuu/utils/required-mfa-app-session', () => ({
  isRequiredMfaProofAllowed: async () => true,
}));

import { createMfaTransfer } from '@tuturuuu/utils/required-mfa-transfer';
import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import * as appSession from '../app-session';
import { createPOST, createRefreshPOST } from './server';

const mocks = vi.hoisted(() => ({
  createClient: vi.fn(),
  redeemPkce: vi.fn(),
}));

vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: async () => ({
    rpc: mocks.redeemPkce,
    auth: {
      admin: {
        getUserById: async (id: string) => ({
          data: {
            user: {
              id,
              email: 'agent@example.com',
              email_confirmed_at: '2026-01-01',
            },
          },
          error: null,
        }),
      },
    },
  }),
  createClient: (...args: unknown[]) => mocks.createClient(...args),
}));

describe('cross-app server verification', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.unstubAllGlobals();
    vi.stubEnv('APP_COORDINATION_TOKEN_SECRET', '');
    vi.stubEnv('SUPABASE_SECRET_KEY', '');
    vi.stubEnv('SUPABASE_SERVICE_KEY', '');
    vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', '');
    vi.stubEnv('TUTURUUU_APP_COORDINATION_SECRET', 'test-secret');

    mocks.createClient.mockResolvedValue({
      rpc: vi.fn().mockResolvedValue({
        data: [
          {
            session_data: { email: 'agent@example.com' },
            user_id: 'user-1',
          },
        ],
        error: null,
      }),
    });
  });

  it('sets an HttpOnly Tuturuuu app-session cookie without returning Supabase session tokens', async () => {
    const handler = createPOST('learn');

    const response = await handler(
      new NextRequest('https://learn.tuturuuu.com/api/auth/verify-app-token', {
        body: JSON.stringify({ token: 'copy-token' }),
        method: 'POST',
      })
    );

    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('no-store');
    await expect(response.json()).resolves.toEqual({
      appSessionCreated: true,
      appSessionRefreshEarlySeconds: 900,
      userId: 'user-1',
      valid: true,
    });
    expect(response.headers.get('set-cookie')).toContain(
      'tuturuuu_app_session=ttr_app_'
    );
    expect(response.headers.get('set-cookie')).toContain(
      'tuturuuu_app_session_refresh=ttr_app_'
    );
    expect(response.headers.get('set-cookie')).toContain('HttpOnly');
    expect(response.headers.get('set-cookie')).not.toContain('Domain=');
  });

  it('uses central Web verification for satellite app-session cookies', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      Response.json({
        appSessionExpiresAt: '2026-01-01T00:00:00.000Z',
        appSessionRefreshEarlySeconds: 120,
        appSessionRefreshExpiresAt: '2026-01-31T00:00:00.000Z',
        appSessionRefreshToken: 'ttr_app_central-refresh',
        appSessionToken: 'ttr_app_central-session',
        internalAppSessionPolicy: {
          internalAppAccessTtlSeconds: 600,
          internalAppRefreshEarlySeconds: 120,
          internalAppRefreshTtlSeconds: 86_400,
        },
        sessionData: { email: 'learn@example.com' },
        userId: 'user-2',
        valid: true,
      })
    );
    vi.stubGlobal('fetch', fetchMock);

    const handler = createPOST('learn', {
      verificationBaseUrl: 'https://tuturuuu.localhost',
    });

    const response = await handler(
      new NextRequest(
        'https://learn.tuturuuu.localhost/api/auth/verify-app-token',
        {
          body: JSON.stringify({ token: 'learn-token' }),
          method: 'POST',
        }
      )
    );

    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('no-store');
    await expect(response.json()).resolves.toMatchObject({
      appSessionCreated: true,
      userId: 'user-2',
      valid: true,
    });

    const fetchCall = fetchMock.mock.calls[0];

    expect(fetchCall).toBeDefined();

    const [url, init] = fetchCall!;
    expect(String(url)).toBe(
      'https://tuturuuu.localhost/api/v1/auth/cross-app-token/verify'
    );
    expect(new Headers(init.headers).get('user-agent')).toBe(
      'Tuturuuu-Cross-App/1.0'
    );
    expect(JSON.parse(init.body as string)).toEqual({
      targetApp: 'learn',
      token: 'learn-token',
    });
    expect(mocks.createClient).not.toHaveBeenCalled();
    const setCookie = response.headers.get('set-cookie') ?? '';
    expect(setCookie).toContain('tuturuuu_app_session=ttr_app_');
    expect(setCookie).toContain('tuturuuu_app_session_refresh=ttr_app_');
    expect(setCookie).toContain(
      'tuturuuu_web_app_session=ttr_app_central-session'
    );
    expect(setCookie).toContain(
      'tuturuuu_web_app_session_refresh=ttr_app_central-refresh'
    );
  });

  it('does not require satellite signing secrets when Web returns app-session cookies', async () => {
    vi.stubEnv('TUTURUUU_APP_COORDINATION_SECRET', '');
    vi.stubEnv('APP_COORDINATION_TOKEN_SECRET', '');
    vi.stubEnv('SUPABASE_SECRET_KEY', '');
    vi.stubEnv('SUPABASE_SERVICE_KEY', '');
    vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', '');

    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        Response.json({
          appSessionExpiresAt: '2026-01-01T00:00:00.000Z',
          appSessionRefreshEarlySeconds: 120,
          appSessionRefreshExpiresAt: '2026-01-31T00:00:00.000Z',
          appSessionRefreshToken: 'ttr_app_central-refresh',
          appSessionToken: 'ttr_app_central-session',
          internalAppSessionPolicy: {
            internalAppAccessTtlSeconds: 600,
            internalAppRefreshEarlySeconds: 120,
            internalAppRefreshTtlSeconds: 86_400,
          },
          sessionData: { email: 'chat@example.com' },
          userId: 'user-2',
          valid: true,
        })
      )
    );

    const handler = createPOST('chat', {
      verificationBaseUrl: 'https://tuturuuu.localhost',
    });

    const response = await handler(
      new NextRequest(
        'https://chat.tuturuuu.localhost/api/auth/verify-app-token',
        {
          body: JSON.stringify({ token: 'chat-token' }),
          method: 'POST',
        }
      )
    );

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      appSessionCreated: true,
      appSessionRefreshEarlySeconds: 120,
      userId: 'user-2',
      valid: true,
    });

    const setCookie = response.headers.get('set-cookie') ?? '';
    expect(setCookie).toContain('tuturuuu_app_session=ttr_app_');
    expect(setCookie).toContain('tuturuuu_app_session_refresh=ttr_app_');
    expect(setCookie).toContain(
      'tuturuuu_web_app_session=ttr_app_central-session'
    );
    expect(setCookie).toContain(
      'tuturuuu_web_app_session_refresh=ttr_app_central-refresh'
    );
  });

  it('refreshes satellite cookies with Web-issued app-session tokens without local signing secrets', async () => {
    vi.stubEnv('TUTURUUU_APP_COORDINATION_SECRET', '');
    vi.stubEnv('APP_COORDINATION_TOKEN_SECRET', '');
    vi.stubEnv('SUPABASE_SECRET_KEY', '');
    vi.stubEnv('SUPABASE_SERVICE_KEY', '');
    vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', '');

    const fetchMock = vi.fn().mockResolvedValue(
      Response.json({
        appSessionExpiresAt: '2026-01-01T00:00:00.000Z',
        appSessionRefreshEarlySeconds: 120,
        appSessionRefreshExpiresAt: '2026-01-31T00:00:00.000Z',
        appSessionRefreshToken: 'ttr_app_refreshed-refresh',
        appSessionToken: 'ttr_app_refreshed-session',
        internalAppSessionPolicy: {
          internalAppAccessTtlSeconds: 600,
          internalAppRefreshEarlySeconds: 120,
          internalAppRefreshTtlSeconds: 86_400,
        },
        sessionData: { email: 'chat@example.com' },
        userId: 'user-2',
        valid: true,
      })
    );
    vi.stubGlobal('fetch', fetchMock);

    const handler = createRefreshPOST('chat', {
      verificationBaseUrl: 'https://tuturuuu.localhost',
    });

    const response = await handler(
      new NextRequest(
        'https://chat.tuturuuu.localhost/api/auth/refresh-app-session',
        {
          body: JSON.stringify({ refreshToken: 'ttr_app_existing-refresh' }),
          method: 'POST',
        }
      )
    );

    expect(response.status).toBe(200);
    expect(fetchMock).toHaveBeenCalledWith(
      new URL(
        '/api/v1/auth/cross-app-session/refresh',
        'https://tuturuuu.localhost'
      ),
      expect.objectContaining({
        headers: expect.objectContaining({
          'User-Agent': 'Tuturuuu-Cross-App/1.0',
        }),
        body: JSON.stringify({
          refreshToken: 'ttr_app_existing-refresh',
          targetApp: 'chat',
        }),
      })
    );

    const setCookie = response.headers.get('set-cookie') ?? '';
    expect(setCookie).toContain('tuturuuu_app_session=ttr_app_');
    expect(setCookie).toContain('tuturuuu_app_session_refresh=ttr_app_');
    expect(setCookie).toContain(
      'tuturuuu_web_app_session=ttr_app_refreshed-session'
    );
    expect(setCookie).toContain(
      'tuturuuu_web_app_session_refresh=ttr_app_refreshed-refresh'
    );
  });

  it('does not call central refresh verification with only an access token', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    const handler = createRefreshPOST('chat', {
      verificationBaseUrl: 'https://tuturuuu.localhost',
    });

    const response = await handler(
      new NextRequest(
        'https://chat.tuturuuu.localhost/api/auth/refresh-app-session',
        {
          body: JSON.stringify({ accessToken: 'ttr_app_existing-access' }),
          method: 'POST',
        }
      )
    );

    expect(response.status).toBe(401);
    await expect(response.json()).resolves.toEqual({
      error: 'Missing app session refresh credentials',
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each([503, 401, 400, 500, 403])(
    'preserves refresh status classification for central %s without minting cookies',
    async (status) => {
      const mint = vi.spyOn(appSession, 'createAppSessionTokenPair');
      const fetchMock = vi
        .fn()
        .mockResolvedValue(
          Response.json({ unexpected: 'not forwarded' }, { status })
        );
      vi.stubGlobal('fetch', fetchMock);
      const response = await createRefreshPOST('chat', {
        verificationBaseUrl: 'https://central.example.test',
      })(
        new NextRequest(
          'https://chat.example.test/api/auth/refresh-app-session',
          {
            method: 'POST',
            body: JSON.stringify({ refreshToken: 'synthetic-refresh' }),
            headers: { cookie: 'tuturuuu_app_session=existing' },
          }
        )
      );
      expect(response.status).toBe(
        status === 503 || status === 403 ? status : 401
      );
      expect(response.headers.get('cache-control')).toBe('no-store');
      expect(response.headers.get('set-cookie')).toBeNull();
      expect(await response.json()).toEqual(
        status === 503
          ? {
              code: 'APP_SESSION_REFRESH_UNAVAILABLE',
              error: 'App session refresh temporarily unavailable',
            }
          : status === 403
            ? {
                code: 'MFA_REQUIRED',
                error: 'MFA verification required',
              }
            : { error: 'Invalid or expired app session refresh credentials' }
      );
      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(mocks.createClient).not.toHaveBeenCalled();
      expect(mint).not.toHaveBeenCalled();
      mint.mockRestore();
    }
  );

  it('does not relabel an unexpected fetch rejection as a replay-store outage', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockRejectedValue(new Error('synthetic transport failure'))
    );
    const pending = createRefreshPOST('chat', {
      verificationBaseUrl: 'https://central.example.test',
    })(
      new NextRequest(
        'https://chat.example.test/api/auth/refresh-app-session',
        {
          method: 'POST',
          body: JSON.stringify({ refreshToken: 'synthetic-refresh' }),
        }
      )
    );
    await expect(pending).rejects.toThrow('synthetic transport failure');
  });

  it('mints app-session cookies in satellite deployments with only the existing server-side Supabase secret', async () => {
    vi.stubEnv('TUTURUUU_APP_COORDINATION_SECRET', '');
    vi.stubEnv('APP_COORDINATION_TOKEN_SECRET', '');
    vi.stubEnv('SUPABASE_SECRET_KEY', 'supabase-server-secret');

    const handler = createPOST('learn');

    const response = await handler(
      new NextRequest('https://learn.tuturuuu.com/api/auth/verify-app-token', {
        body: JSON.stringify({ token: 'copy-token' }),
        method: 'POST',
      })
    );

    expect(response.status).toBe(200);
    expect(response.headers.get('set-cookie')).toContain(
      'tuturuuu_app_session=ttr_app_'
    );
  });

  it('uses only the challenge-bound validator when a CLI verifier is supplied', async () => {
    const verifier = 'v'.repeat(43);
    mocks.redeemPkce.mockResolvedValue({ data: [], error: null });
    const handler = createPOST('platform', { sessionKind: 'cli-app-session' });
    const response = await handler(
      new NextRequest('https://tuturuuu.com/api/cli/auth/verify', {
        body: JSON.stringify({ token: 'handoff', codeVerifier: verifier }),
        method: 'POST',
      })
    );
    expect(response.status).toBe(401);
    expect(mocks.redeemPkce).toHaveBeenCalledExactlyOnceWith(
      'validate_cross_app_token_with_session_pkce',
      {
        p_code_verifier: verifier,
        p_target_app: 'platform',
        p_token: 'handoff',
      }
    );
    const client = await mocks.createClient.mock.results[0]?.value;
    expect(client.rpc).not.toHaveBeenCalled();
  });

  it('returns Tuturuuu-managed app-session JWTs for CLI token exchange', async () => {
    const handler = createPOST('platform', {
      sessionKind: 'cli-app-session',
    });

    const response = await handler(
      new NextRequest('https://tuturuuu.com/api/cli/auth/verify', {
        body: JSON.stringify({ token: 'copy-token' }),
        method: 'POST',
      })
    );

    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body).toMatchObject({
      email: 'agent@example.com',
      session: {
        token_type: 'bearer',
      },
      sessionCreated: true,
      userId: 'user-1',
      valid: true,
    });
    expect(body.session.access_token).toMatch(/^ttr_app_/u);
    expect(body.session.refresh_token).toMatch(/^ttr_app_/u);
    expect(response.headers.get('set-cookie')).toBeNull();
  });

  it.each([
    ['a phone approval just given, from an older step', 3600, 30, 200],
    ['an older phone approval', 3600, 601, 403],
    ['an older step of its own', 601, undefined, 403],
    ['a step of its own just done', 30, undefined, 200],
  ])('answers a CLI login with %s', async (_name, step, approval, status) => {
    const now = Math.floor(Date.now() / 1000);
    mocks.createClient.mockResolvedValue({
      rpc: vi.fn().mockResolvedValue({
        data: [
          {
            session_data: {
              email: 'agent@example.com',
              mfaTransfer: createMfaTransfer('user-1', 'platform', {
                factorId: 'factor',
                sessionId: 'phone-session',
                verifiedAt: now - step,
                ...(approval === undefined
                  ? {}
                  : { approvedAt: now - approval, expiresAt: now + 3600 }),
              }),
            },
            user_id: 'user-1',
          },
        ],
        error: null,
      }),
    });
    const response = await createPOST('platform', {
      sessionKind: 'cli-app-session',
    })(
      new NextRequest('https://tuturuuu.com/api/cli/auth/verify', {
        body: JSON.stringify({ token: 'copy-token' }),
        method: 'POST',
      })
    );
    expect(response.status).toBe(status);
    if (status === 403)
      expect(await response.json()).toMatchObject({ code: 'MFA_STALE' });
  });

  it('registers the CLI session a browser login creates', async () => {
    const registerCliSession = vi.fn(
      async () => '0d6e1c4a-0000-4000-8000-000000000001'
    );
    const handler = createPOST('platform', {
      registerCliSession,
      resolveCliSessionPolicy: () => ({
        cliAccessTtlSeconds: 3600,
        cliRefreshTtlSeconds: 86_400,
      }),
      sessionKind: 'cli-app-session',
    });
    const request = new NextRequest(
      'https://tuturuuu.com/api/cli/auth/verify',
      {
        body: JSON.stringify({ token: 'copy-token' }),
        method: 'POST',
      }
    );

    const response = await handler(request);
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(registerCliSession).toHaveBeenCalledExactlyOnceWith({
      refreshTtlSeconds: 86_400,
      request,
      userId: 'user-1',
    });
    expect(body.sessionId).toBe('0d6e1c4a-0000-4000-8000-000000000001');
  });

  it('still logs in unregistered when registration fails', async () => {
    const consoleError = vi
      .spyOn(console, 'error')
      .mockImplementation(() => {});
    const handler = createPOST('platform', {
      registerCliSession: async () => {
        throw new Error('registry down');
      },
      sessionKind: 'cli-app-session',
    });

    const response = await handler(
      new NextRequest('https://tuturuuu.com/api/cli/auth/verify', {
        body: JSON.stringify({ token: 'copy-token' }),
        method: 'POST',
      })
    );
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.sessionId).toBeUndefined();
    consoleError.mockRestore();
  });
});
