import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// Runs the real risk assessment and reputation resolver; only storage, the
// block list and the pass store are replaced.
const mocks = vi.hoisted(() => ({
  networkAllowed: vi.fn(),
  rpc: vi.fn(),
  redeem: vi.fn(),
  verify: vi.fn(),
}));
vi.mock('server-only', () => ({}));
vi.mock('next/headers', () => ({
  cookies: async () => ({ get: () => undefined }),
}));
vi.mock('../../../../../features/call/server/guest-event-network', () => ({
  meetEventClientIp: (headers: Headers) =>
    headers.get('cf-connecting-ip') ?? undefined,
  meetEventNetworkAllowed: mocks.networkAllowed,
}));
vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: async () => ({ rpc: mocks.rpc }),
}));
vi.mock('@tuturuuu/meet-core/features/call/lib/guest-access', () => ({
  resolveMeetGuestJoin: async () => ({ kind: 'available', meeting: {} }),
}));
vi.mock(
  '@tuturuuu/meet-core/features/call/lib/guest-rate-limit',
  async (importOriginal) => ({
    ...(await importOriginal<
      typeof import('@tuturuuu/meet-core/features/call/lib/guest-rate-limit')
    >()),
    checkMeetGuestJoinLimit: async () => ({ ok: true }),
  })
);
vi.mock('@tuturuuu/meet-core/features/call/server/guest-human-check', () => ({
  meetHumanCheckGuard: async () => null,
  meetHumanCheckScope: (id: string) => `meet:${id}`,
  meetHumanCheckSecret: () => 'secret-0123456789abcdef0123456789abcdef',
  meetHumanCheckStore: () => ({ incr: async () => 1 }),
}));
vi.mock('@tuturuuu/human-check', () => ({ redeemPassToken: mocks.redeem }));
vi.mock('@tuturuuu/meet-core/features/meeting-ai/server/usage-limit', () => ({
  meetAiUsageGuard: async () => ({ selection: { kind: 'off' } }),
}));
vi.mock('@tuturuuu/cloudflare/turnstile/server', () => ({
  extractTurnstileRemoteIp: () => '198.51.100.66',
  verifyTurnstileToken: mocks.verify,
}));

import { handleMeetGuestJoinPost, POST } from './route';

const meetingId = '7f2a528e-3bff-40ee-bfda-5b944ad03ed8';
const params = { params: Promise.resolve({ meetingId }) };
const SAFARI =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15';
const trustRow = (limitMode = 'inherit_multiplier') => ({
  tier: 'standard',
  decision_source: 'override',
  trust_multiplier: 1,
  subject_key: 'ip:203.0.113.4',
  limit_mode: limitMode,
});

function guestRequest(
  body: unknown,
  userAgent: string,
  ip?: string | null,
  origin = 'https://meet.test'
) {
  return new Request(`${origin}/api/meet-call/${meetingId}/guest`, {
    method: 'POST',
    headers: {
      origin,
      'content-type': 'application/json',
      ...(ip ? { 'cf-connecting-ip': ip } : {}),
      'user-agent': userAgent,
    },
    body: JSON.stringify(body),
  });
}

function redeemPass(userAgent = SAFARI, ip: string | null = '203.0.113.4') {
  return guestRequest(
    { displayName: 'An', humanPassToken: 'pass' },
    userAgent,
    ip
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  mocks.networkAllowed.mockResolvedValue(true);
  mocks.rpc.mockImplementation(async (name: string) =>
    name === 'get_rate_limit_trust_decision'
      ? { data: [trustRow()], error: null }
      : { data: null, error: null }
  );
  mocks.redeem.mockResolvedValue({ ok: true, jti: 'jti-1' });
});
afterEach(() => vi.unstubAllEnvs());

describe('a request without a trusted client IP', () => {
  const askHost = (origin?: string) =>
    guestRequest(
      { displayName: 'An', hostApproval: true },
      SAFARI,
      null,
      origin
    );

  it('is refused outside local development before any lookup', async () => {
    for (const response of [
      await POST(askHost(), params),
      await POST(redeemPass(SAFARI, null), params),
    ]) {
      expect(response.status).toBe(403);
      expect((await response.json()).code).toBe('MEET_GUEST_NETWORK_UNTRUSTED');
      expect(response.headers.get('Set-Cookie')).toBeNull();
    }
    expect(mocks.rpc).not.toHaveBeenCalled();
    expect(mocks.networkAllowed).not.toHaveBeenCalled();
    expect(mocks.redeem).not.toHaveBeenCalled();
  });

  it('reaches the lobby only with the local flag on a local host', async () => {
    vi.stubEnv('NODE_ENV', 'development');
    expect((await POST(askHost('http://localhost:3000'), params)).status).toBe(
      403
    );
    vi.stubEnv('MEET_ALLOW_UNTRUSTED_LOCAL_IP', '1');
    expect((await POST(askHost(), params)).status).toBe(403);
    const response = await POST(askHost('http://localhost:3000'), params);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true, verified: false });
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('MEET_REALTIME_TOKEN_SECRET', 'meet-production-token-secret');
    const refused = await POST(askHost('http://localhost:3000'), params);
    expect(refused.status).toBe(403);
    expect((await refused.json()).code).toBe('MEET_GUEST_NETWORK_UNTRUSTED');
    expect(mocks.networkAllowed).not.toHaveBeenCalled();
  });
});

describe('puzzle pass redemption in an ordinary room', () => {
  async function expectRefused(response: Response) {
    expect(response.status).toBe(403);
    expect((await response.json()).code).toBe(
      'MEET_GUEST_VERIFICATION_REQUIRED'
    );
    expect(response.headers.get('Set-Cookie')).toBeNull();
    expect(mocks.redeem).not.toHaveBeenCalled();
  }

  it('refuses a scripted client', async () => {
    await expectRefused(await POST(redeemPass('curl/8.4.0'), params));
  });

  it('refuses a blocked marker past the first 512 characters', async () => {
    const long = `${SAFARI} ${'x'.repeat(512)}`.slice(0, 512);
    await expectRefused(await POST(redeemPass(`${long} curl/8.4.0`), params));
  });

  it('refuses a network blocked after the puzzle was issued', async () => {
    mocks.networkAllowed.mockResolvedValue(false);
    await expectRefused(await POST(redeemPass(), params));
    expect(mocks.networkAllowed).toHaveBeenCalledWith('203.0.113.4');
  });

  it('refuses a reputation row in the blocked limit mode', async () => {
    mocks.rpc.mockImplementation(async (name: string) =>
      name === 'get_rate_limit_trust_decision'
        ? { data: [trustRow('blocked')], error: null }
        : { data: null, error: null }
    );
    await expectRefused(await POST(redeemPass(), params));
  });

  it('redeems a clean browser pass as a verified session', async () => {
    const response = await POST(redeemPass(), params);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true, verified: true });
    expect(mocks.redeem).toHaveBeenCalledWith(
      expect.objectContaining({ subject: '203.0.113.4' })
    );
  });

  it('skips the recheck for a pass the server issued to staff QA', async () => {
    const response = await handleMeetGuestJoinPost(
      redeemPass('curl/8.4.0'),
      params,
      { existingCookie: null, serverIssuedPass: true }
    );
    expect(response.status).toBe(200);
    expect(mocks.redeem).toHaveBeenCalledTimes(1);
  });
});
