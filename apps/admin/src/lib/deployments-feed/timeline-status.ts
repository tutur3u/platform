/**
 * Where one feed row leaves its app, in timeline terms. Pure: shared by the
 * commit history and the per-lane "now" view.
 */
import type {
  DeploymentRow,
  TimelineAppState,
  TimelineAppStatus,
  TimelineStage,
} from '@tuturuuu/internal-api/infrastructure';

/** Web's family Workers report under one lane. */
export function laneOf(app: string): { app: string; family: string | null } {
  if (app === 'web' || app.startsWith('web-')) {
    const family = app === 'web' ? null : app.replace(/^web-(vinext-)?/, '');
    return { app: 'web', family: family || null };
  }
  return { app, family: null };
}

// Live means the row still serves and a provider readback confirmed it; a row
// that was live before a newer deploy keeps its live time as deployed.
const stateOf = (row: DeploymentRow): TimelineAppState => {
  if (row.confirmedLiveAt !== null && row.current && row.status === 'ready')
    return 'live';
  switch (row.status) {
    case 'ready':
      return 'deployed';
    case 'staged':
      return 'promoting';
    case 'building':
      return row.wait ? 'waiting' : 'building';
    case 'queued':
      return row.wait ? 'waiting' : 'queued';
    case 'error':
      return 'failed';
    case 'rolled_back':
    case 'canceled':
    case 'superseded':
    case 'unknown':
      return 'skipped';
    default: {
      const exhaustive: never = row.status;
      return exhaustive;
    }
  }
};

const STAGE: Record<TimelineAppState, TimelineStage | null> = {
  live: 'live',
  deployed: null,
  promoting: 'promoting',
  building: 'building',
  queued: 'queued',
  waiting: 'queued',
  failed: null,
  skipped: null,
};

export function appStatus(row: DeploymentRow): TimelineAppStatus {
  const state = stateOf(row);
  const { app, family } = laneOf(row.app);
  return {
    app,
    family,
    state,
    stage: STAGE[state],
    deploymentId: row.id,
    source: row.source,
    triggeredAt: row.triggeredAt,
    startedAt: row.startedAt,
    finishedAt: row.finishedAt,
    liveAt:
      state === 'live' || state === 'deployed' ? row.confirmedLiveAt : null,
    reason:
      state === 'failed'
        ? row.failureReason
        : state === 'waiting'
          ? (row.wait?.reason ?? null)
          : null,
    blockedBy:
      state === 'waiting'
        ? [...new Set(row.wait?.blockedBy.map((item) => item.app) ?? [])]
        : [],
    logsUrl: row.runUrl ?? row.url,
  };
}

/** How far an attempt got: retries of one commit keep the furthest one. */
const PROGRESS: Record<TimelineAppState, number> = {
  live: 7,
  deployed: 6,
  promoting: 5,
  building: 4,
  waiting: 3,
  queued: 2,
  failed: 1,
  skipped: 0,
};

/** How much a state needs attention: a lane shows its worst family. */
export const SEVERITY: Record<TimelineAppState, number> = {
  failed: 7,
  waiting: 6,
  queued: 5,
  building: 4,
  promoting: 3,
  deployed: 2,
  live: 1,
  skipped: 0,
};

export const furthest = (a: TimelineAppStatus, b: TimelineAppStatus) =>
  PROGRESS[b.state] > PROGRESS[a.state] ? b : a;

export const worst = (a: TimelineAppStatus, b: TimelineAppStatus) =>
  SEVERITY[b.state] > SEVERITY[a.state] ? b : a;

export const IN_FLIGHT_STATES = new Set<TimelineAppState>([
  'building',
  'promoting',
  'queued',
]);

export function median(values: readonly number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2
    ? (sorted[middle] as number)
    : Math.round(
        ((sorted[middle - 1] as number) + (sorted[middle] as number)) / 2
      );
}
