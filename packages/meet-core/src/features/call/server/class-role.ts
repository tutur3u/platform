import 'server-only';
import type { EventRoomRow } from '@tuturuuu/utils/meet-event-room-contract';
import { MeetCallAccessError } from '@tuturuuu/meet-core/features/call/lib/call-access';
import { callRoomService, type MeetCallRouteAccess } from './room-service';

type ClassAccess = MeetCallRouteAccess & {
  isHost: boolean;
  eventRoom?: EventRoomRow | null;
  canReadWorkspace: boolean;
};

/**
 * The caller's room role. The meeting creator is the host; in an event room
 * the room's `co_host_ids` are co-hosts. Otherwise the only co-hosts are the
 * room admins the creator assigned in the call, which the room itself holds,
 * so this asks the room and fails closed. Being a workspace admin does not
 * make anyone a co-host.
 *
 * `mint` skips the room: a join token never carries an assigned role, which
 * the room grants per frame so that removing it takes effect at once.
 */
export async function resolveMeetClassRole(
  access: ClassAccess,
  options?: { required?: boolean; mint?: boolean }
) {
  if (access.eventRoom) {
    const coHost =
      !access.isHost && access.eventRoom.co_host_ids.includes(access.user.id);
    return {
      coHost,
      participantKind: access.isHost || coHost ? 'member' : 'guest',
    } as const;
  }
  const participantKind =
    access.isHost || access.canReadWorkspace ? 'member' : 'guest';
  if (access.isHost || !access.canReadWorkspace || options?.mint)
    return { coHost: false, participantKind } as const;
  try {
    const status = await callRoomService<{ roomAdmin?: unknown }>(
      access,
      { action: 'room.admin.status' },
      { retryRead: true }
    );
    return { coHost: status?.roomAdmin === true, participantKind } as const;
  } catch (error) {
    if (options?.required)
      throw new MeetCallAccessError(503, 'Attendance is unavailable');
    console.warn('Meet co-host lookup failed', {
      name: error instanceof Error ? error.name : 'unknown',
    });
    return { coHost: false, participantKind } as const;
  }
}

export function canViewMeetAttendance(
  access: { isHost: boolean; canReadWorkspace: boolean },
  isAdmin: boolean
) {
  return access.isHost || (access.canReadWorkspace && isAdmin);
}
