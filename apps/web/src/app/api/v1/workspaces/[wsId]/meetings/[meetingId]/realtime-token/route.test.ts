import { canMeetRealtimePublish } from '@tuturuuu/realtime/meet';
import { verifyMeetRealtimeToken } from '@tuturuuu/realtime/meet/token';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const MEETING_ID = '5e5217de-9bb3-4e20-8d99-526ad3e7e34f';
const WORKSPACE_ID = '0f1a64f7-780f-4d30-9d72-5530f204e95c';
const CREATOR_ID = '9b5c036d-d38d-4c12-b8e8-2e0b2b4a2691';
const MEMBER_ID = '4b320da6-6c8a-43fe-b1bf-09fbe77303f9';
const TOKEN_SECRET = 'test-meet-realtime-token-secret';

type RouteMocks = ReturnType<typeof createRouteMocks>;

let mocks: RouteMocks;
const originalFetch = globalThis.fetch;

function createRouteMocks() {
  return {
    meetingResult: {
      data: {
        creator_id: CREATOR_ID,
        id: MEETING_ID,
        ws_id: WORKSPACE_ID,
      },
      error: null,
    },
    duration: vi.fn().mockResolvedValue(36000),
    creatorTier: vi.fn().mockResolvedValue('PLUS'),
    capacity: vi.fn().mockResolvedValue({}),
    eventRoom: vi.fn(),
    eventRoomRpc: vi.fn(),
    eventRoomMarker: vi.fn(),
    entitlement: vi.fn().mockResolvedValue('allowed'),
    parley: vi.fn().mockResolvedValue(false),
    parleyAccess: vi.fn().mockResolvedValue(true),
    normalizeWorkspaceId: vi.fn(),
    resolveSessionAuthContext: vi.fn(),
    serverLogger: {
      error: vi.fn(),
    },
    verifyWorkspaceMembershipType: vi.fn(),
  };
}

vi.mock('server-only', () => ({}));

vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: async () => ({
    schema: () => ({
      rpc: () => ({ abortSignal: mocks.eventRoomRpc }),
    }),
    from: () => ({
      select: () => ({
        eq: () => ({
          abortSignal: () => ({ maybeSingle: mocks.eventRoomMarker }),
        }),
      }),
    }),
  }),
}));

vi.mock('@tuturuuu/utils/meet-event-rooms-server', () => ({
  readMeetEventRoomForCall: (id: string) => mocks.eventRoom(id),
}));

vi.mock('@tuturuuu/utils/meet-qa-entitlement', () => ({
  checkMeetQaEntitlement: (id: string) => mocks.entitlement(id),
}));

vi.mock('@tuturuuu/meet-core/parley-access', () => ({
  hasParleyAccess: (id: string) => mocks.parleyAccess(id),
}));

vi.mock('@tuturuuu/meet-core/parley/repository', () => ({
  isParleySession: (id: string) => mocks.parley(id),
}));
vi.mock('@tuturuuu/meet-core/parley-access', () => ({
  hasParleyAccess: (id: string) => mocks.parleyAccess(id),
}));

vi.mock('@tuturuuu/utils/meet-classroom-policy', () => ({
  getMeetRoomCapacityLimits: (input: { parley: boolean }) =>
    input.parley
      ? Promise.resolve({ maxPublishers: 8, maxViewers: 96 })
      : mocks.capacity(input),
  MeetClassroomPolicyError: class extends Error {
    constructor(
      public status: number,
      message: string
    ) {
      super(message);
    }
  },
}));
vi.mock('@tuturuuu/utils/meet-duration', () => ({
  getHostMeetingDurationSeconds: (id: string) => mocks.duration(id),
  getHostMeetingTier: (id: string) => mocks.creatorTier(id),
  meetingDurationSeconds: (tier: string) => (tier === 'PLUS' ? 36000 : 7200),
}));
vi.mock('@tuturuuu/utils/workspace-helper', () => ({
  normalizeWorkspaceId: (
    ...args: Parameters<typeof mocks.normalizeWorkspaceId>
  ) => mocks.normalizeWorkspaceId(...args),
  verifyWorkspaceMembershipType: (
    ...args: Parameters<typeof mocks.verifyWorkspaceMembershipType>
  ) => mocks.verifyWorkspaceMembershipType(...args),
}));

