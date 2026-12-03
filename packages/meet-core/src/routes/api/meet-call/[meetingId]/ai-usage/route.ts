import { MeetCallAccessError } from '../../../../../features/call/lib/call-access';
import { resolveMeetClassRole } from '../../../../../features/call/server/class-role';
import { roomRoute } from '../../../../../features/call/server/room-service';
import {
  canAuthorizeRoomAiSettings,
  requireMeetWorkspaceOwner,
} from '../../../../../features/live-assistant/server/meet-ai-credit-source';
import { readMeetingAiUsage } from '../../../../../features/meeting-ai-usage/server/read-meeting-ai-usage';

type Params = { params: Promise<{ meetingId: string }> };

/**
 * The meeting payer's remaining AI credits and this meeting's usage, for the
 * room's hosts and admins and the people who manage its AI settings. It
 * grants no access to the paying workspace itself.
 */
export async function GET(request: Request, { params }: Params) {
  const { meetingId } = await params;
  return roomRoute(request, meetingId, async (access) => {
    const allowed =
      access.admission !== 'lobby' &&
      (access.isHost ||
        (await canAuthorizeRoomAiSettings(access.meeting, access.user.id)) ||
        (await resolveMeetClassRole(access)).coHost);
    if (!allowed)
      throw new MeetCallAccessError(
        403,
        'Only room admins can view meeting AI usage'
      );
    await requireMeetWorkspaceOwner(access.meeting, access.user.id);
    return readMeetingAiUsage(access.meeting, access.user.id);
  });
}
