import { meetRealtimeServiceHeaders } from '@tuturuuu/meet-core/realtime-service-headers';
import {
  eventRoomAccess,
  eventRoomEnabled,
  eventRoomRefusal,
  eventRoomTokenPolicy,
} from '@tuturuuu/utils/meet-event-room-contract';
import { readMeetEventRoomForCall } from '@tuturuuu/utils/meet-event-rooms-server';
import { hasParleyAccess } from '@tuturuuu/meet-core/parley-access';
import { isParleySession } from '@tuturuuu/meet-core/parley/repository';
import {
  getMeetRoomCapacityLimits,
  MeetClassroomPolicyError,
} from '@tuturuuu/utils/meet-classroom-policy';
import {
  type MeetRealtimeRole,
  type MeetRealtimeRoomMode,
  MEET_STAFF_ROOM_DURATION_SECONDS,
} from '@tuturuuu/realtime/meet';
import {
  getHostMeetingDurationSeconds,
  getHostMeetingTier,
  meetingDurationSeconds,
} from '@tuturuuu/utils/meet-duration';
import { checkMeetQaEntitlement } from '@tuturuuu/utils/meet-qa-entitlement';
import {
  normalizeWorkspaceId,
  verifyWorkspaceMembershipType,
} from '@tuturuuu/utils/workspace-helper';
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { resolveSessionAuthContext } from '@/lib/api-auth';
import {
  getMeetRealtimeUrl,
  meetAccountDeviceIdentity,
  meetDeviceIdentity,
  signMeetJoinToken,
  supportsSevenDayMeetRooms,
} from '@/lib/meet/realtime-token';

async function getWebMeetDuration(creatorId: string) {
  try {
    const duration = await getHostMeetingDurationSeconds(creatorId);
    if (
      duration === MEET_STAFF_ROOM_DURATION_SECONDS &&
      !(await supportsSevenDayMeetRooms())
    ) {
      return meetingDurationSeconds(await getHostMeetingTier(creatorId));
    }
    return duration;
  } catch {
    console.warn('Meet room duration entitlement unavailable');
    return 7200;
  }
}

const requestSchema = z.object({
  mode: z.enum(['call', 'webinar', 'stream']).default('call'),
  role: z.enum(['host', 'speaker', 'viewer']).optional(),
  deviceId: z.uuid().optional(),
  joinMode: z.enum(['switch', 'additional']).optional(),
});

type Params = {
  params: Promise<{
    meetingId: string;
    wsId: string;
  }>;
};

function getDisplayName(user: { email?: string | null }) {
  return user.email?.split('@')[0]?.trim() || 'Tuturuuu member';
}

function resolveRequestedRole({
  isCreator,
  requestedRole,
  requestedMode,
}: {
  isCreator: boolean;
  requestedRole?: MeetRealtimeRole;
  requestedMode: MeetRealtimeRoomMode;
}) {
  if (!isCreator) {
    return requestedMode === 'call' ? 'speaker' : 'viewer';
  }

  return requestedRole ?? 'host';
}

function resolveRequestedMode({
  isCreator,
  requestedMode,
}: {
  isCreator: boolean;
  requestedMode: MeetRealtimeRoomMode;
}) {
  if (!isCreator && requestedMode !== 'call') {
    return 'webinar';
  }

  return requestedMode;
}

async function parseRequestBody(request: Request) {
  try {
    return await request.json();
  } catch {
    return null;
  }
}

