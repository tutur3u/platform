import type { TypedSupabaseClient } from '@tuturuuu/supabase/next/client';
import { type NextRequest, NextResponse } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  checkRateLimit: vi.fn(),
  getUser: vi.fn(),
  hasAuthenticatedApiSession: vi.fn(),
  isIPBlocked: vi.fn(),
  recordApiAuthFailure: vi.fn(),
}));

vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: vi.fn(),
  createClient: async () =>
    ({ auth: { getUser: mocks.getUser } }) as unknown as TypedSupabaseClient,
}));
vi.mock('@tuturuuu/utils/abuse-protection', () => ({
  buildAbuseRiskSubjects: () => [],
  extractIPFromHeaders: () => '203.0.113.1',
  isIPBlocked: mocks.isIPBlocked,
  recordApiAuthFailure: mocks.recordApiAuthFailure,
}));
vi.mock('@tuturuuu/utils/abuse-protection/user-suspension', () => ({
  checkUserSuspension: async () => ({ suspended: false }),
}));
vi.mock('@tuturuuu/utils/api-proxy-guard', () => ({
  hasAuthenticatedApiSession: mocks.hasAuthenticatedApiSession,
}));
vi.mock('./abuse-risk', () => ({
  enforceAdaptiveStepUpChallenge: async () => null,
  getAdaptiveRateLimitConfig: (config: unknown) => ({ config }),
  recordResponseAbuseSignal: vi.fn(),
  resolveWebAbuseDecision: async () => ({ reasons: [], tier: 'standard' }),
}));
vi.mock('./infrastructure/log-drain', () => ({
  setLogDrainUserContext: vi.fn(),
}));
vi.mock('./rate-limit', () => ({ checkRateLimit: mocks.checkRateLimit }));

import { withSessionAuth } from './api-auth';

const handler = vi.fn(() => NextResponse.json({ ok: true }));
const user = { id: 'user-1' };

function call(method = 'GET') {
  return withSessionAuth(handler)(
    new Request('https://app.test/api/v1/test', {
      headers: { authorization: 'Bearer synthetic' },
      method,
    }) as unknown as NextRequest
  );
}

// Error shapes follow auth-js: transport failures carry status 0, gateway
// failures their 5xx, and refused or missing sessions a 4xx.
describe('withSessionAuth auth backend outage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.checkRateLimit.mockResolvedValue({ allowed: true, headers: {} });
    mocks.hasAuthenticatedApiSession.mockReturnValue(true);
    mocks.isIPBlocked.mockResolvedValue(null);
  });

  it.each([
    ['transport failure', { name: 'AuthRetryableFetchError', status: 0 }],
    ['500', { name: 'AuthRetryableFetchError', status: 500 }],
    ['503', { name: 'AuthRetryableFetchError', status: 503 }],
    ['522', { name: 'AuthRetryableFetchError', status: 522 }],
  ])('refuses %s with 503 and records no failure', async (_name, error) => {
    for (const method of ['GET', 'POST']) {
      // A user returned beside an error is still not trusted.
      for (const resolved of [null, user]) {
        mocks.getUser.mockResolvedValue({ data: { user: resolved }, error });
        const response = await call(method);
        expect(response.status).toBe(503);
        expect(await response.json()).toEqual({
          error: 'Service Unavailable',
          message: 'Authentication unavailable',
        });
      }
    }
    expect(handler).not.toHaveBeenCalled();
    expect(mocks.recordApiAuthFailure).not.toHaveBeenCalled();
  });

  it.each([
    ['invalid token', { code: 'bad_jwt', status: 403 }],
    ['revoked session', { code: 'session_not_found', status: 403 }],
    ['expired token', { code: 'bad_jwt', status: 401 }],
    ['missing session', { name: 'AuthSessionMissingError', status: 400 }],
    ['no user and no error', null],
  ])('refuses %s with 401 and records the failure', async (_name, error) => {
    mocks.getUser.mockResolvedValue({ data: { user: null }, error });
    const response = await call();
    expect(response.status).toBe(401);
    expect(handler).not.toHaveBeenCalled();
    expect(mocks.recordApiAuthFailure).toHaveBeenCalledExactlyOnceWith(
      '203.0.113.1',
      '/api/v1/test'
    );
  });

  it('keeps a backend rate limit at 429 without recording a failure', async () => {
    mocks.getUser.mockResolvedValue({
      data: { user: null },
      error: { code: 'over_request_rate_limit', status: 429 },
    });
    const response = await call();
    expect(response.status).toBe(429);
    expect(response.headers.get('Retry-After')).toBe('60');
    expect(handler).not.toHaveBeenCalled();
    expect(mocks.recordApiAuthFailure).not.toHaveBeenCalled();
  });

  it('keeps an existing IP block during an outage', async () => {
    mocks.isIPBlocked.mockResolvedValue({
      expiresAt: new Date(Date.now() + 60_000),
      reason: 'api_abuse',
    });
    mocks.getUser.mockResolvedValue({
      data: { user: null },
      error: { status: 503 },
    });
    expect((await call()).status).toBe(429);
    expect(handler).not.toHaveBeenCalled();
  });

  it('admits a verified user once the backend answers', async () => {
    mocks.getUser.mockResolvedValue({ data: { user }, error: null });
    expect((await call()).status).toBe(200);
    expect(handler).toHaveBeenCalledTimes(1);
  });
});
