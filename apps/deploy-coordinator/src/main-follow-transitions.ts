import {
  chargeBudget,
  computeDeterministicBackoffMs,
  defaultAppState,
} from './main-follow-scheduling';
import type { MainFollowStore } from './main-follow-store';
import { findMainFollowTarget } from './main-follow-targets';
import {
  type AppQueueState,
  MAIN_FOLLOW_LIMITS,
  type MainFollowOperation,
} from './main-follow-types';

export { claim, confirm, enqueue, verifyStop } from './main-follow-enqueue';

// M2 + H5 + H2 + N9: Handles dispatch failure — ambiguous enters 10m confirming
// window; rate-limited backs off without stopping; workflowPermissionRefused
// backs off ONLY that app without touching auth counter; staleLive releases slot;
// authFailure trips stop ONLY after >=2 consecutive failures.
export function failDispatch(
  store: MainFollowStore,
  op: Extract<MainFollowOperation, { op: 'fail' }>,
  now: number
) {
  const entry = store.readApp(op.app);
  if (!entry?.inFlight || entry.inFlight.dispatchId !== op.dispatchId)
    return { applied: false, terminal: false, stopped: false };
  chargeBudget(store, now);

  let trippedStop = false;
  if (
    op.authFailure &&
    !op.rateLimited &&
    !op.workflowPermissionRefused &&
    !op.staleLive
  ) {
    const meta = store.readMeta();
    const count = meta.consecutiveAuthFailures + 1;
    if (count >= MAIN_FOLLOW_LIMITS.authFailureStopThreshold) {
      trippedStop = true;
      console.warn(
        `[main-follow] stopping after ${count} consecutive GitHub auth failures`
      );
      store.writeMeta({
        ...meta,
        stopped: true,
        stopRevision: meta.stopRevision + 1,
        stopReason: 'GITHUB_AUTH_REJECTED',
        stoppedBy: 'coordinator',
        consecutiveAuthFailures: count,
        updatedAt: now,
      });
    } else {
      store.writeMeta({
        ...meta,
        consecutiveAuthFailures: count,
        updatedAt: now,
      });
    }
  }

  if (op.ambiguous) {
    store.writeApp({
      ...entry,
      inFlight: {
        ...entry.inFlight,
        phase: 'confirming',
        lastPolledAt: now,
        confirmUntil:
          entry.inFlight.dispatchedAt + MAIN_FOLLOW_LIMITS.confirmWindowMs,
      },
      updatedAt: now,
    });
    return { applied: true, terminal: false, stopped: trippedStop };
  }

  const sha = entry.inFlight.sha;

  if (op.staleLive) {
    store.writeApp({
      ...entry,
      inFlight: null,
      lastOutcome: {
        sha,
        outcome: 'superseded',
        reason: op.reason,
        runId: null,
        finishedAt: now,
      },
      updatedAt: now,
    });
    return { applied: true, terminal: true, stopped: false };
  }

  if (op.workflowPermissionRefused) {
    const nextCount = entry.deterministicFailureCount + 1;
    const delay = computeDeterministicBackoffMs(nextCount);
    store.writeApp({
      ...entry,
      dirty: true,
      deterministicFailureCount: nextCount,
      lastFailedSha: sha,
      workflowPermissionRefusedSha: sha,
      inFlight: null,
      queued: entry.queued ?? {
        sha,
        enqueuedAt: entry.inFlight.dispatchedAt,
        attempts: 0,
        infraRetries: 0,
        nextAttemptAt: now + delay,
        lastError: op.reason,
      },
      lastOutcome: {
        sha,
        outcome: 'failed',
        reason: op.reason,
        runId: null,
        finishedAt: now,
      },
      updatedAt: now,
    });
    return { applied: true, terminal: false, stopped: false };
  }

  const attemptNum = Number(op.dispatchId.split(':')[2] ?? '1');

  if (entry.queued !== null) {
    store.writeApp({
      ...entry,
      inFlight: null,
      lastOutcome: {
        sha,
        outcome: 'superseded',
        reason: op.reason,
        runId: null,
        finishedAt: now,
      },
      updatedAt: now,
    });
    return { applied: true, terminal: true, stopped: trippedStop };
  }

  if (!op.rateLimited && attemptNum >= MAIN_FOLLOW_LIMITS.maxRetries) {
    store.writeApp({
      ...entry,
      inFlight: null,
      queued: null,
      dirty: true,
      lastOutcome: {
        sha,
        outcome: 'failed',
        reason: 'MAX_RETRIES_EXHAUSTED',
        runId: null,
        finishedAt: now,
      },
      updatedAt: now,
    });
    return { applied: true, terminal: true, stopped: trippedStop };
  }

  const defaultDelay =
    MAIN_FOLLOW_LIMITS.retryDelaysMs[attemptNum - 1] ??
    MAIN_FOLLOW_LIMITS.retryDelaysMs.at(-1)!;
  const delay = op.rateLimited
    ? Math.min(10 * 60_000, Math.max(30_000, op.retryAfterMs ?? 120_000))
    : defaultDelay;

  store.writeApp({
    ...entry,
    inFlight: null,
    queued: {
      sha,
      enqueuedAt: entry.inFlight.dispatchedAt,
      attempts: op.rateLimited ? Math.max(0, attemptNum - 1) : attemptNum,
      infraRetries: entry.inFlight.infraRetries,
      nextAttemptAt: now + delay,
      lastError: op.reason,
    },
    updatedAt: now,
  });
  return { applied: true, terminal: false, stopped: trippedStop };
}

