/**
 * Independent reference model, law checker, and state coverage tracker for the
 * Main-Follow queue state machine.
 *
 * Zero production logic is imported into the reference model: commits on `main`
 * form a totally ordered linear ancestry chain 1 < 2 < ... < N plus diverged 0.
 *
 * GH-8471 (option A, fail-closed): a diverged delivery (rev <= 0) against a
 * known live latches the app fail-closed. Each diverged observation bumps an
 * epoch. Only an 'ahead' delivery proven against a post-divergence read that is
 * actually queued, or an operator resolution naming the current epoch, clears
 * it. Live changes, completions, timers and retries never do.
 */
import { type Observation, pass, violation } from '@tanstack/oracles';

export const APPS = [
  'roadmap',
  'apps',
  'calendar',
  'tasks',
  'mastermind',
] as const;
export type OracleApp = (typeof APPS)[number];

export const INDEPENDENT_PRIORITY: Record<OracleApp, number> = {
  roadmap: 0,
  apps: 0,
  calendar: 1,
  tasks: 1,
  mastermind: 2,
};

export const ORACLE_CONSTANTS = {
  maxConcurrent: 4,
  reservedP0Slots: 1,
  p2AgingMs: 30 * 60_000,
  maxRetries: 5,
  maxInfraRetries: 2,
  retryDelaysMs: [
    30_000, 60_000, 120_000, 240_000, 480_000,
  ] as readonly number[],
  infraRetryDelayMs: 5 * 60_000,
  rateLimitDelayMs: 120_000,
  detBackoffBaseMs: 15 * 60_000,
  detBackoffMaxMs: 6 * 60 * 60_000,
  confirmWindowMs: 10 * 60_000,
  inFlightDeadlineMs: 95 * 60_000,
  baseTime: Date.UTC(2026, 11, 16, 12, 0, 0),
} as const;

export type ReportOutcome =
  | 'succeeded'
  | 'failed'
  | 'cancelled'
  | 'infra_failed';
export type FailMode = 'transient' | 'rate_limited' | 'ambiguous';

export type Step =
  | {
      kind: 'enqueue';
      app: OracleApp;
      rev: number;
      affecting: boolean;
      // GH-8471: the proof echoes (epoch of its read) + epochOffset. Only 0
      // is a read taken after the latest diverged observation; -1 is a
      // pre-divergence read, +1 an epoch the store never issued.
      epochOffset?: -1 | 0 | 1;
    }
  | { kind: 'resolve_diverged'; app: OracleApp; epochOffset: -1 | 0 | 1 }
  | { kind: 'claim'; confirm: boolean }
  | { kind: 'fail'; app: OracleApp; mode: FailMode }
  | { kind: 'report'; app: OracleApp; outcome: ReportOutcome }
  | { kind: 'complete'; app: OracleApp; outcome: 'succeeded' | 'failed' }
  | {
      kind: 'duplicate_complete';
      app: OracleApp;
      outcome: 'succeeded' | 'failed';
    }
  | { kind: 'live_advance'; app: OracleApp }
  | { kind: 'env_stop'; app: OracleApp }
  | { kind: 'env_sync_resume'; app: OracleApp }
  | { kind: 'settle_timeouts'; advanceMs: number }
  | { kind: 'stop' }
  | { kind: 'resume' };

export interface History {
  steps: Step[];
}

export interface DispatchEvent {
  step: number;
  app: OracleApp;
  rev: number;
  liveBefore: number;
  inFlightAppsBefore: OracleApp[];
  readyBefore: Array<{ app: OracleApp; effectivePriority: number }>;
  stoppedBefore: boolean;
  blockedByEnvBefore: boolean;
  liveDivergedBefore: boolean;
}

export interface CompletionEvent {
  step: number;
  // Step of the claim that started the reported dispatch.
  dispatchStep: number;
  app: OracleApp;
  rev: number;
  outcome: ReportOutcome;
  applied: boolean;
}

export interface SnapshotObs {
  step: number;
  stopped: boolean;
  apps: Record<
    OracleApp,
    {
      liveRev: number;
      inFlightRev: number | null;
      queuedRev: number | null;
      blockedByEnv: boolean;
      liveDiverged: boolean;
      liveDivergedEpoch: number;
    }
  >;
}

interface ModelQueued {
  rev: number;
  enqueuedAt: number;
  attempts: number;
  infraRetries: number;
  nextAttemptAt: number;
}

interface ModelInFlight {
  rev: number;
  observedLive: number;
  phase: 'dispatching' | 'confirming' | 'running';
  attemptNum: number;
  infraRetries: number;
  dispatchedAt: number;
  confirmUntil: number;
  deadlineAt: number;
}

