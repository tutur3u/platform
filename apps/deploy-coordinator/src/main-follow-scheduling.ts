import { utcDay } from './core';
import type { MainFollowStore } from './main-follow-store';
import type { MainFollowTarget } from './main-follow-targets';
import {
  type AppQueueState,
  type BlockerAlert,
  type BudgetAlertLevel,
  type BudgetSummary,
  MAIN_FOLLOW_LIMITS,
  type MainFollowMeta,
} from './main-follow-types';
import { CoordinatorError } from './types';

export function fail(code: CoordinatorError['code'], message?: string): never {
  throw new CoordinatorError(code, message);
}

export function defaultAppState(
  target: MainFollowTarget,
  now: number
): AppQueueState {
  return {
    app: target.app,
    priority: target.priorityRank,
    held: false,
    holdReason: null,
    blockedByEnv: false,
    dirty: false,
    wantedSha: null,
    liveSha: null,
    liveDiverged: false,
    deterministicFailureCount: 0,
    lastFailedSha: null,
    exhaustedSha: null,
    workflowPermissionRefusedSha: null,
    inFlight: null,
    queued: null,
    lastOutcome: null,
    updatedAt: now,
  };
}

export function isEligibleToDispatch(
  entry: AppQueueState,
  now: number
): boolean {
  return (
    !entry.held &&
    !entry.blockedByEnv &&
    !entry.liveDiverged &&
    entry.inFlight === null &&
    entry.queued !== null &&
    entry.queued.attempts < MAIN_FOLLOW_LIMITS.maxRetries &&
    entry.queued.nextAttemptAt <= now
  );
}

// M1: P2 apps waiting longer than p2AgingMs (30m) age up to effective priority 1
// (never outranking P0) so P2 cannot starve indefinitely under heavy load.
export function effectivePriority(entry: AppQueueState, now: number): number {
  if (
    entry.priority === 2 &&
    entry.queued !== null &&
    now - entry.queued.enqueuedAt >= MAIN_FOLLOW_LIMITS.p2AgingMs
  ) {
    return 1;
  }
  return entry.priority;
}

/**
 * M1: Selects ready apps strictly in P0 > P1 > P2(aged) order, reserving
 * `reservedP0Slots` (1) slot exclusively for P0 so P1/P2 can never block P0.
 */
export function selectDispatchCandidates(
  apps: readonly AppQueueState[],
  now: number,
  maxConcurrent: number = MAIN_FOLLOW_LIMITS.maxConcurrentDispatches,
  reservedP0Slots: number = MAIN_FOLLOW_LIMITS.reservedP0Slots,
  excludeApps?: ReadonlySet<string>
): AppQueueState[] {
  const inFlight = apps.filter((entry) => entry.inFlight !== null);
  let totalRemaining = Math.max(0, maxConcurrent - inFlight.length);
  if (totalRemaining === 0) return [];

  const nonP0Cap = Math.max(0, maxConcurrent - reservedP0Slots);
  const nonP0InFlight = inFlight.filter((entry) => entry.priority > 0).length;
  let nonP0Remaining = Math.max(0, nonP0Cap - nonP0InFlight);

  const sorted = apps
    .filter(
      (entry) =>
        isEligibleToDispatch(entry, now) && !excludeApps?.has(entry.app)
    )
    .sort(
      (left, right) =>
        effectivePriority(left, now) - effectivePriority(right, now) ||
        (left.queued?.enqueuedAt ?? 0) - (right.queued?.enqueuedAt ?? 0) ||
        left.app.localeCompare(right.app)
    );

  const chosen: AppQueueState[] = [];
  for (const entry of sorted) {
    if (totalRemaining <= 0) break;
    if (entry.priority > 0) {
      if (nonP0Remaining <= 0) continue;
      nonP0Remaining -= 1;
    }
    chosen.push(entry);
    totalRemaining -= 1;
  }
  return chosen;
}

