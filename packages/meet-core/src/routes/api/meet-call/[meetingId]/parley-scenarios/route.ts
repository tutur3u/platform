import { MeetCallAccessError } from '@tuturuuu/meet-core/features/call/lib/call-access';
import { resolveMeetClassRole } from '@tuturuuu/meet-core/features/call/server/class-role';
import {
  callRoomService,
  roomRoute,
} from '@tuturuuu/meet-core/features/call/server/room-service';
import { listScenarios } from '@tuturuuu/meet-core/parley/repository';
import { hasParleyAccess } from '@tuturuuu/meet-core/parley-access';
import { MEETING_APP } from '@tuturuuu/meet-core/runtime';
import { MEET_LIVE_PARLEY_ENABLED } from '@tuturuuu/realtime/meet';
import { connection } from 'next/server';

/** How many published scenarios one picker load returns. */
export const MEET_PARLEY_SCENARIO_LIMIT = 100;

/**
 * Published scenarios a room's seated host or co-host may present with the
 * Parley activity. Requires seated DO authority and live Parley access, and
 * returns only public fields: role briefs, AI instructions and rubrics never
 * leave the server.
 */
export async function GET(
  request: Request,
  { params }: { params: Promise<{ meetingId: string }> }
) {
  await connection();
  if (!MEET_LIVE_PARLEY_ENABLED || MEETING_APP !== 'meet')
    return new Response(null, { status: 404 });
  const { meetingId } = await params;
  return roomRoute(request, meetingId, async (access) => {
    if (access.eventRoom)
      throw new MeetCallAccessError(
        403,
        'Scenarios are unavailable in event rooms'
      );
    const coHost =
      !access.isHost && (await resolveMeetClassRole(access)).coHost;
    if (!access.isHost && !coHost)
      throw new MeetCallAccessError(
        403,
        'Only hosts and co-hosts can present scenarios'
      );
    await callRoomService(
      access,
      { action: 'activities.authorize', requireSeated: true },
      coHost ? { coHost: true } : undefined
    );
    const allowed = await hasParleyAccess(access.user.id).catch(() => {
      throw new MeetCallAccessError(503, 'Scenario access unavailable');
    });
    if (!allowed)
      throw new MeetCallAccessError(
        403,
        'Scenario access required',
        'MEET_PARLEY_ACCESS_REQUIRED'
      );
    const scenarios = await listScenarios();
    return {
      scenarios: scenarios
        .slice(0, MEET_PARLEY_SCENARIO_LIMIT)
        .map(({ id, title, category, briefing, roles }) => ({
          id,
          title,
          category,
          briefing,
          roles: roles.map(({ name, controller }) => ({ name, controller })),
        })),
    };
  });
}