vi.mock('@/lib/api-auth', () => ({
  resolveSessionAuthContext: (
    ...args: Parameters<typeof mocks.resolveSessionAuthContext>
  ) => mocks.resolveSessionAuthContext(...args),
}));

vi.mock('@/lib/infrastructure/log-drain', () => ({
  serverLogger: mocks.serverLogger,
}));

function createMeetingQuery() {
  const query: Record<string, any> = {};
  query.select = vi.fn(() => query);
  query.eq = vi.fn(() => query);
  query.maybeSingle = vi.fn(async () => mocks.meetingResult);
  return query;
}

function createSupabaseClient() {
  return {
    from: vi.fn((table: string) => {
      if (table !== 'workspace_meetings') {
        throw new Error(`Unexpected table: ${table}`);
      }

      return createMeetingQuery();
    }),
  };
}

function createRequest(body: unknown) {
  return new Request(
    `http://localhost/api/v1/workspaces/${WORKSPACE_ID}/meetings/${MEETING_ID}/realtime-token`,
    {
      body: JSON.stringify(body),
      headers: {
        'Content-Type': 'application/json',
      },
      method: 'POST',
    }
  );
}

async function requestToken(body: unknown) {
  const { POST } = await import('./route');

  return POST(createRequest(body), {
    params: Promise.resolve({
      meetingId: MEETING_ID,
      wsId: WORKSPACE_ID,
    }),
  });
}