/**
 * N6: Exponential backoff on deterministic failures (15m -> 30m -> 1h -> 2h -> 4h -> 6h cap).
 */
export function computeDeterministicBackoffMs(failureCount: number): number {
  const exponent = Math.max(0, failureCount - 1);
  return Math.min(
    MAIN_FOLLOW_LIMITS.deterministicBackoffMaxMs,
    MAIN_FOLLOW_LIMITS.deterministicBackoffBaseMs * 2 ** exponent
  );
}

/**
 * H4 + M2: Terminal-state slow fallback DO alarm (10m) ONLY while at least one
 * deploy is in flight (alarm only settles in-flight timers). Returns null when
 * stopped or when no app is in flight (zero no-op alarms).
 */
export function computeNextAlarmAt(
  meta: MainFollowMeta,
  apps: readonly AppQueueState[],
  now: number
): number | null {
  if (meta.stopped) return null;
  let earliest: number | null = null;
  for (const entry of apps) {
    if (entry.inFlight === null) continue;
    const next = Math.min(
      now + MAIN_FOLLOW_LIMITS.fallbackPollMs,
      entry.inFlight.phase === 'confirming'
        ? entry.inFlight.confirmUntil
        : entry.inFlight.deadlineAt
    );
    earliest = earliest === null ? next : Math.min(earliest, next);
  }
  return earliest;
}

function toBudgetSummary(
  day: string,
  used: number,
  limit: number
): BudgetSummary {
  const percent = Math.round((used / limit) * 100);
  const alert: BudgetAlertLevel =
    used >= limit
      ? 'exhausted'
      : used >= Math.ceil(limit * 0.8)
        ? 'warn_80'
        : used >= Math.ceil(limit * 0.5)
          ? 'warn_50'
          : 'none';
  return { day, used, limit, percent, alert };
}

export function budgetSummary(
  store: MainFollowStore,
  now: number
): BudgetSummary {
  const day = utcDay(now);
  return toBudgetSummary(
    day,
    store.budgetUsed(day),
    MAIN_FOLLOW_LIMITS.dailyBudget
  );
}

export function githubWriteBudgetSummary(
  store: MainFollowStore,
  now: number
): BudgetSummary {
  const day = utcDay(now);
  return toBudgetSummary(
    day,
    store.githubWritesUsed(day),
    MAIN_FOLLOW_LIMITS.dailyGithubWriteBudget
  );
}

export function maybeEmitBudgetAlert(
  meta: MainFollowMeta,
  day: string,
  used: number,
  limit: number
): MainFollowMeta {
  let next = meta;
  if (used >= Math.ceil(limit * 0.8) && meta.alerted80Day !== day) {
    console.warn(
      `[main-follow] daily ops budget reached 80% (${used}/${limit} on ${day})`
    );
    next = { ...next, alerted80Day: day, alerted50Day: day };
  } else if (used >= Math.ceil(limit * 0.5) && meta.alerted50Day !== day) {
    console.warn(
      `[main-follow] daily ops budget reached 50% (${used}/${limit} on ${day})`
    );
    next = { ...next, alerted50Day: day };
  }
  return next;
}

export function maybeEmitGithubWriteAlert(
  meta: MainFollowMeta,
  day: string,
  used: number,
  limit: number
): MainFollowMeta {
  let next = meta;
  if (used >= Math.ceil(limit * 0.8) && meta.alertedGh80Day !== day) {
    console.warn(
      `[main-follow] daily GitHub write budget reached 80% (${used}/${limit} on ${day})`
    );
    next = { ...next, alertedGh80Day: day, alertedGh50Day: day };
  } else if (used >= Math.ceil(limit * 0.5) && meta.alertedGh50Day !== day) {
    console.warn(
      `[main-follow] daily GitHub write budget reached 50% (${used}/${limit} on ${day})`
    );
    next = { ...next, alertedGh50Day: day };
  }
  return next;
}

