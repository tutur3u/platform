import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  resolve: vi.fn(),
  creatorIsStaff: vi.fn(),
  cookie: vi.fn(),
  verify: vi.fn(),
  limit: vi.fn(),
  unverifiedLimit: vi.fn(),
  risk: vi.fn(),
  redeem: vi.fn(),
  networkAllowed: vi.fn(),
}));
vi.mock('next/headers', () => ({
  cookies: async () => ({ get: mocks.cookie }),
}));
vi.mock('server-only', () => ({}));
vi.mock('@tuturuuu/utils/meet-duration', () => ({
  isVerifiedMeetCreator: mocks.creatorIsStaff,
}));
vi.mock('../../../../../features/call/server/guest-event-network', () => ({
  meetEventClientIp: (headers: Headers) =>
    headers.get('cf-connecting-ip') ?? '203.0.113.4',
  meetEventNetworkAllowed: mocks.networkAllowed,
}));
// The real risk assessment runs offline: no reputation row, no signal store.
vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: async () => {
    throw new Error('offline');
  },
}));
vi.mock('@tuturuuu/meet-core/features/call/lib/guest-access', () => ({
  resolveMeetGuestJoin: mocks.resolve,
}));
vi.mock(
  '@tuturuuu/meet-core/features/call/lib/guest-rate-limit',
  async (importOriginal) => ({
    ...(await importOriginal<
      typeof import('@tuturuuu/meet-core/features/call/lib/guest-rate-limit')
    >()),
    checkMeetGuestJoinLimit: mocks.limit,
  })
);
vi.mock('@tuturuuu/meet-core/features/call/lib/guest-unverified-limit', () => ({
  MEET_GUEST_UNVERIFIED_NETWORK_LIMIT: 3,
  checkMeetGuestUnverifiedLimit: mocks.unverifiedLimit,
}));
vi.mock(
  '@tuturuuu/meet-core/features/call/server/guest-unverified-risk',
  () => ({ assessMeetGuestUnverifiedJoin: mocks.risk })
);
const realRisk = () =>
  vi.importActual<
    typeof import('@tuturuuu/meet-core/features/call/server/guest-unverified-risk')
  >('@tuturuuu/meet-core/features/call/server/guest-unverified-risk');
vi.mock('@tuturuuu/meet-core/features/call/server/guest-human-check', () => ({
  meetHumanCheckGuard: async () => null,
  meetHumanCheckScope: (id: string) => `meet:${id}`,
  meetHumanCheckSecret: () => 'secret-0123456789abcdef0123456789abcdef',
  meetHumanCheckStore: () => ({ incr: async () => 1 }),
}));
vi.mock('@tuturuuu/human-check', () => ({ redeemPassToken: mocks.redeem }));
vi.mock('@tuturuuu/meet-core/features/meeting-ai/server/usage-limit', () => ({
  meetAiUsageGuard: vi.fn(async () => ({ selection: { kind: 'off' } })),
}));
vi.mock('@tuturuuu/cloudflare/turnstile/server', () => ({
  // A forwarding-header address the routes must never key on.
  extractTurnstileRemoteIp: () => '198.51.100.66',
  verifyTurnstileToken: mocks.verify,
}));

import { verifyMeetGuestSession } from '@tuturuuu/meet-core/features/call/lib/guest-session';
import { DELETE, POST } from './route';

const meetingId = '7f2a528e-3bff-40ee-bfda-5b944ad03ed8';
const url = `https://meet.test/api/meet-call/${meetingId}/guest`;

const SAFARI =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15';

function request(
  body: unknown,
  origin = 'https://meet.test',
  userAgent = SAFARI
) {
  return new Request(url, {
    method: 'POST',
    headers: {
      origin,
      'content-type': 'application/json',
      'user-agent': userAgent,
    },
    body: JSON.stringify(body),
  });
}
const params = { params: Promise.resolve({ meetingId }) };

