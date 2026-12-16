import { MeetCallAccessError } from '@tuturuuu/meet-core/features/call/lib/call-access';
import { roomRoute } from '@tuturuuu/meet-core/features/call/server/room-service';
import {
  getMeetingWorkspaceItemSharing,
  postMeetingWorkspaceItemSharing,
} from '@tuturuuu/meet-core/features/call/server/workspace-item/service';
import { workspaceItemShareMutationSchema } from '@tuturuuu/meet-core/features/call/server/workspace-item/share';
import { connection } from 'next/server';
import { z } from 'zod';

const instanceIdParam = z.uuid();

/** Reads explicit sharing settings for a meeting's active Doc, Sheet or Slide deck. */
export async function GET(
  request: Request,
  { params }: { params: Promise<{ meetingId: string }> }
) {
  await connection();
  const { meetingId } = await params;
  const rawInstanceId = new URL(request.url).searchParams.get('instanceId');
  if (
    rawInstanceId !== null &&
    !instanceIdParam.safeParse(rawInstanceId).success
  ) {
    return Response.json(
      { error: 'Invalid instanceId' },
      { status: 400, headers: { 'Cache-Control': 'private, no-store' } }
    );
  }
  return roomRoute(request, meetingId, (access) =>
    getMeetingWorkspaceItemSharing(access, rawInstanceId)
  );
}

/** Applies an explicit visibility or member-role change on a Sheet or Slide deck. */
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
    const parsed = workspaceItemShareMutationSchema.safeParse(body);
    if (!parsed.success) {
      throw new MeetCallAccessError(
        400,
        'Invalid workspace item share payload'
      );
    }
    return postMeetingWorkspaceItemSharing(access, parsed.data);
  });
}
