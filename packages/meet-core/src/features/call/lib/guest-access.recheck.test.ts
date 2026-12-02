import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// The real guest access, two-layer recheck, reputation resolver and window
// run here; only storage and the IP block lookup are replaced.
const mocks = vi.hoisted(() => ({
  rpc: vi.fn(),
  networkAllowed: vi.fn(),
}));
vi.mock('server-only', () => ({}));
vi.mock('@tuturuuu/utils/meet-event-rooms-server', () => ({
  readMeetEventRoomForCall: async () => null,
}));
vi.mock('../server/guest-event-network', () => ({
  meetEventClientIp: (headers: Headers) =>
    headers.get('fixture-ip') ?? undefined,
  meetEventNetworkAllowed: mocks.networkAllowed,
  meetEventNetworkState: async (ip: string) => {
    const allowed = await mocks.networkAllowed(ip);
    return allowed === 'unavailable'
      ? allowed
      : allowed
        ? 'allowed'
        : 'blocked';
  },
}));
vi.mock('@tuturuuu/meet-core/runtime', () => ({ MEETING_APP: 'meet' }));
vi.mock('@tuturuuu/meet-core/parley/repository', () => ({
  isParleySession: vi.fn(),
}));
vi.mock('@tuturuuu/meet-core/features/meeting-ai/server/room-access', () => ({
  readMeetingRoomPolicy: vi.fn(),
}));
vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: async () => ({ rpc: mocks.rpc }),
}));
vi.mock('@tuturuuu/utils/meet-hosting', () => ({
  canVerifiedAccountHostMeeting: vi.fn(),
}));
vi.mock('./guest-admission', () => ({
  assertMeetGuestAdmissionAllowed: vi.fn(),
}));

import {
  clearMeetGuestRecheckWindow,
  MEET_GUEST_FAILED_LOOKUP_RETRY_MS,
  MEET_GUEST_RECHECK_WINDOW_MS,
  readMeetGuestNetworkFacts,
} from '../server/guest-recheck-window';
import {
  getMeetGuestCallAccess,
  invalidateMeetGuestHostCache,
  type MeetGuestJoinSources,
} from './guest-access';
import { signMeetGuestSession } from './guest-session';

const meetingId = '7f2a528e-3bff-40ee-bfda-5b944ad03ed8';
const secret = 'meet-local-development-token-secret';
const SAFARI =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15';
const KIOSK = 'VenueKiosk/2.4 (Linux; display shell)';

function sources(event?: number): MeetGuestJoinSources {
  return {
    turnstileConfigured: () => true,
    isParleySession: async () => false,
    meeting: async () => ({
      data: {
        id: meetingId,
        name: 'CS101',
        creator_id: '11111111-1111-4111-8111-111111111111',
        ws_id: '22222222-2222-4222-8222-222222222222',
      },
      error: null,
    }),
    hostPolicy: async () => ({
      canReadNotes: false,
      ended: false,
      settings: {
        allowAnonymousGuests: true,
        ...(event ? { eventModeExpiresAt: event } : {}),
      } as never,
    }),
    hostCanHost: async () => true,
  };
}