interface ModelApp {
  live: number;
  blockedByEnv: boolean;
  inFlight: ModelInFlight | null;
  queued: ModelQueued | null;
  detFailures: number;
  exhaustedRev: number | null;
  latched: boolean;
  epoch: number;
}

export interface ExpectedModel {
  dispatches: Array<{ step: number; app: OracleApp; rev: number }>;
  finalApps: Record<
    OracleApp,
    {
      live: number;
      inFlight: number | null;
      queued: number | null;
      blockedByEnv: boolean;
      liveDiverged: boolean;
      liveDivergedEpoch: number;
    }
  >;
}

function detBackoffMs(count: number): number {
  return Math.min(
    ORACLE_CONSTANTS.detBackoffMaxMs,
    ORACLE_CONSTANTS.detBackoffBaseMs * 2 ** Math.max(0, count - 1)
  );
}

function retryDelayMs(attemptNum: number): number {
  return (
    ORACLE_CONSTANTS.retryDelaysMs[attemptNum - 1] ??
    ORACLE_CONSTANTS.retryDelaysMs.at(-1)!
  );
}

function effPriority(app: OracleApp, entry: ModelApp, now: number): number {
  const base = INDEPENDENT_PRIORITY[app];
  if (
    base === 2 &&
    entry.queued !== null &&
    now - entry.queued.enqueuedAt >= ORACLE_CONSTANTS.p2AgingMs
  ) {
    return 1;
  }
  return base;
}

function liveMovedSinceClaim(entry: ModelApp): boolean {
  return (
    entry.inFlight !== null &&
    entry.live > 0 &&
    entry.live !== entry.inFlight.observedLive
  );
}

