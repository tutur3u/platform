import { encodePathSegment, getInternalApiClient } from './client';

/**
 * Meet activity results. The payload is role-shaped by the server; callers
 * parse it with the meet-core results schema before use.
 */
export function getMeetActivityResults(meetingId: string) {
  return getInternalApiClient().json<unknown>(
    `/api/meet-call/${encodePathSegment(meetingId)}/activity-results`
  );
}

export type MeetActivityResultActionInput =
  | { action: 'release'; attemptRef: string; released: boolean }
  | {
      action: 'grade';
      resultId: string;
      revision: number;
      score: number | null;
      feedback?: string | null;
    };

/** Applies a manager action and returns the refreshed results payload. */
export function postMeetActivityResultAction(
  meetingId: string,
  input: MeetActivityResultActionInput
) {
  return getInternalApiClient().json<unknown>(
    `/api/meet-call/${encodePathSegment(meetingId)}/activity-results`,
    { method: 'POST', body: JSON.stringify(input) }
  );
}
