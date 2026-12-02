/** Query flag that keeps a meeting URL on its details page. */
export const MEETING_DETAILS_VIEW = 'details';

/**
 * The details page for a meeting, as linked from inside the app. A bare
 * meeting URL opens the meeting's room lobby instead, because that is the
 * address short links and shared links carry.
 */
export function meetingDetailsPath(wsId: string, meetingId: string) {
  return `/${encodeURIComponent(wsId)}/meetings/${encodeURIComponent(meetingId)}?view=${MEETING_DETAILS_VIEW}`;
}
