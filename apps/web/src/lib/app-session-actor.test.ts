import type { AppSessionTargetApp } from '@tuturuuu/auth/app-session';
import {
  APP_LOGOUT_COOKIE_NAME,
  APP_SESSION_COOKIE_NAME,
  createAppSessionToken,
  createAppSessionUser,
  verifyAppSessionRequest,
} from '@tuturuuu/auth/app-session';
import { createCliAppSession } from '@tuturuuu/auth/cli-session';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { resolveRequestActor } from './app-session-actor';
import {
  mockIsolatedClient,
  SUPABASE_BEARER,
  SUPABASE_COOKIE,
  WEB_APP_COOKIE,
} from './app-session-actor.test-fixtures';

const mocks = vi.hoisted(() => ({
  createClient: vi.fn(),
  adminClient: vi.fn(),
  session: vi.fn(),
  suspended: vi.fn(),
  browserSuspension: vi.fn(),
  limit: vi.fn(),
}));

vi.mock('server-only', () => ({}));
vi.mock('@tuturuuu/supabase/next/server', async (original) => ({
  ...(await original<typeof import('@tuturuuu/supabase/next/server')>()),
  createClient: mocks.createClient,
  createAdminClient: mocks.adminClient,
}));
vi.mock('@tuturuuu/supabase/next/auth-session-user', () => ({
  resolveAuthenticatedSessionUser: async (client: { user: unknown }) => ({
    user: client.user,
    authError: null,
  }),
}));
vi.mock('@tuturuuu/utils/abuse-protection/user-suspension', () => ({
  isUserCurrentlySuspended: mocks.suspended,
  checkUserSuspension: mocks.browserSuspension,
}));
vi.mock('./api-auth', () => ({ resolveSessionAuthContext: mocks.session }));
vi.mock('./rate-limit', () => ({ checkRateLimit: mocks.limit }));

const options = {
  appTargets: ['wiki', 'sheets'],
  cliTarget: 'platform',
  routeParams: { wsId: 'workspace' },
  rateLimitKeyPrefix: 'fixture',
} as const;

function request(headers: HeadersInit, method = 'GET') {
  return new Request('https://tuturuuu.com/api/v1/workspaces/workspace', {
    headers,
    method,
  });
}

function appToken(targetApp: AppSessionTargetApp = 'wiki', userId = 'actor-b') {
  return createAppSessionToken({ targetApp, userId }).token;
}

function cookie(token: string) {
  return `${APP_SESSION_COOKIE_NAME}=${token}`;
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv('TUTURUUU_APP_COORDINATION_SECRET', 'fixture-coordination-secret');
  vi.stubEnv(
    'NEXT_PUBLIC_SUPABASE_URL',
    'https://satellite-fixture.supabase.co'
  );
  mocks.suspended.mockResolvedValue(false);
  mocks.browserSuspension.mockResolvedValue({ suspended: false });
  mocks.limit.mockResolvedValue({ allowed: true });
  mocks.adminClient.mockResolvedValue({ auth: {} });
  mocks.createClient.mockImplementation(async (req: Request) => ({
    user:
      !mockIsolatedClient(req) &&
      (req.headers.get('cookie')?.includes(SUPABASE_COOKIE) ||
        req.headers.get('authorization') === SUPABASE_BEARER)
        ? { id: 'actor-a' }
        : null,
  }));
  mocks.session.mockImplementation(
    async (
      req: Request,
      {
        allowAppSessionAuth,
      }: { allowAppSessionAuth: { targetApp: AppSessionTargetApp } }
    ) => {
      const verified = verifyAppSessionRequest(req, allowAppSessionAuth);
      return verified.ok
        ? {
            ok: true,
            user: createAppSessionUser(verified.claims),
            supabase: {},
          }
        : { ok: false };
    }
  );
});

afterEach(() => vi.unstubAllEnvs());