export async function POST(request: Request, { params }: Params) {
  const { meetingId, wsId: rawWsId } = await params;

  try {
    const auth = await resolveSessionAuthContext(request, {
      allowAppSessionAuth: { targetApp: 'meet' },
    });
    if (!auth.ok) {
      return auth.response;
    }

    const parsed = requestSchema.safeParse(await parseRequestBody(request));
    if (!parsed.success) {
      return NextResponse.json(
        { error: 'Invalid request body' },
        { status: 400 }
      );
    }
    const body = parsed.data;
    const wsId = await normalizeWorkspaceId(rawWsId, auth.supabase);
    if (z.uuid().safeParse(meetingId).success) {
      const room = await readMeetEventRoomForCall(meetingId);
      if (room) {
        if (room.ws_id !== wsId.toLowerCase())
          return NextResponse.json({ error: 'not_found' }, { status: 404 });
        const refusal = eventRoomRefusal(
          room,
          meetingId,
          eventRoomEnabled(process.env.MEET_EVENT_ROOMS_ENABLED)
        );
        if (refusal)
          return NextResponse.json(
            { error: refusal },
            { status: refusal === 'feature_disabled' ? 503 : 410 }
          );
        const access = eventRoomAccess(room, auth.user.id);
        if (access === 'access_denied' || access === 'sign_in_required')
          return NextResponse.json({ error: 'access_denied' }, { status: 403 });
        let isDedicatedScenario: boolean;
        try {
          isDedicatedScenario = await isParleySession(meetingId);
        } catch {
          console.warn('Meet event room Parley classification unavailable');
          return NextResponse.json(
            { error: 'Scenario access unavailable' },
            { status: 503 }
          );
        }
        if (isDedicatedScenario) {
          console.error(
            'Event room conflicts with dedicated scenario session',
            {
              meetingId,
              wsId: room.ws_id,
            }
          );
          return NextResponse.json(
            {
              code: 'MEET_EVENT_ROOM_SCENARIO_CONFLICT',
              error: 'Scenario sessions are unavailable in event rooms',
            },
            { status: 409 }
          );
        }
        const userId = body.deviceId
          ? await meetDeviceIdentity(auth.user.id, body.deviceId)
          : await meetAccountDeviceIdentity(
              auth.user.id,
              room.ws_id,
              meetingId
            );
        const signed = signMeetJoinToken({
          accountId: auth.user.id,
          admission:
            access === 'participant' && room.waiting_room ? 'lobby' : 'open',
          coHost: access === 'cohost',
          displayName: getDisplayName(auth.user),
          eventRoom: eventRoomTokenPolicy(room),
          maxParticipants: room.capacity,
          meetingApp: 'meet',
          meetingId,
          mode: 'call',
          role: access === 'host' ? 'host' : 'speaker',
          participantKind: access === 'participant' ? 'guest' : 'member',
          userId,
          wsId: room.ws_id,
        });
        return await finishToken(signed, body);
      }
    }
    const membership = await verifyWorkspaceMembershipType({
      supabase: auth.supabase,
      userId: auth.user.id,
      wsId,
    });

    if (membership.error === 'membership_lookup_failed') {
      return NextResponse.json(
        { error: 'Failed to verify workspace membership' },
        { status: 500 }
      );
    }

    if (!membership.ok) {
      return NextResponse.json(
        { error: 'Workspace access denied' },
        { status: 403 }
      );
    }

    const { data: meeting, error } = await auth.supabase
      .from('workspace_meetings')
      .select('creator_id,id,ws_id')
      .eq('id', meetingId)
      .eq('ws_id', wsId)
      .maybeSingle();

    if (error) {
      console.error('Failed to load Meet meeting for realtime token', {
        error: error.message,
        meetingId,
        wsId,
      });
      return NextResponse.json(
        { error: 'Failed to load meeting' },
        { status: 500 }
      );
    }

    if (!meeting) {
      return NextResponse.json({ error: 'Meeting not found' }, { status: 404 });
    }

    const isCreator = meeting.creator_id === auth.user.id;
    const role = resolveRequestedRole({
      isCreator,
      requestedRole: body.role,
      requestedMode: body.mode,
    });
    const mode = resolveRequestedMode({
      isCreator,
      requestedMode: body.mode,
    });

    // The connection id never equals the account id: the call socket shows it
    // to everyone in the room, including guests outside the workspace.
    const deviceUserId = body.deviceId
      ? await meetDeviceIdentity(auth.user.id, body.deviceId)
      : await meetAccountDeviceIdentity(auth.user.id, wsId, meetingId);
    let classification: boolean;
    try {
      classification = await isParleySession(meetingId);
    } catch {
      console.warn('Meet room Parley classification unavailable');
      return NextResponse.json(
        { error: 'Scenario access unavailable' },
        { status: 503 }
      );
    }
    if (classification) {
      let allowed: boolean;
      try {
        allowed = await hasParleyAccess(auth.user.id);
      } catch {
        console.warn('Parley access lookup unavailable');
        return NextResponse.json(
          { error: 'Scenario access unavailable' },
          { status: 503 }
        );
      }
      if (!allowed)
        return NextResponse.json(
          {
            code: 'MEET_PARLEY_ACCESS_REQUIRED',
            error: 'Parley access required',
          },
          { status: 403 }
        );
    } else {
      const entitlement = await checkMeetQaEntitlement(meetingId);
      if (entitlement !== 'allowed') {
        return NextResponse.json(
          {
            error:
              entitlement === 'denied'
                ? 'Meeting access has expired'
                : 'Meeting entitlement unavailable',
          },
          { status: entitlement === 'denied' ? 403 : 503 }
        );
      }
    }
    const parley = classification;
    const capacity = await getMeetRoomCapacityLimits({
      meetingId,
      wsId,
      mode,
      parley,
    });
    const maxRoomDurationSeconds = parley
      ? 7200
      : await getWebMeetDuration(meeting.creator_id);
    const signed = signMeetJoinToken({
      accountId: auth.user.id,
      ...capacity,
      maxRoomDurationSeconds,
      displayName: getDisplayName(auth.user),
      meetingApp: parley ? 'parley' : 'meet',
      meetingId,
      mode,
      role,
      userId: deviceUserId,
      wsId,
    });

    return await finishToken(signed, body);
  } catch (error) {
    if (error instanceof MeetClassroomPolicyError)
      return NextResponse.json(
        { ...(error.code ? { code: error.code } : {}), error: error.message },
        { status: error.status }
      );
    console.error('Failed to create Meet realtime token', {
      error: error instanceof Error ? error.message : String(error),
      meetingId,
      rawWsId,
    });
    return NextResponse.json(
      { error: 'Meet realtime token creation failed' },
      { status: 500 }
    );
  }
}

