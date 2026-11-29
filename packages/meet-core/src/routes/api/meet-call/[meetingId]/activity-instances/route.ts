import { MeetCallAccessError } from '@tuturuuu/meet-core/features/call/lib/call-access';
import {
  activityInstanceActionSchema,
  listMeetingActivityInstances,
  meetActivityKindSchema,
  runMeetingActivityInstanceAction,
} from '@tuturuuu/meet-core/features/call/server/activity-instances';
import { roomRoute } from '@tuturuuu/meet-core/features/call/server/room-service';
import { connection } from 'next/server';

export async function GET(
  request: Request,
  { params }: { params: Promise<{ meetingId: string }> }
) {
  await connection();
  const { meetingId } = await params;
  const rawKind = new URL(request.url).searchParams.get('kind');
  let kind: ReturnType<typeof meetActivityKindSchema.parse> | undefined;
  if (rawKind !== null) {
    const parsed = meetActivityKindSchema.safeParse(rawKind);
    if (!parsed.success)
      return Response.json(
        { error: 'Invalid activity kind' },
        { status: 400, headers: { 'Cache-Control': 'private, no-store' } }
      );
    kind = parsed.data;
  }
  return roomRoute(request, meetingId, (access) =>
    listMeetingActivityInstances(access, kind)
  );
}

export async function POST(
  request: Request,
  { params }: { params: Promise<{ meetingId: string }> }
) {
  await connection();
  const { meetingId } = await params;
  return roomRoute(request, meetingId, async (access) => {
    let body: unknown;
    try {
      body = await request.json();
    } catch {
      throw new MeetCallAccessError(400, 'Invalid JSON body');
    }
    const parsed = activityInstanceActionSchema.safeParse(body);
    if (!parsed.success)
      throw new MeetCallAccessError(400, 'Invalid activity instance request');
    return runMeetingActivityInstanceAction(access, parsed.data);
  });
}