// N2 + N6 + M5 + M6: Report NEVER sets liveSha (ONLY <app>:production
// currentSha sets liveSha). Conclusion decides slot release and retry vs backoff.
export function report(
  store: MainFollowStore,
  op: Extract<MainFollowOperation, { op: 'report' }>,
  now: number
) {
  const entry = store.readApp(op.app);
  if (!entry?.inFlight || entry.inFlight.dispatchId !== op.dispatchId)
    return { applied: false };

  if (op.outcome === 'running') {
    if (entry.inFlight.runId === op.runId && entry.inFlight.phase === 'running')
      return { applied: false };
    chargeBudget(store, now);
    store.writeApp({
      ...entry,
      inFlight: {
        ...entry.inFlight,
        phase: 'running',
        runId: op.runId ?? entry.inFlight.runId,
        lastPolledAt: now,
      },
      updatedAt: now,
    });
    return { applied: true };
  }

  chargeBudget(store, now);
  const sha = entry.inFlight.sha;
  const attemptNum = Number(op.dispatchId.split(':')[2] ?? '1');

  if (op.outcome === 'succeeded') {
    const alreadyLive = entry.liveSha === sha;
    const nextDetCount = alreadyLive ? 0 : entry.deterministicFailureCount + 1;
    const delay = alreadyLive ? 0 : computeDeterministicBackoffMs(nextDetCount);
    store.writeApp({
      ...entry,
      dirty: alreadyLive
        ? entry.queued !== null ||
          (entry.wantedSha !== null && entry.wantedSha !== sha)
        : true,
      deterministicFailureCount: nextDetCount,
      lastFailedSha: alreadyLive ? entry.lastFailedSha : sha,
      inFlight: null,
      queued: alreadyLive
        ? entry.queued
        : (entry.queued ?? {
            sha,
            enqueuedAt: entry.inFlight.dispatchedAt,
            attempts: 0,
            infraRetries: 0,
            nextAttemptAt: now + delay,
            lastError: 'RUN_SUCCEEDED_WITHOUT_LIVE_ADVANCE',
          }),
      lastOutcome: {
        sha,
        outcome: 'succeeded',
        reason: alreadyLive ? null : 'LIVE_SHA_UNCHANGED',
        runId: op.runId ?? entry.inFlight.runId,
        finishedAt: now,
      },
      updatedAt: now,
    });
    return { applied: true };
  }

  if (op.outcome === 'cancelled') {
    const canRetry =
      entry.queued === null && attemptNum < MAIN_FOLLOW_LIMITS.maxRetries;
    const delay =
      MAIN_FOLLOW_LIMITS.retryDelaysMs[attemptNum - 1] ??
      MAIN_FOLLOW_LIMITS.retryDelaysMs.at(-1)!;
    store.writeApp({
      ...entry,
      dirty: true,
      inFlight: null,
      queued: canRetry
        ? {
            sha,
            enqueuedAt: entry.inFlight.dispatchedAt,
            attempts: attemptNum,
            infraRetries: entry.inFlight.infraRetries,
            nextAttemptAt: now + delay,
            lastError: op.reason ?? 'CANCELLED',
          }
        : entry.queued,
      lastOutcome: {
        sha,
        outcome: 'cancelled',
        reason: op.reason ?? 'CANCELLED',
        runId: op.runId ?? entry.inFlight.runId,
        finishedAt: now,
      },
      updatedAt: now,
    });
    return { applied: true };
  }

  if (op.outcome === 'infra_failed') {
    const nextInfra = entry.inFlight.infraRetries + 1;
    const canRetry =
      entry.queued === null && nextInfra <= MAIN_FOLLOW_LIMITS.maxInfraRetries;
    store.writeApp({
      ...entry,
      dirty: true,
      inFlight: null,
      queued: canRetry
        ? {
            sha,
            enqueuedAt: entry.inFlight.dispatchedAt,
            attempts: 0,
            infraRetries: nextInfra,
            nextAttemptAt: now + MAIN_FOLLOW_LIMITS.infraRetryDelayMs,
            lastError: op.reason ?? 'INFRA_FAILED',
          }
        : entry.queued,
      lastOutcome: {
        sha,
        outcome: 'failed',
        reason: op.reason ?? 'INFRA_FAILED',
        runId: op.runId ?? entry.inFlight.runId,
        finishedAt: now,
      },
      updatedAt: now,
    });
    return { applied: true };
  }

  const nextDetCount = entry.deterministicFailureCount + 1;
  const delay = computeDeterministicBackoffMs(nextDetCount);
  store.writeApp({
    ...entry,
    dirty: true,
    deterministicFailureCount: nextDetCount,
    lastFailedSha: sha,
    inFlight: null,
    queued: entry.queued ?? {
      sha,
      enqueuedAt: entry.inFlight.dispatchedAt,
      attempts: 0,
      infraRetries: 0,
      nextAttemptAt: now + delay,
      lastError: op.reason ?? 'FAILED',
    },
    lastOutcome: {
      sha,
      outcome: 'failed',
      reason: op.reason ?? 'FAILED',
      runId: op.runId ?? entry.inFlight.runId,
      finishedAt: now,
    },
    updatedAt: now,
  });
  return { applied: true };
}