async function finishToken(
  signed: ReturnType<typeof signMeetJoinToken>,
  body: z.infer<typeof requestSchema>
) {
  if (body.deviceId && body.joinMode !== 'additional') {
    const endpoint = new URL(getMeetRealtimeUrl());
    endpoint.protocol = endpoint.protocol === 'wss:' ? 'https:' : 'http:';
    endpoint.pathname = '/room-device';
    endpoint.search = '';
    const response = await fetch(endpoint, {
      method: 'POST',
      headers: meetRealtimeServiceHeaders(signed.token),
      body: JSON.stringify({ mode: body.joinMode }),
      signal: AbortSignal.timeout(5000),
    }).catch((error: unknown) => {
      console.warn('Meet device connection check unavailable', {
        kind: error instanceof Error ? error.name : 'unknown',
      });
      return null;
    });
    if (!response?.ok) {
      return NextResponse.json(
        { error: 'Meeting connection unavailable' },
        { status: 503, headers: { 'Retry-After': '2' } }
      );
    }
    const policy = (await response.json()) as { otherDeviceCount: number };
    if (!body.joinMode && policy.otherDeviceCount) {
      return NextResponse.json({
        requiresDeviceChoice: true,
        otherDeviceCount: policy.otherDeviceCount,
      });
    }
  }

  return NextResponse.json({
    requiresDeviceChoice: false,
    expiresAt: signed.expiresAt.toISOString(),
    limits: signed.payload.limits,
    mode: signed.payload.mode,
    realtimeUrl: getMeetRealtimeUrl(),
    role: signed.payload.role,
    roomId: signed.payload.roomId,
    token: signed.token,
  });
}
