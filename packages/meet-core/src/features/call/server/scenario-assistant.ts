import 'server-only';
import { MEETING_APP } from '@tuturuuu/meet-core/runtime';
import { buildParticipantScenarioInstructions } from '../../../scenario/participant-prompt';
import {
  getScenarioSession,
  scenarioPublicCard,
} from '../../../scenario/session';
import { MeetCallAccessError } from '../lib/call-access';
import type { MeetCallRouteAccess } from './room-service';

export const MIRA_ATTENDEE_POLL_GUARDRAIL =
  'When asked about a poll or quiz described in consented room chat, respond in room chat. Never claim to vote, submit an answer, or change results.';

/**
 * True whenever the meeting runs in scenario mode (standalone Parley app,
 * dedicated scenario room, or an ordinary Meet room with a locked activity
 * scenario snapshot).
 */
export function isScenarioAssistantAccess(
  access: Pick<MeetCallRouteAccess, 'meeting'> & {
    scenarioSessionMode?: 'dedicated' | 'activity' | null;
  }
): boolean {
  return (
    MEETING_APP === 'parley' ||
    (access.scenarioSessionMode !== undefined &&
      access.scenarioSessionMode !== null)
  );
}

/**
 * Resolves the participant-safe Mira room-chat prompt strictly from the
 * immutable public scenario card. Fails closed with 503 if the scenario
 * snapshot cannot be loaded, and never exposes private instructions, role
 * briefs, rubric, or reference documents.
 */
export async function resolveRoomScenarioPrompt(
  meetingId: string,
  attendee?: true
): Promise<string> {
  const session = await getScenarioSession(meetingId).catch(() => {
    throw new MeetCallAccessError(503, 'Scenario access unavailable');
  });
  if (!session)
    throw new MeetCallAccessError(503, 'Scenario access unavailable');
  const publicPrompt = buildParticipantScenarioInstructions(
    scenarioPublicCard(session)
  );
  return attendee
    ? `${publicPrompt}\n\n${MIRA_ATTENDEE_POLL_GUARDRAIL}`
    : publicPrompt;
}
