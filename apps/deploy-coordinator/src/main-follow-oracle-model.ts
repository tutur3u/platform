/**
 * Independent reference model, driver, law checker, and state coverage
 * tracker for the Main-Follow queue state machine.
 *
 * Zero production logic is imported into the reference model: commits on `main`
 * form a totally ordered linear ancestry chain 1 < 2 < ... < N plus diverged 0.
 */
import { type Observation, pass, violation } from '@tanstack/oracles';
import { runMainFollowOperation } from './main-follow-core';
import { MemoryMainFollowStore } from './main-follow-store';
import type {
  AncestryRelation,
  AppQueueState,
  MainFollowOperation,
} from './main-follow-types';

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

const MAX_CONCURRENT = 4;
const RESERVED_P0_SLOTS = 1;
const DET_BACKOFF_BASE_MS = 15 * 60_000;
const DET_BACKOFF_MAX_MS = 6 * 60 * 60_000;
const BASE_TIME = Date.UTC(2026, 11, 16, 12, 0, 0);

export type Step =
  | { kind: 'enqueue'; app: OracleApp; rev: number; affecting?: boolean }
  | { kind: 'claim' }
  | { kind: 'complete'; app: OracleApp; outcome: 'succeeded' | 'failed' }
  | {
      kind: 'duplicate_complete';
      app: OracleApp;
      outcome: 'succeeded' | 'failed';
    }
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
  readyBefore: Array<{ app: OracleApp; priority: number }>;
  stoppedBefore: boolean;
}

export interface CompletionEvent {
  step: number;
  app: OracleApp;
  rev: number;
  outcome: 'succeeded' | 'failed';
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
    }
  >;
}

const revToSha = (rev: number) =>
  rev === 0 ? 'd'.repeat(40) : rev.toString(16).padStart(40, '0');

const shaToRev = (sha: string | null): number => {
  if (!sha) return 0;
  if (sha === 'd'.repeat(40)) return -1;
  return Number.parseInt(sha, 16);
};

function compareRevs(baseRev: number, candidateRev: number): AncestryRelation {
  if (candidateRev <= 0) return 'diverged';
  if (baseRev === 0) return 'none';
  if (baseRev < 0) return 'diverged';
  if (candidateRev === baseRev) return 'identical';
  return candidateRev > baseRev ? 'ahead' : 'behind';
}

interface ModelApp {
  live: number;
  inFlight: number | null;
  inFlightStartedAt: number;
  queued: number | null;
  enqueuedAt: number;
  nextAttemptAt: number;
  detFailures: number;
}

export interface ExpectedModel {
  dispatches: Array<{ step: number; app: OracleApp; rev: number }>;
  finalApps: Record<
    OracleApp,
    { live: number; inFlight: number | null; queued: number | null }
  >;
}