export function chargeBudget(store: MainFollowStore, now: number): number {
  const day = utcDay(now);
  const used = store.countRequest(day, MAIN_FOLLOW_LIMITS.dailyBudget);
  if (used === null) fail('BUDGET_EXHAUSTED');
  return used;
}

export function chargeGithubWrites(
  store: MainFollowStore,
  writes: number,
  now: number
): number {
  const day = utcDay(now);
  const used = store.countGithubWrites(
    day,
    writes,
    MAIN_FOLLOW_LIMITS.dailyGithubWriteBudget
  );
  if (used === null) fail('BUDGET_EXHAUSTED');
  return used;
}

/**
 * N3: Reports whether a scheduled wake has due work (ready dispatches, expired
 * in-flight timers needing settlement, or a pending resume wake) so idle cron
 * ticks exit cleanly in <20s without checkout.
 */
export function computeHasDueWork(
  meta: MainFollowMeta,
  apps: readonly AppQueueState[],
  opsBudget: BudgetSummary,
  ghBudget: BudgetSummary,
  now: number
): boolean {
  if (meta.stopped) return false;
  const hasExpiredInFlight = apps.some(
    (entry) =>
      entry.inFlight !== null &&
      (now >= entry.inFlight.deadlineAt ||
        (entry.inFlight.phase !== 'running' &&
          now >= entry.inFlight.confirmUntil))
  );
  if (hasExpiredInFlight) return true;
  if (
    opsBudget.used >= opsBudget.limit ||
    ghBudget.used + MAIN_FOLLOW_LIMITS.githubWritesPerDispatch > ghBudget.limit
  ) {
    return false;
  }
  if (selectDispatchCandidates(apps, now).length > 0) return true;
  // MED-3 + H3: Dirty apps with nothing queued/inFlight count as due work for
  // scheduled catch-up ONLY when their current wanted SHA has not hit a terminal
  // retry exhaustion fence.
  const isUnexhaustedDirty = (entry: AppQueueState) =>
    !entry.held &&
    !entry.blockedByEnv &&
    !entry.liveDiverged &&
    entry.dirty &&
    (entry.exhaustedSha == null ||
      (entry.wantedSha !== null && entry.wantedSha !== entry.exhaustedSha));
  const hasDirtyUnqueued = apps.some(
    (entry) =>
      isUnexhaustedDirty(entry) &&
      entry.inFlight === null &&
      entry.queued === null
  );
  if (hasDirtyUnqueued) return true;
  return meta.pendingWake && apps.some(isUnexhaustedDirty);
}

/**
 * N1 + N9 + LOW 4: Collects structured operational blockers for /status.
 */
export function collectBlockerAlerts(
  meta: MainFollowMeta,
  apps: readonly AppQueueState[],
  now: number
): BlockerAlert[] {
  const alerts: BlockerAlert[] = [];
  if (
    meta.noGreenShaSince !== null &&
    now - (meta.lastGreenShaAt ?? meta.noGreenShaSince) >
      MAIN_FOLLOW_LIMITS.noGreenShaBlockerMs
  ) {
    alerts.push({
      code: 'NO_GREEN_SHA_OVER_2H',
      since: meta.lastGreenShaAt ?? meta.noGreenShaSince,
    });
  }
  for (const entry of apps) {
    if (entry.liveDiverged) {
      alerts.push({
        code: 'LIVE_DIVERGED',
        app: entry.app,
        sha: entry.liveSha,
        since: entry.liveDivergedSince ?? entry.updatedAt,
      });
    }
    if (entry.blockedByEnv) {
      alerts.push({
        code: 'ENV_STOPPED',
        app: entry.app,
        sha: entry.liveSha,
        since: entry.updatedAt,
      });
    }
    if (entry.workflowPermissionRefusedSha !== null) {
      alerts.push({
        code: 'WORKFLOW_TAG_PERMISSION_REFUSED',
        app: entry.app,
        sha: entry.workflowPermissionRefusedSha,
        since: entry.updatedAt,
      });
    }
  }
  return alerts;
}
