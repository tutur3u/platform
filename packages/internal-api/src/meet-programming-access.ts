import { encodePathSegment, getInternalApiClient } from './client';

/** Room-wide and per-person Co-programming switches a room admin sets. */
export type MeetProgrammingAccessChange = {
  key?: string;
  edit?: boolean;
  run?: boolean;
  everyoneEdit?: boolean;
  everyoneRun?: boolean;
  everyoneCursors?: boolean;
  takeBack?: true;
  revokeSync?: string;
  request?: { key: string; approve: boolean };
};

const accessPath = (id: string, query: string) =>
  `/api/meet-call/${encodePathSegment(id)}/programming?${query}`;

export function setMeetProgrammingAccess(
  id: string,
  change: MeetProgrammingAccessChange
) {
  return getInternalApiClient().json<{ access: unknown }>(
    accessPath(id, 'access'),
    {
      method: 'POST',
      body: JSON.stringify(change),
      headers: { 'Content-Type': 'application/json' },
    }
  );
}

/** Raises or lowers the caller's hand to edit the shared code. */
export function requestMeetProgrammingEdit(id: string, raise: boolean) {
  return getInternalApiClient().json<{ access: unknown }>(
    accessPath(id, 'request'),
    {
      method: 'POST',
      body: JSON.stringify({ raise }),
      headers: { 'Content-Type': 'application/json' },
    }
  );
}
