// @vitest-environment node
import { beforeEach, expect, it, vi } from 'vitest';

const WS_ID = '0f1a64f7-780f-4d30-9d72-5530f204e95c';
const MEETING_ID = '5e5217de-9bb3-4e20-8d99-526ad3e7e34f';
const HOST_ID = '9b5c036d-d38d-4c12-b8e8-2e0b2b4a2691';
const MEMBER_ID = '4b320da6-6c8a-43fe-b1bf-09fbe77303f9';

const verifyMembership = vi.fn();
const roomPolicy = vi.fn();
const rpc = vi.fn();
const adminClient = vi.fn();
const eventRoom = vi.fn();
const meetingQuery = {
  select: vi.fn(),
  eq: vi.fn(),
  maybeSingle: vi.fn(),
};
meetingQuery.select.mockReturnValue(meetingQuery);
meetingQuery.eq.mockReturnValue(meetingQuery);

vi.mock('server-only', () => ({}));
vi.mock('next/server', () => ({
  NextResponse: { json: Response.json },
  connection: async () => undefined,
}));
vi.mock('@/lib/api-auth', () => ({
  resolveSessionAuthContext: async () => ({
    ok: true,
    supabase: { from: () => meetingQuery, rpc },
    user: { id: MEMBER_ID },
  }),
}));
vi.mock('@tuturuuu/utils/workspace-helper', () => ({
  normalizeWorkspaceId: async () => WS_ID,
  verifyWorkspaceMembershipType: verifyMembership,
}));
vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: () => adminClient(),
}));
vi.mock('@tuturuuu/utils/meet-event-rooms-server', () => ({
  readMeetEventRoomForCall: (id: string) => eventRoom(id),
}));
// Room policy (host sharing, scenario sessions, workspace-admin fallback) is
// owned by readMeetingRoomPolicy; this route only consumes its answer.
vi.mock('@tuturuuu/meet-core/features/meeting-ai/server/room-access', () => ({
  readMeetingRoomPolicy: (...args: unknown[]) => roomPolicy(...args),
}));

beforeEach(() => {
  eventRoom.mockReset().mockResolvedValue(null);
  rpc.mockReset().mockResolvedValue({ data: false, error: null });
  adminClient.mockReset().mockImplementation(() => {
    throw new Error('Private notes must not be read');
  });
  verifyMembership.mockResolvedValue({ ok: true });
  process.env.MEET_REALTIME_TOKEN_SECRET = 'test-meet-review-secret';
  meetingQuery.maybeSingle.mockResolvedValue({
    data: { creator_id: HOST_ID, id: MEETING_ID },
    error: null,
  });
  roomPolicy.mockReset();
});

it('keeps event calls out of the workspace review endpoint', async () => {
  eventRoom.mockResolvedValue({ meeting_id: MEETING_ID, ws_id: WS_ID });

  const response = await readReview();

  expect(response.status).toBe(404);
  expect(eventRoom).toHaveBeenCalledWith(MEETING_ID);
  expect(roomPolicy).not.toHaveBeenCalled();
});

it.each([
  { error: 'membership_missing', status: 403 },
  { error: 'membership_type_mismatch', status: 403 },
  { error: 'membership_lookup_failed', status: 500 },
])('returns $status for $error', async ({ error, status }) => {
  verifyMembership.mockResolvedValue({ ok: false, error });

  const response = await readReview();

  expect(response.status).toBe(status);
  expect(roomPolicy).not.toHaveBeenCalled();
});

async function readReview() {
  const { GET } = await import('./route');
  return GET(
    new Request(
      `http://localhost/api/v1/workspaces/${WS_ID}/meetings/${MEETING_ID}/review`
    ),
    { params: Promise.resolve({ meetingId: MEETING_ID, wsId: WS_ID }) }
  );
}

it.each([
  { ended: true, canReadNotes: false },
  { ended: false, canReadNotes: true },
])(
  'does not read notes when the room policy is $ended/$canReadNotes',
  async (room) => {
    roomPolicy.mockResolvedValue(room);

    const response = await readReview();

    expect(response.status).toBe(200);
    expect(response.headers.get('Cache-Control')).toBe('private, no-store');
    expect(await response.json()).toEqual({ ...room, canManage: false });
    expect(roomPolicy).toHaveBeenCalledExactlyOnceWith({
      meetingId: MEETING_ID,
      wsId: WS_ID,
      userId: MEMBER_ID,
      isHost: false,
      eventRoom: null,
    });
  }
);

const EMPTY_NOTES = Promise.resolve({ data: [], error: null });
function notesClient() {
  const query = {
    select: () => query,
    eq: () => query,
    order: () => query,
    range: () => EMPTY_NOTES,
  };
  return { from: () => query };
}

it('lets a workspace admin the room policy allows read ended notes', async () => {
  adminClient.mockImplementation(notesClient);
  roomPolicy.mockResolvedValue({ ended: true, canReadNotes: true });

  const response = await readReview();

  expect(rpc).not.toHaveBeenCalled();
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({
    ended: true,
    canReadNotes: true,
    canManage: false,
    costs: null,
  });
});

it('lets a participant read ended notes without admin rights', async () => {
  adminClient.mockImplementation(notesClient);
  roomPolicy.mockResolvedValue({ ended: true, canReadNotes: true });

  const response = await readReview();

  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({ canReadNotes: true });
});

it('denies notes whenever the room policy denies them, scenario sessions included', async () => {
  roomPolicy.mockResolvedValue({ ended: true, canReadNotes: false });

  const response = await readReview();

  expect(await response.json()).toEqual({
    ended: true,
    canReadNotes: false,
    canManage: false,
  });
  expect(adminClient).not.toHaveBeenCalled();
});

it('fails closed when the room policy is unavailable', async () => {
  const error = vi.spyOn(console, 'error').mockImplementation(() => {});
  roomPolicy.mockRejectedValue(new Error('meet_room_policy_unavailable'));

  const response = await readReview();

  expect(response.status).toBe(503);
  expect(adminClient).not.toHaveBeenCalled();
  error.mockRestore();
});

it('lets the meeting host read ended notes', async () => {
  meetingQuery.maybeSingle.mockResolvedValue({
    data: { creator_id: MEMBER_ID, id: MEETING_ID },
    error: null,
  });
  adminClient.mockImplementation(notesClient);
  roomPolicy.mockResolvedValue({ ended: true, canReadNotes: false });

  const response = await readReview();

  expect(roomPolicy).toHaveBeenCalledWith(
    expect.objectContaining({ isHost: true })
  );
  expect(await response.json()).toMatchObject({
    canReadNotes: true,
    canManage: true,
  });
});
