// @vitest-environment node
import { createCliAppSession } from '@tuturuuu/auth/cli-session';
import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { POST } from './route';

const mocks = vi.hoisted(() => ({
  getUserById: vi.fn(),
  del: vi.fn(),
  store: new Map<string, string>(),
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
    del: mocks.del,
    set: async (key: string, value: string) => {
      if (mocks.store.has(key)) return null;
      mocks.store.set(key, value);
      return 'OK';
    },
  }),
}));
vi.mock('@/lib/app-coordination/session-policy', () => ({
  getCliAppSessionPolicy: async () => ({
    cliAccessTtlSeconds: 28_800,
    cliRefreshTtlSeconds: 7_776_000,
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
  createCliAppSession({ mfa, userId: 'user-1' }).refresh.token;
const renew = (refreshToken: string) =>
  POST(
    new NextRequest('https://tuturuuu.com/api/cli/auth/refresh', {
      body: JSON.stringify({ refreshToken }),
      method: 'POST',
    })
  );

beforeEach(() => {
  mocks.store.clear();
  mocks.del.mockReset().mockRejectedValue(new Error('cleanup unavailable'));
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  vi.stubEnv('TUTURUUU_APP_COORDINATION_SECRET', 'test-secret');
  account('verified');
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

describe('renewing a CLI session on an account with an authenticator app', () => {
  it('asks for the second step when the session records none', async () => {
    const response = await renew(session());
    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({ code: 'MFA_REQUIRED' });
  });

  it('renews a session that records it', async () => {
    expect((await renew(session(proof()))).status).toBe(200);
  });

  it('asks again once a phone approval has ended', async () => {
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

  it('can be tried again when the account service does not answer', async () => {
    const token = session(proof());
    mocks.getUserById.mockRejectedValueOnce(new Error('offline'));
    const response = await renew(token);
    expect(response.status).toBe(503);
    expect(await response.json()).toMatchObject({
      code: 'AUTH_IDENTITY_UNAVAILABLE',
    });
    // The same token still counts as unused.
    expect((await renew(token)).status).toBe(200);
    expect((await renew(token)).status).toBe(401);
  });

  it('keeps a retry available across overlapping failed lookups without cleanup', async () => {
    vi.stubEnv('ABUSE_GUARD_FAMILIES', 'replay');
    const token = session(proof());
    const started = Promise.withResolvers<void>();
    const lookup = Promise.withResolvers<never>();
    mocks.getUserById
      .mockImplementationOnce(() => {
        started.resolve();
        return lookup.promise;
      })
      .mockRejectedValueOnce(new Error('offline'));
    const first = renew(token);
    await started.promise;
    const second = await renew(token);
    lookup.reject(new Error('offline'));
    expect((await first).status).toBe(503);
    expect(second.status).toBe(503);
    expect(mocks.store.size).toBe(0);
    expect(mocks.del).not.toHaveBeenCalled();
    const retries = await Promise.all([renew(token), renew(token)]);
    expect(retries.map((r) => r.status).sort()).toEqual([200, 401]);
    expect((await renew(token)).status).toBe(401);
    expect(mocks.store.size).toBe(1);
  });
});
