import { MeetCallAccessError } from '@tuturuuu/meet-core/features/call/lib/call-access';
import { listMeetingWorkspaceItems } from '@tuturuuu/meet-core/features/call/server/activity-instances';
import { roomRoute } from '@tuturuuu/meet-core/features/call/server/room-service';
import { workspaceItemCreateSchema } from '@tuturuuu/meet-core/features/call/server/workspace-item/create';
import { workspaceItemPickerQuerySchema } from '@tuturuuu/meet-core/features/call/server/workspace-item/picker';
import { createMeetingWorkspaceItem } from '@tuturuuu/meet-core/features/call/server/workspace-item/service';
import { connection } from 'next/server';

/** Items the caller may share into the meeting from its workspace. */
export async function GET(
  request: Request,
  { params }: { params: Promise<{ meetingId: string }> }
) {
  await connection();
  const { meetingId } = await params;
  const search = new URL(request.url).searchParams;
  return roomRoute(request, meetingId, (access) => {
    const parsed = workspaceItemPickerQuerySchema.safeParse(
      Object.fromEntries(search.entries())
    );
    if (!parsed.success)
      throw new MeetCallAccessError(400, 'Invalid workspace item query');
    return listMeetingWorkspaceItems(access, parsed.data);
  });
}

/** Creates a new Doc, Sheet or Slide deck in the meeting's workspace and shares it. */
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
    const parsed = workspaceItemCreateSchema.safeParse(body);
    if (!parsed.success) {
      throw new MeetCallAccessError(400, 'Invalid workspace item payload');
    }
    return createMeetingWorkspaceItem(access, parsed.data);
  });
}
