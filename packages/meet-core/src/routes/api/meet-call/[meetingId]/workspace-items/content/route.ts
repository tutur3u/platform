import { MeetCallAccessError } from '@tuturuuu/meet-core/features/call/lib/call-access';
import { roomRoute } from '@tuturuuu/meet-core/features/call/server/room-service';
import { workspaceItemSaveSchema } from '@tuturuuu/meet-core/features/call/server/workspace-item/content';
import {
  getMeetingWorkspaceItemContent,
  putMeetingWorkspaceItemContent,
} from '@tuturuuu/meet-core/features/call/server/workspace-item/service';
import { connection } from 'next/server';
import { z } from 'zod';

const instanceIdParam = z.uuid();

/** Loads an embedded Doc, Sheet or Slide deck for an authorized meeting viewer. */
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
    getMeetingWorkspaceItemContent(access, rawInstanceId)
  );
}

/** Saves edits to an embedded Doc, Sheet or Slide deck with optimistic concurrency. */
export async function PUT(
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
    const parsed = workspaceItemSaveSchema.safeParse(body);
    if (!parsed.success) {
      throw new MeetCallAccessError(400, 'Invalid workspace item save payload');
    }
    const result = await putMeetingWorkspaceItemContent(access, parsed.data);
    if (result.status === 'conflict') {
      return Response.json(result, {
        status: 409,
        headers: { 'Cache-Control': 'private, no-store' },
      });
    }
    return result;
  });
}
