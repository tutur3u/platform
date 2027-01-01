import type {
  HabitTracker,
  HabitTrackerDetailResponse,
  HabitTrackerEntry,
  HabitTrackerEntryInput,
  HabitTrackerInput,
  HabitTrackerListResponse,
  HabitTrackerScope,
  HabitTrackerStreakAction,
  HabitTrackerStreakActionInput,
} from '@tuturuuu/types/primitives/HabitTracker';
import type { InternalApiClientOptions } from './client';
import {
  encodePathSegment,
  getInternalApiClient,
  withTaskApiBaseUrl,
} from './client';

/** What a list or one habit may also hold, and which day counts as today. */
export type HabitTrackerQuery = {
  scope?: HabitTrackerScope;
  userId?: string;
  archived?: 'include';
  /** Ask for it only on a page of Habits. Elsewhere, no private name shows. */
  private?: 'include';
  /** The person's own day, such as 2026-12-31. Without it: the day in UTC. */
  today?: string;
};

function getTaskApiClient(options?: InternalApiClientOptions) {
  return getInternalApiClient(withTaskApiBaseUrl(options));
}

export async function listWorkspaceHabitTrackers(
  wsId: string,
  query?: HabitTrackerQuery,
  options?: InternalApiClientOptions
) {
  const client = getTaskApiClient(options);
  return client.json<HabitTrackerListResponse>(
    `/api/v1/workspaces/${encodePathSegment(wsId)}/habit-trackers`,
    {
      query,
      cache: 'no-store',
    }
  );
}

export async function createWorkspaceHabitTracker(
  wsId: string,
  input: HabitTrackerInput,
  options?: InternalApiClientOptions
) {
  const client = getTaskApiClient(options);
  const payload = await client.json<{ tracker: HabitTracker }>(
    `/api/v1/workspaces/${encodePathSegment(wsId)}/habit-trackers`,
    {
      method: 'POST',
      cache: 'no-store',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(input),
    }
  );

  return payload.tracker;
}

/**
 * Creates a tracker and reports whether it is new. With `creation_key`, a
 * repeat returns the existing active tracker with `created: false`.
 */
export async function createWorkspaceHabitTrackerWithStatus(
  wsId: string,
  input: HabitTrackerInput,
  options?: InternalApiClientOptions
) {
  const client = getTaskApiClient(options);
  const payload = await client.json<{
    tracker: HabitTracker;
    created?: boolean;
  }>(`/api/v1/workspaces/${encodePathSegment(wsId)}/habit-trackers`, {
    method: 'POST',
    cache: 'no-store',
    headers: {
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(input),
  });

  // Servers without idempotent creation always create.
  return { tracker: payload.tracker, created: payload.created !== false };
}

export async function getWorkspaceHabitTracker(
  wsId: string,
  trackerId: string,
  query?: HabitTrackerQuery,
  options?: InternalApiClientOptions
) {
  const client = getTaskApiClient(options);
  return client.json<HabitTrackerDetailResponse>(
    `/api/v1/workspaces/${encodePathSegment(wsId)}/habit-trackers/${encodePathSegment(trackerId)}`,
    {
      query,
      cache: 'no-store',
    }
  );
}

export async function updateWorkspaceHabitTracker(
  wsId: string,
  trackerId: string,
  input: Partial<HabitTrackerInput>,
  options?: InternalApiClientOptions
) {
  const client = getTaskApiClient(options);
  const payload = await client.json<{ tracker: HabitTracker }>(
    `/api/v1/workspaces/${encodePathSegment(wsId)}/habit-trackers/${encodePathSegment(trackerId)}`,
    {
      method: 'PATCH',
      cache: 'no-store',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(input),
    }
  );

  return payload.tracker;
}

export async function deleteWorkspaceHabitTracker(
  wsId: string,
  trackerId: string,
  options?: InternalApiClientOptions
) {
  const client = getTaskApiClient(options);
  return client.json<{ success: boolean }>(
    `/api/v1/workspaces/${encodePathSegment(wsId)}/habit-trackers/${encodePathSegment(trackerId)}`,
    {
      method: 'DELETE',
      cache: 'no-store',
    }
  );
}

export async function listWorkspaceHabitTrackerEntries(
  wsId: string,
  trackerId: string,
  options?: InternalApiClientOptions
) {
  const client = getTaskApiClient(options);
  const payload = await client.json<{
    entries: Array<
      HabitTrackerEntry & {
        member?: HabitTrackerDetailResponse['entries'][number]['member'];
      }
    >;
  }>(
    `/api/v1/workspaces/${encodePathSegment(wsId)}/habit-trackers/${encodePathSegment(trackerId)}/entries`,
    {
      cache: 'no-store',
    }
  );

  return payload.entries ?? [];
}

export async function createWorkspaceHabitTrackerEntry(
  wsId: string,
  trackerId: string,
  input: HabitTrackerEntryInput,
  options?: InternalApiClientOptions
) {
  const client = getTaskApiClient(options);
  const payload = await client.json<{ entry: HabitTrackerEntry }>(
    `/api/v1/workspaces/${encodePathSegment(wsId)}/habit-trackers/${encodePathSegment(trackerId)}/entries`,
    {
      method: 'POST',
      cache: 'no-store',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(input),
    }
  );

  return payload.entry;
}

/**
 * Creates an entry and reports whether `idempotency_key` replayed a stored one.
 */
export async function createWorkspaceHabitTrackerEntryWithStatus(
  wsId: string,
  trackerId: string,
  input: HabitTrackerEntryInput,
  options?: InternalApiClientOptions
) {
  const client = getTaskApiClient(options);
  const payload = await client.json<{
    entry: HabitTrackerEntry;
    replayed?: boolean;
  }>(
    `/api/v1/workspaces/${encodePathSegment(wsId)}/habit-trackers/${encodePathSegment(trackerId)}/entries`,
    {
      method: 'POST',
      cache: 'no-store',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(input),
    }
  );

  return { entry: payload.entry, replayed: payload.replayed === true };
}

export function settleWorkspaceHabitTrackerEntry(
  wsId: string,
  trackerId: string,
  idempotencyKey: string,
  options?: InternalApiClientOptions
) {
  return getTaskApiClient(options).json<{
    entry: HabitTrackerEntry | null;
    outcome: 'saved' | 'removed' | 'never_saved';
    is_own_version: boolean;
    revision: number | null;
  }>(
    `/api/v1/workspaces/${encodePathSegment(wsId)}/habit-trackers/${encodePathSegment(trackerId)}/entries/settle`,
    {
      method: 'POST',
      cache: 'no-store',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ idempotency_key: idempotencyKey }),
    }
  );
}