export function model(history: History): ExpectedModel {
  let stopped = false;
  let now = ORACLE_CONSTANTS.baseTime;
  const state: Record<OracleApp, ModelApp> = Object.fromEntries(
    APPS.map((app) => [
      app,
      {
        live: 0,
        blockedByEnv: false,
        inFlight: null,
        queued: null,
        detFailures: 0,
        exhaustedRev: null,
        latched: false,
        epoch: 0,
      },
    ])
  ) as Record<OracleApp, ModelApp>;
  const dispatches: Array<{ step: number; app: OracleApp; rev: number }> = [];

  for (const [stepIdx, step] of history.steps.entries()) {
    now += step.kind === 'settle_timeouts' ? step.advanceMs : 1000;

    if (step.kind === 'stop') {
      stopped = true;
      continue;
    }
    if (step.kind === 'resume') {
      stopped = false;
      continue;
    }
    if (step.kind === 'env_stop') {
      state[step.app].blockedByEnv = true;
      continue;
    }
    if (step.kind === 'env_sync_resume') {
      if (state[step.app].blockedByEnv) {
        state[step.app].exhaustedRev = null;
      }
      state[step.app].blockedByEnv = false;
      continue;
    }
    if (step.kind === 'live_advance') {
      const a = state[step.app];
      // H1: Advance strictly past live, inFlight, AND queued; clear queued unconditionally.
      a.live = Math.max(a.live, a.inFlight?.rev ?? 0, a.queued?.rev ?? 0) + 1;
      a.queued = null;
      a.detFailures = 0;
      a.exhaustedRev = null;
      continue;
    }
    if (step.kind === 'resolve_diverged') {
      const a = state[step.app];
      // Exact compare against the model's OWN epoch (never >=).
      const echoed = a.epoch + step.epochOffset;
      if (a.latched && echoed === a.epoch) a.latched = false;
      continue;
    }
    if (step.kind === 'enqueue') {
      const a = state[step.app];
      if (step.rev <= 0) {
        // GH-8471: a diverged delivery against a known live latches the app.
        if (a.live > 0) {
          a.latched = true;
          a.epoch += 1;
        }
        continue;
      }
      if (a.live > 0 && step.rev <= a.live) continue;
      // Exact compare against the model's OWN epoch (never >=).
      if (a.latched && a.epoch + (step.epochOffset ?? 0) !== a.epoch) continue;
      if (a.inFlight !== null && step.rev <= a.inFlight.rev) continue;
      if (a.exhaustedRev !== null && step.rev === a.exhaustedRev) continue;
      if (a.queued !== null && step.rev <= a.queued.rev) continue;
      const hasBackoff =
        a.detFailures > 0 && a.queued !== null && a.queued.nextAttemptAt > now;
      const resetBackoff = step.affecting || !hasBackoff;
      a.queued = {
        rev: step.rev,
        enqueuedAt: a.queued && !resetBackoff ? a.queued.enqueuedAt : now,
        attempts: 0,
        infraRetries: 0,
        nextAttemptAt: a.queued && !resetBackoff ? a.queued.nextAttemptAt : now,
      };
      a.exhaustedRev = null;
      a.latched = false;
      if (step.affecting || !hasBackoff) {
        if (a.queued && resetBackoff) a.detFailures = 0;
      }
      continue;
    }
    if (step.kind === 'claim') {
      if (stopped) continue;
      const inFlightApps = APPS.filter((app) => state[app].inFlight !== null);
      if (inFlightApps.length >= ORACLE_CONSTANTS.maxConcurrent) continue;
      const nonP0InFlight = inFlightApps.filter(
        (app) => INDEPENDENT_PRIORITY[app] > 0
      ).length;
      const nonP0Allowed =
        nonP0InFlight <
        ORACLE_CONSTANTS.maxConcurrent - ORACLE_CONSTANTS.reservedP0Slots;
      const ready = APPS.filter((app) => {
        const a = state[app];
        return (
          !a.blockedByEnv &&
          !a.latched &&
          a.inFlight === null &&
          a.queued !== null &&
          a.queued.attempts < ORACLE_CONSTANTS.maxRetries &&
          a.queued.nextAttemptAt <= now &&
          (INDEPENDENT_PRIORITY[app] === 0 || nonP0Allowed)
        );
      }).sort(
        (a, b) =>
          effPriority(a, state[a], now) - effPriority(b, state[b], now) ||
          (state[a].queued?.enqueuedAt ?? 0) -
            (state[b].queued?.enqueuedAt ?? 0) ||
          a.localeCompare(b)
      );
      const chosen = ready[0];
      if (!chosen) continue;
      const a = state[chosen];
      const q = a.queued!;
      a.inFlight = {
        rev: q.rev,
        observedLive: a.live,
        phase: step.confirm ? 'running' : 'dispatching',
        attemptNum: q.attempts + 1,
        infraRetries: q.infraRetries,
        dispatchedAt: now,
        confirmUntil: now + ORACLE_CONSTANTS.confirmWindowMs,
        deadlineAt: now + ORACLE_CONSTANTS.inFlightDeadlineMs,
      };
      a.queued = null;
      dispatches.push({ step: stepIdx, app: chosen, rev: q.rev });
      continue;
    }
    if (step.kind === 'fail') {
      const a = state[step.app];
      const inf = a.inFlight;
      if (!inf) continue;
      if (step.mode === 'ambiguous') {
        inf.phase = 'confirming';
        inf.confirmUntil = inf.dispatchedAt + ORACLE_CONSTANTS.confirmWindowMs;
        continue;
      }
      if (liveMovedSinceClaim(a)) {
        a.inFlight = null;
        continue;
      }
      if (a.queued !== null) {
        a.inFlight = null;
        continue;
      }
      const rateLimited = step.mode === 'rate_limited';
      if (!rateLimited && inf.attemptNum >= ORACLE_CONSTANTS.maxRetries) {
        a.inFlight = null;
        a.queued = null;
        a.exhaustedRev = inf.rev;
        continue;
      }
      const delay = rateLimited
        ? ORACLE_CONSTANTS.rateLimitDelayMs
        : retryDelayMs(inf.attemptNum);
      a.inFlight = null;
      a.queued = {
        rev: inf.rev,
        enqueuedAt: inf.dispatchedAt,
        attempts: rateLimited
          ? Math.max(0, inf.attemptNum - 1)
          : inf.attemptNum,
        infraRetries: inf.infraRetries,
        nextAttemptAt: now + delay,
      };
      continue;
    }
    if (step.kind === 'report') {
      const a = state[step.app];
      const inf = a.inFlight;
      if (!inf) continue;
      if (liveMovedSinceClaim(a)) {
        a.inFlight = null;
        continue;
      }
      a.inFlight = null;
      if (step.outcome === 'succeeded') {
        const alreadyLive = a.live === inf.rev;
        if (alreadyLive) {
          a.detFailures = 0;
        } else {
          a.detFailures += 1;
          if (a.queued === null) {
            a.queued = {
              rev: inf.rev,
              enqueuedAt: inf.dispatchedAt,
              attempts: 0,
              infraRetries: 0,
              nextAttemptAt: now + detBackoffMs(a.detFailures),
            };
          }
        }
      } else if (step.outcome === 'cancelled') {
        if (a.queued === null && inf.attemptNum < ORACLE_CONSTANTS.maxRetries) {
          a.queued = {
            rev: inf.rev,
            enqueuedAt: inf.dispatchedAt,
            attempts: inf.attemptNum,
            infraRetries: inf.infraRetries,
            nextAttemptAt: now + retryDelayMs(inf.attemptNum),
          };
          a.exhaustedRev = null;
        } else if (a.queued === null) {
          a.exhaustedRev = inf.rev;
        }
      } else if (step.outcome === 'infra_failed') {
        const nextInfra = inf.infraRetries + 1;
        if (
          a.queued === null &&
          nextInfra <= ORACLE_CONSTANTS.maxInfraRetries
        ) {
          a.queued = {
            rev: inf.rev,
            enqueuedAt: inf.dispatchedAt,
            attempts: 0,
            infraRetries: nextInfra,
            nextAttemptAt: now + ORACLE_CONSTANTS.infraRetryDelayMs,
          };
          a.exhaustedRev = null;
        } else if (a.queued === null) {
          a.exhaustedRev = inf.rev;
        }
      } else {
        a.detFailures += 1;
        if (a.queued === null) {
          a.queued = {
            rev: inf.rev,
            enqueuedAt: inf.dispatchedAt,
            attempts: 0,
            infraRetries: 0,
            nextAttemptAt: now + detBackoffMs(a.detFailures),
          };
        }
      }
      continue;
    }
    if (step.kind === 'complete') {
      const a = state[step.app];
      const inf = a.inFlight;
      if (!inf) continue;
      if (step.outcome === 'succeeded') {
        const liveChanged = inf.rev !== a.live;
        a.live = inf.rev;
        a.inFlight = null;
        a.detFailures = 0;
        a.exhaustedRev = null;
        if (liveChanged || a.queued?.rev === inf.rev) a.queued = null;
      } else {
        if (liveMovedSinceClaim(a)) {
          a.inFlight = null;
          continue;
        }
        a.detFailures += 1;
        a.inFlight = null;
        if (a.queued === null) {
          a.queued = {
            rev: inf.rev,
            enqueuedAt: inf.dispatchedAt,
            attempts: 0,
            infraRetries: 0,
            nextAttemptAt: now + detBackoffMs(a.detFailures),
          };
        }
      }
      continue;
    }
    if (step.kind === 'settle_timeouts') {
      for (const app of APPS) {
        const a = state[app];
        const inf = a.inFlight;
        if (!inf) continue;
        if (
          (inf.phase === 'dispatching' && now > inf.dispatchedAt) ||
          inf.phase === 'confirming'
        ) {
          if (now >= inf.confirmUntil) {
            if (liveMovedSinceClaim(a)) {
              a.inFlight = null;
              continue;
            }
            const requeue =
              a.queued === null && inf.attemptNum < ORACLE_CONSTANTS.maxRetries;
            a.inFlight = null;
            if (requeue) {
              a.queued = {
                rev: inf.rev,
                enqueuedAt: inf.dispatchedAt,
                attempts: inf.attemptNum,
                infraRetries: inf.infraRetries,
                nextAttemptAt: now,
              };
              a.exhaustedRev = null;
            } else if (a.queued === null) {
              a.exhaustedRev = inf.rev;
            }
          } else if (inf.phase === 'dispatching') {
            inf.phase = 'confirming';
          }
          continue;
        }
        if (now >= inf.deadlineAt) {
          if (liveMovedSinceClaim(a)) {
            a.inFlight = null;
            continue;
          }
          a.inFlight = null;
          if (a.queued === null) a.exhaustedRev = inf.rev;
        }
      }
    }
  }

  return {
    dispatches,
    finalApps: Object.fromEntries(
      APPS.map((app) => [
        app,
        {
          live: state[app].live,
          inFlight: state[app].inFlight?.rev ?? null,
          queued: state[app].queued?.rev ?? null,
          blockedByEnv: state[app].blockedByEnv,
          liveDiverged: state[app].latched,
          liveDivergedEpoch: state[app].epoch,
        },
      ])
    ) as ExpectedModel['finalApps'],
  };
}

