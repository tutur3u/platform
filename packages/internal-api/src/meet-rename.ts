import { encodePathSegment, getInternalApiClient } from './client';

/**
 * Persists only a meeting's title. In Meet, a host who is a workspace member
 * also gets the meeting's workspace and the name it had.
 */
export function updateMeetCallTitle(meetingId: string, name: string) {
  return getInternalApiClient().json<{
    name: string;
    wsId?: string;
    previousName?: string;
  }>(`/api/meet-call/${encodePathSegment(meetingId)}/title`, {
    method: 'PATCH',
    body: JSON.stringify({ name }),
  });
}

/**
 * Saves a meeting's name (and, when given, its time) through the workspace
 * meeting route; without a time the stored time is kept. The route retitles
 * the meeting's Calendar events that still carry `previousName`.
 */
export function saveWorkspaceMeetingName(
  workspaceId: string,
  meetingId: string,
  name: string,
  options: { previousName?: string; time?: string } = {}
) {
  return getInternalApiClient().json<unknown>(
    `/api/v1/workspaces/${encodePathSegment(workspaceId)}/meetings/${encodePathSegment(meetingId)}`,
    {
      body: JSON.stringify({ name, ...options }),
      cache: 'no-store',
      headers: { 'Content-Type': 'application/json' },
      method: 'PUT',
    }
  );
}

/**
 * Renames a meeting from Meet. The Meet title route announces the name to the
 * live room; for the host, the stored name is then saved through the
 * workspace meeting route so the meeting's Calendar event follows. That step
 * is best effort, since the rename itself is already stored.
 */
export async function renameMeetCall(meetingId: string, name: string) {
  const result = await updateMeetCallTitle(meetingId, name);
  if (result.wsId)
    await saveWorkspaceMeetingName(result.wsId, meetingId, result.name, {
      previousName: result.previousName,
    }).catch(() => undefined);
  return { name: result.name };
}
