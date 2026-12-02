import { meetActivityResultActionSchema } from '@tuturuuu/meet-core/features/call/lib/activity-results';
import { MeetCallAccessError } from '@tuturuuu/meet-core/features/call/lib/call-access';
import {
  applyMeetActivityResultAction,
  listMeetActivityResults,
} from '@tuturuuu/meet-core/features/call/server/activity-results';
import {
  roomRoute,
  type SignedInMeetCallAccess,
} from '@tuturuuu/meet-core/features/call/server/room-service';
import { allowMeetActorAction } from '@tuturuuu/realtime/meet';
import { connection } from 'next/server';

function limit(access: SignedInMeetCallAccess) {
  if (
    !allowMeetActorAction(
      'activity-results',
      access.user.id,
      `${access.meeting.ws_id}:${access.meeting.id}`
    )
  )
    throw new MeetCallAccessError(429, 'Too many requests');
}

/** The caller's view of the meeting's activity results; the RPC picks the role. */
export async function GET(
  request: Request,
  { params }: { params: Promise<{ meetingId: string }> }
) {
  await connection();
  const { meetingId } = await params;
  return roomRoute(request, meetingId, async (access) => {
    limit(access);
    return listMeetActivityResults(access.user.id, access.meeting.id);
  });
}

/** Release or withdraw an attempt, or mark one answer. Managers only. */
export async function POST(
  request: Request,
  { params }: { params: Promise<{ meetingId: string }> }
) {
  await connection();
  const { meetingId } = await params;
  return roomRoute(request, meetingId, async (access) => {
    limit(access);
    let body: unknown;
    try {
      body = await request.json();
    } catch {
      throw new MeetCallAccessError(400, 'Invalid JSON body');
    }
    const parsed = meetActivityResultActionSchema.safeParse(body);
    if (!parsed.success)
      throw new MeetCallAccessError(400, 'Invalid activity result request');
    await applyMeetActivityResultAction(
      access.user.id,
      access.meeting.id,
      parsed.data
    );
    return listMeetActivityResults(access.user.id, access.meeting.id);
  });
}
