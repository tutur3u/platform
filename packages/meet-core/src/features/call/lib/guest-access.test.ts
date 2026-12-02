import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { entitlementRpc, eventRpc, networkAllowed } = vi.hoisted(() => ({
  entitlementRpc: vi.fn(),
  eventRpc: vi.fn(),
  networkAllowed: vi.fn(),
}));
vi.mock('server-only', () => ({}));
vi.mock('@tuturuuu/utils/meet-event-rooms-server', () => ({
  readMeetEventRoomForCall: async () => null,
}));
vi.mock('../server/guest-event-network', () => ({
  meetEventClientIp: (headers: Headers) =>
    headers.get('fixture-ip') ?? undefined,
  meetEventNetworkAllowed: networkAllowed,
}));
vi.mock('@tuturuuu/meet-core/runtime', () => ({ MEETING_APP: 'meet' }));
vi.mock('@tuturuuu/meet-core/parley/repository', () => ({
  isParleySession: vi.fn(),
}));
vi.mock('@tuturuuu/meet-core/features/meeting-ai/server/room-access', () => ({
  readMeetingRoomPolicy: vi.fn(),
}));
vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: async () => ({
    rpc: (name: string, args: unknown) =>
      name === 'can_join_upskii_qa_live_class'
        ? entitlementRpc(name, args)
        : eventRpc(name, args),
  }),
}));
vi.mock('@tuturuuu/utils/meet-hosting', () => ({
  canVerifiedAccountHostMeeting: vi.fn(),
}));
vi.mock('./guest-admission', () => ({
  assertMeetGuestAdmissionAllowed: vi.fn(),
}));

import {
  getMeetGuestCallAccess,
  invalidateMeetGuestHostCache,
  isMeetGuestTurnstileConfigured,
  type MeetGuestJoinSources,
  resolveMeetGuestJoin,
} from './guest-access';
import { signMeetGuestSession } from './guest-session';
import {
  clearMeetGuestRecheckWindow,
  MEET_GUEST_RECHECK_WINDOW_MS,
} from '../server/guest-recheck-window';

const meetingId = '7f2a528e-3bff-40ee-bfda-5b944ad03ed8';
const meeting = {
  id: meetingId,
  name: 'CS101',
  creator_id: '11111111-1111-4111-8111-111111111111',
  ws_id: '22222222-2222-4222-8222-222222222222',
};

function sources(
  overrides: Partial<MeetGuestJoinSources> & {
    settings?: Record<string, unknown>;
    ended?: boolean;
  } = {}
): MeetGuestJoinSources {
  const { settings = { allowAnonymousGuests: true }, ended = false } =
    overrides;
  return {
    turnstileConfigured: () => true,
    isParleySession: async () => false,
    meeting: async () => ({ data: meeting, error: null }),
    hostPolicy: async () => ({
      canReadNotes: false,
      ended,
      settings: settings as never,
    }),
    hostCanHost: async () => true,
    ...overrides,
  };
}

