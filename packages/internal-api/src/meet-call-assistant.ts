import { encodePathSegment, getInternalApiClient } from './client';
import type { MeetAiFeedback } from './meet-ai-settings';

/** Asks room Mira to answer the caller's own @mira chat question. */
export function askMeetAssistant(
  meetingId: string,
  messageId: string,
  timezone?: string,
  workspaceId?: string,
  attendee?: true,
  /** The requester's explicit "Search the web" choice for this question. */
  search?: true
) {
  return getInternalApiClient().json<
    { ok: boolean; reviewId?: string } & MeetAiFeedback
  >(`/api/meet-call/${encodePathSegment(meetingId)}/assistant`, {
    method: 'POST',
    body: JSON.stringify({
      messageId,
      timezone,
      workspaceId,
      attendee,
      search,
    }),
  });
}