export function createWorkspaceHabitTrackerEntryIfAbsent(
  wsId: string,
  trackerId: string,
  input: HabitTrackerEntryInput & { idempotency_key: string },
  options?: InternalApiClientOptions
) {
  return getTaskApiClient(options).json<{
    entry: HabitTrackerEntry;
    replayed: boolean;
  }>(
    `/api/v1/workspaces/${encodePathSegment(wsId)}/habit-trackers/${encodePathSegment(trackerId)}/entries/if-absent`,
    {
      method: 'POST',
      cache: 'no-store',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(input),
    }
  );
}

export type HabitTrackerEntryVersion = {
  expected_updated_at?: string;
  expected_revision?: number;
};

export async function updateWorkspaceHabitTrackerEntry(
  wsId: string,
  trackerId: string,
  entryId: string,
  input: Partial<HabitTrackerEntryInput> & HabitTrackerEntryVersion,
  options?: InternalApiClientOptions
) {
  const client = getTaskApiClient(options);
  const payload = await client.json<{ entry: HabitTrackerEntry }>(
    `/api/v1/workspaces/${encodePathSegment(wsId)}/habit-trackers/${encodePathSegment(trackerId)}/entries/${encodePathSegment(entryId)}`,
    {
      method: 'PATCH',
      cache: 'no-store',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(input),
    }
  );

  return payload.entry;
}

export async function deleteWorkspaceHabitTrackerEntry(
  wsId: string,
  trackerId: string,
  entryId: string,
  options?: InternalApiClientOptions,
  version?: HabitTrackerEntryVersion
) {
  const client = getTaskApiClient(options);
  return client.json<{ success: boolean }>(
    `/api/v1/workspaces/${encodePathSegment(wsId)}/habit-trackers/${encodePathSegment(trackerId)}/entries/${encodePathSegment(entryId)}`,
    {
      method: 'DELETE',
      cache: 'no-store',
      query: version,
    }
  );
}

export async function createWorkspaceHabitTrackerStreakAction(
  wsId: string,
  trackerId: string,
  input: HabitTrackerStreakActionInput,
  options?: InternalApiClientOptions
) {
  const client = getTaskApiClient(options);
  const payload = await client.json<{ action: HabitTrackerStreakAction }>(
    `/api/v1/workspaces/${encodePathSegment(wsId)}/habit-trackers/${encodePathSegment(trackerId)}/streak-actions`,
    {
      method: 'POST',
      cache: 'no-store',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(input),
    }
  );

  return payload.action;
}
