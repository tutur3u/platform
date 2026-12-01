import { encodePathSegment, getInternalApiClient } from './client';
import type { MeetAiFeedback } from './meet-ai-settings';

/**
 * Asks room Mira to answer the caller's own unmentioned chat question. The
 * room decides whether the question qualifies; `skipped` means Mira stayed quiet.
 */
export function askMeetAssistantProactively(
  meetingId: string,
  messageId: string,
  timezone?: string
) {
  return getInternalApiClient().json<
    { ok: boolean; skipped?: boolean } & MeetAiFeedback
  >(`/api/meet-call/${encodePathSegment(meetingId)}/assistant`, {
    method: 'POST',
    body: JSON.stringify({ messageId, timezone, proactive: true }),
  });
}
