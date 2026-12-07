import { encodePathSegment, getInternalApiClient } from './client';

/** Public role entry exposed to room participants (never private role briefs). */
export type MeetParleyScenarioRole = {
  name: string;
  controller: 'human' | 'ai' | 'observer';
};

/** A published Parley scenario's public fields: no role briefs or instructions. */
export type MeetParleyScenario = {
  id: string;
  title: string;
  category: string | null;
  briefing: string;
  roles: MeetParleyScenarioRole[];
};

/** Server-verified immutable public card for a dedicated or locked scenario session. */
export type MeetScenarioPublicCard = {
  revision: number;
  title: string;
  category: string | null;
  briefing: string;
  roles: MeetParleyScenarioRole[];
};

export type MeetScenarioNoteKind = 'observation' | 'decision' | 'debrief';

export type MeetScenarioNote = {
  id: string;
  kind: MeetScenarioNoteKind;
  content: string;
  created_at: string;
};

export type MeetScenarioNotesPage = {
  notes: MeetScenarioNote[];
  total: number;
  decisions: number;
  hasMore: boolean;
};

/** Scenarios a room's seated host or co-host may present; requires Parley access. */
export function listMeetParleyScenarios(meetingId: string) {
  return getInternalApiClient().json<{ scenarios: MeetParleyScenario[] }>(
    `/api/meet-call/${encodePathSegment(meetingId)}/parley-scenarios`,
    { cache: 'no-store' }
  );
}

/** Loads the immutable public scenario card for a dedicated or snapshot-locked session. */
export function getMeetScenarioCard(meetingId: string) {
  return getInternalApiClient().json<MeetScenarioPublicCard>(
    `/api/meet-call/${encodePathSegment(meetingId)}/scenario`,
    { cache: 'no-store' }
  );
}

/** Write-once host lock storing an `'activity'` scenario snapshot for an ordinary room. */
export function lockMeetScenarioSnapshot(
  meetingId: string,
  scenarioId: string
) {
  return getInternalApiClient().json<{ card: MeetScenarioPublicCard }>(
    `/api/meet-call/${encodePathSegment(meetingId)}/parley-scenarios/snapshot`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ scenarioId }),
    }
  );
}

/** Facilitator-only paginated research notes for a scenario session. */
export function listMeetScenarioNotes(
  meetingId: string,
  options?: { page?: number; kind?: MeetScenarioNoteKind }
) {
  const params = new URLSearchParams();
  if (options?.page !== undefined) params.set('page', String(options.page));
  if (options?.kind) params.set('kind', options.kind);
  const query = params.toString();
  return getInternalApiClient().json<MeetScenarioNotesPage>(
    `/api/meet-call/${encodePathSegment(meetingId)}/scenario/notes${query ? `?${query}` : ''}`,
    { cache: 'no-store' }
  );
}

/** Facilitator-only note creation stored in private.parley_observations. */
export function createMeetScenarioNote(
  meetingId: string,
  input: { kind: MeetScenarioNoteKind; content: string }
) {
  return getInternalApiClient().json<{ note: MeetScenarioNote }>(
    `/api/meet-call/${encodePathSegment(meetingId)}/scenario/notes`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(input),
    }
  );
}
