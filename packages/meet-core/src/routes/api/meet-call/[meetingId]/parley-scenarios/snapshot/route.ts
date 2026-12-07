import { MeetCallAccessError } from '@tuturuuu/meet-core/features/call/lib/call-access';
import {
  callRoomService,
  roomRoute,
} from '@tuturuuu/meet-core/features/call/server/room-service';
import { readMeetingRoomPolicy } from '@tuturuuu/meet-core/features/meeting-ai/server/room-access';
import { hasParleyAccess } from '@tuturuuu/meet-core/parley-access';
import { MEETING_APP } from '@tuturuuu/meet-core/runtime';
import {
  createActivityScenarioSnapshot,
  ScenarioNotFoundError,
  ScenarioSessionUnavailableError,
  ScenarioSnapshotConflictError,
  scenarioPublicCard,
} from '@tuturuuu/meet-core/scenario/session';
import { SCENARIO_SHARING_OFF } from '@tuturuuu/meet-core/scenario/sharing-policy';
import { MEET_LIVE_PARLEY_ENABLED } from '@tuturuuu/realtime/meet';
import { z } from 'zod';

const snapshotBodySchema = z.strictObject({
  scenarioId: z.uuid(),
});

/**
 * Write-once lock storing an `'activity'` scenario snapshot for an ordinary
 * Meet room. Restricted to the seated meeting host with live Parley access,
 * never available in event rooms, and never downgrades an existing session.
 *
 * Lock epoch: before the session row is inserted, the room stores notes
 * sharing and the public preview as off, and the lock refuses with 503 unless
 * the room accepted that write. Turning them on is refused while the session
 * exists, so if it ever ends they stay off until the host turns them on again.
 * The committed row also makes the room policy read them as off. A second
 * write after the commit covers a concurrent enable between the epoch and the
 * commit; its failure does not undo the lock.
 */
export async function POST(
  request: Request,
  { params }: { params: Promise<{ meetingId: string }> }
) {
  if (!MEET_LIVE_PARLEY_ENABLED || MEETING_APP !== 'meet')
    return new Response(null, { status: 404 });
  const { meetingId } = await params;
  return roomRoute(request, meetingId, async (access) => {
    if (access.eventRoom)
      throw new MeetCallAccessError(
        403,
        'Scenario snapshots are unavailable in event rooms'
      );
    if (!access.isHost)
      throw new MeetCallAccessError(
        403,
        'Only the meeting host can lock a scenario snapshot'
      );
    const parsed = snapshotBodySchema.safeParse(
      await request.json().catch(() => null)
    );
    if (!parsed.success)
      throw new MeetCallAccessError(400, 'Invalid scenario snapshot request');
    await callRoomService(access, {
      action: 'activities.authorize',
      requireSeated: true,
    });
    const allowed = await hasParleyAccess(access.user.id).catch(() => {
      throw new MeetCallAccessError(503, 'Scenario access unavailable');
    });
    if (!allowed)
      throw new MeetCallAccessError(
        403,
        'Scenario access required',
        'MEET_PARLEY_ACCESS_REQUIRED'
      );
    const room = {
      meetingId: access.meeting.id,
      wsId: access.meeting.ws_id,
      userId: access.user.id,
      isHost: true,
      eventRoom: null,
    };
    await readMeetingRoomPolicy(
      { ...room, scenarioSessionMode: null },
      SCENARIO_SHARING_OFF
    ).catch(() => {
      throw new MeetCallAccessError(
        503,
        'Scenario snapshot unavailable',
        'MEET_SCENARIO_UNAVAILABLE'
      );
    });
    try {
      const { session } = await createActivityScenarioSnapshot({
        meetingId: access.meeting.id,
        scenarioId: parsed.data.scenarioId,
        userId: access.user.id,
      });
      await readMeetingRoomPolicy(
        { ...room, scenarioSessionMode: 'activity' },
        SCENARIO_SHARING_OFF
      ).catch((error) => {
        console.warn(
          'Scenario lock could not clear stored room sharing',
          error
        );
      });
      return Response.json(
        { card: scenarioPublicCard(session) },
        { status: 201 }
      );
    } catch (error) {
      if (error instanceof ScenarioSnapshotConflictError)
        throw new MeetCallAccessError(409, error.message, error.code);
      if (error instanceof ScenarioNotFoundError)
        throw new MeetCallAccessError(404, error.message);
      if (error instanceof ScenarioSessionUnavailableError)
        throw new MeetCallAccessError(503, error.message, error.code);
      throw new MeetCallAccessError(
        503,
        'Scenario snapshot unavailable',
        'MEET_SCENARIO_UNAVAILABLE'
      );
    }
  });
}
