// @vitest-environment node
import { createAppSessionTokenPair } from '@tuturuuu/auth/app-session';
import { DEFAULT_APP_COORDINATION_SESSION_POLICY } from '@tuturuuu/auth/app-session-policy';
import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { POST } from './route';

const mocks = vi.hoisted(() => ({
  getUserById: vi.fn(),
  store: new Map<string, string>(),
}));

vi.mock('@/lib/infrastructure/log-drain', () => ({
  withRequestLogDrain: (_options: unknown, handler: () => Promise<Response>) =>
    handler(),
}));
vi.mock('@/lib/auth/app-session-end', () => ({
  checkAppSessionEnd: async () => 'live',
}));
vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: async () => ({
    auth: { admin: { getUserById: mocks.getUserById } },
  }),
}));
vi.mock('@tuturuuu/utils/upstash-rest', () => ({
  getUpstashRestRedisClient: async () => ({
    get: async (key: string) => mocks.store.get(key) ?? null,
    set: async (key: string, value: string) => {
      if (mocks.store.has(key)) return null;
      mocks.store.set(key, value);
      return 'OK';
    },
  }),
}));
vi.mock('@/lib/app-coordination/session-policy', () => ({
  getAppCoordinationSessionPolicy: async () => ({
    policy: DEFAULT_APP_COORDINATION_SESSION_POLICY,
    source: 'default',
  }),
}));

const now = () => Math.floor(Date.now() / 1000);
const proof = (more = {}) => ({
  factorId: 'factor',
  sessionId: 'session',
  verifiedAt: now() - 3600,
  ...more,
});
function account(...statuses: string[]) {
  mocks.getUserById.mockResolvedValue({
    data: {
      user: {
        app_metadata: {},
        email: 'agent@example.com',
        email_confirmed_at: '2026-01-01',
        factors: statuses.map((status) => ({ factor_type: 'totp', status })),
        id: 'user-1',
      },
    },
    error: null,
  });
}
const session = (mfa?: ReturnType<typeof proof>) =>
  createAppSessionTokenPair({ mfa, targetApp: 'learn', userId: 'user-1' })
    .refresh.token;
const renew = (refreshToken: string) =>
  POST(
    new NextRequest(
      'https://tuturuuu.localhost/api/v1/auth/cross-app-session/refresh',
      {
        body: JSON.stringify({ refreshToken, targetApp: 'learn' }),
        method: 'POST',
      }
    )
  );

beforeEach(() => {
  mocks.store.clear();
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  vi.stubEnv('TUTURUUU_APP_COORDINATION_SECRET', 'test-secret');
  account('verified');
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

describe('renewing an app session on an account with an authenticator app', () => {
  it('asks for the second step when the session records none', async () => {
    const response = await renew(session());
    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({ code: 'MFA_REQUIRED' });
  });

  it('renews a session that records it, and keeps the record', async () => {
    const first = await renew(session(proof()));
    expect(first.status).toBe(200);
    const { appSessionRefreshToken } = await first.json();
    expect((await renew(appSessionRefreshToken)).status).toBe(200);
  });

  it('renews on a phone approval only until the approval ends', async () => {
    expect(
      (await renew(session(proof({ expiresAt: now() + 60 })))).status
    ).toBe(200);
    expect((await renew(session(proof({ expiresAt: now() })))).status).toBe(
      403
    );
  });

  it.each([['none'], ['a half-added', 'unverified']])(
    'changes nothing with %s authenticator',
    async (_name, ...statuses) => {
      account(...statuses);
      expect((await renew(session())).status).toBe(200);
    }
  );

  it('asks a session made before the authenticator at its next renewal', async () => {
    account();
    const first = await renew(session());
    expect(first.status).toBe(200);
    account('verified');
    const { appSessionRefreshToken } = await first.json();
    expect((await renew(appSessionRefreshToken)).status).toBe(403);
  });

  it.each([
    [
      'an error',
      () =>
        mocks.getUserById.mockResolvedValueOnce({
          data: { user: null },
          error: { status: 503 },
        }),
    ],
    [
      'no answer',
      () => mocks.getUserById.mockRejectedValueOnce(new Error('offline')),
    ],
  ])(
    'can be tried again after %s from the account service',
    async (_name, fail) => {
      const token = session(proof());
      fail();
      const response = await renew(token);
      expect(response.status).toBe(503);
      expect(await response.json()).toMatchObject({
        code: 'APP_SESSION_REFRESH_UNAVAILABLE',
      });
      // The token's first use was not recorded.
      expect(mocks.store.size).toBe(0);
      expect((await renew(token)).status).toBe(200);
    }
  );

  it('refuses an account that is gone', async () => {
    mocks.getUserById.mockResolvedValue({
      data: { user: null },
      error: { status: 404 },
    });
    expect((await renew(session(proof()))).status).toBe(401);
  });
});
