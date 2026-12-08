import { MeetCallAccessError } from '@tuturuuu/meet-core/features/call/lib/call-access';
import { listMeetingWorkspaceItems } from '@tuturuuu/meet-core/features/call/server/activity-instances';
import { roomRoute } from '@tuturuuu/meet-core/features/call/server/room-service';
import { workspaceItemPickerQuerySchema } from '@tuturuuu/meet-core/features/call/server/workspace-item/picker';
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
