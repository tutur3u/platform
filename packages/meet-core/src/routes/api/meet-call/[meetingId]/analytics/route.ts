import { MeetCallAccessError } from '../../../../../features/call/lib/call-access';
import { roomRoute } from '../../../../../features/call/server/room-service';
import { canAuthorizeRoomAiSettings } from '../../../../../features/live-assistant/server/meet-ai-credit-source';
import { readMeetingAnalytics } from '../../../../../features/meeting-analytics/server/read-meeting-analytics';

type Params = { params: Promise<{ meetingId: string }> };

/**
 * Aggregate analytics for the room's hosts and admins and the people who
 * manage its AI settings. It grants no access to the hosting workspace.
 */
export async function GET(request: Request, { params }: Params) {
  const { meetingId } = await params;
  return roomRoute(request, meetingId, async (access) => {
    const allowed =
      access.isHost ||
      (await canAuthorizeRoomAiSettings(access.meeting, access.user.id));
    if (!allowed)
      throw new MeetCallAccessError(
        403,
        'Only room admins can view meeting analytics'
      );
    return readMeetingAnalytics(access.meeting);
  });
}