export function check(
  _history: History,
  trace: ReadonlyArray<Observation>,
  expected: ExpectedModel
) {
  const dispatches = trace
    .filter((o) => o.checkpoint === 'dispatch')
    .map((o) => o.value as DispatchEvent);
  const completions = trace
    .filter((o) => o.checkpoint === 'complete')
    .map((o) => o.value as CompletionEvent);
  const snapshots = trace
    .filter((o) => o.checkpoint === 'snapshot')
    .map((o) => o.value as SnapshotObs);

  for (const d of dispatches) {
    if (d.stoppedBefore)
      return violation(
        'dispatch',
        `dispatched ${d.app} rev ${d.rev} while stopped`,
        'stop fence halts dispatches'
      );
    if (d.blockedByEnvBefore)
      return violation(
        'dispatch',
        `dispatched ${d.app} rev ${d.rev} while blockedByEnv`,
        'blocked environment halts dispatches'
      );
    if (d.liveDivergedBefore)
      return violation(
        'dispatch',
        `dispatched ${d.app} rev ${d.rev} while live diverged`,
        'diverged latch halts dispatches'
      );
    if (d.rev <= 0 || (d.liveBefore > 0 && d.rev <= d.liveBefore))
      return violation(
        'dispatch',
        `dispatched ${d.app} rev ${d.rev} <= live ${d.liveBefore}`,
        'never older than live'
      );
    if (d.inFlightAppsBefore.includes(d.app))
      return violation(
        'dispatch',
        `dispatched ${d.app} while already in flight`,
        'at most one in flight per app'
      );
    if (d.inFlightAppsBefore.length >= ORACLE_CONSTANTS.maxConcurrent)
      return violation(
        'dispatch',
        `dispatched ${d.app} above cap ${ORACLE_CONSTANTS.maxConcurrent}`,
        'bounded global concurrency'
      );
    const chosenEntry = d.readyBefore.find((r) => r.app === d.app);
    const minPrio = Math.min(...d.readyBefore.map((r) => r.effectivePriority));
    if (chosenEntry && chosenEntry.effectivePriority > minPrio)
      return violation(
        'dispatch',
        `dispatched P${chosenEntry.effectivePriority} ${d.app} ahead of ready P${minPrio}`,
        'priority P0 > P1 > P2'
      );
  }

  for (let i = 1; i < snapshots.length; i++) {
    const prev = snapshots[i - 1]!;
    const curr = snapshots[i]!;
    for (const app of APPS) {
      const p = prev.apps[app];
      const c = curr.apps[app];
      if (
        p.inFlightRev !== null &&
        c.inFlightRev !== null &&
        p.inFlightRev !== c.inFlightRev
      )
        return violation(
          'snapshot',
          `${app} inFlight changed directly from ${p.inFlightRev} to ${c.inFlightRev}`,
          'no preemption'
        );
      if (
        c.queuedRev !== null &&
        c.queuedRev !== p.queuedRev &&
        c.liveRev > 0 &&
        c.queuedRev <= c.liveRev
      )
        return violation(
          'snapshot',
          `${app} newly queued rev ${c.queuedRev} <= live ${c.liveRev}`,
          'never requeue older than live'
        );
    }
  }

  const succeededCounts = new Map<string, number>();
  for (const c of completions) {
    if (c.applied && c.outcome === 'succeeded') {
      // One dispatch succeeds once. A run that ends green without a live
      // advance is retried on purpose: same rev, but a new dispatch.
      const key = `${c.app}:${c.rev} dispatched at step ${c.dispatchStep}`;
      const next = (succeededCounts.get(key) ?? 0) + 1;
      succeededCounts.set(key, next);
      if (next > 1)
        return violation(
          'complete',
          `${key} completed succeeded ${next} times`,
          'duplicate deliveries complete once'
        );
    }
  }

  const actualDispatches = dispatches.map(({ step, app, rev }) => ({
    step,
    app,
    rev,
  }));
  if (JSON.stringify(actualDispatches) !== JSON.stringify(expected.dispatches))
    return violation(
      'dispatch',
      'dispatch sequence mismatch against independent model',
      'newest supersedes',
      { actual: actualDispatches, expected: expected.dispatches }
    );

  const finalSnap = snapshots.at(-1);
  if (finalSnap) {
    for (const app of APPS) {
      const obs = finalSnap.apps[app];
      const exp = expected.finalApps[app];
      if (
        obs.liveRev !== exp.live ||
        obs.inFlightRev !== exp.inFlight ||
        obs.queuedRev !== exp.queued ||
        obs.blockedByEnv !== exp.blockedByEnv ||
        obs.liveDiverged !== exp.liveDiverged
      )
        return violation(
          'snapshot',
          `final state mismatch for ${app}`,
          'newest supersedes',
          { actual: obs, expected: exp }
        );
      // GH-8471: the store epoch must count EVERY diverged observation, as
      // the model's does; a missed bump lets a stale proof clear the latch.
      if (obs.liveDivergedEpoch !== exp.liveDivergedEpoch)
        return violation(
          'snapshot',
          `diverged epoch mismatch for ${app}`,
          'diverged latch halts dispatches',
          { actual: obs, expected: exp }
        );
    }
  }

  return pass;
}