describe('satellite request actor', () => {
  it('resolves a scoped CLI bearer and never uses the app cookie', async () => {
    const { access } = createCliAppSession({ userId: 'cli-user' });
    const actor = await resolveRequestActor(
      request({
        authorization: `Bearer ${access.token}`,
        cookie: cookie(appToken()),
      }),
      options
    );
    expect(actor).toMatchObject({
      kind: 'cli',
      user: { id: 'cli-user' },
      principal: { user: { id: 'cli-user' } },
    });
    expect(mocks.session).not.toHaveBeenCalled();
    expect(mocks.suspended).toHaveBeenCalledWith('cli-user');
  });

  it('rejects a CLI refresh bearer and a CLI access cookie', async () => {
    const { access, refresh } = createCliAppSession({ userId: 'cli-user' });
    await expect(
      resolveRequestActor(
        request({ authorization: `Bearer ${refresh.token}` }),
        options
      )
    ).rejects.toMatchObject({ status: 401 });
    await expect(
      resolveRequestActor(request({ cookie: cookie(access.token) }), options)
    ).resolves.toMatchObject({ kind: 'supabase', user: null });
  });

  it('uses a valid app bearer ahead of companion cookies', async () => {
    const res = await resolveRequestActor(
      request({
        authorization: `Bearer ${appToken('sheets', 'bearer-user')}`,
        cookie: `${cookie(appToken())}; ${SUPABASE_COOKIE}`,
      }),
      options
    );
    expect(res).toMatchObject({
      kind: 'app',
      target: 'sheets',
      user: { id: 'bearer-user' },
    });
    expect(mocks.session.mock.calls[0]?.[0].headers.get('cookie')).toBeNull();
    expect(mocks.createClient).not.toHaveBeenCalled();
  });

  it.each(['invalid', 'wrong audience'] as const)(
    'returns 401 for an %s app bearer even with valid app and Supabase cookies',
    async (kind) => {
      const bearer =
        kind === 'invalid' ? 'ttr_app_invalid' : appToken('slides');
      const input = request({
        authorization: `Bearer ${bearer}`,
        cookie: `${cookie(appToken())}; ${SUPABASE_COOKIE}`,
      });
      await expect(resolveRequestActor(input, options)).rejects.toMatchObject({
        status: 401,
      });
      await expect(
        resolveRequestActor(input, { ...options, cliTarget: undefined })
      ).rejects.toMatchObject({ status: 401 });
      expect(mocks.session).not.toHaveBeenCalled();
      expect(mocks.createClient).not.toHaveBeenCalled();
    }
  );

  it('resolves an app cookie when it is the only supported credential', async () => {
    const auth = await resolveRequestActor(
      request({ cookie: cookie(appToken()) }),
      options
    );
    expect(auth).toMatchObject({
      kind: 'app',
      target: 'wiki',
      user: { id: 'actor-b' },
    });
    expect(mocks.suspended).toHaveBeenCalledWith('actor-b');
    expect(mocks.limit).not.toHaveBeenCalled();
  });

  it.each([
    new Headers({ cookie: SUPABASE_COOKIE }),
    new Headers({ authorization: SUPABASE_BEARER }),
  ])(
    'prefers Supabase with %o and removes both app cookies',
    async (headers) => {
      const input = new Headers(headers);
      input.append('cookie', `${cookie(appToken())}; ${WEB_APP_COOKIE}`);
      const result = await resolveRequestActor(request(input), options);
      expect(result).toMatchObject({
        kind: 'supabase',
        user: { id: 'actor-a' },
      });
      expect(mocks.session).not.toHaveBeenCalled();
      const sanitized = mocks.createClient.mock.calls[0]?.[0];
      expect(sanitized.headers.get('authorization')).toBe(
        input.get('authorization')
      );
      expect(sanitized.headers.get('cookie')).toBe(headers.get('cookie'));
    }
  );

  it('honors the logout fence for both signed app cookies and app bearers', async () => {
    const cookies = `${cookie(appToken())}; ${APP_LOGOUT_COOKIE_NAME}=1`;
    await expect(
      resolveRequestActor(request({ cookie: cookies }), options)
    ).resolves.toMatchObject({ kind: 'supabase', user: null });
    await expect(
      resolveRequestActor(
        request({
          cookie: cookies,
          authorization: `Bearer ${appToken()}`,
        }),
        options
      )
    ).rejects.toMatchObject({ status: 401 });
    expect(mocks.session).not.toHaveBeenCalled();
  });

  it('denies suspended sessions and propagates lookup failures before rate limiting', async () => {
    const input = request({ cookie: cookie(appToken()) }, 'POST');
    mocks.suspended.mockResolvedValueOnce(true);
    await expect(resolveRequestActor(input, options)).rejects.toMatchObject({
      status: 403,
    });
    mocks.suspended.mockRejectedValueOnce(
      new Error('Suspension lookup failed')
    );
    await expect(resolveRequestActor(input, options)).rejects.toThrow(
      'Suspension lookup failed'
    );
    expect(mocks.limit).not.toHaveBeenCalled();
  });

  it.each(['app', 'cli'] as const)(
    'limits %s mutations per user and exempts GET and HEAD',
    async (kind) => {
      const headers =
        kind === 'app'
          ? new Headers({ cookie: cookie(appToken('wiki', 'mutator')) })
          : new Headers({
              authorization: `Bearer ${createCliAppSession({ userId: 'mutator' }).access.token}`,
            });
      mocks.limit.mockResolvedValue(new Response(null, { status: 429 }));
      for (const method of ['GET', 'HEAD']) {
        await expect(
          resolveRequestActor(request(headers, method), options)
        ).resolves.toMatchObject({ kind });
      }
      expect(mocks.limit).not.toHaveBeenCalled();
      await expect(
        resolveRequestActor(request(headers, 'POST'), options)
      ).rejects.toMatchObject({ status: 429 });
      expect(mocks.limit).toHaveBeenCalledWith(
        `fixture:${kind}:mutate:mutator`,
        {
          windowMs: 60_000,
          maxRequests: 120,
        }
      );
    }
  );
});
