import {
  budgetSummary,
  chargeBudget,
  collectBlockerAlerts,
  computeHasDueWork,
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
  CLAIM_LEASE_TTL_MS,
  CONFIRMED_CLAIM_TTL_MS,
  MAIN_FOLLOW_LIMITS,
  type MainFollowMeta,
  type MainFollowOperation,
  type MainFollowStatus,
  type ReleaseTagClaimVerification,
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
  if (!entry.held && entry.exhaustedSha == null) return entry;
  const meta = store.readMeta();
  if (!meta.pendingWake) {
    store.writeMeta({ ...meta, pendingWake: true, updatedAt: now });
  }
  const next: AppQueueState = {
    ...entry,
    held: false,
    holdReason: null,
    exhaustedSha: null,
    updatedAt: now,
  };
  store.writeApp(next);
  return next;
}

// GH-8471: the ONLY clear of a diverged latch besides a fresh post-divergence
// 'ahead' enqueue. One app, one epoch: the operator must name the exact epoch
// they inspected, so a resolution never covers a later diverged observation.
// It only clears the latch and appends an audit record: no enqueue, no
// dispatch, no wake, no live write. A replay finds no latch and writes nothing,
// and a reused ACK id is refused even on a later epoch or another app.
function resolveLiveDiverged(
  store: MainFollowStore,
  operation: Extract<MainFollowOperation, { op: 'resolveLiveDiverged' }>,
  now: number
) {
  const { app, actor, operator, reason, ackId, expectedEpoch } = operation;
  const target = findMainFollowTarget(app);
  if (!target) fail('NOT_FOUND', 'Unknown main-follow app');
  const entry = store.readApp(app) ?? defaultAppState(target, now);
  const epoch = entry.liveDivergedEpoch ?? 0;
  if (!entry.liveDiverged) fail('CONFLICT', 'App is not latched diverged');
  // One Desk ACK clears one epoch of one app: an ACK id already recorded on
  // ANY app (compared case-insensitively) is refused with no write.
  const ackKey = ackId.toLowerCase();
  if (
    store
      .listApps()
      .some((other) =>
        (other.liveDivergedResolutions ?? []).some(
          (r) => r.ackId.toLowerCase() === ackKey
        )
      )
  )
    fail('CONFLICT', 'ACK id already used for an earlier resolution');
  if (expectedEpoch !== epoch)
    fail('CONFLICT', `Diverged epoch moved (now ${epoch})`);
  const next: AppQueueState = {
    ...entry,
    liveDiverged: false,
    liveDivergedSince: null,
    liveDivergedResolutions: [
      ...(entry.liveDivergedResolutions ?? []),
      { epoch, actor, operator, reason, ackId, resolvedAt: now },
    ],
    updatedAt: now,
  };
  store.writeApp(next);
  return next;
}