// N2 + H4 + M4: Authoritative completion & resume notifications from <app>:production.
export function notifyEnvEvent(
  store: MainFollowStore,
  op: Extract<MainFollowOperation, { op: 'notifyEnvEvent' }>,
  now: number
) {
  const target = findMainFollowTarget(op.app);
  if (!target) return { applied: false };
  const entry = store.readApp(op.app) ?? defaultAppState(target, now);

  if (op.kind === 'env_stopped') {
    if (entry.blockedByEnv) return { applied: false };
    store.writeApp({ ...entry, blockedByEnv: true, updatedAt: now });
    return { applied: true };
  }
  if (op.kind === 'env_resumed') {
    const meta = store.readMeta();
    if (!meta.pendingWake) {
      store.writeMeta({ ...meta, pendingWake: true, updatedAt: now });
    }
    if (!entry.blockedByEnv && entry.deterministicFailureCount === 0) {
      return { applied: false };
    }
    store.writeApp({
      ...entry,
      blockedByEnv: false,
      deterministicFailureCount: 0,
      queued: entry.queued
        ? {
            ...entry.queued,
            nextAttemptAt: Math.min(entry.queued.nextAttemptAt, now),
          }
        : null,
      updatedAt: now,
    });
    return { applied: true };
  }
  if (op.kind === 'completed' && op.sha) {
    const matchesInFlight =
      entry.inFlight !== null && entry.inFlight.sha === op.sha;
    if (op.outcome === 'succeeded') {
      const queuedCovered =
        entry.queued !== null && entry.queued.sha === op.sha;
      const remainingQueued = queuedCovered ? null : entry.queued;
      const stillDirty =
        remainingQueued !== null ||
        (entry.wantedSha !== null && entry.wantedSha !== op.sha);
      store.writeApp({
        ...entry,
        liveSha: op.sha,
        liveDiverged: false,
        dirty: stillDirty,
        deterministicFailureCount: 0,
        lastFailedSha: null,
        workflowPermissionRefusedSha: null,
        inFlight: matchesInFlight ? null : entry.inFlight,
        queued: remainingQueued,
        lastOutcome: matchesInFlight
          ? {
              sha: op.sha,
              outcome: 'succeeded',
              reason: null,
              runId: entry.inFlight!.runId,
              finishedAt: now,
            }
          : entry.lastOutcome,
        updatedAt: now,
      });
      return { applied: true };
    }
    if (matchesInFlight) {
      const nextDetCount = entry.deterministicFailureCount + 1;
      const delay = computeDeterministicBackoffMs(nextDetCount);
      store.writeApp({
        ...entry,
        dirty: true,
        deterministicFailureCount: nextDetCount,
        lastFailedSha: op.sha,
        inFlight: null,
        queued: entry.queued ?? {
          sha: op.sha,
          enqueuedAt: entry.inFlight!.dispatchedAt,
          attempts: 0,
          infraRetries: 0,
          nextAttemptAt: now + delay,
          lastError: 'ENV_DEPLOY_FAILED',
        },
        lastOutcome: {
          sha: op.sha,
          outcome: 'failed',
          reason: 'ENV_DEPLOY_FAILED',
          runId: entry.inFlight!.runId,
          finishedAt: now,
        },
        updatedAt: now,
      });
      return { applied: true };
    }
  }
  return { applied: false };
}