beforeEach(() => {
  vi.clearAllMocks();
  mocks.cookie.mockReturnValue(undefined);
  mocks.limit.mockResolvedValue({ ok: true });
  mocks.resolve.mockResolvedValue({ kind: 'available', meeting: {} });
  mocks.creatorIsStaff.mockResolvedValue(false);
  mocks.verify.mockResolvedValue(undefined);
  mocks.unverifiedLimit.mockResolvedValue({ ok: true });
  mocks.networkAllowed.mockResolvedValue(true);
  mocks.risk.mockResolvedValue({
    allowed: true,
    networkLimit: 3,
    decision: null,
  });
});

async function cookieSession(response: Response) {
  const header = response.headers.get('Set-Cookie') ?? '';
  const value = header.split(';')[0]?.split('=').slice(1).join('=');
  return verifyMeetGuestSession(
    value,
    meetingId,
    'meet-local-development-token-secret'
  );
}

it.each([
  [true, 604800],
  [false, 43200],
])(
  'uses the verified creator status %s for guest cookie lifetime',
  async (staff, maxAge) => {
    mocks.resolve.mockResolvedValue({
      kind: 'available',
      meeting: { creator_id: 'creator' },
    });
    mocks.creatorIsStaff.mockResolvedValue(staff);
    const response = await POST(
      request({ displayName: 'An', turnstileToken: 'proof' }),
      params
    );
    expect(response.status).toBe(200);
    expect(response.headers.get('Set-Cookie')).toContain(`Max-Age=${maxAge}`);
    expect((await cookieSession(response))?.staffMeeting).toBe(
      staff ? true : undefined
    );
    expect(mocks.creatorIsStaff).toHaveBeenCalledExactlyOnceWith('creator');
  }
);

it('refuses cross-origin requests before any check', async () => {
  const response = await POST(
    request({ displayName: 'An' }, 'https://evil.test'),
    params
  );
  expect(response.status).toBe(403);
  expect(mocks.limit).not.toHaveBeenCalled();
});

it('requires a display name', async () => {
  const response = await POST(request({ displayName: '  ' }), params);
  expect(response.status).toBe(400);
  expect(mocks.limit).not.toHaveBeenCalled();
});

it('counts the attempt after resolving room policy and before Turnstile', async () => {
  mocks.limit.mockResolvedValue({ ok: false, retryAfterSeconds: 42 });
  const response = await POST(
    request({ displayName: 'An', turnstileToken: 't' }),
    params
  );
  expect(response.status).toBe(429);
  expect(response.headers.get('Retry-After')).toBe('42');
  expect(mocks.resolve).toHaveBeenCalledBefore(mocks.limit);
  expect(mocks.verify).not.toHaveBeenCalled();
});

it('stays closed when guest join is unavailable', async () => {
  mocks.resolve.mockResolvedValue({ kind: 'unavailable' });
  const response = await POST(
    request({ displayName: 'An', turnstileToken: 't' }),
    params
  );
  expect(response.status).toBe(403);
  expect((await response.json()).code).toBe('MEET_GUEST_UNAVAILABLE');
  expect(mocks.verify).not.toHaveBeenCalled();
});

async function expectHeldForHost(response: Response, networkLimit = 3) {
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ ok: true, verified: false });
  expect(mocks.unverifiedLimit).toHaveBeenCalledWith(
    { meetingId, network: '203.0.113.4', networkLimit },
    null
  );
  const session = await cookieSession(response);
  expect(session).toMatchObject({ meetingId });
  expect(session?.turnstileVerified).toBeUndefined();
  expect(session?.eventProof).toBeUndefined();
}

it('holds a guest whose Turnstile check fails for the host, unverified', async () => {
  mocks.verify.mockRejectedValue(new Error('failed'));
  const response = await POST(
    request({ displayName: 'An', turnstileToken: 't' }),
    params
  );
  await expectHeldForHost(response);
  expect(mocks.verify).toHaveBeenCalledWith(expect.any(Request), 't', {
    devMode: false,
    remoteIp: '203.0.113.4',
    expectedHostname: 'meet.test',
  });
  expect(mocks.risk).toHaveBeenCalledWith(expect.any(Request), {
    meetingId,
    network: '203.0.113.4',
    hostAdmissionFallback: true,
  });
});

