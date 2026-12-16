import { MeetCallAccessError } from '@tuturuuu/meet-core/features/call/lib/call-access';
import { getHostMeetingDurationSeconds } from '@tuturuuu/meet-core/features/call/lib/meeting-duration';
import { roomRoute } from '@tuturuuu/meet-core/features/call/server/room-service';
import {
  MeetingRoomPolicyError,
  readMeetingRoomPolicy,
} from '@tuturuuu/meet-core/features/meeting-ai/server/room-access';
import { ScenarioSharingRefusedError } from '@tuturuuu/meet-core/scenario/sharing-policy';
import { meetHostSettingsPatchSchema } from '@tuturuuu/realtime/meet';
import { connection } from 'next/server';

type Context = { params: Promise<{ meetingId: string }> };

const SETTING_KEYS = Object.keys(meetHostSettingsPatchSchema.shape);

/**
 * The host's settings for one meeting, read and changed without joining it.
 * The room service decides every change: host role, plan limits, event-room
 * policy and note sharing.
 */
export async function GET(request: Request, { params }: Context) {
  await connection();
  return handle(request, (await params).meetingId);
}
export async function PATCH(request: Request, { params }: Context) {
  return handle(request, (await params).meetingId);
}

function handle(request: Request, meetingId: string) {
  return roomRoute(request, meetingId, async (access) => {
    // Scenario sessions own the settings of their dedicated rooms.
    if (access.scenarioRoom)
      throw new MeetCallAccessError(404, 'Meeting settings are unavailable');
    if (!access.isHost)
      throw new MeetCallAccessError(
        403,
        'Only the host can change meeting settings'
      );
    const patch =
      request.method === 'PATCH' ? await readPatch(request) : undefined;
    const policy = await readMeetingRoomPolicy(
      {
        meetingId,
        wsId: access.meeting.ws_id,
        userId: access.user.id,
        isHost: true,
        eventRoom: access.eventRoom ?? null,
        scenarioSessionMode: access.scenarioSessionMode,
        withDefaults: true,
        // Opening the lobby can admit the first person, which starts the
        // meeting's clock.
        ...(patch?.skipLobby && !access.eventRoom
          ? {
              maxRoomDurationSeconds: await getHostMeetingDurationSeconds(
                access.meeting.creator_id
              ),
            }
          : {}),
      },
      patch
    ).catch((error) => {
      throw refusal(error);
    });
    if (!policy.settings || !policy.limits)
      throw new MeetCallAccessError(503, 'Meeting settings are unavailable');
    return {
      ended: policy.ended,
      ...(access.eventRoom ? { eventRoom: true } : {}),
      limits: policy.limits,
      settings: Object.fromEntries(
        Object.entries(policy.settings).filter(([key]) =>
          SETTING_KEYS.includes(key)
        )
      ),
    };
  });
}

async function readPatch(request: Request) {
  const patch = meetHostSettingsPatchSchema.safeParse(
    await request.json().catch(() => null)
  );
  if (!patch.success || !Object.keys(patch.data).length)
    throw new MeetCallAccessError(
      400,
      'Invalid meeting setting',
      'MEET_SETTING_INVALID'
    );
  return patch.data;
}

function refusal(error: unknown) {
  if (error instanceof ScenarioSharingRefusedError)
    return new MeetCallAccessError(error.status, error.message, error.code);
  if (error instanceof MeetCallAccessError) return error;
  const status =
    error instanceof MeetingRoomPolicyError ? error.status : undefined;
  if (status === 400)
    return new MeetCallAccessError(
      400,
      'Invalid meeting setting',
      'MEET_SETTING_INVALID'
    );
  if (status === 403)
    return new MeetCallAccessError(
      403,
      'This setting is unavailable for this meeting',
      'MEET_SETTING_REFUSED'
    );
  return new MeetCallAccessError(503, 'Meeting settings are unavailable');
}