// N2 + HIGH-2: Authoritative <app>:production snapshot sync. Updates liveSha
// and reconciles blockedByEnv from meta.stopped so dropped hooks never latch.
function syncLive(
  store: MainFollowStore,
  app: string,
  liveSha: string | null,
  envStopped: boolean | undefined,
  now: number
) {
  const target = findMainFollowTarget(app);
  if (!target) fail('NOT_FOUND', 'Unknown main-follow app');
  const entry = store.readApp(app) ?? defaultAppState(target, now);
  const nextLiveSha = liveSha ?? entry.liveSha;
  const nextBlocked =
    envStopped === undefined ? entry.blockedByEnv : envStopped;
  if (entry.liveSha === nextLiveSha && entry.blockedByEnv === nextBlocked)
    return entry;
  const unblocked = entry.blockedByEnv && !nextBlocked;
  if (unblocked) {
    const meta = store.readMeta();
    if (!meta.pendingWake) {
      store.writeMeta({ ...meta, pendingWake: true, updatedAt: now });
    }
  }
  const liveChanged = nextLiveSha !== null && nextLiveSha !== entry.liveSha;
  // Clear queued unconditionally on any liveSha change so an older queued SHA
  // never survives a live advance. Never flip a clean app (dirty === false) to
  // dirty: true on out-of-band live advance; advance wantedSha when clean.
  const remainingQueued = liveChanged ? null : entry.queued;
  const stillDirty = liveChanged
    ? entry.dirty && entry.wantedSha !== null && entry.wantedSha !== nextLiveSha
    : entry.dirty;
  const caughtUp = liveChanged && !stillDirty;
  const next: AppQueueState = {
    ...entry,
    liveSha: nextLiveSha,
    wantedSha: liveChanged && !stillDirty ? nextLiveSha : entry.wantedSha,
    blockedByEnv: nextBlocked,
    // GH-8471: a live change alone never clears the diverged latch.
    liveDiverged: entry.liveDiverged,
    dirty: stillDirty,
    deterministicFailureCount: caughtUp ? 0 : entry.deterministicFailureCount,
    lastFailedSha: caughtUp ? null : entry.lastFailedSha,
    exhaustedSha:
      liveChanged || unblocked ? null : (entry.exhaustedSha ?? null),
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

// Read-only B4 release-tag claim check (0 writes, 0 budget): accepts only the
// active, newest in-flight claim for `app` whose SHA (and recorded runId, when
// known) matches within the bounded lease (CLAIM_LEASE_TTL_MS / confirmUntil)
// or confirmed build-to-publish TTL (CONFIRMED_CLAIM_TTL_MS = 75m).
function verifyReleaseTagClaim(
  store: MainFollowStore,
  app: string,
  sha: string,
  runId: number | null | undefined,
  now: number
): ReleaseTagClaimVerification {
  const target = findMainFollowTarget(app);
  if (!target) return { ok: false, reason: 'UNCLAIMED_RELEASE_TAG' };
  const meta = store.readMeta();
  if (meta.stopped) return { ok: false, reason: 'UNCLAIMED_RELEASE_TAG' };
  const entry = store.readApp(target.app);
  if (!entry || entry.held || entry.blockedByEnv || !entry.inFlight) {
    return { ok: false, reason: 'UNCLAIMED_RELEASE_TAG' };
  }
  const active = entry.inFlight;
  if (active.sha !== sha || now >= active.deadlineAt) {
    return { ok: false, reason: 'UNCLAIMED_RELEASE_TAG' };
  }
  if (
    active.runId !== null &&
    runId !== undefined &&
    runId !== null &&
    active.runId !== runId
  ) {
    return { ok: false, reason: 'UNCLAIMED_RELEASE_TAG' };
  }
  if (active.phase === 'dispatching' || active.phase === 'confirming') {
    if (
      now >= active.confirmUntil ||
      now - active.dispatchedAt > CLAIM_LEASE_TTL_MS
    ) {
      return { ok: false, reason: 'UNCLAIMED_RELEASE_TAG' };
    }
    return {
      ok: true,
      state: active.phase === 'dispatching' ? 'claimed' : 'dispatched',
    };
  }
  const confirmedAt = active.confirmedAt ?? active.dispatchedAt;
  if (now - confirmedAt > CONFIRMED_CLAIM_TTL_MS) {
    return { ok: false, reason: 'UNCLAIMED_RELEASE_TAG' };
  }
  return { ok: true, state: 'confirmed' };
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
      let apps = store.listApps();
      // LOW-7: Settle any expired in-flight timers on /state (0 writes when none expired).
      const hasExpired = apps.some(
        (entry) =>
          entry.inFlight !== null &&
          (now >= entry.inFlight.deadlineAt ||
            (entry.inFlight.phase !== 'running' &&
              now >= entry.inFlight.confirmUntil))
      );
      if (hasExpired) {
        settleTimeouts(store, now);
        apps = store.listApps();
      }
      const meta = store.readMeta();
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
    case 'resolveLiveDiverged':
      return resolveLiveDiverged(store, operation, now);
    case 'syncLive':
      return syncLive(
        store,
        operation.app,
        operation.liveSha,
        operation.envStopped,
        now
      );
    case 'deferRecovery': {
      const row = store.readApp(operation.app);
      const result = row?.lastOutcome;
      const queue = row?.queued;
      if (
        store.readMeta().stopped ||
        !row ||
        row.held ||
        row.blockedByEnv ||
        row.liveDiverged ||
        row.inFlight ||
        row.exhaustedSha ||
        result?.outcome !== 'failed' ||
        result.reason !== 'ENV_DEPLOY_FAILED' ||
        result.driverRunId !== operation.driver ||
        result.runId !== operation.publisher ||
        result.sha !== operation.sha ||
        result.finishedAt !== operation.finishedAt ||
        result.deferredBy ||
        queue?.sha !== result.sha ||
        queue.attempts !== 0 ||
        queue.infraRetries !== 0 ||
        queue.lastError !== 'ENV_DEPLOY_FAILED' ||
        queue.nextAttemptAt !== operation.nextAttemptAt ||
        queue.nextAttemptAt <= now
      )
        return { applied: false };
      chargeBudget(store, now);
      store.writeApp({
        ...row,
        lastOutcome: { ...result, deferredBy: operation.recovery },
        updatedAt: now,
      });
      return { applied: true };
    }
    case 'observeNoGreenSha':
      return observeNoGreenSha(store, now);
    case 'enqueue':
      return enqueue(store, operation.sha, operation.items, now);
    case 'claim':
      return claim(
        store,
        operation.maxCount ?? MAIN_FOLLOW_LIMITS.maxDispatchesPerClaim,
        now,
        operation.excludeApps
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
        now,
        operation.driverRunId
      );
    case 'fail':
      return failDispatch(store, operation, now);
    case 'report':
      return report(store, operation, now);
    case 'notifyEnvEvent':
      return notifyEnvEvent(store, operation, now);
    case 'settleTimeouts':
      return settleTimeouts(store, now);
    case 'verifyReleaseTagClaim':
      return verifyReleaseTagClaim(
        store,
        operation.app,
        operation.sha,
        operation.runId,
        now
      );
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
