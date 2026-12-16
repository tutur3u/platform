import {
  budgetSummary,
  collectBlockerAlerts,
  computeHasDueWork,
  computeNextAlarmAt,
  defaultAppState,
  fail,
  githubWriteBudgetSummary,
  selectDispatchCandidates,
} from './main-follow-scheduling';
import type { MainFollowStore } from './main-follow-store';
import { findMainFollowTarget } from './main-follow-targets';
import {
  claim,
  confirm,
  enqueue,
  failDispatch,
  notifyEnvEvent,
  report,
  settleTimeouts,
  verifyStop,
} from './main-follow-transitions';
import {
  type AppQueueState,
  MAIN_FOLLOW_LIMITS,
  type MainFollowMeta,
  type MainFollowOperation,
  type MainFollowStatus,
} from './main-follow-types';
import { CoordinatorError, type Result } from './types';

export {
  computeDeterministicBackoffMs,
  computeHasDueWork,
  computeNextAlarmAt,
  selectDispatchCandidates,
} from './main-follow-scheduling';

export type Transact = <T>(work: () => T) => T;

function stop(
  store: MainFollowStore,
  actor: string,
  reason: string,
  now: number
) {
  const meta = store.readMeta();
  if (meta.stopped) return meta;
  const next: MainFollowMeta = {
    ...meta,
    stopped: true,
    pendingWake: false,
    stopRevision: meta.stopRevision + 1,
    stopReason: reason,
    stoppedBy: actor,
    updatedAt: now,
  };
  store.writeMeta(next);
  return next;
}

function resume(store: MainFollowStore, now: number) {
  const meta = store.readMeta();
  if (!meta.stopped) return meta;
  const next: MainFollowMeta = {
    ...meta,
    stopped: false,
    stopReason: null,
    pendingWake: true,
    consecutiveAuthFailures: 0,
    updatedAt: now,
  };
  store.writeMeta(next);
  return next;
}

function holdApp(
  store: MainFollowStore,
  app: string,
  reason: string,
  now: number
) {
  const target = findMainFollowTarget(app);
  if (!target) fail('NOT_FOUND', 'Unknown main-follow app');
  const entry = store.readApp(app) ?? defaultAppState(target, now);
  if (entry.held && entry.holdReason === reason) return entry;
  const next: AppQueueState = {
    ...entry,
    held: true,
    holdReason: reason,
    updatedAt: now,
  };
  store.writeApp(next);
  return next;
}

function releaseApp(store: MainFollowStore, app: string, now: number) {
  const target = findMainFollowTarget(app);
  if (!target) fail('NOT_FOUND', 'Unknown main-follow app');
  const entry = store.readApp(app) ?? defaultAppState(target, now);
  if (!entry.held) return entry;
  const meta = store.readMeta();
  if (!meta.pendingWake) {
    store.writeMeta({ ...meta, pendingWake: true, updatedAt: now });
  }
  const next: AppQueueState = {
    ...entry,
    held: false,
    holdReason: null,
    updatedAt: now,
  };
  store.writeApp(next);
  return next;
}

// N2: Authoritative <app>:production currentSha sync. Clears dirty/queued when
// liveSha reaches wantedSha.
function syncLive(
  store: MainFollowStore,
  app: string,
  liveSha: string,
  now: number
) {
  const target = findMainFollowTarget(app);
  if (!target) fail('NOT_FOUND', 'Unknown main-follow app');
  const entry = store.readApp(app) ?? defaultAppState(target, now);
  if (entry.liveSha === liveSha) return entry;
  const queuedCovered = entry.queued !== null && entry.queued.sha === liveSha;
  const remainingQueued = queuedCovered ? null : entry.queued;
  const caughtUp =
    remainingQueued === null &&
    (entry.wantedSha === null || entry.wantedSha === liveSha);
  const next: AppQueueState = {
    ...entry,
    liveSha,
    liveDiverged: false,
    dirty: caughtUp ? false : entry.dirty,
    deterministicFailureCount: caughtUp ? 0 : entry.deterministicFailureCount,
    lastFailedSha: caughtUp ? null : entry.lastFailedSha,
    queued: remainingQueued,
    updatedAt: now,
  };
  store.writeApp(next);
  return next;
}

function observeNoGreenSha(store: MainFollowStore, now: number) {
  const meta = store.readMeta();
  if (meta.noGreenShaSince !== null) return meta;
  const next: MainFollowMeta = {
    ...meta,
    noGreenShaSince: now,
    updatedAt: now,
  };
  store.writeMeta(next);
  return next;
}

function dispatch(
  store: MainFollowStore,
  operation: MainFollowOperation,
  now: number
) {
  switch (operation.op) {
    case 'status': {
      const meta = store.readMeta();
      const apps = store.listApps();
      return {
        meta,
        budget: budgetSummary(store, now),
        githubWriteBudget: githubWriteBudgetSummary(store, now),
        blockers: apps.filter((entry) => entry.liveDiverged),
        blockerAlerts: collectBlockerAlerts(meta, apps, now),
        apps,
      } satisfies MainFollowStatus;
    }
    case 'state': {
      const meta = store.readMeta();
      const apps = store.listApps();
      const budget = budgetSummary(store, now);
      const githubWriteBudget = githubWriteBudgetSummary(store, now);
      const readyCount = meta.stopped
        ? 0
        : selectDispatchCandidates(apps, now).length;
      const hasDueWork = computeHasDueWork(
        meta,
        apps,
        budget,
        githubWriteBudget,
        now
      );
      return {
        meta,
        budget,
        githubWriteBudget,
        readyCount,
        hasDueWork,
        apps,
      };
    }
    case 'stop':
      return stop(store, operation.actor, operation.reason, now);
    case 'resume':
      return resume(store, now);
    case 'holdApp':
      return holdApp(store, operation.app, operation.reason, now);
    case 'releaseApp':
      return releaseApp(store, operation.app, now);
    case 'syncLive':
      return syncLive(store, operation.app, operation.liveSha, now);
    case 'observeNoGreenSha':
      return observeNoGreenSha(store, now);
    case 'enqueue':
      return enqueue(store, operation.sha, operation.items, now);
    case 'claim':
      return claim(
        store,
        operation.maxCount ?? MAIN_FOLLOW_LIMITS.maxDispatchesPerClaim,
        now
      );
    case 'verifyStop':
      return verifyStop(
        store,
        operation.app,
        operation.dispatchId,
        operation.stopRevision,
        now
      );
    case 'confirm':
      return confirm(
        store,
        operation.app,
        operation.dispatchId,
        operation.runId,
        now
      );
    case 'fail':
      return failDispatch(store, operation, now);
    case 'report':
      return report(store, operation, now);
    case 'notifyEnvEvent':
      return notifyEnvEvent(store, operation, now);
    case 'settleTimeouts':
      return settleTimeouts(store, now);
  }
}

export function runMainFollowOperation(
  store: MainFollowStore,
  transact: Transact,
  operation: MainFollowOperation,
  now: number
): Result<unknown> {
  try {
    return transact(() => ({
      ok: true as const,
      value: dispatch(store, operation, now),
    }));
  } catch (error) {
    if (error instanceof CoordinatorError)
      return { ok: false, code: error.code, message: error.message };
    throw error;
  }
}
