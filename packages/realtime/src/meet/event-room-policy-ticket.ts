import { z } from 'zod';
import { signRealtimePayload, verifyRealtimePayload } from '../core/token';

export const MEET_EVENT_ROOM_POLICY_PATH =
  '/api/v1/realtime/meet/event-room-policy';
export const MEET_EVENT_ROOM_POLICY_AUDIENCE =
  'tuturuuu.meet.event-room-policy';
const kind = 'event-room-policy';
const ticket = z.object({
  aud: z.literal(MEET_EVENT_ROOM_POLICY_AUDIENCE),
  kind: z.literal(kind),
  exp: z.number().int(),
  meetingId: z.uuid(),
});

export function signEventRoomPolicyTicket(
  meetingId: string,
  secret: string,
  now: number
) {
  return signRealtimePayload(
    {
      aud: MEET_EVENT_ROOM_POLICY_AUDIENCE,
      kind,
      meetingId,
      exp: Math.floor(now / 1000) + 30,
    },
    secret
  );
}

export function verifyEventRoomPolicyTicket(
  value: string,
  secret: string,
  now: number
) {
  const parsed = ticket.safeParse(verifyRealtimePayload(value, secret));
  if (
    !parsed.success ||
    parsed.data.exp * 1000 <= now ||
    parsed.data.exp * 1000 > now + 30_000
  )
    return null;
  return parsed.data;
}
