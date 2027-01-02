import { getInternalApiClient, type InternalApiClientOptions } from '../client';

// Every app's release schedule: when the next release is planned, how the last
// attempt ended and, apart from that, what people can really get. Read-only.

export const RELEASE_CHANNELS = [
  'web',
  'npm',
  'stable',
  'nightly',
  'canary',
  'beta',
  'dev',
  'testflight',
  'testflight_external',
  'google_play',
  'store',
] as const;
export type ReleaseChannel = (typeof RELEASE_CHANNELS)[number];

export const RELEASE_PLATFORMS = [
  'macos-arm64',
  'macos',
  'windows',
  'linux',
  'ios',
  'android',
] as const;
export type ReleasePlatform = (typeof RELEASE_PLATFORMS)[number];

export const RELEASE_SCHEDULE_STATUSES = [
  'on_schedule',
  'running',
  'failed',
  'late',
  'missed',
  'skipped',
  'blocked',
  'off',
  'by_hand',
  /** Nothing in this repository releases it. */
  'no_timer',
  /** Released from another repository. */
  'elsewhere',
  'not_released',
  /** Something this row depends on could not be read. */
  'unknown',
] as const;
export type ReleaseScheduleStatus = (typeof RELEASE_SCHEDULE_STATUSES)[number];

/** Why a row has its status, or what the page cannot know about it. */
export const RELEASE_SCHEDULE_REASONS = [
  'timer_off',
  'timer_off_by_hand',
  'timer_off_inactive',
  'shared_timer',
  'publisher_off',
  'channel_off',
  'clock_quiet',
  'canary_check_cadence',
  'on_hold',
  'no_automatic',
  'windows_not_ready',
  'linux_not_ready',
  'local_build',
  'other_repository',
  'no_publisher',
  'build_only',
  'starts_packages',
  'driver_stopped',
  'driver_off',
  'driver_failed',
  'app_held',
  'policy_held',
  'left_out',
  'not_on_timer',
  'holds_database_access',
  'app_stopped',
  'live_differs',
  'last_attempt_failed',
  'last_attempt_cancelled',
  'waits_after_failure',
  'start_late',
  'started_otherwise',
  'start_missed',
  'start_skipped',
  'nothing_released',
  'github_unread',
  'coordinator_unread',
  'deployments_unread',
  'runs_unread',
  'source_unavailable',
  'not_live_yet',
  'signed_not_public',
] as const;
export type ReleaseScheduleReason = (typeof RELEASE_SCHEDULE_REASONS)[number];

export const RELEASE_ATTEMPT_OUTCOMES = [
  'succeeded',
  'failed',
  'cancelled',
  'skipped',
  // The job ended well, but its release step did not run.
  'nothing',
  'running',
  // Stopped until somebody approves it.
  'waiting',
  'unknown',
] as const;
export type ReleaseAttemptOutcome = (typeof RELEASE_ATTEMPT_OUTCOMES)[number];

export interface ReleaseAttempt {
  at: number;
  outcome: ReleaseAttemptOutcome;
  url: string | null;
}

/** What a provider or public address serves, never what a job reported. */
export interface ReleaseLive {
  version: string | null;
  sha: string | null;
  publishedAt: number | null;
  checkedAt: number;
}

export interface ReleaseScheduleRow {
  id: string;
  app: string;
  channel: ReleaseChannel;
  platform: ReleasePlatform | null;
  status: ReleaseScheduleStatus;
  reasons: ReleaseScheduleReason[];
  /** The timer in UTC, as five cron fields. */
  cron: string | null;
  /** The next planned start; null when none is planned or it is unknown. */
  nextAt: number | null;
  last: ReleaseAttempt | null;
  lastSigned?: ReleaseAttempt | null;
  /** When the hold the last start met ends. */
  holdUntil: number | null;
  /** When GitHub's timer last really started it; null when not known. */
  timerStartedAt: number | null;
  live: ReleaseLive | null;
  /** The packages behind a row that publishes several. */
  packages: { name: string; version: string | null }[];
  /** Public evidence for the schedule. */
  evidenceUrl: string | null;
  /** When the oldest reading behind this row was taken. */
  checkedAt: number | null;
  stale: boolean;
}

export const RELEASE_SCHEDULE_SOURCES = [
  'github',
  'coordinator',
  'deployments',
  'versions',
] as const;
export type ReleaseScheduleSource = (typeof RELEASE_SCHEDULE_SOURCES)[number];
export type ReleaseScheduleSourceState =
  | 'ok'
  | 'stale'
  | 'partial'
  | 'unavailable';

export interface ReleaseSchedules {
  generatedAt: number;
  sources: Record<
    ReleaseScheduleSource,
    { state: ReleaseScheduleSourceState; checkedAt: number | null }
  >;
  rows: ReleaseScheduleRow[];
}

export function getReleaseSchedules(options?: InternalApiClientOptions) {
  return getInternalApiClient(options).json<ReleaseSchedules>(
    '/api/v1/infrastructure/release-schedules',
    { cache: 'no-store' }
  );
}
