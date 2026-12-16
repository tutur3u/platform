import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  authorize: vi.fn(),
  canHost: vi.fn(),
  getUserById: vi.fn(),
  rateLimit: vi.fn(),
  settings: vi.fn(),
}));
vi.mock('@/lib/calendar-event-permission', () => ({
  authorizeCalendarEventManagement: mocks.authorize,
}));
vi.mock('@tuturuuu/utils/meet-hosting', () => ({
  canVerifiedAccountHostMeeting: mocks.canHost,
}));
vi.mock('@/lib/rate-limit', () => ({ checkRateLimit: mocks.rateLimit }));
vi.mock('@/lib/calendar/invitations/route-support', async (load) => ({
  ...(await load<typeof import('@/lib/calendar/invitations/route-support')>()),
  eventDecryptor: () => async (event: unknown) => event,
}));
vi.mock('@/lib/calendar/invitations/context', async (load) => ({
  ...(await load<typeof import('@/lib/calendar/invitations/context')>()),
  loadInvitationEvent: vi.fn(async () => STORED),
  assertNativeInvitationEvent: () => {},
  ensureInvitationSettings: mocks.settings,
}));

import { POST } from './route';

const WS = '00000000-0000-4000-8000-0000000000aa';
const EVENT = '00000000-0000-4000-8000-0000000000bb';
const MEETING = '5e5217de-1f38-4a1e-9b6d-3c2f8a7e1d40';
const ACTOR = '00000000-0000-4000-8000-0000000000cc';
const IDENTITY = {
  id: ACTOR,
  email: 'member@example.com',
  email_confirmed_at: '2026-12-01T00:00:00.000Z',
};
const STORED = {
  id: EVENT,
  ws_id: WS,
  title: 'Sync',
  start_at: '2026-12-08T02:00:00.000Z',
  is_encrypted: false,
  task_id: null,
  scheduling_metadata: null,
};

let inserts: Array<{ table: string; values: unknown }>;

function adminClient() {
  const chain = (table: string) => {
    const query = {
      select: () => query,
      eq: () => query,
      maybeSingle: async () => ({ data: { id: MEETING }, error: null }),
      single: async () => ({ data: { id: MEETING }, error: null }),
      insert: (values: unknown) => {
        inserts.push({ table, values });
        return query;
      },
      update: () => ({ eq: () => ({ eq: async () => ({ error: null }) }) }),
    };
    return query;
  };
  return {
    auth: { admin: { getUserById: mocks.getUserById } },
    from: chain,
    schema: () => ({
      from: () => ({ update: () => ({ eq: async () => ({ error: null }) }) }),
    }),
  };
}

function post(body: unknown = {}) {
  return POST(
    new Request(`https://calendar.example/api/meet`, {
      method: 'POST',
      body: JSON.stringify(body),
    }),
    { params: Promise.resolve({ wsId: WS, eventId: EVENT }) }
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  inserts = [];
  mocks.authorize.mockResolvedValue({
    sbAdmin: adminClient(),
    userId: ACTOR,
    wsId: WS,
  });
  mocks.rateLimit.mockResolvedValue({ allowed: true });
  mocks.settings.mockResolvedValue({ meet_meeting_id: null });
  mocks.getUserById.mockResolvedValue({
    data: { user: IDENTITY },
    error: null,
  });
  mocks.canHost.mockResolvedValue(true);
});

describe('Calendar creates a Meet room only for a Meet host', () => {
  it('creates the room for a verified host, checked on the current account', async () => {
    const response = await post();
    expect(response.status).toBe(201);
    expect(mocks.getUserById).toHaveBeenCalledWith(ACTOR);
    expect(mocks.canHost).toHaveBeenCalledWith(ACTOR, IDENTITY);
    expect(inserts.map((insert) => insert.table)).toEqual([
      'workspace_meetings',
    ]);
  });

  it('refuses a calendar manager without hosting rights like the Meet create endpoint', async () => {
    mocks.canHost.mockResolvedValue(false);
    const response = await post();
    expect(response.status).toBe(403);
    expect(response.headers.get('Cache-Control')).toBe('private, no-store');
    expect(await response.json()).toEqual({
      error:
        'Hosting requires a verified Plus, Pro, Enterprise or Tuturuuu account',
      code: 'MEET_CREATION_RESTRICTED',
    });
    expect(inserts).toEqual([]);
  });

  it('fails closed when the account cannot be verified', async () => {
    mocks.getUserById.mockResolvedValue({
      data: { user: null },
      error: { message: 'unavailable' },
    });
    const response = await post();
    expect(response.status).toBe(503);
    expect(mocks.canHost).not.toHaveBeenCalled();
    expect(inserts).toEqual([]);
  });

  it('fails closed when the account lookup finds no user', async () => {
    mocks.getUserById.mockResolvedValue({ data: { user: null }, error: null });
    const response = await post();
    expect(response.status).toBe(503);
    expect(await response.json()).toMatchObject({
      code: 'MEET_HOSTING_UNVERIFIED',
    });
    expect(mocks.canHost).not.toHaveBeenCalled();
    expect(inserts).toEqual([]);
  });

  it('fails closed when the hosting entitlement cannot be read', async () => {
    mocks.canHost.mockRejectedValue(new Error('tier lookup failed'));
    const response = await post();
    expect(response.status).toBe(503);
    expect(await response.json()).toMatchObject({
      error: 'Failed to verify hosting entitlement',
    });
    expect(inserts).toEqual([]);
  });

  it('still links an existing workspace meeting for a manager who cannot host', async () => {
    mocks.canHost.mockResolvedValue(false);
    const response = await post({ meetingId: MEETING });
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      meetingId: MEETING,
      created: false,
    });
    expect(mocks.canHost).not.toHaveBeenCalled();
    expect(inserts).toEqual([]);
  });

  it("returns the event's current room without a hosting check", async () => {
    mocks.canHost.mockResolvedValue(false);
    mocks.settings.mockResolvedValue({ meet_meeting_id: MEETING });
    const response = await post();
    expect(response.status).toBe(200);
    expect(mocks.canHost).not.toHaveBeenCalled();
    expect(inserts).toEqual([]);
  });
});
