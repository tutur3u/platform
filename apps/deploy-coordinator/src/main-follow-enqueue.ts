import { utcDay } from './core';
import {
  chargeBudget,
  chargeGithubWrites,
  defaultAppState,
  fail,
  maybeEmitBudgetAlert,
  maybeEmitGithubWriteAlert,
  selectDispatchCandidates,
} from './main-follow-scheduling';
import type { MainFollowStore } from './main-follow-store';
import { findMainFollowTarget, releaseTagRef } from './main-follow-targets';
import {
  type AppQueueState,
  type ClaimedDispatch,
  type EnqueueItem,
  type EnqueueItemResult,
  MAIN_FOLLOW_LIMITS,
  type MainFollowMeta,
} from './main-follow-types';

function makeNonce(): string {
  const bytes = new Uint8Array(6);
  crypto.getRandomValues(bytes);
  return [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
}

// H1 + H4 + N4 + N6: Enqueue ALWAYS records newest SHA + dirty marker even
// while stopped or over budget. No-op enqueues write 0 rows and charge 0 budget.
export function enqueue(
  store: MainFollowStore,
  sha: string,
  items: EnqueueItem[],
  now: number
) {
  // GH-8471 follow-up: one item per app is enforced in the core too (not
  // only at HTTP), so no caller can make two items for one app race. A
  // duplicate refuses the whole delivery before any read or write.
  // Duplicates are keyed by the resolved target app, so no alias of one app
  // can slip past this check.
  const seenApps = new Set<string>();
  for (const item of items) {
    const key = findMainFollowTarget(item.app)?.app ?? item.app;
    if (seenApps.has(key))
      fail('INVALID_STATE', `Duplicate app in enqueue items: ${item.app}`);
    seenApps.add(key);
  }
  const meta = store.readMeta();
  const day = utcDay(now);
  const overBudget =
    store.budgetUsed(day) >= MAIN_FOLLOW_LIMITS.dailyBudget ||
    store.githubWritesUsed(day) + MAIN_FOLLOW_LIMITS.githubWritesPerDispatch >
      MAIN_FOLLOW_LIMITS.dailyGithubWriteBudget;
  const paused = meta.stopped || overBudget;

  const results: EnqueueItemResult[] = [];
  // GH-8471: one pending row per app (duplicates are refused above; the
  // pending read stays as defence in depth against a stale stored row).
  const pending = new Map<string, AppQueueState>();
  const updates = {
    push(next: AppQueueState) {
      pending.set(next.app, next);
    },
  };

  for (const item of items) {
    const target = findMainFollowTarget(item.app);
    if (!target || !target.autoDispatch) {
      results.push({ app: item.app, action: 'ignored_unknown_or_disabled' });
      continue;
    }
    const current =
      pending.get(target.app) ??
      store.readApp(target.app) ??
      defaultAppState(target, now);
    const {
      vsLive,
      vsInFlight,
      vsQueued,
      expectedLiveSha,
      expectedInFlightSha,
      expectedQueuedSha,
    } = item.ancestry;

    // MED-2: Compare errors return 'unknown' — skip safely, never mark diverged.
    if (
      vsLive === 'unknown' ||
      vsInFlight === 'unknown' ||
      vsQueued === 'unknown'
    ) {
      results.push({ app: target.app, action: 'ignored_unknown_ancestry' });
      continue;
    }

    // HIGH-1: Bind ancestry relations to the exact SHAs they were computed against.
    if (
      (expectedLiveSha !== undefined && expectedLiveSha !== current.liveSha) ||
      (expectedInFlightSha !== undefined &&
        expectedInFlightSha !== (current.inFlight?.sha ?? null)) ||
      (expectedQueuedSha !== undefined &&
        expectedQueuedSha !== (current.queued?.sha ?? null))
    ) {
      results.push({ app: target.app, action: 'ignored_stale_ancestry_basis' });
      continue;
    }

    // GH-8471 (fail-closed latch): a diverged delivery is indistinguishable
    // from an out-of-band live write, so it latches fail-closed. EVERY diverged
    // observation bumps liveDivergedEpoch so older proofs can never clear it.
    const divergedEpoch = current.liveDivergedEpoch ?? 0;
    if (vsLive === 'diverged') {
      if (current.liveSha !== null) {
        updates.push({
          ...current,
          liveDiverged: true,
          liveDivergedEpoch: divergedEpoch + 1,
          // Alert age counts from the FIRST observation of this latch.
          liveDivergedSince: current.liveDiverged
            ? (current.liveDivergedSince ?? current.updatedAt)
            : now,
          updatedAt: now,
        });
      }
      results.push({ app: target.app, action: 'ignored_live_diverged' });
      continue;
    }

    // GH-8471: while latched, an 'ahead' proof may proceed only if its basis
    // /state read carries the CURRENT epoch (read after the latest diverged
    // observation); it clears the latch only if it is actually enqueued
    // below. Pre-divergence proofs (stale or missing epoch) stay ignored.
    // Non-'ahead' relations fall through and never clear the latch.
    if (
      current.liveDiverged &&
      vsLive === 'ahead' &&
      item.ancestry.expectedLiveDivergedEpoch !== divergedEpoch
    ) {
      results.push({ app: target.app, action: 'ignored_live_diverged' });
      continue;
    }

    // M1: Strict allowlist — non-null liveSha/inFlight/queued MUST prove 'ahead';
    // null basis MUST send 'none'.
    if (current.liveSha !== null) {
      if (vsLive !== 'ahead') {
        if (
          (vsLive === 'identical' || vsLive === 'behind') &&
          current.dirty &&
          current.queued === null &&
          current.inFlight === null &&
          // H3: an old delivery must not lift the fence of an exhausted SHA.
          current.exhaustedSha == null
        ) {
          updates.push({
            ...current,
            dirty: false,
            wantedSha: current.liveSha,
            deterministicFailureCount: 0,
            lastFailedSha: null,
            updatedAt: now,
          });
        }
        results.push({
          app: target.app,
          action: 'ignored_older_or_equal_live',
        });
        continue;
      }
    } else if (vsLive !== 'none') {
      results.push({ app: target.app, action: 'ignored_stale_ancestry_basis' });
      continue;
    }

    if (current.inFlight !== null) {
      if (vsInFlight !== 'ahead') {
        results.push({
          app: target.app,
          action: 'ignored_covered_by_in_flight',
        });
        continue;
      }
    } else if (vsInFlight !== 'none') {
      results.push({ app: target.app, action: 'ignored_stale_ancestry_basis' });
      continue;
    }

    // H3: Never re-enqueue a SHA that already hit a terminal retry exhaustion fence.
    if (current.exhaustedSha != null && current.exhaustedSha === sha) {
      results.push({ app: target.app, action: 'ignored_exhausted' });
      continue;
    }

    const hasBackoff =
      current.deterministicFailureCount > 0 &&
      current.queued !== null &&
      current.queued.nextAttemptAt > now;
    const resetBackoff = item.affectedSinceLastFailure === true || !hasBackoff;
    const nextAttemptAt = resetBackoff ? now : current.queued!.nextAttemptAt;
    const nextDetCount = resetBackoff ? 0 : current.deterministicFailureCount;

    if (current.queued !== null) {
      if (current.queued.sha === sha || vsQueued === 'identical') {
        results.push({ app: target.app, action: 'duplicate_queued' });
        continue;
      }
      if (vsQueued !== 'ahead') {
        results.push({ app: target.app, action: 'ignored_older_than_queued' });
        continue;
      }
      const supersededSha = current.queued.sha;
      updates.push({
        ...current,
        priority: target.priorityRank,
        dirty: true,
        wantedSha: sha,
        liveDiverged: false,
        liveDivergedSince: null,
        deterministicFailureCount: nextDetCount,
        lastFailedSha: resetBackoff ? null : current.lastFailedSha,
        exhaustedSha: null,
        workflowPermissionRefusedSha:
          current.workflowPermissionRefusedSha === sha
            ? current.workflowPermissionRefusedSha
            : null,
        queued: {
          sha,
          enqueuedAt: resetBackoff ? now : current.queued.enqueuedAt,
          attempts: 0,
          infraRetries: 0,
          nextAttemptAt,
          lastError: resetBackoff ? null : current.queued.lastError,
        },
        updatedAt: now,
      });
      results.push({
        app: target.app,
        action: 'superseded_queued',
        supersededSha,
      });
      continue;
    }

    if (vsQueued !== 'none') {
      results.push({ app: target.app, action: 'ignored_stale_ancestry_basis' });
      continue;
    }

    updates.push({
      ...current,
      priority: target.priorityRank,
      dirty: true,
      wantedSha: sha,
      liveDiverged: false,
      liveDivergedSince: null,
      exhaustedSha: null,
      deterministicFailureCount:
        item.affectedSinceLastFailure === true
          ? 0
          : current.deterministicFailureCount,
      lastFailedSha:
        item.affectedSinceLastFailure === true ? null : current.lastFailedSha,
      workflowPermissionRefusedSha: null,
      queued: {
        sha,
        enqueuedAt: now,
        attempts: 0,
        infraRetries: 0,
        nextAttemptAt: now,
        lastError: null,
      },
      updatedAt: now,
    });
    results.push({ app: target.app, action: 'enqueued' });
  }

  // N4: Zero SQLite writes & zero budget charge when nothing changed.
  if (pending.size > 0) {
    const enqueuedAny = results.some(
      (r) => r.action === 'enqueued' || r.action === 'superseded_queued'
    );
    let nextMeta: MainFollowMeta = {
      ...meta,
      lastEnqueuedSha: enqueuedAny ? sha : meta.lastEnqueuedSha,
      lastGreenShaAt: now,
      noGreenShaSince: null,
      updatedAt: now,
    };
    if (!paused) {
      const used = chargeBudget(store, now);
      nextMeta = maybeEmitBudgetAlert(
        nextMeta,
        day,
        used,
        MAIN_FOLLOW_LIMITS.dailyBudget
      );
    }
    for (const next of pending.values()) store.writeApp(next);
    store.writeMeta(nextMeta);
  }

  return {
    sha,
    results,
    changed: pending.size,
    recordedWhilePaused: paused,
  };
}

// H5 + M1 + N4 + N5 + H2: Atomically reserves ready dispatches in priority
// order, charges ops + separate 400/day GitHub write cap, and returns ONLY
// minimal validated coordinates (Job 2 builds workflow/ref/inputs from catalog).
export function claim(
  store: MainFollowStore,
  maxCount: number,
  now: number,
  excludeApps?: string[]
) {
  const meta = store.readMeta();
  if (meta.stopped) {
    return {
      decision: 'stopped' as const,
      stopRevision: meta.stopRevision,
      claimed: [] as ClaimedDispatch[],
    };
  }
  const apps = store.listApps();
  const limit = Math.max(
    1,
    Math.min(maxCount, MAIN_FOLLOW_LIMITS.maxDispatchesPerClaim)
  );
  const candidates = selectDispatchCandidates(
    apps,
    now,
    MAIN_FOLLOW_LIMITS.maxConcurrentDispatches,
    MAIN_FOLLOW_LIMITS.reservedP0Slots,
    excludeApps?.length ? new Set(excludeApps) : undefined
  ).slice(0, limit);

  if (candidates.length === 0) {
    return {
      decision: 'empty' as const,
      stopRevision: meta.stopRevision,
      claimed: [] as ClaimedDispatch[],
    };
  }

  const day = utcDay(now);
  // Check ops budget FIRST so exhausting dailyBudget writes 0 rows to mf_budget.
  const opsUsed = chargeBudget(store, now);
  const writesNeeded =
    candidates.length * MAIN_FOLLOW_LIMITS.githubWritesPerDispatch;
  const ghUsed = chargeGithubWrites(store, writesNeeded, now);
  let updatedMeta = maybeEmitBudgetAlert(
    meta,
    day,
    opsUsed,
    MAIN_FOLLOW_LIMITS.dailyBudget
  );
  updatedMeta = maybeEmitGithubWriteAlert(
    updatedMeta,
    day,
    ghUsed,
    MAIN_FOLLOW_LIMITS.dailyGithubWriteBudget
  );
  if (updatedMeta.pendingWake) {
    updatedMeta = { ...updatedMeta, pendingWake: false, updatedAt: now };
  }
  if (updatedMeta !== meta) store.writeMeta(updatedMeta);

  const claimed: ClaimedDispatch[] = [];
  for (const entry of candidates) {
    const target = findMainFollowTarget(entry.app);
    if (!target || !target.autoDispatch || !entry.queued) continue;
    const sha = entry.queued.sha;
    const attemptNum = entry.queued.attempts + 1;
    const nonce = makeNonce();
    const tag = releaseTagRef(target.app, sha);
    const dispatchId = `${target.app}:${sha}:${attemptNum}:${nonce}`;
    store.writeApp({
      ...entry,
      inFlight: {
        sha,
        tag,
        workflow: target.workflow,
        dispatchId,
        nonce,
        phase: 'dispatching',
        dispatchedAt: now,
        confirmUntil: now + MAIN_FOLLOW_LIMITS.confirmWindowMs,
        lastPolledAt: now,
        runId: null,
        deadlineAt: now + MAIN_FOLLOW_LIMITS.inFlightDeadlineMs,
        stopRevision: meta.stopRevision,
        observedCurrentSha: entry.liveSha,
        infraRetries: entry.queued.infraRetries,
      },
      queued: null,
      updatedAt: now,
    });
    claimed.push({
      app: target.app,
      sha,
      dispatchId,
      nonce,
      phase: 'dispatching',
      stopRevision: meta.stopRevision,
      observedCurrentSha: entry.liveSha,
    });
  }

  return {
    decision: 'claimed' as const,
    stopRevision: meta.stopRevision,
    claimed,
  };
}

// M3: Synchronous pre-write stopRevision check before every external write.
export function verifyStop(
  store: MainFollowStore,
  app: string,
  dispatchId: string,
  stopRevision: number,
  now: number
) {
  const meta = store.readMeta();
  if (meta.stopped || meta.stopRevision !== stopRevision) {
    return {
      allowed: false,
      reason: meta.stopped ? 'STOPPED' : 'STOP_REVISION_CHANGED',
      stopRevision: meta.stopRevision,
    };
  }
  const entry = store.readApp(app);
  if (!entry?.inFlight || entry.inFlight.dispatchId !== dispatchId) {
    return {
      allowed: false,
      reason: 'DISPATCH_NOT_ACTIVE',
      stopRevision: meta.stopRevision,
    };
  }
  if (entry.held) {
    return {
      allowed: false,
      reason: 'APP_HELD',
      stopRevision: meta.stopRevision,
    };
  }
  if (entry.blockedByEnv) {
    return {
      allowed: false,
      reason: 'ENV_STOPPED',
      stopRevision: meta.stopRevision,
    };
  }
  if (entry.liveDiverged) {
    return {
      allowed: false,
      reason: 'LIVE_DIVERGED',
      stopRevision: meta.stopRevision,
    };
  }
  if (
    entry.liveSha !== null &&
    entry.liveSha !== entry.inFlight.observedCurrentSha
  ) {
    return {
      allowed: false,
      reason: 'LIVE_ADVANCED_SINCE_CLAIM',
      stopRevision: meta.stopRevision,
    };
  }
  chargeBudget(store, now);
  return { allowed: true, reason: null, stopRevision: meta.stopRevision };
}

// H5 nit: Accepts BOTH `dispatching` AND `confirming` phases so a 10m alarm
// flip never rejects a legitimate confirmation.
export function confirm(
  store: MainFollowStore,
  app: string,
  dispatchId: string,
  runId: number | null,
  now: number,
  driverRunId?: string
) {
  const entry = store.readApp(app);
  if (
    !entry?.inFlight ||
    entry.inFlight.dispatchId !== dispatchId ||
    (entry.inFlight.phase !== 'dispatching' &&
      entry.inFlight.phase !== 'confirming' &&
      entry.inFlight.phase !== 'running')
  )
    return { applied: false };
  chargeBudget(store, now);
  const meta = store.readMeta();
  if (meta.consecutiveAuthFailures > 0) {
    store.writeMeta({
      ...meta,
      consecutiveAuthFailures: 0,
      updatedAt: now,
    });
  }
  store.writeApp({
    ...entry,
    inFlight: {
      ...entry.inFlight,
      phase: 'running',
      ...(driverRunId && { driverRunId }),
      confirmedAt: entry.inFlight.confirmedAt ?? now,
      runId: runId ?? entry.inFlight.runId,
      lastPolledAt: now,
      deadlineAt:
        entry.inFlight.dispatchedAt + MAIN_FOLLOW_LIMITS.inFlightDeadlineMs,
    },
    updatedAt: now,
  });
  return { applied: true };
}