export function model(history: History): ExpectedModel {
  let stopped = false;
  const state: Record<OracleApp, ModelApp> = Object.fromEntries(
    APPS.map((app) => [
      app,
      {
        live: 0,
        inFlight: null,
        inFlightStartedAt: 0,
        queued: null,
        enqueuedAt: 0,
        nextAttemptAt: 0,
        detFailures: 0,
      },
    ])
  ) as Record<OracleApp, ModelApp>;
  const dispatches: Array<{ step: number; app: OracleApp; rev: number }> = [];

  for (const [stepIdx, step] of history.steps.entries()) {
    const now = BASE_TIME + stepIdx * 1000;
    if (step.kind === 'stop') {
      stopped = true;
      continue;
    }
    if (step.kind === 'resume') {
      stopped = false;
      continue;
    }
    if (step.kind === 'enqueue') {
      const a = state[step.app];
      if (step.rev <= 0) continue;
      if (a.live > 0 && step.rev <= a.live) continue;
      if (a.inFlight !== null && step.rev <= a.inFlight) continue;
      if (a.queued !== null && step.rev <= a.queued) continue;
      const hasBackoff =
        a.detFailures > 0 && a.queued !== null && a.nextAttemptAt > now;
      const resetBackoff = step.affecting === true || !hasBackoff;
      a.queued = step.rev;
      if (resetBackoff) {
        a.enqueuedAt = now;
        a.nextAttemptAt = now;
        a.detFailures = 0;
      }
      continue;
    }
    if (step.kind === 'claim') {
      if (stopped) continue;
      const inFlightApps = APPS.filter((app) => state[app].inFlight !== null);
      if (inFlightApps.length >= MAX_CONCURRENT) continue;
      const nonP0InFlight = inFlightApps.filter(
        (app) => INDEPENDENT_PRIORITY[app] > 0
      ).length;
      const nonP0Allowed = nonP0InFlight < MAX_CONCURRENT - RESERVED_P0_SLOTS;
      const ready = APPS.filter(
        (app) =>
          state[app].inFlight === null &&
          state[app].queued !== null &&
          state[app].nextAttemptAt <= now &&
          (INDEPENDENT_PRIORITY[app] === 0 || nonP0Allowed)
      ).sort(
        (a, b) =>
          INDEPENDENT_PRIORITY[a] - INDEPENDENT_PRIORITY[b] ||
          state[a].enqueuedAt - state[b].enqueuedAt ||
          a.localeCompare(b)
      );
      const chosen = ready[0];
      if (!chosen) continue;
      const a = state[chosen];
      const rev = a.queued!;
      if (a.live > 0 && rev <= a.live) {
        a.queued = null;
        continue;
      }
      a.inFlight = rev;
      a.inFlightStartedAt = now;
      a.queued = null;
      dispatches.push({ step: stepIdx, app: chosen, rev });
      continue;
    }
    if (step.kind === 'complete') {
      const a = state[step.app];
      if (a.inFlight === null) continue;
      const rev = a.inFlight;
      a.inFlight = null;
      if (step.outcome === 'succeeded') {
        a.live = rev;
        a.detFailures = 0;
        if (a.queued === rev) a.queued = null;
      } else {
        a.detFailures += 1;
        const delay = Math.min(
          DET_BACKOFF_MAX_MS,
          DET_BACKOFF_BASE_MS * 2 ** (a.detFailures - 1)
        );
        if (a.queued === null) {
          a.queued = rev;
          a.enqueuedAt = a.inFlightStartedAt;
          a.nextAttemptAt = now + delay;
        }
      }
      continue;
    }
  }

  return {
    dispatches,
    finalApps: Object.fromEntries(
      APPS.map((app) => [
        app,
        {
          live: state[app].live,
          inFlight: state[app].inFlight,
          queued: state[app].queued,
        },
      ])
    ) as ExpectedModel['finalApps'],
  };
}