const trust = (limitMode = 'inherit_multiplier') => ({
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
let limitMode = 'inherit_multiplier';

/** One backend lookup set is one reputation read and one block lookup. */
function lookups() {
  const reads = mocks.rpc.mock.calls.filter(
    ([name]) => name === 'get_rate_limit_trust_decision'
  ).length;
  expect(mocks.networkAllowed).toHaveBeenCalledTimes(reads);
  return reads;
}

const cookie = (guestId: string, verified = false) =>
  signMeetGuestSession(
    {
      guestId,
      meetingId,
      displayName: 'Lan',
      exp: Math.floor(Date.now() / 1000) + 3600,
      ...(verified ? { turnstileVerified: true } : {}),
    },
    secret
  );

function load(value: string, headers: Record<string, string>, event?: number) {
  return getMeetGuestCallAccess(
    meetingId,
    value,
    new Headers(headers),
    sources(event)
  );
}

beforeEach(() => {
  invalidateMeetGuestHostCache(meetingId);
  clearMeetGuestRecheckWindow();
  limitMode = 'inherit_multiplier';
  mocks.rpc
    .mockReset()
    .mockImplementation(async (name: string) =>
      name === 'get_rate_limit_trust_decision'
        ? trust(limitMode)
        : { data: true, error: null }
    );
  mocks.networkAllowed
    .mockReset()
    .mockImplementation(async (ip: string) => ip !== '198.51.100.9');
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe('backend lookups', () => {
  it('cost one set for one guest across 50 user agents', async () => {
    const value = await cookie('33333333-3333-4333-8333-333333333333');
    for (let index = 0; index < 50; index++)
      await expect(
        load(value, {
          'fixture-ip': '203.0.113.4',
          'user-agent': `${SAFARI} Build/${index}`,
        })
      ).resolves.toMatchObject({ admission: 'lobby' });
    expect(lookups()).toBe(1);
  });

  it('cost one set per window for two guests on one IPv6 /64', async () => {
    const start = Date.now();
    const now = vi.spyOn(Date, 'now').mockReturnValue(start);
    const first = await cookie('33333333-3333-4333-8333-333333333333');
    const second = await cookie('44444444-4444-4444-8444-444444444444');
    const visit = () =>
      Promise.all([
        load(first, {
          'fixture-ip': '2001:db8:aa:bb::1',
          'user-agent': SAFARI,
        }),
        load(second, {
          'fixture-ip': '2001:db8:aa:bb:ffff::2',
          'user-agent': SAFARI,
        }),
      ]);
    for (const access of await visit())
      expect(access).toMatchObject({ admission: 'lobby' });
    expect(lookups()).toBe(1);
    now.mockReturnValue(start + MEET_GUEST_RECHECK_WINDOW_MS);
    await visit();
    expect(lookups()).toBe(2);
  });

  it('stay within the network budget after 6,000 junk sessions flush the cache', async () => {
    const value = await cookie('33333333-3333-4333-8333-333333333333');
    const venue = { 'fixture-ip': '203.0.113.4', 'user-agent': SAFARI };
    await load(value, venue);
    const junk = vi.fn(async () => ({ trust: null, networkAllowed: true }));
    for (let index = 0; index < 6_000; index++)
      await readMeetGuestNetworkFacts({
        sessionKey: `junk-${index}`,
        networkSubject:
          index % 2 ? '203.0.113.4' : `198.18.${index >> 8}.${index & 255}`,
        load: junk,
      });
    await expect(load(value, venue)).resolves.toMatchObject({
      admission: 'lobby',
    });
    expect(lookups()).toBe(1);
    // Each junk network got its one lookup; the venue network none more.
    expect(junk).toHaveBeenCalledTimes(3_000);
  });

  it('run no lookup without a trusted client IP outside the local rule', async () => {
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('MEET_REALTIME_TOKEN_SECRET', secret);
    const value = await cookie('33333333-3333-4333-8333-333333333333');
    await expect(load(value, { 'user-agent': SAFARI })).resolves.toBeNull();
    expect(lookups()).toBe(0);
  });
});

describe('local checks on every request', () => {
  it('refuse a blocked marker past the first 512 characters', async () => {
    const value = await cookie('33333333-3333-4333-8333-333333333333');
    const allowed = `${SAFARI} ${'x'.repeat(512)}`;
    const blocked = `${allowed.slice(0, 512)} curl/8.4.0`;
    expect(blocked.slice(0, 512)).toBe(allowed.slice(0, 512));
    const venue = { 'fixture-ip': '203.0.113.4' };
    await expect(
      load(value, { ...venue, 'user-agent': allowed })
    ).resolves.toMatchObject({ admission: 'lobby' });
    await expect(
      load(value, { ...venue, 'user-agent': blocked })
    ).resolves.toBeNull();
    expect(lookups()).toBe(1);
  });

  it('score each browser over the shared facts, never another guest tier', async () => {
    const event = Date.now() + 360_000;
    const kiosk = await cookie('33333333-3333-4333-8333-333333333333', true);
    const browser = await cookie('44444444-4444-4444-8444-444444444444', true);
    // A non-browser UA looks the network up first; the browser keeps its tier.
    let venue = { 'fixture-ip': '203.0.113.4' };
    await expect(
      load(kiosk, { ...venue, 'user-agent': KIOSK }, event)
    ).resolves.toBeNull();
    await expect(
      load(browser, { ...venue, 'user-agent': SAFARI }, event)
    ).resolves.toMatchObject({ admission: 'lobby', eventExpiresAt: event });
    // The browser looks another network up first; the kiosk stays strict.
    venue = { 'fixture-ip': '203.0.113.5' };
    await expect(
      load(browser, { ...venue, 'user-agent': SAFARI }, event)
    ).resolves.toMatchObject({ admission: 'lobby' });
    await expect(
      load(kiosk, { ...venue, 'user-agent': KIOSK }, event)
    ).resolves.toBeNull();
    expect(lookups()).toBe(2);
  });

  it('end access once a block is seen after the window', async () => {
    const start = Date.now();
    const now = vi.spyOn(Date, 'now').mockReturnValue(start);
    const value = await cookie('33333333-3333-4333-8333-333333333333');
    const venue = { 'fixture-ip': '203.0.113.4', 'user-agent': SAFARI };
    await load(value, venue);
    limitMode = 'blocked';
    now.mockReturnValue(start + MEET_GUEST_RECHECK_WINDOW_MS - 1);
    await expect(load(value, venue)).resolves.toMatchObject({
      admission: 'lobby',
    });
    now.mockReturnValue(start + MEET_GUEST_RECHECK_WINDOW_MS);
    await expect(load(value, venue)).resolves.toBeNull();
    expect(lookups()).toBe(2);
    await expect(
      load(value, { 'fixture-ip': '198.51.100.9', 'user-agent': SAFARI })
    ).resolves.toBeNull();
  });
});

describe('the local untrusted-IP rule', () => {
  const local = { 'user-agent': SAFARI, host: 'localhost:3000' };

  it('keeps the lobby with the flag on a local host', async () => {
    vi.stubEnv('MEET_ALLOW_UNTRUSTED_LOCAL_IP', '1');
    const value = await cookie('33333333-3333-4333-8333-333333333333');
    await expect(load(value, local)).resolves.toMatchObject({
      admission: 'lobby',
    });
    await expect(
      load(value, { ...local, host: 'meet.localhost' })
    ).resolves.toMatchObject({ admission: 'lobby' });
    expect(lookups()).toBe(0);
  });

  it('never follows a development build alone, the flag alone or the host alone', async () => {
    const value = await cookie('33333333-3333-4333-8333-333333333333');
    vi.stubEnv('NODE_ENV', 'development');
    await expect(load(value, local)).resolves.toBeNull();
    vi.stubEnv('MEET_ALLOW_UNTRUSTED_LOCAL_IP', '1');
    await expect(
      load(value, { ...local, host: 'meet.tuturuuu.com' })
    ).resolves.toBeNull();
    vi.stubEnv('MEET_ALLOW_UNTRUSTED_LOCAL_IP', 'true');
    await expect(load(value, local)).resolves.toBeNull();
    expect(lookups()).toBe(0);
  });

  it('never follows the flag on a local host in a production build', async () => {
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('MEET_REALTIME_TOKEN_SECRET', secret);
    vi.stubEnv('MEET_ALLOW_UNTRUSTED_LOCAL_IP', '1');
    const value = await cookie('33333333-3333-4333-8333-333333333333');
    await expect(load(value, local)).resolves.toBeNull();
    expect(lookups()).toBe(0);
  });

  it('refuses an event room before any reputation lookup', async () => {
    vi.stubEnv('MEET_ALLOW_UNTRUSTED_LOCAL_IP', '1');
    const value = await cookie('33333333-3333-4333-8333-333333333333', true);
    await expect(load(value, local, Date.now() + 360_000)).resolves.toBeNull();
    expect(lookups()).toBe(0);
  });
});

describe('a failed block lookup', () => {
  // The documented retry window, pinned so a longer failure cache fails here.
  const RETRY_MS = 2_000;
  const venue = { 'fixture-ip': '203.0.113.4', 'user-agent': SAFARI };

  it('refuses at once and admits again after the short retry window', async () => {
    const start = Date.now();
    const now = vi.spyOn(Date, 'now').mockReturnValue(start);
    const value = await cookie('33333333-3333-4333-8333-333333333333');
    mocks.networkAllowed.mockResolvedValueOnce('unavailable');
    await expect(load(value, venue)).resolves.toBeNull();
    now.mockReturnValue(start + RETRY_MS - 1);
    await expect(load(value, venue)).resolves.toBeNull();
    expect(lookups()).toBe(1);
    // Recovery: the next lookup admits, long before a full window ends.
    now.mockReturnValue(start + RETRY_MS);
    await expect(load(value, venue)).resolves.toMatchObject({
      admission: 'lobby',
    });
    expect(lookups()).toBe(2);
    // A good lookup then holds for the full window.
    now.mockReturnValue(start + RETRY_MS + MEET_GUEST_RECHECK_WINDOW_MS - 1);
    await expect(load(value, venue)).resolves.toMatchObject({
      admission: 'lobby',
    });
    expect(lookups()).toBe(2);
  });

  it('costs one shared lookup set per retry window while failures repeat', async () => {
    const start = Date.now();
    const now = vi.spyOn(Date, 'now').mockReturnValue(start);
    mocks.networkAllowed.mockResolvedValue('unavailable');
    const guests = await Promise.all(
      [
        '33333333-3333-4333-8333-333333333333',
        '44444444-4444-4444-8444-444444444444',
      ].map((guestId) => cookie(guestId))
    );
    const burst = () =>
      Promise.all(
        Array.from({ length: 10 }, (_, index) =>
          load(guests[index % 2] as string, venue)
        )
      );
    for (let round = 0; round < 5; round++) {
      const opened = start + round * MEET_GUEST_FAILED_LOOKUP_RETRY_MS;
      now.mockReturnValue(opened);
      for (const access of await burst()) expect(access).toBeNull();
      now.mockReturnValue(opened + MEET_GUEST_FAILED_LOOKUP_RETRY_MS - 1);
      for (const access of await burst()) expect(access).toBeNull();
      expect(lookups()).toBe(round + 1);
    }
  });

  it('keeps a real block for the full window', async () => {
    const start = Date.now();
    const now = vi.spyOn(Date, 'now').mockReturnValue(start);
    const value = await cookie('33333333-3333-4333-8333-333333333333');
    mocks.networkAllowed.mockResolvedValueOnce(false);
    await expect(load(value, venue)).resolves.toBeNull();
    now.mockReturnValue(start + MEET_GUEST_RECHECK_WINDOW_MS - 1);
    await expect(load(value, venue)).resolves.toBeNull();
    expect(lookups()).toBe(1);
    now.mockReturnValue(start + MEET_GUEST_RECHECK_WINDOW_MS);
    await expect(load(value, venue)).resolves.toMatchObject({
      admission: 'lobby',
    });
    expect(lookups()).toBe(2);
  });
});
