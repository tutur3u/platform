import { MeetCallAccessError } from '@tuturuuu/meet-core/features/call/lib/call-access';
import {
  callRoomService,
  roomRoute,
} from '@tuturuuu/meet-core/features/call/server/room-service';
import {
  isMeetSameRoomAudioEnabled,
  isVerifiedMeetStaffUser,
} from '@tuturuuu/meet-core/features/call/server/same-room-audio';
import { connection } from 'next/server';

export async function GET(
  request: Request,
  { params }: { params: Promise<{ meetingId: string }> }
) {
  await connection();
  const sameRoomTelemetry =
    new URL(request.url).searchParams.get('scope') === 'same-room-telemetry';
  if (sameRoomTelemetry && !isMeetSameRoomAudioEnabled())
    return new Response(null, {
      status: 404,
      headers: { 'Cache-Control': 'private, no-store' },
    });
  const { meetingId } = await params;
  return roomRoute(request, meetingId, async (access) => {
    if (sameRoomTelemetry) {
      const email =
        'email' in access.user && typeof access.user.email === 'string'
          ? access.user.email
          : undefined;
      const verifiedStaff = access.isHost
        ? false
        : await isVerifiedMeetStaffUser(access.user.id, email);
      if (!access.isHost && !verifiedStaff) {
        throw new MeetCallAccessError(
          403,
          'Only room admins or verified staff can view same-room audio telemetry'
        );
      }
      return callRoomService(
        access,
        { action: 'sameRoomAudio.telemetry.read' },
        {
          ...(verifiedStaff ? { sameRoomAudioStaff: true } : {}),
          retryRead: true,
        }
      );
    }
    if (!access.isHost)
      throw new MeetCallAccessError(403, 'Only room admins can view costs');
    return callRoomService(access, { action: 'costs' });
  });
}