it('sets a signed guest cookie bound to this meeting', async () => {
  const response = await POST(
    request({ displayName: '  Hà   My ', turnstileToken: 't' }),
    params
  );
  expect(response.status).toBe(200);
  const header = response.headers.get('Set-Cookie') ?? '';
  expect(header).toContain('HttpOnly');
  const value = header.split(';')[0]?.split('=').slice(1).join('=');
  await expect(
    verifyMeetGuestSession(
      value,
      meetingId,
      'meet-local-development-token-secret'
    )
  ).resolves.toMatchObject({
    meetingId,
    displayName: 'Hà My',
    turnstileVerified: true,
  });
});

it('clears the guest cookie on DELETE', async () => {
  const response = await DELETE(
    new Request(url, {
      method: 'DELETE',
      headers: { origin: 'https://meet.test' },
    }),
    params
  );
  expect(response.headers.get('Set-Cookie')).toContain('Max-Age=0');
});

it('binds the same verified challenge to one identity and keeps the existing verified cookie', async () => {
  const join = (turnstileToken: string) =>
    POST(request({ displayName: 'An', turnstileToken }), params);
  const first = (await join('verified-token')).headers
    .get('Set-Cookie')
    ?.split(';')[0];
  const second = (await join('verified-token')).headers
    .get('Set-Cookie')
    ?.split(';')[0];
  const value = first?.slice(first.indexOf('=') + 1);
  expect(value).toBeTruthy();
  const other = second?.slice(second.indexOf('=') + 1);
  const secret = 'meet-local-development-token-secret';
  const session = await verifyMeetGuestSession(value, meetingId, secret);
  expect(session).toMatchObject({ turnstileVerified: true });
  await expect(
    verifyMeetGuestSession(other, meetingId, secret)
  ).resolves.toMatchObject({
    guestId: session?.guestId,
  });
  mocks.cookie.mockReturnValue({ value });
  const repeated = await join('new-token');
  expect(repeated.status).toBe(200);
  expect(repeated.headers.get('Set-Cookie')).toBeNull();
  expect(mocks.verify).toHaveBeenCalledTimes(2);
});

it('holds a guest whose Turnstile token is missing for the host, unverified', async () => {
  mocks.verify.mockRejectedValue(new Error('missing'));
  const response = await POST(request({ displayName: 'An' }), params);
  await expectHeldForHost(response);
  expect(mocks.risk).toHaveBeenCalledTimes(1);
});

it('lets a tokenless host-approval request into the lobby unverified', async () => {
  const response = await POST(
    request({ displayName: 'Safari guest', hostApproval: true }),
    params
  );
  expect(response.status).toBe(200);
  expect(mocks.verify).not.toHaveBeenCalled();
  expect(mocks.limit).toHaveBeenCalled();
  expect(mocks.risk).toHaveBeenCalledWith(expect.any(Request), {
    meetingId,
    network: '203.0.113.4',
    hostAdmissionFallback: true,
  });
  expect(mocks.unverifiedLimit).toHaveBeenCalledWith(
    { meetingId, network: '203.0.113.4', networkLimit: 3 },
    null
  );
  const session = await cookieSession(response);
  expect(session).toMatchObject({ meetingId, displayName: 'Safari guest' });
  expect(session?.turnstileVerified).toBeUndefined();
});

it.each(['challenge_required', 'restricted'])(
  'holds a tokenless request in the %s tier for the host on its tighter budget',
  async (tier) => {
    mocks.risk.mockResolvedValue({
      allowed: false,
      decision: { tier },
      hostAdmission: { networkLimit: 1 },
    });
    const response = await POST(
      request({ displayName: 'Venue guest', hostApproval: true }),
      params
    );
    await expectHeldForHost(response, 1);
  }
);

