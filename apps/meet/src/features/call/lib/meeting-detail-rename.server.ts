import { getMeetCallAccess } from '@tuturuuu/meet-core/features/call/lib/call-access';
import { resolveMeetClassRole } from '@tuturuuu/meet-core/features/call/server/class-role';

export async function canRenameMeetingDetail(meetingId: string, wsId: string) {
  try {
    const access = await getMeetCallAccess(meetingId, '');
    if (access.meeting.ws_id !== wsId) return false;
    const { coHost } = await resolveMeetClassRole(access);
    return access.isHost || coHost;
  } catch {
    return false;
  }
}
