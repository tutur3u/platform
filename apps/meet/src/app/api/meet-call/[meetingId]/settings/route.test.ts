import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  access: {} as Record<string, unknown>,
  signIn: vi.fn(),
  policy: vi.fn(),
  duration: vi.fn(async () => 36_000),
}));
vi.mock('@tuturuuu/meet-core/features/call/lib/meeting-duration', () => ({
  getHostMeetingDurationSeconds: mocks.duration,
}));
vi.mock('next/server', () => ({ connection: async () => {} }));
vi.mock('server-only', () => ({}));
vi.mock('next/headers', () => ({ cookies: async () => new Map() }));
vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: vi.fn(),
}));
vi.mock('@tuturuuu/storage-core/storage-download-error', () => ({
  WorkspaceStorageError: class extends Error {},
}));
vi.mock('@tuturuuu/utils/account-benefits-server', () => ({
  AccountServiceError: class extends Error {},
}));
vi.mock('@tuturuuu/meet-core/features/call/lib/guest-access', () => ({
  getMeetGuestCallAccess: vi.fn(),
}));
// The request goes through the real room route, its origin check included.
vi.mock('@tuturuuu/meet-core/features/call/lib/call-access', () => ({
  MeetCallAccessError: class extends Error {
    constructor(
      public status: number,
      message: string,
      public code?: string
    ) {
      super(message);
    }
  },
  getMeetCallAccess: mocks.signIn,
}));
vi.mock('@tuturuuu/meet-core/features/meeting-ai/server/room-access', () => ({
  MeetingRoomPolicyError: class extends Error {
    constructor(readonly status: number) {
      super('meet_room_policy_unavailable');
    }
  },
  readMeetingRoomPolicy: mocks.policy,
}));

import { MeetCallAccessError } from '@tuturuuu/meet-core/features/call/lib/call-access';
import { MeetingRoomPolicyError } from '@tuturuuu/meet-core/features/meeting-ai/server/room-access';
import { ScenarioSharingRefusedError } from '@tuturuuu/meet-core/scenario/sharing-policy';
import { GET, PATCH } from './route';

const context = { params: Promise.resolve({ meetingId: 'meeting' }) };
const url = 'https://meet.tuturuuu.com/api/meet-call/meeting/settings';
const read = () => GET(new Request(url), context);
const write = (body: unknown) =>
  PATCH(
    new Request(url, {
      method: 'PATCH',
      headers: { origin: 'https://meet.tuturuuu.com' },
      body: typeof body === 'string' ? body : JSON.stringify(body),
    }),
    context
  );

beforeEach(() => {
  vi.clearAllMocks();
  mocks.signIn.mockImplementation(async () => mocks.access);
  mocks.duration.mockResolvedValue(36_000);
  mocks.access = {
    isHost: true,
    scenarioRoom: false,
    scenarioSessionMode: null,
    user: { id: 'host' },
    meeting: { ws_id: 'workspace', name: 'Demo', creator_id: 'creator' },
  };
  mocks.policy.mockResolvedValue({
    ended: false,
    canReadNotes: true,
    limits: { maxParticipants: 50, viewersByDefault: false },
    settings: {
      shareNotes: false,
      skipLobby: true,
      programming: { language: 'cpp' },
      mediaOverrides: { someone: { mic: true } },
    },
  });
});

describe('reading', () => {
  it('returns the settings a host can change, and nothing else the room stores', async () => {
    const response = await read();
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      ended: false,
      limits: { maxParticipants: 50, viewersByDefault: false },
      settings: { shareNotes: false, skipLobby: true },
    });
    expect(mocks.policy).toHaveBeenCalledWith(
      {
        meetingId: 'meeting',
        wsId: 'workspace',
        userId: 'host',
        isHost: true,
        eventRoom: null,
        scenarioSessionMode: null,
        withDefaults: true,
      },
      undefined
    );
  });

  it('says when the meeting is an event room, and nothing about the event', async () => {
    mocks.access.eventRoom = { host_ids: ['host'], co_host_ids: ['other'] };
    expect(await (await read()).json()).toEqual({
      ended: false,
      eventRoom: true,
      limits: { maxParticipants: 50, viewersByDefault: false },
      settings: { shareNotes: false, skipLobby: true },
    });
  });

  it.each([
    ['settings', { limits: { viewersByDefault: false } }],
    ['limits', { settings: { shareNotes: false } }],
  ])(
    'fails when the room gives no %s, so the page never shows guesses',
    async (_what, stored) => {
      mocks.policy.mockResolvedValue({ ended: false, ...stored });
      expect((await read()).status).toBe(503);
    }
  );
});

