import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  session: vi.fn(),
  rpc: vi.fn(),
  fetch: vi.fn(),
  eventRoom: vi.fn(),
}));
vi.mock('server-only', () => ({}));
vi.mock('@tuturuuu/meet-core/features/call/lib/call-session', () => ({
  getMeetCallSession: mocks.session,
}));
vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: async () => ({ rpc: mocks.rpc }),
}));

vi.mock('@tuturuuu/utils/meet-event-rooms-server', () => ({
  readMeetEventRoomForCall: mocks.eventRoom,
}));
vi.mock('../../../scenario/session', () => ({
  getScenarioSessionMode: async () => null,
}));

import {
  canReadSharedMeetingNotes,
  readMeetingRoomPolicy,
} from './room-access';

const WS = '00000000-0000-4000-8000-0000000000a1';
const MEETING = '00000000-0000-4000-8000-0000000000b1';
const OTHER_MEETING = '00000000-0000-4000-8000-0000000000b2';
const read = (userId: string, meetingId = MEETING, isHost = false) =>
  readMeetingRoomPolicy({ meetingId, wsId: WS, userId, isHost });

/** The room service answers per meeting: only that call's participants read. */
function room(participants: Record<string, string[]>) {
  mocks.session.mockImplementation(async (input) => ({
    realtimeUrl: 'wss://rooms.example.test/ws',
    token: `${input.meetingId}:${input.userId}`,
  }));
  mocks.fetch.mockImplementation(async (_url, init) => {
    const [meetingId, userId] = String(init.headers.Authorization)
      .replace('Bearer ', '')
      .split(':');
    return Response.json({
      ended: true,
      canReadNotes: participants[meetingId as string]?.includes(
        userId as string
      ),
    });
  });
}
const admins = new Set<string>();

beforeEach(() => {
  vi.resetAllMocks();
  admins.clear();
  mocks.eventRoom.mockResolvedValue(null);
  vi.stubGlobal('fetch', mocks.fetch);
  mocks.rpc.mockImplementation(async (_name, args) => ({
    data: admins.has(`${args.p_ws_id}:${args.p_user_id}`),
    error: null,
  }));
  room({
    [MEETING]: ['participant', 'guest'],
    [OTHER_MEETING]: ['someone-else'],
  });
});

describe('transcript and notes read policy', () => {
  it('allows a participant of the call', async () => {
    expect((await read('participant')).canReadNotes).toBe(true);
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it('allows a workspace admin who did not join the call', async () => {
    admins.add(`${WS}:admin`);
    expect((await read('admin')).canReadNotes).toBe(true);
    expect(mocks.rpc).toHaveBeenCalledWith('has_workspace_permission', {
      p_ws_id: WS,
      p_user_id: 'admin',
      p_permission: 'admin',
    });
  });

  it('denies a workspace member who was not a participant', async () => {
    expect((await read('member')).canReadNotes).toBe(false);
  });

  it('denies an outsider who is neither participant nor admin', async () => {
    expect((await read('outsider')).canReadNotes).toBe(false);
  });

  it('allows a guest participant for that meeting only', async () => {
    expect((await read('guest')).canReadNotes).toBe(true);
    expect((await read('guest', OTHER_MEETING)).canReadNotes).toBe(false);
  });

  it('scopes admin to the workspace asked about', async () => {
    admins.add('another-workspace:admin');
    expect((await read('admin')).canReadNotes).toBe(false);
  });

  it('fails closed when the admin lookup errors', async () => {
    mocks.rpc.mockResolvedValue({ data: null, error: { message: 'down' } });
    expect((await read('member')).canReadNotes).toBe(false);
  });

  it('never consults admin status for a settings change', async () => {
    admins.add(`${WS}:admin`);
    const policy = await readMeetingRoomPolicy(
      { meetingId: MEETING, wsId: WS, userId: 'admin', isHost: true },
      { shareNotes: true }
    );
    expect(policy.canReadNotes).toBe(false);
    expect(mocks.rpc).not.toHaveBeenCalled();
    expect(mocks.fetch.mock.calls[0]?.[1].method).toBe('PATCH');
  });
});

it('looks up the event policy for shared note readers', async () => {
  const eventRoom = { meeting_id: MEETING, ws_id: WS, transcription: true };
  mocks.eventRoom.mockResolvedValue(eventRoom);
  expect(
    await canReadSharedMeetingNotes({
      meetingId: MEETING,
      wsId: WS,
      userId: 'participant',
    })
  ).toBe(true);
  expect(mocks.session).toHaveBeenCalledWith(
    expect.objectContaining({ eventRoom })
  );
});

it('carries event policy when the host updates shared-note settings', async () => {
  const eventRoom = { meeting_id: MEETING, ws_id: WS, transcription: true };
  mocks.eventRoom.mockResolvedValue(eventRoom);
  await readMeetingRoomPolicy(
    { meetingId: MEETING, wsId: WS, userId: 'participant', isHost: true },
    { shareNotesAfterMeeting: false }
  );
  expect(mocks.session).toHaveBeenCalledWith(
    expect.objectContaining({ eventRoom })
  );
  expect(mocks.fetch.mock.calls[0]?.[1].method).toBe('PATCH');
});

describe('host settings reads and writes', () => {
  const host = { meetingId: MEETING, wsId: WS, userId: 'host', isHost: true };

  it('reads settings with a token that carries the workspace defaults', async () => {
    await readMeetingRoomPolicy({ ...host, withDefaults: true });
    expect(mocks.session).toHaveBeenCalledWith(
      expect.objectContaining({
        readRoomState: false,
        requireRoomDefaults: true,
      })
    );
    expect(mocks.session.mock.calls[0]?.[0]).not.toHaveProperty('withDefaults');
    expect(mocks.fetch.mock.calls[0]?.[1].method).toBe('GET');
  });

  it('keeps every other read on the short policy token', async () => {
    await readMeetingRoomPolicy(host);
    expect(mocks.session).toHaveBeenCalledWith(
      expect.objectContaining({
        readRoomState: true,
        requireRoomDefaults: false,
      })
    );
  });

  it.each([400, 403, 502])('reports the room status %i', async (status) => {
    mocks.fetch.mockResolvedValue(new Response('no', { status }));
    await expect(
      readMeetingRoomPolicy(host, { saveChat: false })
    ).rejects.toMatchObject({
      message: 'meet_room_policy_unavailable',
      status,
    });
  });
});