it('keeps the unverified rate limit on a flagged network', async () => {
  mocks.risk.mockResolvedValue({
    allowed: false,
    decision: { tier: 'restricted' },
    hostAdmission: { networkLimit: 1 },
  });
  mocks.unverifiedLimit.mockResolvedValue({ ok: false, retryAfterSeconds: 90 });
  const response = await POST(
    request({ displayName: 'An', hostApproval: true }),
    params
  );
  expect(response.status).toBe(429);
  expect(response.headers.get('Retry-After')).toBe('90');
  expect((await response.json()).code).toBe('MEET_GUEST_RATE_LIMITED');
  expect(response.headers.get('Set-Cookie')).toBeNull();
});

describe('with the real risk assessment in an ordinary room', () => {
  beforeEach(async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    mocks.risk.mockImplementation(
      (await realRisk()).assessMeetGuestUnverifiedJoin
    );
  });

  async function expectRefused(response: Response) {
    expect(response.status).toBe(403);
    expect((await response.json()).code).toBe(
      'MEET_GUEST_VERIFICATION_REQUIRED'
    );
    expect(response.headers.get('Set-Cookie')).toBeNull();
    expect(mocks.unverifiedLimit).not.toHaveBeenCalled();
  }

  it('refuses a scripted client', async () => {
    await expectRefused(
      await POST(
        request(
          { displayName: 'An', hostApproval: true },
          undefined,
          'curl/8.4.0'
        ),
        params
      )
    );
  });

  it('refuses a scripted client whose Turnstile token fails', async () => {
    mocks.verify.mockRejectedValue(new Error('bad'));
    await expectRefused(
      await POST(
        request(
          { displayName: 'An', turnstileToken: 't' },
          undefined,
          'curl/8.4.0'
        ),
        params
      )
    );
  });

  it('refuses an actively blocked network', async () => {
    mocks.networkAllowed.mockResolvedValue(false);
    await expectRefused(
      await POST(request({ displayName: 'An', hostApproval: true }), params)
    );
    expect(mocks.networkAllowed).toHaveBeenCalledWith('203.0.113.4');
  });

  it('holds a browser on an unblocked network for the host', async () => {
    await expectHeldForHost(
      await POST(request({ displayName: 'An', hostApproval: true }), params)
    );
  });
});

it('rate-limits tokenless requests separately', async () => {
  mocks.unverifiedLimit.mockResolvedValue({ ok: false, retryAfterSeconds: 60 });
  const response = await POST(
    request({ displayName: 'An', hostApproval: true }),
    params
  );
  expect(response.status).toBe(429);
  expect(response.headers.get('Retry-After')).toBe('60');
  expect(response.headers.get('Set-Cookie')).toBeNull();
});

it('keeps the ordinary join limit and gates ahead of the tokenless path', async () => {
  mocks.resolve.mockResolvedValue({ kind: 'unavailable' });
  const response = await POST(
    request({ displayName: 'An', hostApproval: true }),
    params
  );
  expect(response.status).toBe(403);
  expect(mocks.risk).not.toHaveBeenCalled();
});

it('verifies a token even when hostApproval is also sent', async () => {
  mocks.verify.mockRejectedValue(new Error('bad'));
  const response = await POST(
    request({ displayName: 'An', turnstileToken: 't', hostApproval: true }),
    params
  );
  expect(mocks.verify).toHaveBeenCalledWith(
    expect.any(Request),
    't',
    expect.anything()
  );
  await expectHeldForHost(response);
});

it('admits a redeemed puzzle pass as a verified guest', async () => {
  mocks.redeem.mockResolvedValue({ ok: true, jti: 'jti-1', challengeId: 'c' });
  const response = await POST(
    request({ displayName: 'Puzzle guest', humanPassToken: 'pass' }),
    params
  );
  expect(response.status).toBe(200);
  expect(mocks.verify).not.toHaveBeenCalled();
  expect(mocks.redeem).toHaveBeenCalledWith(
    expect.objectContaining({
      token: 'pass',
      scope: `meet:${meetingId}`,
      subject: '203.0.113.4',
    })
  );
  expect((await cookieSession(response))?.turnstileVerified).toBe(true);
});

