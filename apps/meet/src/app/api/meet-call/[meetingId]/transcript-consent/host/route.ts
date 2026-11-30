import { MeetCallAccessError } from '@tuturuuu/meet-core/features/call/lib/call-access';
import {
  callRoomService,
  roomRoute,
} from '@tuturuuu/meet-core/features/call/server/room-service';
import { connection } from 'next/server';
import { z } from 'zod';

type Context = { params: Promise<{ meetingId: string }> };
const nudge = z
  .object({ action: z.literal('nudge'), participantId: z.uuid() })
  .strict();

export async function GET(request: Request, { params }: Context) {
  await connection();
  const { meetingId } = await params;
  return roomRoute(request, meetingId, (access) =>
    callRoomService(access, { action: 'transcript.host.pending' })
  );
}

export async function POST(request: Request, { params }: Context) {
  const { meetingId } = await params;
  return roomRoute(request, meetingId, async (access) => {
    if (request.headers.get('origin') !== new URL(request.url).origin)
      throw new MeetCallAccessError(403, 'Invalid origin');
    const input = nudge.safeParse(await request.json().catch(() => null));
    if (!input.success) throw new MeetCallAccessError(400, 'Invalid nudge');
    return callRoomService(access, {
      action: 'transcript.host.nudge',
      participantId: input.data.participantId,
    });
  });
}