export function driver(
  history: History,
  observe: (checkpoint: string, value: unknown) => void
) {
  const store = new MemoryMainFollowStore();
  const activeDispatch = new Map<OracleApp, { id: string; rev: number }>();
  const lastCompleted = new Map<OracleApp, { id: string; rev: number }>();

  const call = (op: MainFollowOperation, now: number) =>
    runMainFollowOperation(store, (w) => w(), op, now);

  const snapshot = (now: number) => {
    const res = call({ op: 'status' }, now);
    if (!res.ok) throw new Error(res.code);
    return res.value as { meta: { stopped: boolean }; apps: AppQueueState[] };
  };

  for (const [stepIdx, step] of history.steps.entries()) {
    const now = BASE_TIME + stepIdx * 1000;
    const before = snapshot(now);
    const byApp = new Map(before.apps.map((e) => [e.app, e]));

    if (step.kind === 'stop') {
      call({ op: 'stop', actor: 'oracle', reason: 'stop' }, now);
    } else if (step.kind === 'resume') {
      call({ op: 'resume' }, now);
    } else if (step.kind === 'enqueue') {
      const entry = byApp.get(step.app);
      const liveRev = shaToRev(entry?.liveSha ?? null);
      const inFlightRev = shaToRev(entry?.inFlight?.sha ?? null);
      const queuedRev = shaToRev(entry?.queued?.sha ?? null);
      const rev = step.rev;
      call(
        {
          op: 'enqueue',
          sha: revToSha(rev),
          items: [
            {
              app: step.app,
              affectedSinceLastFailure: step.affecting === true,
              ancestry: {
                vsLive: compareRevs(liveRev, rev),
                vsInFlight: compareRevs(inFlightRev, rev),
                vsQueued: compareRevs(queuedRev, rev),
              },
            },
          ],
        },
        now
      );
    } else if (step.kind === 'claim') {
      const readyBefore = before.apps
        .filter(
          (a) =>
            a.inFlight === null &&
            a.queued !== null &&
            a.queued.nextAttemptAt <= now
        )
        .map((a) => ({ app: a.app as OracleApp, priority: a.priority }));
      const claimedRes = call({ op: 'claim', maxCount: 1 }, now);
      if (claimedRes.ok) {
        const val = claimedRes.value as {
          decision: string;
          claimed: Array<{ app: OracleApp; sha: string; dispatchId: string }>;
        };
        const first = val.claimed[0];
        if (val.decision === 'claimed' && first) {
          call(
            {
              op: 'confirm',
              app: first.app,
              dispatchId: first.dispatchId,
              runId: 1000 + stepIdx,
            },
            now
          );
          const rev = shaToRev(first.sha);
          activeDispatch.set(first.app, { id: first.dispatchId, rev });
          observe('dispatch', {
            step: stepIdx,
            app: first.app,
            rev,
            liveBefore: shaToRev(byApp.get(first.app)?.liveSha ?? null),
            inFlightAppsBefore: before.apps
              .filter((a) => a.inFlight !== null)
              .map((a) => a.app as OracleApp),
            readyBefore,
            stoppedBefore: before.meta.stopped,
          } satisfies DispatchEvent);
        }
      }
    } else if (step.kind === 'complete') {
      const active = activeDispatch.get(step.app);
      if (active) {
        // N2: Authoritative <app>:production completion sets liveSha; failed triggers N6 backoff.
        const res = call(
          {
            op: 'notifyEnvEvent',
            app: step.app,
            kind: 'completed',
            sha: revToSha(active.rev),
            outcome: step.outcome,
          },
          now
        );
        const applied =
          res.ok && Boolean((res.value as { applied?: boolean }).applied);
        if (applied) {
          activeDispatch.delete(step.app);
          lastCompleted.set(step.app, active);
        }
        observe('complete', {
          step: stepIdx,
          app: step.app,
          rev: active.rev,
          outcome: step.outcome,
          applied,
        } satisfies CompletionEvent);
      }
    } else if (step.kind === 'duplicate_complete') {
      const prev = lastCompleted.get(step.app);
      if (prev) {
        const res = call(
          {
            op: 'report',
            app: step.app,
            dispatchId: prev.id,
            outcome: step.outcome,
            runId: 1000 + stepIdx,
            reason: null,
          },
          now
        );
        const applied =
          res.ok && Boolean((res.value as { applied?: boolean }).applied);
        observe('complete', {
          step: stepIdx,
          app: step.app,
          rev: prev.rev,
          outcome: step.outcome,
          applied,
        } satisfies CompletionEvent);
      }
    }

    const after = snapshot(now);
    const afterByApp = new Map(after.apps.map((e) => [e.app, e]));
    observe('snapshot', {
      step: stepIdx,
      stopped: after.meta.stopped,
      apps: Object.fromEntries(
        APPS.map((app) => {
          const entry = afterByApp.get(app);
          return [
            app,
            {
              liveRev: shaToRev(entry?.liveSha ?? null),
              inFlightRev: entry?.inFlight
                ? shaToRev(entry.inFlight.sha)
                : null,
              queuedRev: entry?.queued ? shaToRev(entry.queued.sha) : null,
            },
          ];
        })
      ) as SnapshotObs['apps'],
    } satisfies SnapshotObs);
  }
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
    if (d.inFlightAppsBefore.length >= MAX_CONCURRENT)
      return violation(
        'dispatch',
        `dispatched ${d.app} above cap ${MAX_CONCURRENT}`,
        'bounded global concurrency'
      );
    const minPrio = Math.min(
      ...d.readyBefore.map((r) => INDEPENDENT_PRIORITY[r.app])
    );
    if (INDEPENDENT_PRIORITY[d.app] > minPrio)
      return violation(
        'dispatch',
        `dispatched P${INDEPENDENT_PRIORITY[d.app]} ${d.app} ahead of ready P${minPrio}`,
        'priority P0 > P1 > P2'
      );
  }

  for (let i = 1; i < snapshots.length; i++) {
    const prev = snapshots[i - 1]!;
    const curr = snapshots[i]!;
    for (const app of APPS) {
      const p = prev.apps[app].inFlightRev;
      const c = curr.apps[app].inFlightRev;
      if (p !== null && c !== null && p !== c)
        return violation(
          'snapshot',
          `${app} inFlight changed directly from ${p} to ${c}`,
          'no preemption'
        );
    }
  }

  const succeededCounts = new Map<string, number>();
  for (const c of completions) {
    if (c.applied && c.outcome === 'succeeded') {
      const key = `${c.app}:${c.rev}`;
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
        obs.queuedRev !== exp.queued
      )
        return violation(
          'snapshot',
          `final state mismatch for ${app}`,
          'newest supersedes',
          { actual: obs, expected: exp }
        );
    }
  }

  return pass;
}

