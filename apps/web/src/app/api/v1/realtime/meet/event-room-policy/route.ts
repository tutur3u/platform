import { verifyEventRoomPolicyTicket } from '@tuturuuu/realtime/meet/event-room-policy-ticket';
import {
  eventRoomEnabled,
  eventRoomRefusal,
} from '@tuturuuu/utils/meet-event-room-contract';
import { readMeetEventRoomForCall } from '@tuturuuu/utils/meet-event-rooms-server';

export async function POST(request: Request) {
  const secret = process.env.MEET_REALTIME_TOKEN_SECRET;
  const bearer = request.headers
    .get('authorization')
    ?.match(/^Bearer (\S+)$/)?.[1];
  const ticket =
    secret?.trim() && bearer
      ? verifyEventRoomPolicyTicket(bearer, secret, Date.now())
      : null;
  const headers = { 'Cache-Control': 'private, no-store' };
  if (!ticket) return new Response(null, { status: 401, headers });
  if (!eventRoomEnabled(process.env.MEET_EVENT_ROOMS_ENABLED))
    return new Response(null, { status: 410, headers });

  try {
    const room = await readMeetEventRoomForCall(ticket.meetingId);
    const active = room && !eventRoomRefusal(room, ticket.meetingId, true);
    return new Response(null, { status: active ? 204 : 410, headers });
  } catch {
    console.error('Meet event room policy lookup failed');
    return new Response(null, { status: 503, headers });
  }
}
