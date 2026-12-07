import { beforeEach, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  scenarioMode: vi.fn(),
  parleyAccess: vi.fn(),
  user: vi.fn(),
  admin: vi.fn(),
  membership: vi.fn(),
  meeting: vi.fn(),
  eventRoom: vi.fn(),
  profile: vi.fn(),
}));
vi.mock('../../../scenario/session', () => ({
  getScenarioSessionMode: mocks.scenarioMode,
}));
vi.mock('@tuturuuu/meet-core/parley-access', () => ({
  hasParleyAccess: mocks.parleyAccess,
}));
vi.mock('@tuturuuu/meet-core/runtime', () => ({ MEETING_APP: 'meet' }));
vi.mock('server-only', () => ({}));
vi.mock('@tuturuuu/utils/meet-event-rooms-server', () => ({
  readMeetEventRoomForCall: mocks.eventRoom,
}));
vi.mock('@tuturuuu/satellite/auth', () => ({
  getSatelliteAppSessionUser: mocks.user,
}));
vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: mocks.admin,
}));
vi.mock('@tuturuuu/utils/workspace-helper', () => ({
  verifyWorkspaceMembershipType: mocks.membership,
}));

import { getMeetCallAccess, getMeetCallAccessForUser } from './call-access';

const meetingId = '00000000-0000-4000-8000-000000000002';
const eventRoom = {
  meeting_id: meetingId,
  ws_id: 'workspace',
  enabled: true,
  archived_at: null,
  host_ids: ['host'],
  co_host_ids: [],
  access_mode: 'signed_in',
  allowlist_user_ids: [],
  waiting_room: false,
};

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv('MEET_EVENT_ROOMS_ENABLED', 'true');
  const query = {
    select: vi.fn(),
    eq: vi.fn(),
    maybeSingle: mocks.meeting,
  };
  query.select.mockReturnValue(query);
  query.eq.mockReturnValue(query);
  const profileQuery = {
    select: vi.fn(),
    eq: vi.fn(),
    maybeSingle: mocks.profile,
  };
  profileQuery.select.mockReturnValue(profileQuery);
  profileQuery.eq.mockReturnValue(profileQuery);
  mocks.admin.mockResolvedValue({
    from: (table: string) => (table === 'users' ? profileQuery : query),
  });
  mocks.profile.mockResolvedValue({ data: null, error: null });
  mocks.user.mockResolvedValue({ id: 'attendee', email: 'a@example.com' });
  mocks.meeting.mockResolvedValue({
    data: {
      id: meetingId,
      ws_id: 'workspace',
      creator_id: 'host',
      name: 'Event call',
    },
    error: null,
  });
  mocks.eventRoom.mockResolvedValue(eventRoom);
});

it('refuses an event room that collides with a dedicated scenario session (409)', async () => {
  mocks.scenarioMode.mockResolvedValue('dedicated');
  await expect(getMeetCallAccess(meetingId, 'Guest')).rejects.toMatchObject({
    status: 409,
    code: 'MEET_EVENT_ROOM_SCENARIO_CONFLICT',
  });
  expect(mocks.scenarioMode).toHaveBeenCalledWith(meetingId);
  expect(mocks.parleyAccess).not.toHaveBeenCalled();
  expect(mocks.membership).not.toHaveBeenCalled();
});

it('fails closed with 503 when the event-room scenario lookup fails', async () => {
  mocks.scenarioMode.mockRejectedValue(new Error('db down'));
  await expect(getMeetCallAccess(meetingId, 'Guest')).rejects.toMatchObject({
    status: 503,
  });
  expect(mocks.profile).not.toHaveBeenCalled();
});

it('uses injected scenario sources for the event-room conflict check', async () => {
  const user = { id: 'attendee', email: 'a@example.com' } as never;
  await expect(
    getMeetCallAccessForUser(meetingId, 'Guest', user, {
      scenarioSessionMode: () => Promise.resolve('dedicated'),
    })
  ).rejects.toMatchObject({ status: 409 });
  await expect(
    getMeetCallAccessForUser(meetingId, 'Guest', user, {
      isParleySession: () => Promise.reject(new Error('down')),
    })
  ).rejects.toMatchObject({ status: 503 });
  expect(mocks.scenarioMode).not.toHaveBeenCalled();
});

it.each([null, 'activity'] as const)(
  'admits an event-room attendee when the scenario mode is %s',
  async (mode) => {
    mocks.scenarioMode.mockResolvedValue(mode);
    await expect(getMeetCallAccess(meetingId, 'Guest')).resolves.toMatchObject({
      eventRoom: { meeting_id: meetingId },
      isHost: false,
      admission: 'open',
      scenarioRoom: false,
      scenarioSessionMode: null,
    });
  }
);