export function reached(
  history: History,
  trace: ReadonlyArray<Observation>
): Set<string> {
  const states = new Set<string>();
  const dispatches = trace
    .filter((o) => o.checkpoint === 'dispatch')
    .map((o) => o.value as DispatchEvent);
  const completions = trace
    .filter((o) => o.checkpoint === 'complete')
    .map((o) => o.value as CompletionEvent);
  const snapshots = trace
    .filter((o) => o.checkpoint === 'snapshot')
    .map((o) => o.value as SnapshotObs);

  for (const [idx, step] of history.steps.entries()) {
    const prev = idx > 0 ? snapshots[idx - 1] : undefined;
    const curr = snapshots[idx];
    if (step.kind === 'enqueue' && prev && curr) {
      const p = prev.apps[step.app];
      const c = curr.apps[step.app];
      if (
        p.queuedRev !== null &&
        c.queuedRev !== null &&
        c.queuedRev > p.queuedRev
      )
        states.add('newest superseded queued');
      if (
        p.inFlightRev !== null &&
        c.inFlightRev === p.inFlightRev &&
        c.queuedRev !== null
      )
        states.add('queued behind in-flight without preemption');
      if (p.liveRev > 0 && step.rev <= p.liveRev && c.queuedRev === p.queuedRev)
        states.add('rejected older than live');
      if (p.queuedRev === step.rev) states.add('duplicate enqueue ignored');
      if (prev.stopped && c.queuedRev === step.rev && step.rev > 0)
        states.add('enqueued while stopped without dropping');
    }
    if (step.kind === 'duplicate_complete') {
      const ev = completions.find((c) => c.step === idx);
      if (ev && !ev.applied) states.add('duplicate completion ignored');
    }
    if (step.kind === 'stop') states.add('stop fence activated');
  }
  if (
    dispatches.some(
      (d) =>
        INDEPENDENT_PRIORITY[d.app] === 0 &&
        d.readyBefore.some((r) => INDEPENDENT_PRIORITY[r.app] > 0)
    )
  )
    states.add('P0 dispatched ahead of lower priority');
  return states;
}