describe('Meet realtime token route', () => {
  afterEach(() => {
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
  });
  beforeEach(() => {
    globalThis.fetch = originalFetch;
    vi.clearAllMocks();
    delete process.env.MEET_CLASSROOM_LIMITS_ENABLED;
    process.env.MEET_REALTIME_TOKEN_SECRET = TOKEN_SECRET;
    delete process.env.MEET_REALTIME_URL;
    delete process.env.NEXT_PUBLIC_MEET_REALTIME_URL;
    mocks = createRouteMocks();
    const supabase = createSupabaseClient();

    mocks.normalizeWorkspaceId.mockResolvedValue(WORKSPACE_ID);
    mocks.resolveSessionAuthContext.mockResolvedValue({
      ok: true,
      supabase,
      user: { email: 'member@example.com', id: MEMBER_ID },
    });
    mocks.verifyWorkspaceMembershipType.mockResolvedValue({ ok: true });
  });

  it.each([
    {
      code: 'PGRST202',
      marker: { data: { is_event_room: false }, error: null },
    },
    { code: '42703', marker: { data: null, error: { code: '42703' } } },
  ])(
    'signs an ordinary call token when the event schema returns $code',
    async ({ code, marker }) => {
      vi.stubEnv('MEET_EVENT_ROOMS_ENABLED', 'true');
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
      const { readMeetEventRoomForCall } = await vi.importActual<
        typeof import('@tuturuuu/utils/meet-event-rooms-server')
      >('@tuturuuu/utils/meet-event-rooms-server');
      mocks.eventRoom.mockImplementationOnce(readMeetEventRoomForCall);
      mocks.eventRoomRpc.mockResolvedValue({ error: { code: 'PGRST202' } });
      mocks.eventRoomMarker.mockResolvedValue(marker);

      const response = await requestToken({ mode: 'call' });
      expect(response.status).toBe(200);
      expect(await response.json()).toMatchObject({
        token: expect.any(String),
      });
      expect(warn).toHaveBeenCalledExactlyOnceWith(
        'Meet event room schema unavailable',
        { code }
      );
    }
  );

  it('signs unlimited duration and capacity from the stored event room', async () => {
    vi.stubEnv('MEET_EVENT_ROOMS_ENABLED', 'true');
    mocks.eventRoom.mockResolvedValue({
      meeting_id: MEETING_ID,
      ws_id: WORKSPACE_ID,
      host_ids: [MEMBER_ID],
      co_host_ids: [],
      enabled: true,
      capacity: 100,
      waiting_room: true,
      access_mode: 'signed_in',
      recording: false,
      transcription: false,
      mira: false,
      pinned_qr: true,
      default_activities: [],
    });
    const response = await requestToken({ mode: 'webinar', role: 'viewer' });
    expect(response.status).toBe(200);
    const payload = verifyMeetRealtimeToken(
      (await response.json()).token,
      TOKEN_SECRET
    );
    expect(payload).toMatchObject({
      mode: 'call',
      role: 'host',
      wsId: WORKSPACE_ID,
      eventRoom: { pinnedQr: true },
      limits: { maxParticipants: 100, maxPublishers: 100, maxViewers: 100 },
    });
    expect(payload?.limits.maxRoomDurationSeconds).toBeUndefined();
    expect(mocks.duration).not.toHaveBeenCalled();
    expect(mocks.capacity).not.toHaveBeenCalled();
    expect(mocks.verifyWorkspaceMembershipType).not.toHaveBeenCalled();
  });

  it('refuses an event room that also carries a dedicated scenario session', async () => {
    vi.stubEnv('MEET_EVENT_ROOMS_ENABLED', 'true');
    mocks.eventRoom.mockResolvedValue({
      meeting_id: MEETING_ID,
      ws_id: WORKSPACE_ID,
      host_ids: [MEMBER_ID],
      co_host_ids: [],
      enabled: true,
      capacity: 100,
      waiting_room: true,
      access_mode: 'signed_in',
      recording: false,
      transcription: false,
      mira: false,
      pinned_qr: true,
      default_activities: [],
    });
    mocks.parley.mockResolvedValueOnce(true);
    const response = await requestToken({ mode: 'call' });
    expect(response.status).toBe(409);
    const body = await response.json();
    expect(body).toEqual({
      code: 'MEET_EVENT_ROOM_SCENARIO_CONFLICT',
      error: 'Scenario sessions are unavailable in event rooms',
    });
    expect(body).not.toHaveProperty('token');
    expect(mocks.parley).toHaveBeenCalledWith(MEETING_ID);
  });

  it('fails closed with 503 when event-room scenario classification is unavailable', async () => {
    vi.stubEnv('MEET_EVENT_ROOMS_ENABLED', 'true');
    mocks.eventRoom.mockResolvedValue({
      meeting_id: MEETING_ID,
      ws_id: WORKSPACE_ID,
      host_ids: [MEMBER_ID],
      co_host_ids: [],
      enabled: true,
      capacity: 100,
      waiting_room: true,
      access_mode: 'signed_in',
      recording: false,
      transcription: false,
      mira: false,
      pinned_qr: true,
      default_activities: [],
    });
    mocks.parley.mockRejectedValueOnce(new Error('classification unavailable'));
    const response = await requestToken({ mode: 'call' });
    expect(response.status).toBe(503);
    const body = await response.json();
    expect(body).toEqual({ error: 'Scenario access unavailable' });
    expect(body).not.toHaveProperty('token');
    expect(mocks.parley).toHaveBeenCalledWith(MEETING_ID);
  });

  it('rejects an event meeting requested through a different workspace', async () => {
    mocks.eventRoom.mockResolvedValue({
      meeting_id: MEETING_ID,
      ws_id: '8ea00000-0000-4000-8000-000000000003',
    });
    const response = await requestToken({});
    expect(response.status).toBe(404);
    expect(mocks.verifyWorkspaceMembershipType).not.toHaveBeenCalled();
  });

  it('ignores a client-supplied event-room claim for an ordinary call', async () => {
    const response = await requestToken({
      mode: 'call',
      eventRoom: { pinnedQr: true },
    });
    const payload = verifyMeetRealtimeToken(
      (await response.json()).token,
      TOKEN_SECRET
    );
    expect(payload?.eventRoom).toBeUndefined();
    expect(payload?.limits.maxRoomDurationSeconds).toBe(36000);
  });

  it.each([
    ['denied', 403],
    ['unavailable', 503],
  ])(
    'withholds a token when the QA entitlement is %s',
    async (result, status) => {
      mocks.entitlement.mockResolvedValueOnce(result);
      const response = await requestToken({ mode: 'call' });
      expect(response.status).toBe(status);
      expect(await response.json()).not.toHaveProperty('token');
      expect(mocks.entitlement).toHaveBeenCalledWith(MEETING_ID);
    }
  );

  it('fails closed with 503 when Parley classification is unavailable', async () => {
    mocks.parley.mockRejectedValueOnce(new Error('classification unavailable'));
    const response = await requestToken({ mode: 'call' });
    expect(response.status).toBe(503);
    const body = await response.json();
    expect(body).toEqual({ error: 'Scenario access unavailable' });
    expect(body).not.toHaveProperty('token');
    expect(mocks.entitlement).not.toHaveBeenCalled();
    expect(mocks.parleyAccess).not.toHaveBeenCalled();
    expect(mocks.capacity).not.toHaveBeenCalled();
  });

  it('refuses a Parley room to an account without Parley access', async () => {
    mocks.parley.mockResolvedValueOnce(true);
    mocks.parleyAccess.mockResolvedValueOnce(false);
    const response = await requestToken({ mode: 'call' });
    expect(response.status).toBe(403);
    const body = await response.json();
    expect(body).toEqual({
      code: 'MEET_PARLEY_ACCESS_REQUIRED',
      error: 'Parley access required',
    });
    expect(body).not.toHaveProperty('token');
    expect(mocks.parleyAccess).toHaveBeenCalledWith(MEMBER_ID);
    expect(mocks.capacity).not.toHaveBeenCalled();
  });

  it('fails closed with 503 when the Parley access lookup throws', async () => {
    mocks.parley.mockResolvedValueOnce(true);
    mocks.parleyAccess.mockRejectedValueOnce(new Error('lookup failed'));
    const response = await requestToken({ mode: 'call' });
    expect(response.status).toBe(503);
    const body = await response.json();
    expect(body).toEqual({ error: 'Scenario access unavailable' });
    expect(body).not.toHaveProperty('token');
  });

  it('signs a two-hour Parley token for an account with Parley access', async () => {
    mocks.parley.mockResolvedValueOnce(true);
    mocks.parleyAccess.mockResolvedValueOnce(true);
    const response = await requestToken({ mode: 'call' });
    expect(response.status).toBe(200);
    const payload = verifyMeetRealtimeToken(
      (await response.json()).token,
      TOKEN_SECRET
    );
    expect(payload?.meetingApp).toBe('parley');
    expect(payload?.limits.maxRoomDurationSeconds).toBe(7200);
    expect(mocks.entitlement).not.toHaveBeenCalled();
  });

  it('keeps an ordinary Meet room off the Parley access check', async () => {
    const response = await requestToken({ mode: 'call' });
    expect(response.status).toBe(200);
    const payload = verifyMeetRealtimeToken(
      (await response.json()).token,
      TOKEN_SECRET
    );
    expect(payload?.meetingApp).toBe('meet');
    expect(mocks.parleyAccess).not.toHaveBeenCalled();
  });

  it.each([
    {
      name: 'compatible Worker',
      health: { ok: true, maxRoomDurationSeconds: 604800 },
      duration: 604800,
      status: 200,
    },
    {
      name: 'Worker with the wrong duration',
      health: { ok: true, maxRoomDurationSeconds: 86400 },
      duration: 36000,
    },
    {
      name: 'Worker returning 503 with a compatible payload',
      health: { ok: true, maxRoomDurationSeconds: 604800 },
      duration: 36000,
      status: 503,
    },
    { name: 'old Worker', health: { ok: true }, duration: 36000 },
    { name: 'unreachable Worker', health: null, duration: 36000 },
  ])(
    'signs a compatible duration with a $name',
    async ({ health, duration, status = 200 }) => {
      mocks.duration.mockResolvedValue(604800);
      vi.stubEnv('MEET_REALTIME_URL', 'wss://signal.example.test/realtime');
      const probe = vi
        .spyOn(globalThis, 'fetch')
        .mockImplementation(async () => {
          if (!health) throw new Error('unreachable');
          return Response.json(health, { status });
        });
      const response = await requestToken({ mode: 'call' });
      expect(response.status).toBe(200);
      const payload = verifyMeetRealtimeToken(
        (await response.json()).token,
        TOKEN_SECRET
      );
      expect(payload?.limits.maxRoomDurationSeconds).toBe(duration);
      expect(probe).toHaveBeenCalledExactlyOnceWith(
        new URL('https://signal.example.test/health'),
        expect.objectContaining({ cache: 'no-store', redirect: 'error' })
      );
      if (duration === 36000)
        expect(mocks.creatorTier).toHaveBeenCalledExactlyOnceWith(CREATOR_ID);
    }
  );

  it('INV-11: keeps allowlisted dedicated Parley tokens at 7200s with meetingApp=parley outside classroom caps', async () => {
    process.env.MEET_CLASSROOM_LIMITS_ENABLED = 'true';
    mocks.parley.mockResolvedValueOnce(true);
    mocks.parleyAccess.mockResolvedValueOnce(true);
    mocks.capacity.mockRejectedValueOnce(
      new Error('must not look up classroom tier')
    );
    const response = await requestToken({ mode: 'call' });
    expect(response.status).toBe(200);
    const payload = verifyMeetRealtimeToken(
      (await response.json()).token,
      TOKEN_SECRET
    );
    expect(payload?.meetingApp).toBe('parley');
    expect(payload?.limits.maxRoomDurationSeconds).toBe(7200);
    expect(payload?.limits.maxParticipants).toBeUndefined();
    expect(mocks.capacity).not.toHaveBeenCalled();
    expect(mocks.duration).not.toHaveBeenCalled();
    expect(mocks.parley).toHaveBeenCalledWith(MEETING_ID);
    expect(mocks.parleyAccess).toHaveBeenCalledWith(MEMBER_ID);
  });

  it('signs the server-resolved classroom cap and ignores a client cap', async () => {
    mocks.capacity.mockResolvedValueOnce({
      maxParticipants: 50,
      maxPublishers: 50,
      maxViewers: 50,
    });
    const response = await requestToken({
      mode: 'call',
      maxParticipants: 1000,
      role: 'host',
    });
    expect(response.status).toBe(200);
    const body = await response.json();
    const payload = verifyMeetRealtimeToken(body.token, TOKEN_SECRET);
    expect(payload?.limits.maxParticipants).toBe(50);
    expect(payload?.role).toBe('speaker');
    expect(mocks.capacity).toHaveBeenCalledWith({
      meetingId: MEETING_ID,
      wsId: WORKSPACE_ID,
      mode: 'call',
      parley: false,
    });
  });
  it('denies token issuance when the classroom host entitlement is unavailable', async () => {
    const { MeetClassroomPolicyError } =
      await import('@tuturuuu/utils/meet-classroom-policy');
    mocks.capacity.mockRejectedValueOnce(
      new MeetClassroomPolicyError(503, 'unavailable')
    );
    const response = await requestToken({ mode: 'call' });
    expect(response.status).toBe(503);
  });
  it('preserves signed speaker permissions for workspace call participants', async () => {
    const response = await requestToken({ mode: 'call', role: 'speaker' });

    expect(response.status).toBe(200);
    const body = await response.json();
    const payload = verifyMeetRealtimeToken(body.token, TOKEN_SECRET);

    expect(body).toMatchObject({
      mode: 'call',
      role: 'speaker',
      roomId: `${WORKSPACE_ID}:${MEETING_ID}`,
    });
    expect(payload).toMatchObject({
      mode: 'call',
      role: 'speaker',
      roomId: `${WORKSPACE_ID}:${MEETING_ID}`,
      accountId: MEMBER_ID,
      wsId: WORKSPACE_ID,
    });
    expect(payload?.userId).not.toBe(MEMBER_ID);
    expect(payload?.scopes).toContain('sfu:publish');
    expect(payload && canMeetRealtimePublish(payload, 'audio')).toBe(true);
    expect(mocks.resolveSessionAuthContext).toHaveBeenCalledWith(
      expect.any(Request),
      {
        allowAppSessionAuth: { targetApp: 'meet' },
      }
    );
  });

  it('defaults non-creators to speaker tokens for calls', async () => {
    const response = await requestToken({});

    expect(response.status).toBe(200);
    const body = await response.json();
    const payload = verifyMeetRealtimeToken(body.token, TOKEN_SECRET);

    expect(payload).toMatchObject({
      mode: 'call',
      role: 'speaker',
      accountId: MEMBER_ID,
    });
    expect(payload?.scopes).toContain('sfu:publish');
  });

  it('still lets the meeting creator mint host stream-control tokens', async () => {
    mocks.resolveSessionAuthContext.mockResolvedValue({
      ok: true,
      supabase: createSupabaseClient(),
      user: { email: 'host@example.com', id: CREATOR_ID },
    });

    const response = await requestToken({ mode: 'stream', role: 'host' });

    expect(response.status).toBe(200);
    const body = await response.json();
    const payload = verifyMeetRealtimeToken(body.token, TOKEN_SECRET);

    expect(payload).toMatchObject({
      mode: 'stream',
      role: 'host',
      accountId: CREATOR_ID,
    });
    expect(payload?.userId).not.toBe(CREATOR_ID);
    expect(payload?.scopes).toEqual(
      expect.arrayContaining(['stream:control', 'sfu:publish'])
    );
    expect(payload && canMeetRealtimePublish(payload, 'video')).toBe(true);
  });

  it('never signs the account id as the connection id of a device-less token', async () => {
    const read = async (body: unknown) =>
      verifyMeetRealtimeToken(
        (await (await requestToken(body)).json()).token,
        TOKEN_SECRET
      );
    const first = await read({ mode: 'call' });
    const again = await read({ mode: 'call' });
    expect(first?.accountId).toBe(MEMBER_ID);
    expect(first?.userId).not.toBe(MEMBER_ID);
    expect(first?.userId).toMatch(
      /^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/
    );
    // A reconnect keeps one identity in the room.
    expect(again?.userId).toBe(first?.userId);
    // The id is keyed by the realtime secret, not derivable from the account.
    process.env.MEET_REALTIME_TOKEN_SECRET = 'another-secret';
    const response = await requestToken({ mode: 'call' });
    const rekeyed = verifyMeetRealtimeToken(
      (await response.json()).token,
      'another-secret'
    );
    expect(rekeyed?.userId).not.toBe(first?.userId);
  });

  it('returns the configured public Meet realtime URL', async () => {
    process.env.MEET_REALTIME_URL = 'wss://internal.example/realtime';
    process.env.NEXT_PUBLIC_MEET_REALTIME_URL =
      'wss://meet.example.com/realtime';

    const response = await requestToken({ mode: 'call', role: 'speaker' });

    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.realtimeUrl).toBe('wss://meet.example.com/realtime');
  });

  it('requires an explicit choice when the same account is active on another device', async () => {
    const deviceId = 'b21a7f35-62d4-4e06-b6ea-2143ed2d21ea';
    const deviceCheck = vi
      .fn()
      .mockResolvedValue(Response.json({ otherDeviceCount: 1 }));
    globalThis.fetch = deviceCheck as unknown as typeof fetch;

    const response = await requestToken({ mode: 'call', deviceId });

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      requiresDeviceChoice: true,
      otherDeviceCount: 1,
    });
    const [url, options] = deviceCheck.mock.calls[0]!;
    expect(new URL(url).pathname).toBe('/room-device');
    const payload = verifyMeetRealtimeToken(
      options.headers.Authorization.replace('Bearer ', ''),
      TOKEN_SECRET
    );
    expect(payload?.accountId).toBe(MEMBER_ID);
    expect(payload?.userId).not.toBe(MEMBER_ID);
  });

  it('switches only after choice and can join as an additional device', async () => {
    const deviceId = 'b21a7f35-62d4-4e06-b6ea-2143ed2d21ea';
    const deviceCheck = vi
      .fn()
      .mockResolvedValue(Response.json({ otherDeviceCount: 1 }));
    globalThis.fetch = deviceCheck as unknown as typeof fetch;

    const additional = await requestToken({
      mode: 'call',
      deviceId,
      joinMode: 'additional',
    });
    expect(additional.status).toBe(200);
    expect((await additional.json()).requiresDeviceChoice).toBe(false);
    expect(deviceCheck).not.toHaveBeenCalled();

    const switched = await requestToken({
      mode: 'call',
      deviceId,
      joinMode: 'switch',
    });
    expect(switched.status).toBe(200);
    expect(JSON.parse(deviceCheck.mock.calls[0]![1].body)).toEqual({
      mode: 'switch',
    });
  });
});

it('resolves signed long-call limits from the creator rather than the requesting member', async () => {
  mocks = createRouteMocks();
  mocks.normalizeWorkspaceId.mockResolvedValue(WORKSPACE_ID);
  mocks.verifyWorkspaceMembershipType.mockResolvedValue({ ok: true });
  mocks.resolveSessionAuthContext.mockResolvedValue({
    ok: true,
    user: { id: MEMBER_ID },
    supabase: createSupabaseClient(),
  });
  const response = await requestToken({ mode: 'call' });
  expect(response.status).toBe(200);
  const data = await response.json();
  expect(data.limits.maxRoomDurationSeconds).toBe(36000);
  expect(mocks.duration).toHaveBeenCalledWith(CREATOR_ID);
});
