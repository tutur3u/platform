import { signEventRoomPolicyTicket } from '@tuturuuu/realtime/meet/event-room-policy-ticket';
import { afterEach, expect, it, vi } from 'vitest';
import { POST } from './route';

const { readRoom } = vi.hoisted(() => ({ readRoom: vi.fn() }));
vi.mock('@tuturuuu/utils/meet-event-rooms-server', () => ({
  readMeetEventRoomForCall: readRoom,
}));

const secret = 'fixture-only';
const meetingId = '8ea00000-0000-4000-8000-000000000004';

afterEach(() => {
  vi.unstubAllEnvs();
  readRoom.mockReset();
});

it.each([
  ['active', { enabled: true, archived_at: null }, 204],
  ['disabled', { enabled: false, archived_at: null }, 410],
  ['archived', { enabled: true, archived_at: '2026-11-30' }, 410],
])('returns the policy status for an %s room', async (_, room, status) => {
  vi.stubEnv('MEET_REALTIME_TOKEN_SECRET', secret);
  vi.stubEnv('MEET_EVENT_ROOMS_ENABLED', 'true');
  readRoom.mockResolvedValue({ ...room, meeting_id: meetingId });
  const ticket = signEventRoomPolicyTicket(meetingId, secret, Date.now());
  const response = await POST(
    new Request('https://fixture.invalid/event-room-policy', {
      method: 'POST',
      headers: { authorization: `Bearer ${ticket}` },
    })
  );
  expect(response.status).toBe(status);
  expect(readRoom).toHaveBeenCalledWith(meetingId);
});
