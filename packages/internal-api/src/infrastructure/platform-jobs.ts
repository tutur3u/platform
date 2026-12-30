import {
  encodePathSegment,
  getInternalApiClient,
  type InternalApiClientOptions,
} from '../client';

/** The stop reason of a job that used up its failure budget. */
export const PLATFORM_JOB_FAILURE_STOP = 'failure-budget-exhausted';
/** The stop reason of a job that an operator paused in Web. */
export const PLATFORM_JOB_PAUSE = 'relay-paused';
/** Jobs that wait for a release: Web's API refuses to resume them. */
export const PLATFORM_JOBS_ON_HOLD: readonly string[] = [
  'calendar-provider-sync',
];

export interface PlatformJobState {
  consecutiveFailures: number;
  generation: number;
  lastCompletedAt: number | null;
  lastOutcome: 'degraded' | 'failed' | 'ok' | 'stopped' | 'unknown' | null;
  /** The scheduled time of the last run, as an ISO string. */
  lastSlot: string | null;
  leaseUntil: number;
  runs: number;
  stopReason: string | null;
  stopped: boolean;
}

export interface PlatformJob {
  cron: string;
  enabled: boolean;
  id: string;
  overlap: string;
  state: PlatformJobState;
}

export interface PlatformJobResume {
  id: string;
  result: 'resumed';
  state: PlatformJobState;
}

export interface PlatformJobPause {
  id: string;
  result: 'paused';
  state: PlatformJobState;
}

/**
 * Cron Control's jobs, for an operator of the root workspace. Web's own origin
 * only: no other app relays to Cron Control.
 */
export async function listPlatformJobs(options?: InternalApiClientOptions) {
  const client = getInternalApiClient(options);
  const { jobs } = await client.json<{ jobs: PlatformJob[] }>(
    '/api/v1/cron-control/jobs',
    { cache: 'no-store' }
  );
  return jobs;
}

/**
 * Resumes a job that a pause or its failure budget stopped. The server asks for
 * a recent second-factor check and answers `mfa_required` without one. Sent
 * once.
 */
export async function resumePlatformJob(
  id: string,
  options?: InternalApiClientOptions
) {
  const client = getInternalApiClient(options);
  return client.json<PlatformJobResume>(
    `/api/v1/cron-control/jobs/${encodePathSegment(id)}/resume`,
    { cache: 'no-store', method: 'POST' }
  );
}

/**
 * Pauses a job until someone resumes it; a run under way finishes. It has the
 * same checks as a resume. Sent once.
 */
export async function pausePlatformJob(
  id: string,
  options?: InternalApiClientOptions
) {
  const client = getInternalApiClient(options);
  return client.json<PlatformJobPause>(
    `/api/v1/cron-control/jobs/${encodePathSegment(id)}/pause`,
    { cache: 'no-store', method: 'POST' }
  );
}
