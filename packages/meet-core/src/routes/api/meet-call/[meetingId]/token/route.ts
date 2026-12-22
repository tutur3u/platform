import { MEETING_APP } from '@tuturuuu/meet-core/runtime';
import { meetRealtimeServiceHeaders } from '../../../../../features/call/lib/realtime-service-headers';
import { isQaTestAccount } from '@tuturuuu/utils/qa-test-account';
import {
  getMeetCallAccess,
  MeetCallAccessError,
} from '@tuturuuu/meet-core/features/call/lib/call-access';
import { getMeetCallSession } from '@tuturuuu/meet-core/features/call/lib/call-session';
import { resolveMeetClassRole } from '@tuturuuu/meet-core/features/call/server/class-role';
import { getMeetGuestCallAccess } from '@tuturuuu/meet-core/features/call/lib/guest-access';
import { readMeetGuestCookie } from '@tuturuuu/meet-core/features/call/lib/guest-cookie';
import {
  getHostMeetingDurationSeconds,
  getParticipantStreamTier,
} from '@tuturuuu/meet-core/features/call/lib/meeting-duration';
import {
  isMeetSameRoomAudioEnabled,
  isVerifiedMeetStaffUser,
} from '@tuturuuu/meet-core/features/call/server/same-room-audio';
import { z } from 'zod';

const PARLEY_ROOM_DURATION_SECONDS = 7200;