it('holds a guest with a spent or foreign puzzle pass for the host, unverified', async () => {
  mocks.redeem.mockResolvedValue({ ok: false });
  const response = await POST(
    request({ displayName: 'An', humanPassToken: 'pass', hostApproval: true }),
    params
  );
  await expectHeldForHost(response);
});

it('refuses the join after the limit from one network with the existing rate-limit code', async () => {
  const actual = await vi.importActual<
    typeof import('@tuturuuu/meet-core/features/call/lib/guest-rate-limit')
  >('@tuturuuu/meet-core/features/call/lib/guest-rate-limit');
  actual.resetMeetGuestJoinLimiter();
  // The real limit, counted locally as when the shared store is unbound.
  mocks.limit.mockImplementation(actual.checkMeetGuestJoinLimit);
  const join = () =>
    POST(request({ displayName: 'An', turnstileToken: 't' }), params);
  for (let guest = 0; guest < actual.MEET_GUEST_JOIN_LIMIT; guest++)
    expect((await join()).status).toBe(200);
  const refused = await join();
  expect(refused.status).toBe(429);
  expect(await refused.json()).toMatchObject({
    code: 'MEET_GUEST_RATE_LIMITED',
  });
  expect(Number(refused.headers.get('Retry-After'))).toBeGreaterThan(0);
  // Turnstile still checked every admitted attempt and never the refused one.
  expect(mocks.verify).toHaveBeenCalledTimes(actual.MEET_GUEST_JOIN_LIMIT);
});

it('issues event recovery work without creating a guest session', async () => {
  mocks.resolve.mockResolvedValue({
    kind: 'available',
    eventExpiresAt: Date.now() + 360_000,
  });
  mocks.risk.mockResolvedValue({
    allowed: true,
    decision: { tier: 'challenge_required' },
  });
  const response = await POST(
    request({ displayName: 'An', beginEventWork: true }),
    params
  );
  expect(response.status).toBe(200);
  expect(response.headers.get('Set-Cookie')).toBeNull();
  expect(await response.json()).toMatchObject({
    challenge: { difficulty: 22 },
  });
  expect(mocks.limit).toHaveBeenCalledWith(
    expect.objectContaining({
      eventLimit: 150,
      phase: 'challenge',
      requireSharedStore: true,
    }),
    null
  );
});

it('charges fresh event cookies across one IPv6 /64 and skips issuance on cookie reuse', async () => {
  const actual = await vi.importActual<
    typeof import('@tuturuuu/meet-core/features/call/lib/guest-rate-limit')
  >('@tuturuuu/meet-core/features/call/lib/guest-rate-limit');
  actual.resetMeetGuestJoinLimiter();
  mocks.resolve.mockResolvedValue({
    kind: 'available',
    eventExpiresAt: Date.now() + 360_000,
  });
  mocks.risk.mockResolvedValue({
    allowed: true,
    decision: { tier: 'standard' },
  });
  // Exercise only the issuance window here. Admission tests cover shared-store
  // refusal, and the other route tests cover attempt and phase enforcement.
  mocks.limit.mockImplementation((input) =>
    input.eventLimit && !input.phase
      ? actual.checkMeetGuestJoinLimit(
          { ...input, requireSharedStore: undefined },
          null,
          () => 60_000
        )
      : Promise.resolve({ ok: true })
  );
  const join = (suffix: string) => {
    const req = request({ displayName: 'An', turnstileToken: 't' });
    req.headers.set('cf-connecting-ip', `2001:db8:aa:${suffix}`);
    return POST(req, params);
  };
  const first = await join('bb::1');
  expect(first.status).toBe(200);
  const cookie = first.headers.get('Set-Cookie')?.split(';')[0] ?? '';
  expect(cookie).not.toBe('');
  mocks.cookie.mockReturnValue({
    value: cookie.slice(cookie.indexOf('=') + 1),
  });
  const reused = await join('bb::2');
  expect(reused.status).toBe(200);
  expect(reused.headers.get('Set-Cookie')).toBeNull();
  mocks.cookie.mockReturnValue(undefined);
  for (let attempt = 1; attempt < 150; attempt++) {
    const issued = await join(attempt % 2 ? 'bb::1' : 'bb::2');
    expect(issued.status).toBe(200);
    expect(issued.headers.get('Set-Cookie')).not.toBeNull();
  }
  const refused = await join('bb::3');
  expect(refused.status).toBe(429);
  expect(refused.headers.get('Retry-After')).toBe('540');
  expect(refused.headers.get('Set-Cookie')).toBeNull();
  expect((await join('bc::1')).status).toBe(200);
});

