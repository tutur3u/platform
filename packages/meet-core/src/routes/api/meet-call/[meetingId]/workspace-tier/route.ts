import { connection } from 'next/server';
import { MeetCallAccessError } from '../../../../../features/call/lib/call-access';
import { guestPollRoomRoute } from '../../../../../features/call/server/room-service';
import { resolveMeetingWorkspaceTier } from '../../../../../features/meeting-ai/server/meeting-workspace-tier';

export async function GET(
  request: Request,
  { params }: { params: Promise<{ meetingId: string }> }
) {
  await connection();
  const { meetingId } = await params;
  return guestPollRoomRoute(request, meetingId, async ({ meeting }) => {
    const { plan } = await resolveMeetingWorkspaceTier(meeting).catch(() => {
      throw new MeetCallAccessError(503, 'Meeting workspace tier unavailable');
    });
    return plan;
  });
}