// H5: Settles dispatching -> confirming on wake, expires 10m confirm window back
// to queued (bounded retry), and expires 95m running deadline.
export function settleTimeouts(store: MainFollowStore, now: number) {
  const transitioned: string[] = [];
  const timedOut: string[] = [];
  const dirtyUpdates: AppQueueState[] = [];

  for (const entry of store.listApps()) {
    const inFlight = entry.inFlight;
    if (!inFlight) continue;

    if (
      (inFlight.phase === 'dispatching' && now > inFlight.dispatchedAt) ||
      inFlight.phase === 'confirming'
    ) {
      if (now >= inFlight.confirmUntil) {
        timedOut.push(entry.app);
        const attemptNum = Number(inFlight.dispatchId.split(':')[2] ?? '1');
        const requeue =
          entry.queued === null && attemptNum < MAIN_FOLLOW_LIMITS.maxRetries;
        dirtyUpdates.push({
          ...entry,
          dirty: true,
          inFlight: null,
          queued: requeue
            ? {
                sha: inFlight.sha,
                enqueuedAt: inFlight.dispatchedAt,
                attempts: attemptNum,
                infraRetries: inFlight.infraRetries,
                nextAttemptAt: now,
                lastError: 'CONFIRM_WINDOW_EXPIRED',
              }
            : entry.queued,
          updatedAt: now,
        });
      } else if (inFlight.phase === 'dispatching') {
        transitioned.push(entry.app);
        dirtyUpdates.push({
          ...entry,
          inFlight: { ...inFlight, phase: 'confirming', lastPolledAt: now },
          updatedAt: now,
        });
      }
      continue;
    }

    if (now >= inFlight.deadlineAt) {
      timedOut.push(entry.app);
      dirtyUpdates.push({
        ...entry,
        dirty: true,
        inFlight: null,
        lastOutcome: {
          sha: inFlight.sha,
          outcome: 'failed',
          reason: 'IN_FLIGHT_TIMEOUT',
          runId: inFlight.runId,
          finishedAt: now,
        },
        updatedAt: now,
      });
    }
  }

  for (const next of dirtyUpdates) store.writeApp(next);
  return { transitioned, timedOut };
}