export async function POST(
  request: Request,
  { params }: { params: Promise<{ meetingId: string }> }
) {
  const headers = { 'Cache-Control': 'private, no-store' };
  if (request.headers.get('origin') !== new URL(request.url).origin)
    return Response.json(
      { code: 'MEET_ORIGIN_REJECTED', error: 'Invalid origin' },
      { status: 403, headers }
    );
  try {
    const { meetingId } = await params;
    const parsed = z
      .object({
        deviceId: z.uuid().optional(),
        joinMode: z.enum(['switch', 'additional']).optional(),
      })
      .safeParse(await request.json().catch(() => ({})));
    if (!parsed.success)
      return Response.json(
        { error: 'Invalid device session' },
        { status: 400, headers }
      );
    const { deviceId: requestedDeviceId, joinMode } = parsed.data;
    const locale =
      (await cookies()).get(LOCALE_COOKIE_NAME)?.value === 'vi' ? 'vi' : 'en';
    const t = await getTranslations({ locale, namespace: 'meet.call' });
    const cookieStore = await cookies();
    const resolved = await getMeetCallAccess(meetingId, t('guest'))
      .then((access) => ({ ...access, guest: false as const }))
      .catch(async (error: unknown) => {
        if (!(error instanceof MeetCallAccessError) || error.status !== 401)
          throw error;
        const access = await getMeetGuestCallAccess(
          meetingId,
          readMeetGuestCookie(cookieStore, meetingId),
          request.headers
        );
        if (!access) throw error;
        return access;
      });
    const { user, meeting, isHost, admission, displayName, avatarUrl, guest } =
      resolved;
    const eventRoom = resolved.eventRoom;
    const scenarioRoom =
      MEETING_APP === 'parley' ||
      ('scenarioRoom' in resolved && resolved.scenarioRoom === true);
    const eventGuest = resolved.guest && Boolean(resolved.eventExpiresAt);
    const deviceId = eventGuest ? undefined : requestedDeviceId;
    const classRole = await resolveMeetClassRole(resolved, { mint: true });
    // Both plan lookups run together; the participant's is bounded.
    const [maxRoomDurationSeconds, streamTier] = await Promise.all([
      eventRoom
        ? undefined
        : scenarioRoom
          ? PARLEY_ROOM_DURATION_SECONDS
          : getHostMeetingDurationSeconds(meeting.creator_id),
      guest ? ('free' as const) : getParticipantStreamTier(user.id),
    ]);
    const canHostEvent =
      !eventRoom && !scenarioRoom && isHost && MEETING_APP === 'meet';
    const verifiedStaff =
      !resolved.guest &&
      (canHostEvent || isMeetSameRoomAudioEnabled()) &&
      'email' in resolved.user &&
      typeof resolved.user.email === 'string'
        ? await isVerifiedMeetStaffUser(user.id, resolved.user.email)
        : false;
    const qaExclusion = resolved.guest
      ? resolved.qaTest
        ? {
            qaTest: true as const,
            ...(resolved.qaTag ? { qaTag: resolved.qaTag } : {}),
            ...(resolved.excludeAnalytics
              ? { excludeAnalytics: true as const }
              : {}),
            ...(resolved.excludeBilling
              ? { excludeBilling: true as const }
              : {}),
          }
        : {}
      : isQaTestAccount(resolved.user)
        ? {
            qaTest: true as const,
            excludeAnalytics: true as const,
            excludeBilling: true as const,
          }
        : {};

    const eventHost = verifiedStaff && canHostEvent;
    const session = await getMeetCallSession({
      guest,
      ...qaExclusion,
      ...(eventHost ? { eventHost: true as const } : {}),
      ...(verifiedStaff ? { sameRoomAudioStaff: true as const } : {}),
      ...(!resolved.guest && 'trustedJoin' in resolved && resolved.trustedJoin
        ? { trustedJoin: true as const }
        : {}),
      ...(resolved.guest ? { guestEventProof: resolved.eventProof } : {}),
      // A guest verified by Turnstile or the human check carries it into the
      // realtime token, so the host's lobby shows no Unverified badge.
      ...(guest && 'turnstileVerified' in resolved && resolved.turnstileVerified
        ? { guestTurnstileVerified: true as const }
        : {}),
      eventRoom,
      scenarioRoom,
      fullMember: !resolved.guest && resolved.canReadWorkspace,
      coHost: classRole.coHost,
      participantKind: classRole.participantKind,
      maxRoomDurationSeconds,
      deviceId,
      displayName,
      avatarUrl,
      isHost,
      admission,
      meetingId: meeting.id,
      streamTier,
      userId: user.id,
      wsId: meeting.ws_id,
    });
    if (deviceId && joinMode !== 'additional') {
      const endpoint = new URL(session.realtimeUrl);
      endpoint.protocol = endpoint.protocol === 'wss:' ? 'https:' : 'http:';
      endpoint.pathname = '/room-device';
      endpoint.search = '';
      const result = await fetch(endpoint, {
        method: 'POST',
        headers: meetRealtimeServiceHeaders(session.token),
        body: JSON.stringify({ mode: joinMode }),
        signal: AbortSignal.timeout(5000),
      }).catch((error: unknown) => {
        console.warn('Meet device connection check unavailable', {
          kind: error instanceof Error ? error.name : 'unknown',
        });
        return null;
      });
      if (!result?.ok) {
        console.warn('Meet device connection check failed', {
          status: result?.status,
        });
        return Response.json(
          {
            error: 'Meeting connection unavailable',
            code: 'MEET_REALTIME_UNAVAILABLE',
          },
          { status: 503, headers: { ...headers, 'Retry-After': '2' } }
        );
      }
      const policy = (await result.json()) as { otherDeviceCount: number };
      if (!joinMode && policy.otherDeviceCount)
        return Response.json(
          {
            requiresDeviceChoice: true,
            otherDeviceCount: policy.otherDeviceCount,
          },
          { headers }
        );
    }
    return Response.json(
      { ...session, requiresDeviceChoice: false },
      { headers }
    );
  } catch (error) {
    return Response.json(
      {
        ...(error instanceof MeetCallAccessError && error.code
          ? { code: error.code }
          : {}),
        error:
          error instanceof MeetCallAccessError
            ? error.message
            : 'Call token refresh failed',
      },
      {
        status: error instanceof MeetCallAccessError ? error.status : 500,
        headers,
      }
    );
  }
}

import { LOCALE_COOKIE_NAME } from '@tuturuuu/satellite/constants';
import { cookies } from 'next/headers';
import { getTranslations } from 'next-intl/server';
