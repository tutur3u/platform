import { beforeEach, describe, expect, it, vi } from 'vitest';

// Runs the real risk assessment and reputation resolver; only storage, the
// block list and the puzzle store are replaced.
const mocks = vi.hoisted(() => ({
  networkAllowed: vi.fn(),
  rpc: vi.fn(),
  place: vi.fn(),
  attempt: vi.fn(),
}));
vi.mock('server-only', () => ({}));
vi.mock(
  '../../../../../../../features/call/server/guest-event-network',
  () => ({
    meetEventClientIp: (headers: Headers) =>
      headers.get('cf-connecting-ip') ?? undefined,
    meetEventNetworkAllowed: mocks.networkAllowed,
  })
);
vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: async () => ({ rpc: mocks.rpc }),
}));
vi.mock('@tuturuuu/meet-core/features/call/lib/guest-access', () => ({
  resolveMeetGuestJoin: async () => ({ kind: 'available', meeting: {} }),
}));
vi.mock('@tuturuuu/meet-core/features/call/server/guest-human-check', () => ({
  chargeMeetHumanCheckPlacement: mocks.place,
  meetHumanCheckGuard: async () => null,
  meetHumanCheckScope: (id: string) => `meet:${id}`,
  meetHumanCheckSecret: () => 'secret-0123456789abcdef0123456789abcdef',
  meetHumanCheckStore: () => ({}),
}));
vi.mock('@tuturuuu/human-check', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@tuturuuu/human-check')>()),
  verifyJigsawAttempt: mocks.attempt,
}));
vi.mock('@tuturuuu/cloudflare/turnstile/server', () => ({
  extractTurnstileRemoteIp: () => '198.51.100.66',
}));

import { POST } from './route';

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

function placement(userAgent = SAFARI, ip: string | null = '203.0.113.4') {
  return new Request(
    `https://meet.test/api/meet-call/${meetingId}/guest/human-check/verify`,
    {
      method: 'POST',
      headers: {
        origin: 'https://meet.test',
        'content-type': 'application/json',
        ...(ip ? { 'cf-connecting-ip': ip } : {}),
        'user-agent': userAgent,
      },
      body: JSON.stringify({
        token: 'puzzle-token',
        x: 120,
        mode: 'pointer',
        trajectory: [],
      }),
    }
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
  mocks.place.mockResolvedValue({ ok: true });
  mocks.attempt.mockResolvedValue({ ok: false, reason: 'position', retry: 1 });
});

describe('puzzle placement in an ordinary room', () => {
  async function expectRefused(response: Response) {
    expect(response.status).toBe(403);
    expect((await response.json()).code).toBe(
      'MEET_GUEST_VERIFICATION_REQUIRED'
    );
    expect(mocks.attempt).not.toHaveBeenCalled();
  }

  it('refuses a scripted client', async () => {
    await expectRefused(await POST(placement('curl/8.4.0'), params));
  });

  it('refuses a network blocked after the puzzle was issued', async () => {
    mocks.networkAllowed.mockResolvedValue(false);
    await expectRefused(await POST(placement(), params));
    expect(mocks.networkAllowed).toHaveBeenCalledWith('203.0.113.4');
  });

  it('refuses a reputation row in the blocked limit mode', async () => {
    mocks.rpc.mockImplementation(async (name: string) =>
      name === 'get_rate_limit_trust_decision'
        ? { data: [trustRow('blocked')], error: null }
        : { data: null, error: null }
    );
    await expectRefused(await POST(placement(), params));
  });

  it('refuses a placement without a trusted client IP before charging it', async () => {
    const response = await POST(placement(SAFARI, null), params);
    expect(response.status).toBe(403);
    expect((await response.json()).code).toBe('MEET_GUEST_NETWORK_UNTRUSTED');
    expect(mocks.place).not.toHaveBeenCalled();
    expect(mocks.rpc).not.toHaveBeenCalled();
    expect(mocks.attempt).not.toHaveBeenCalled();
  });

  it('checks a clean browser placement on the trusted client IP', async () => {
    const response = await POST(placement(), params);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: false, retry: 1 });
    expect(mocks.place).toHaveBeenCalledWith(
      '203.0.113.4',
      null,
      expect.any(Function),
      false
    );
    expect(mocks.attempt).toHaveBeenCalledWith(
      expect.objectContaining({ subject: '203.0.113.4' })
    );
  });
});