const eventRoom = () =>
  mocks.resolve.mockResolvedValue({
    kind: 'available',
    eventExpiresAt: Date.now() + 360_000,
  });

it('marks an accepted event proof apart from a verified session', async () => {
  eventRoom();
  mocks.risk.mockResolvedValue({
    allowed: true,
    decision: { tier: 'challenge_required' },
  });
  const proof = await POST(
    request({ displayName: 'An', turnstileToken: 't' }),
    params
  );
  expect(await proof.json()).toEqual({
    ok: true,
    verified: false,
    proofAccepted: true,
  });
  expect((await cookieSession(proof))?.turnstileVerified).toBeUndefined();
  mocks.risk.mockResolvedValue({
    allowed: true,
    decision: { tier: 'standard' },
  });
  const verified = await POST(
    request({ displayName: 'An', turnstileToken: 't' }),
    params
  );
  expect(await verified.json()).toEqual({ ok: true, verified: true });
});

it('holds an event guest on a restricted network for the host instead of issuing work', async () => {
  eventRoom();
  mocks.risk.mockResolvedValue({
    allowed: false,
    decision: { tier: 'restricted' },
    hostAdmission: { networkLimit: 1 },
  });
  const response = await POST(
    request({ displayName: 'An', beginEventWork: true }),
    params
  );
  await expectHeldForHost(response, 1);
  expect(mocks.risk).toHaveBeenCalledTimes(1);
  expect(mocks.risk).toHaveBeenCalledWith(expect.any(Request), {
    meetingId,
    network: '203.0.113.4',
    event: true,
    hostAdmissionFallback: true,
  });
});

it('holds an event guest whose Turnstile check fails for the host, unverified', async () => {
  eventRoom();
  mocks.risk.mockResolvedValue({
    allowed: true,
    networkLimit: 3,
    decision: { tier: 'standard' },
  });
  mocks.verify.mockRejectedValue(new Error('blocked'));
  const response = await POST(
    request({ displayName: 'An', turnstileToken: 't' }),
    params
  );
  await expectHeldForHost(response);
  expect(mocks.risk).toHaveBeenCalledTimes(1);
});

it('keeps the unverified rate limit for a held event guest', async () => {
  eventRoom();
  mocks.risk.mockResolvedValue({
    allowed: false,
    decision: null,
    hostAdmission: { networkLimit: 3 },
  });
  mocks.unverifiedLimit.mockResolvedValue({ ok: false, retryAfterSeconds: 30 });
  const response = await POST(
    request({ displayName: 'An', beginEventWork: true }),
    params
  );
  expect(response.status).toBe(429);
  expect(response.headers.get('Retry-After')).toBe('30');
  expect(response.headers.get('Set-Cookie')).toBeNull();
});

it('refuses an event guest from a blocked network or browser', async () => {
  eventRoom();
  mocks.risk.mockResolvedValue({
    allowed: false,
    decision: { tier: 'restricted' },
    hostAdmission: null,
  });
  const response = await POST(
    request({ displayName: 'An', beginEventWork: true }),
    params
  );
  expect(response.status).toBe(403);
  expect(response.headers.get('Set-Cookie')).toBeNull();
  expect(await response.json()).not.toHaveProperty('challenge');
  expect(mocks.unverifiedLimit).not.toHaveBeenCalled();
});

it('holds an event-work request outside an active event for the host', async () => {
  const response = await POST(
    request({ displayName: 'An', beginEventWork: true }),
    params
  );
  await expectHeldForHost(response);
});