describe('who may use it', () => {
  it.each([
    ['a member', {}],
    ['a workspace admin', { canReadWorkspace: true }],
    ['an event co-host', { eventRoom: { co_host_ids: ['host'] } }],
  ])('refuses %s who is not the host', async (_who, extra) => {
    Object.assign(mocks.access, extra, { isHost: false });
    expect((await read()).status).toBe(403);
    expect((await write({ skipLobby: true })).status).toBe(403);
    expect(mocks.policy).not.toHaveBeenCalled();
  });

  it('refuses a non-host before reading the request body', async () => {
    mocks.access.isHost = false;
    expect((await write('{not json')).status).toBe(403);
  });

  it.each([
    ['another site', 'https://evil.example'],
    ['a sibling app', 'https://tuturuuu.com'],
    ['a page that hides its origin', 'null'],
    ['no origin', undefined],
  ])(
    'refuses a write from %s before it knows who asks',
    async (_who, origin) => {
      const response = await PATCH(
        new Request(url, {
          method: 'PATCH',
          headers: origin ? { origin } : {},
          body: JSON.stringify({ skipLobby: true }),
        }),
        context
      );
      expect(response.status).toBe(403);
      expect(mocks.signIn).not.toHaveBeenCalled();
      expect(mocks.policy).not.toHaveBeenCalled();
    }
  );

  it('is absent in a dedicated scenario room', async () => {
    mocks.access.scenarioRoom = true;
    expect((await read()).status).toBe(404);
    expect((await write({ skipLobby: true })).status).toBe(404);
    expect(mocks.policy).not.toHaveBeenCalled();
  });

  it('passes the event room on, so its host list decides', async () => {
    const eventRoom = { host_ids: ['host'] };
    mocks.access.eventRoom = eventRoom;
    await write({ saveChat: false });
    expect(mocks.policy.mock.calls[0]?.[0]).toMatchObject({ eventRoom });
  });
});

describe('writing', () => {
  it('sends only the changed settings and returns what the room holds', async () => {
    const response = await write({ skipLobby: true, maxParticipants: 20 });
    expect(response.status).toBe(200);
    expect((await response.json()).settings).toEqual({
      shareNotes: false,
      skipLobby: true,
    });
    expect(mocks.policy.mock.calls[0]?.[1]).toEqual({
      skipLobby: true,
      maxParticipants: 20,
    });
  });

  it('admits people with the meeting length of the host’s plan', async () => {
    await write({ skipLobby: true });
    expect(mocks.duration).toHaveBeenCalledWith('creator');
    expect(mocks.policy.mock.calls[0]?.[0]).toMatchObject({
      maxRoomDurationSeconds: 36_000,
    });
  });

  it('leaves the meeting length of an event room to the event', async () => {
    mocks.access.eventRoom = { host_ids: ['host'] };
    expect((await write({ skipLobby: true })).status).toBe(200);
    expect(mocks.duration).not.toHaveBeenCalled();
    expect(mocks.policy.mock.calls[0]?.[0]).not.toHaveProperty(
      'maxRoomDurationSeconds'
    );
  });

  it('changes nothing when the meeting length cannot be looked up', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    mocks.duration.mockRejectedValue(
      new MeetCallAccessError(503, 'Meeting entitlement lookup failed')
    );
    expect((await write({ skipLobby: true })).status).toBe(503);
    expect(mocks.policy).not.toHaveBeenCalled();
    // A change that admits nobody does not depend on it.
    expect((await write({ saveChat: false })).status).toBe(200);
  });

  it('looks up no meeting length when nobody can be admitted', async () => {
    await read();
    await write({ skipLobby: false, saveChat: false });
    expect(mocks.duration).not.toHaveBeenCalled();
  });

  it.each([
    ['nothing', {}],
    ['an unknown setting', { skipLobby: true, role: 'host' }],
    ['a wrong value', { skipLobby: 'yes' }],
    ['event mode, which needs a person in the room', { eventMode: true }],
    ['per-person overrides', { mediaOverrides: {} }],
    ['room-owned state', { joinQrShownAt: '2026-01-01T00:00:00Z' }],
    ['a list', []],
    ['broken JSON', '{'],
  ])('refuses %s', async (_what, body) => {
    expect((await write(body)).status).toBe(400);
    expect(mocks.policy).not.toHaveBeenCalled();
  });

  it.each([
    [400, 400, 'MEET_SETTING_INVALID'],
    [403, 403, 'MEET_SETTING_REFUSED'],
    [500, 503, 'room_unavailable'],
    [401, 503, 'room_unavailable'],
  ])('maps a room %i to %i', async (room, status, code) => {
    mocks.policy.mockRejectedValue(new MeetingRoomPolicyError(room));
    const response = await write({ viewersByDefault: true });
    expect(response.status).toBe(status);
    expect((await response.json()).code).toBe(code);
  });

  it('reports an unrelated failure as unavailable, whatever status it carries', async () => {
    mocks.policy.mockRejectedValue(
      Object.assign(new Error('down'), { status: 403 })
    );
    expect((await write({ saveChat: false })).status).toBe(503);
  });

  it.each([
    [new ScenarioSharingRefusedError(), 403, 'MEET_SCENARIO_SHARING_REFUSED'],
    [
      new MeetCallAccessError(403, 'plan', 'MEET_HOST_PLAN_REQUIRED'),
      403,
      'MEET_HOST_PLAN_REQUIRED',
    ],
  ])('keeps the reason of a refusal: %s', async (error, status, code) => {
    mocks.policy.mockRejectedValue(error);
    const response = await write({ shareNotes: true });
    expect(response.status).toBe(status);
    expect((await response.json()).code).toBe(code);
  });
});
