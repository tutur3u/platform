import {
  eventRoomAccess,
  eventRoomEnabled,
  eventRoomRefusal,
  eventRoomRow,
  eventRoomSlug,
} from '@tuturuuu/utils/meet-event-room-contract';
import { readMeetEventRooms } from '@tuturuuu/utils/meet-event-rooms-server';
import { connection, type NextRequest } from 'next/server';
import { resolveSessionAuthContext } from '@/lib/api-auth';

function json(body: unknown, status = 200) {
  return Response.json(body, {
    status,
    headers: { 'Cache-Control': 'private, no-store' },
  });
}

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ slug: string }> }
) {
  await connection();
  if (!eventRoomEnabled(process.env.MEET_EVENT_ROOMS_ENABLED))
    return json({ error: 'feature_disabled' }, 503);
  const slug = eventRoomSlug.safeParse((await params).slug);
  if (!slug.success) return json({ error: 'not_found' }, 404);
  try {
    const room = eventRoomRow
      .nullable()
      .parse(await readMeetEventRooms({ p_slug: slug.data }));
    if (!room || room.deleted_at) return json({ error: 'not_found' }, 404);
    const refusal = eventRoomRefusal(room, room.meeting_id, true);
    if (refusal) return json({ error: refusal }, 410);
    if (room.access_mode !== 'link') {
      const session = await resolveSessionAuthContext(request, {
        allowAppSessionAuth: { targetApp: ['meet', 'platform'] },
      });
      if (!session.ok && session.response.status !== 401)
        return session.response;
      const access = eventRoomAccess(room, session.ok ? session.user.id : null);
      if (access === 'sign_in_required') return json({ error: access }, 401);
      if (access === 'access_denied') return json({ error: access }, 403);
    }
    return json({
      slug: room.slug,
      title: room.title,
      accessMode: room.access_mode,
      meetingId: room.meeting_id,
      callPath: `/r/${room.meeting_id}`,
    });
  } catch {
    console.error('Meet event room join lookup failed');
    return json({ error: 'unavailable' }, 503);
  }
}
