import { verifyMeetRealtimeToken } from '@tuturuuu/realtime/meet/token';
import type { EventRoomRow } from '@tuturuuu/utils/meet-event-room-contract';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  admin: vi.fn(),
  account: vi.fn(),
  eventRoom: vi.fn(),
  guestAccess: vi.fn(),
}));

vi.mock('server-only', () => ({}));
vi.mock('@tuturuuu/meet-core/runtime', () => ({ MEETING_APP: 'meet' }));
vi.mock('@tuturuuu/meet-core/parley/repository', () => ({
  isParleySession: vi.fn(),
}));
vi.mock('@tuturuuu/meet-core/scenario/session', () => ({
  getScenarioSessionMode: vi.fn(async () => null),
}));
vi.mock('@tuturuuu/meet-core/parley-access', () => ({
  hasParleyAccess: vi.fn(),
}));
vi.mock('@tuturuuu/satellite/auth', () => ({
  getSatelliteAppSessionUser: mocks.account,
}));
vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: mocks.admin,
}));
vi.mock('@tuturuuu/utils/workspace-helper', () => ({
  verifyWorkspaceMembershipType: vi.fn(),
}));
vi.mock('@tuturuuu/utils/meet-event-rooms-server', () => ({
  readMeetEventRoomForCall: mocks.eventRoom,
}));
vi.mock('@tuturuuu/meet-core/features/call/lib/guest-access', () => ({
  getMeetGuestCallAccess: mocks.guestAccess,
}));
vi.mock('@tuturuuu/meet-core/features/call/server/class-role', () => ({
  resolveMeetClassRole: async () => ({
    coHost: false,
    participantKind: 'guest',
  }),
}));
vi.mock('@tuturuuu/meet-core/features/call/lib/meeting-duration', () => ({
  getParticipantStreamTier: async () => 'free',
}));
vi.mock('@tuturuuu/satellite/constants', () => ({
  LOCALE_COOKIE_NAME: 'NEXT_LOCALE',
}));
vi.mock('next/headers', () => ({
  cookies: async () => ({ get: () => ({ value: 'fixture-guest-session' }) }),
}));
vi.mock('next-intl/server', () => ({
  getTranslations: async () => (key: string) => key,
}));

import { POST } from './route';

const meetingId = '8ea50000-0000-4000-8000-000000000003';
const workspace = '8ea50000-0000-4000-8000-000000000004';
const attendee = '8ea50000-0000-4000-8000-000000000001';
const host = '8ea50000-0000-4000-8000-000000000002';
const guestId = '8ea50000-0000-4000-8000-000000000005';
const replacement = '8ea50000-0000-4000-8000-000000000006';
const now = Date.parse('2026-11-30T00:00:00Z');
const secret = 'fixture-event-session-signing-secret';
const meeting = {
  id: meetingId,
  ws_id: workspace,
  creator_id: host,
  name: 'Contract event',
};
const eventRoom: EventRoomRow = {
  id: '8ea50000-0000-4000-8000-000000000007',
  ws_id: workspace,
  meeting_id: meetingId,
  slug: 'contract-event',
  short_slug: 'contract-event',
  title: meeting.name,
  host_ids: [host],
  co_host_ids: [],
  access_mode: 'signed_in',
  allowlist_user_ids: [],
  waiting_room: true,
  capacity: 50,
  enabled: true,
  recording: false,
  transcription: false,
  mira: false,
  pinned_qr: false,
  default_activities: [],
  archived_at: null,
  deleted_at: null,
  created_at: '2026-11-30',
  updated_at: '2026-11-30',
  created_by: host,
  updated_by: host,
};

function request() {
  return POST(
    new Request(`https://meet.test/api/meet-call/${meetingId}/token`, {
      method: 'POST',
      headers: {
        origin: 'https://meet.test',
        'content-type': 'application/json',
      },
      body: '{}',
    }),
    { params: Promise.resolve({ meetingId }) }
  );
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.spyOn(Date, 'now').mockReturnValue(now);
  vi.stubEnv('MEET_EVENT_ROOMS_ENABLED', 'true');
  vi.stubEnv('MEET_REALTIME_TOKEN_SECRET', secret);
  vi.stubEnv('MEET_REALTIME_URL', 'wss://realtime.test/realtime');
  vi.stubEnv('NEXT_PUBLIC_MEET_REALTIME_URL', '');
  mocks.account.mockResolvedValue({
    id: attendee,
    email: 'attendee@example.test',
  });
  mocks.eventRoom.mockResolvedValue(eventRoom);
  mocks.admin.mockResolvedValue({
    from: (table: string) => ({
      select: () => ({
        eq: () => ({
          maybeSingle: async () => ({
            data: table === 'workspace_meetings' ? meeting : null,
            error: null,
          }),
        }),
      }),
    }),
  });
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

it('expires the signed event join token at ten minutes', async () => {
  const response = await request();
  expect(response.status).toBe(200);
  const { token } = await response.json();
  expect(verifyMeetRealtimeToken(token, secret, now + 599_999)).toMatchObject({
    exp: now / 1000 + 600,
    meetingId,
    wsId: workspace,
    eventRoom: { waitingRoom: true },
  });
  expect(verifyMeetRealtimeToken(token, secret, now + 600_000)).toBeNull();
});

it('refuses a token for a retired direct link after the event rotates to a new call', async () => {
  mocks.eventRoom.mockResolvedValue({ ...eventRoom, meeting_id: replacement });
  const response = await request();
  expect(response.status).toBe(410);
  expect(await response.json()).toEqual({
    code: 'room_disabled',
    error: 'Event room unavailable',
  });
  expect(mocks.eventRoom).toHaveBeenCalledExactlyOnceWith(meetingId);
  expect(mocks.guestAccess).not.toHaveBeenCalled();
});

it('signs a verified link guest for the event lobby without host authority', async () => {
  mocks.account.mockResolvedValue(null);
  mocks.guestAccess.mockResolvedValue({
    guest: true,
    turnstileVerified: true,
    user: { id: guestId },
    meeting,
    isHost: false,
    displayName: 'Guest',
    admission: 'lobby',
    eventRoom: { ...eventRoom, access_mode: 'link' },
  });
  const response = await request();
  expect(response.status).toBe(200);
  const { token } = await response.json();
  expect(verifyMeetRealtimeToken(token, secret, now)).toMatchObject({
    guest: true,
    guestTurnstileVerified: true,
    userId: guestId,
    meetingId,
    role: 'speaker',
    admission: 'lobby',
    eventRoom: { allowAnonymousGuests: true },
  });
});

it('signs no member claim for an event participant, even without a waiting room', async () => {
  mocks.eventRoom.mockResolvedValue({ ...eventRoom, waiting_room: false });
  const response = await request();
  expect(response.status).toBe(200);
  const { token } = await response.json();
  const claims = verifyMeetRealtimeToken(token, secret, now);
  expect(claims).toMatchObject({
    admission: 'open',
    eventRoom: { waitingRoom: false },
  });
  expect(claims).not.toHaveProperty('workspaceMember');
  expect(claims?.scopes).not.toContain('meet:workspace-member');
});
