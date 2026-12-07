import 'server-only';
import { MEET_LIVE_PARLEY_ENABLED } from '@tuturuuu/realtime/meet';
import { hasParleyAccess } from '../../../parley-access';
import {
  getScenarioSession,
  scenarioPublicCard,
  type ScenarioPublicCard,
} from '../../../scenario/session';
import { MeetCallAccessError } from '../lib/call-access';
import { resolveMeetClassRole } from './class-role';
import { callRoomService, type SignedInMeetCallAccess } from './room-service';

/**
 * Loads the immutable public scenario card for a meeting's scenario session.
 * Requires a currently seated host or co-host (`activities.authorize` with
 * `requireSeated: true`) and live `hasParleyAccess`. Never returns private
 * instructions, role briefs, rubric, or reference material.
 */
export async function readScenarioCard(
  access: SignedInMeetCallAccess
): Promise<ScenarioPublicCard> {
  if (!MEET_LIVE_PARLEY_ENABLED && !access.scenarioRoom)
    throw new MeetCallAccessError(404, 'Scenario card is unavailable');
  const coHost = !access.isHost && (await resolveMeetClassRole(access)).coHost;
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
  const session = await getScenarioSession(access.meeting.id).catch(() => {
    throw new MeetCallAccessError(503, 'Scenario access unavailable');
  });
  if (!session)
    throw new MeetCallAccessError(404, 'Scenario session not found');
  return scenarioPublicCard(session);
}