beforeEach(() => {
  invalidateMeetGuestHostCache(meetingId);
  clearMeetGuestRecheckWindow();
  entitlementRpc.mockReset().mockResolvedValue({ data: true, error: null });
  networkAllowed
    .mockReset()
    .mockImplementation(
      async (ip: string | undefined) => Boolean(ip) && ip !== '198.51.100.9'
    );
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe('resolveMeetGuestJoin', () => {
  beforeEach(() => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
  });

  it('opens only when every gate holds', async () => {
    await expect(resolveMeetGuestJoin(meetingId, sources())).resolves.toEqual({
      kind: 'available',
      meeting,
    });
  });

  it.each([
    { data: false, error: null },
    { data: null, error: new Error('unavailable') },
  ])(
    'rechecks the entitlement after a positive host cache result',
    async (result) => {
      const input = sources();
      expect((await resolveMeetGuestJoin(meetingId, input)).kind).toBe(
        'available'
      );
      entitlementRpc.mockResolvedValueOnce(result);
      expect((await resolveMeetGuestJoin(meetingId, input)).kind).toBe(
        'unavailable'
      );
    }
  );

  it.each([
    ['guest join is off by default', sources({ settings: {} })],
    ['the host plan cannot host', sources({ hostCanHost: async () => false })],
    ['the meeting ended', sources({ ended: true })],
    [
      'Turnstile is not configured',
      sources({ turnstileConfigured: () => false }),
    ],
    ['it is a Parley session', sources({ isParleySession: async () => true })],
    [
      'the meeting is missing',
      sources({ meeting: async () => ({ data: null, error: null }) }),
    ],
    [
      'the policy read fails',
      sources({
        hostPolicy: async () => {
          throw new Error('down');
        },
      }),
    ],
  ])('stays closed when %s', async (_label, input) => {
    await expect(resolveMeetGuestJoin(meetingId, input)).resolves.toEqual({
      kind: 'unavailable',
    });
  });
});

describe('getMeetGuestCallAccess', () => {
  const secret = 'meet-local-development-token-secret';

  it('returns lobby-only guest access for a valid cookie', async () => {
    const cookie = await signMeetGuestSession(
      {
        guestId: '33333333-3333-4333-8333-333333333333',
        meetingId,
        displayName: 'Hà My',
        exp: Math.floor(Date.now() / 1000) + 600,
      },
      secret
    );
    const browser = new Headers({
      'fixture-ip': '203.0.113.4',
      'user-agent':
        'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15',
    });
    eventRpc.mockResolvedValueOnce({ data: [], error: null });
    await expect(
      getMeetGuestCallAccess(meetingId, cookie, browser, sources())
    ).resolves.toMatchObject({
      guest: true,
      isHost: false,
      admission: 'lobby',
      canReadWorkspace: false,
      displayName: 'Hà My',
      user: { id: '33333333-3333-4333-8333-333333333333' },
    });
  });

  it('rechecks hard blocks for an unverified cookie in an ordinary room', async () => {
    const cookie = await signMeetGuestSession(
      {
        guestId: '33333333-3333-4333-8333-333333333333',
        meetingId,
        displayName: 'Hà My',
        exp: Math.floor(Date.now() / 1000) + 600,
      },
      secret
    );
    const safari =
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15';
    const row = (limitMode: string) => ({
      data: [
        {
          tier: 'standard',
          trust_multiplier: 1,
          decision_source: 'override',
          subject_key: 'ip:203.0.113.4',
          limit_mode: limitMode,
        },
      ],
      error: null,
    });
    const access = (ip: string, userAgent = safari) =>
      getMeetGuestCallAccess(
        meetingId,
        cookie,
        new Headers({ 'fixture-ip': ip, 'user-agent': userAgent }),
        sources()
      );
    eventRpc.mockResolvedValue(row('inherit_multiplier'));
    await expect(access('203.0.113.4')).resolves.toMatchObject({
      admission: 'lobby',
    });
    await expect(access('203.0.113.4', 'curl/8.4.0')).resolves.toBeNull();
    await expect(access('198.51.100.9')).resolves.toBeNull();
    clearMeetGuestRecheckWindow();
    eventRpc.mockResolvedValue(row('blocked'));
    await expect(access('203.0.113.4')).resolves.toBeNull();
    expect(eventRpc).toHaveBeenCalledWith(
      'get_rate_limit_trust_decision',
      expect.objectContaining({ p_ip_address: '203.0.113.4' })
    );
    eventRpc.mockReset();
  });

  it('refuses event cookies when the real reputation resolver cannot obtain its authoritative row', async () => {
    const eventExpiresAt = Date.now() + 120_000;
    const cookie = await signMeetGuestSession(
      {
        guestId: '33333333-3333-4333-8333-333333333333',
        meetingId,
        displayName: 'Guest',
        exp: Math.floor(Date.now() / 1000) + 600,
        eventProof: eventExpiresAt,
      },
      secret
    );
    const policy = sources({
      settings: {
        allowAnonymousGuests: true,
        eventModeExpiresAt: eventExpiresAt,
      },
    });
    const requestHeaders = new Headers({
      'fixture-ip': '203.0.113.4',
      'user-agent':
        'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15',
    });
    eventRpc.mockResolvedValueOnce({
      data: null,
      error: new Error('Unavailable'),
    });
    await expect(
      getMeetGuestCallAccess(meetingId, cookie, requestHeaders, policy)
    ).resolves.toBeNull();
    expect(eventRpc).toHaveBeenCalledWith(
      'get_rate_limit_trust_decision',
      expect.objectContaining({ p_ip_address: '203.0.113.4' })
    );
    eventRpc.mockResolvedValueOnce({
      data: [
        {
          tier: 'challenge_required',
          trust_multiplier: 1,
          decision_source: 'reputation',
          subject_key: 'ip:203.0.113.4',
          limit_mode: 'inherit_multiplier',
        },
      ],
      error: null,
    });
    await expect(
      getMeetGuestCallAccess(meetingId, cookie, requestHeaders, policy)
    ).resolves.toMatchObject({
      eventProof: eventExpiresAt,
      admission: 'lobby',
    });
  });

  it('keeps an unverified event cookie lobby-only unless its network is blocked', async () => {
    const eventExpiresAt = Date.now() + 120_000;
    const sign = (eventProof?: number) =>
      signMeetGuestSession(
        {
          guestId: '33333333-3333-4333-8333-333333333333',
          meetingId,
          displayName: 'Venue guest',
          exp: Math.floor(Date.now() / 1000) + 600,
          ...(eventProof ? { eventProof } : {}),
        },
        secret
      );
    const policy = sources({
      settings: {
        allowAnonymousGuests: true,
        eventModeExpiresAt: eventExpiresAt,
      },
    });
    const userAgent =
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15';
    const venue = new Headers({
      'fixture-ip': '203.0.113.4',
      'user-agent': userAgent,
    });
    eventRpc.mockResolvedValue({
      data: [
        {
          tier: 'restricted',
          trust_multiplier: 0.25,
          decision_source: 'reputation',
          subject_key: 'ip:203.0.113.4',
          limit_mode: 'inherit_multiplier',
        },
      ],
      error: null,
    });
    const access = await getMeetGuestCallAccess(
      meetingId,
      await sign(),
      venue,
      policy
    );
    expect(access).toMatchObject({ admission: 'lobby' });
    expect(access).not.toHaveProperty('eventProof');
    expect(access).not.toHaveProperty('turnstileVerified');
    // A stale proof from an earlier event is still refused.
    await expect(
      getMeetGuestCallAccess(meetingId, await sign(1_000), venue, policy)
    ).resolves.toBeNull();
    // A blocked network gets no lobby either.
    await expect(
      getMeetGuestCallAccess(
        meetingId,
        await sign(),
        new Headers({ 'user-agent': userAgent }),
        policy
      )
    ).resolves.toBeNull();
    eventRpc.mockReset();
  });

  it('refuses a valid cookie once the host turns guest join off', async () => {
    const cookie = await signMeetGuestSession(
      {
        guestId: '33333333-3333-4333-8333-333333333333',
        meetingId,
        displayName: 'Hà My',
        exp: Math.floor(Date.now() / 1000) + 600,
      },
      secret
    );
    await expect(
      getMeetGuestCallAccess(
        meetingId,
        cookie,
        new Headers(),
        sources({ settings: {} })
      )
    ).resolves.toBeNull();
    await expect(
      getMeetGuestCallAccess(
        meetingId,
        'forged.cookie',
        new Headers(),
        sources()
      )
    ).resolves.toBeNull();
  });
});

describe('unverified guest recheck', () => {
  const secret = 'meet-local-development-token-secret';
  const safari =
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15';
  const trust = (limitMode: string) => ({
    data: [
      {
        tier: 'standard',
        trust_multiplier: 1,
        decision_source: 'override',
        subject_key: 'ip:203.0.113.4',
        limit_mode: limitMode,
      },
    ],
    error: null,
  });
  const cookie = () =>
    signMeetGuestSession(
      {
        guestId: '33333333-3333-4333-8333-333333333333',
        meetingId,
        displayName: 'Hà My',
        exp: Math.floor(Date.now() / 1000) + 3600,
      },
      secret
    );
  const lookups = () =>
    eventRpc.mock.calls.filter(
      ([name]) => name === 'get_rate_limit_trust_decision'
    ).length;

  beforeEach(() => {
    eventRpc.mockReset().mockResolvedValue(trust('inherit_multiplier'));
  });

  it('runs one backend lookup set per session within the window', async () => {
    const start = Date.now();
    const now = vi.spyOn(Date, 'now').mockReturnValue(start);
    const value = await cookie();
    const load = () =>
      getMeetGuestCallAccess(
        meetingId,
        value,
        new Headers({ 'fixture-ip': '203.0.113.4', 'user-agent': safari }),
        sources()
      );
    const burst = await Promise.all(Array.from({ length: 6 }, load));
    for (const access of burst)
      expect(access).toMatchObject({ admission: 'lobby' });
    now.mockReturnValue(start + MEET_GUEST_RECHECK_WINDOW_MS - 1);
    await expect(load()).resolves.toMatchObject({ admission: 'lobby' });
    expect(lookups()).toBe(1);
    expect(networkAllowed).toHaveBeenCalledTimes(1);
    // A block that lands inside the window is caught once it expires.
    eventRpc.mockResolvedValue(trust('blocked'));
    now.mockReturnValue(start + MEET_GUEST_RECHECK_WINDOW_MS);
    await expect(load()).resolves.toBeNull();
    expect(lookups()).toBe(2);
    await expect(load()).resolves.toBeNull();
    expect(lookups()).toBe(2);
  });

  it('checks a new network or browser at once', async () => {
    const value = await cookie();
    const load = (ip: string, userAgent = safari) =>
      getMeetGuestCallAccess(
        meetingId,
        value,
        new Headers({ 'fixture-ip': ip, 'user-agent': userAgent }),
        sources()
      );
    await expect(load('203.0.113.4')).resolves.toMatchObject({
      admission: 'lobby',
    });
    await expect(load('198.51.100.9')).resolves.toBeNull();
    await expect(load('203.0.113.4', 'curl/8.4.0')).resolves.toBeNull();
    expect(networkAllowed).toHaveBeenCalledWith('198.51.100.9');
  });

  it('refuses a session without a trusted client IP outside local development', async () => {
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('MEET_REALTIME_TOKEN_SECRET', secret);
    await expect(
      getMeetGuestCallAccess(
        meetingId,
        await cookie(),
        new Headers({ 'user-agent': safari }),
        sources()
      )
    ).resolves.toBeNull();
    expect(lookups()).toBe(0);
    expect(networkAllowed).not.toHaveBeenCalled();
  });

  it('lets local development keep the lobby without a client IP', async () => {
    vi.stubEnv('NODE_ENV', 'development');
    await expect(
      getMeetGuestCallAccess(
        meetingId,
        await cookie(),
        new Headers({ 'user-agent': safari }),
        sources()
      )
    ).resolves.toMatchObject({ admission: 'lobby' });
    expect(networkAllowed).not.toHaveBeenCalled();
  });
});

describe('isMeetGuestTurnstileConfigured', () => {
  it('needs both keys outside development', () => {
    expect(isMeetGuestTurnstileConfigured({ NODE_ENV: 'production' })).toBe(
      false
    );
    expect(
      isMeetGuestTurnstileConfigured({
        NODE_ENV: 'production',
        NEXT_PUBLIC_TURNSTILE_SITE_KEY: 'site',
      })
    ).toBe(false);
    expect(
      isMeetGuestTurnstileConfigured({
        NODE_ENV: 'production',
        NEXT_PUBLIC_TURNSTILE_SITE_KEY: 'site',
        TURNSTILE_SECRET_KEY: 'secret',
      })
    ).toBe(true);
  });
});
