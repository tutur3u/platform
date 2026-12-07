import { MeetCallAccessError } from '@tuturuuu/meet-core/features/call/lib/call-access';
import {
  callRoomService,
  roomRoute,
} from '@tuturuuu/meet-core/features/call/server/room-service';
import { hasParleyAccess } from '@tuturuuu/meet-core/parley-access';
import { MEETING_APP } from '@tuturuuu/meet-core/runtime';
import {
  createActivityScenarioSnapshot,
  ScenarioNotFoundError,
  ScenarioSessionUnavailableError,
  ScenarioSnapshotConflictError,
  scenarioPublicCard,
} from '@tuturuuu/meet-core/scenario/session';
import { MEET_LIVE_PARLEY_ENABLED } from '@tuturuuu/realtime/meet';
import { z } from 'zod';

const snapshotBodySchema = z.strictObject({
  scenarioId: z.uuid(),
});

/**
 * Write-once lock storing an `'activity'` scenario snapshot for an ordinary
 * Meet room. Restricted to the seated meeting host with live Parley access,
 * never available in event rooms, and never downgrades an existing session.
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
    try {
      const { session } = await createActivityScenarioSnapshot({
        meetingId: access.meeting.id,
        scenarioId: parsed.data.scenarioId,
        userId: access.user.id,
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
