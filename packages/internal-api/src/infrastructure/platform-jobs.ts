import {
  encodePathSegment,
  getInternalApiClient,
  type InternalApiClientOptions,
} from '../client';

/** The stop reason of a job that used up its failure budget. */
export const PLATFORM_JOB_FAILURE_STOP = 'failure-budget-exhausted';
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
 * Resumes a job that its failure budget stopped. The server asks for a recent
 * second-factor check and answers `mfa_required` without one. Sent once.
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
