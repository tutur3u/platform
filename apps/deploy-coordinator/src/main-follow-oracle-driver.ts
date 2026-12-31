/**
 * Production driver for the Main-Follow law-based oracle property test.
 */
import type { Observation } from '@tanstack/oracles';
import { runMainFollowOperation } from './main-follow-core';
import {
  APPS,
  type CompletionEvent,
  type DispatchEvent,
  type History,
  INDEPENDENT_PRIORITY,
  ORACLE_CONSTANTS,
  type OracleApp,
  type SnapshotObs,
} from './main-follow-oracle-model';
import { effectivePriority } from './main-follow-scheduling';
import { MemoryMainFollowStore } from './main-follow-store';
import type {
  AncestryRelation,
  AppQueueState,
  MainFollowOperation,
} from './main-follow-types';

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

export function driver(
  history: History,
  observe: (checkpoint: string, value: unknown) => void
) {
  const store = new MemoryMainFollowStore();
  const lastCompleted = new Map<
    OracleApp,
    { id: string; rev: number; dispatchStep: number }
  >();
  const inFlightStep = new Map<OracleApp, number>();
  let now = ORACLE_CONSTANTS.baseTime;

  const call = (op: MainFollowOperation, ts: number) =>
    runMainFollowOperation(store, (w) => w(), op, ts);

  const snapshot = (ts: number) => {
    const res = call({ op: 'status' }, ts);
    if (!res.ok) throw new Error(res.code);
    return res.value as { meta: { stopped: boolean }; apps: AppQueueState[] };
  };

  for (const [stepIdx, step] of history.steps.entries()) {
    now += step.kind === 'settle_timeouts' ? step.advanceMs : 1000;
    const before = snapshot(now);
    const byApp = new Map(before.apps.map((e) => [e.app, e]));

    if (step.kind === 'stop') {
      call({ op: 'stop', actor: 'oracle', reason: 'stop' }, now);
    } else if (step.kind === 'resume') {
      call({ op: 'resume' }, now);
    } else if (step.kind === 'env_stop') {
      call({ op: 'notifyEnvEvent', app: step.app, kind: 'env_stopped' }, now);
    } else if (step.kind === 'env_sync_resume') {
      call(
        { op: 'syncLive', app: step.app, liveSha: null, envStopped: false },
        now
      );
    } else if (step.kind === 'live_advance') {
      const entry = byApp.get(step.app);
      const curLive = shaToRev(entry?.liveSha ?? null);
      const curInf = entry?.inFlight ? shaToRev(entry.inFlight.sha) : 0;
      const curQueued = entry?.queued ? shaToRev(entry.queued.sha) : 0;
      const nextRev = Math.max(curLive, curInf, curQueued) + 1;
      call({ op: 'syncLive', app: step.app, liveSha: revToSha(nextRev) }, now);
    } else if (step.kind === 'resolve_diverged') {
      const epoch = byApp.get(step.app)?.liveDivergedEpoch ?? 0;
      call(
        {
          op: 'resolveLiveDiverged',
          app: step.app,
          actor: 'oracle',
          operator: 'oracle',
          reason: 'oracle resolution',
          // One ACK clears one epoch: every resolution uses a fresh id.
          ackId: `ORACLE-ACK-${stepIdx}`,
          expectedEpoch: epoch + step.epochOffset,
        },
        now
      );
    } else if (step.kind === 'enqueue') {
      const entry = byApp.get(step.app);
      const epoch = entry?.liveDivergedEpoch ?? 0;
      const liveRev = shaToRev(entry?.liveSha ?? null);
      const inFlightRev = shaToRev(entry?.inFlight?.sha ?? null);
      const queuedRev = shaToRev(entry?.queued?.sha ?? null);
      call(
        {
          op: 'enqueue',
          sha: revToSha(step.rev),
          items: [
            {
              app: step.app,
              affectedSinceLastFailure: step.affecting,
              ancestry: {
                vsLive: compareRevs(liveRev, step.rev),
                vsInFlight: compareRevs(inFlightRev, step.rev),
                vsQueued: compareRevs(queuedRev, step.rev),
                expectedLiveSha: entry?.liveSha ?? null,
                expectedInFlightSha: entry?.inFlight?.sha ?? null,
                expectedQueuedSha: entry?.queued?.sha ?? null,
                expectedLiveDivergedEpoch: epoch + (step.epochOffset ?? 0),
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
            !a.held &&
            !a.blockedByEnv &&
            !a.liveDiverged &&
            a.inFlight === null &&
            a.queued !== null &&
            a.queued.attempts < ORACLE_CONSTANTS.maxRetries &&
            a.queued.nextAttemptAt <= now
        )
        .map((a) => ({
          app: a.app as OracleApp,
          effectivePriority: effectivePriority(a, now),
        }));
      const claimedRes = call({ op: 'claim', maxCount: 1 }, now);
      if (claimedRes.ok) {
        const val = claimedRes.value as {
          decision: string;
          claimed: Array<{ app: OracleApp; sha: string; dispatchId: string }>;
        };
        const first = val.claimed[0];
        if (val.decision === 'claimed' && first) {
          inFlightStep.set(first.app, stepIdx);
          if (step.confirm) {
            call(
              {
                op: 'confirm',
                app: first.app,
                dispatchId: first.dispatchId,
                runId: 1000 + stepIdx,
              },
              now
            );
          }
          const rev = shaToRev(first.sha);
          const beforeEntry = byApp.get(first.app);
          observe('dispatch', {
            step: stepIdx,
            app: first.app,
            rev,
            liveBefore: shaToRev(beforeEntry?.liveSha ?? null),
            inFlightAppsBefore: before.apps
              .filter((a) => a.inFlight !== null)
              .map((a) => a.app as OracleApp),
            readyBefore,
            stoppedBefore: before.meta.stopped,
            blockedByEnvBefore: beforeEntry?.blockedByEnv ?? false,
            liveDivergedBefore: beforeEntry?.liveDiverged ?? false,
          } satisfies DispatchEvent);
        }
      }
    } else if (step.kind === 'fail') {
      const entry = byApp.get(step.app);
      if (entry?.inFlight) {
        call(
          {
            op: 'fail',
            app: step.app,
            dispatchId: entry.inFlight.dispatchId,
            reason: `FAIL_${step.mode.toUpperCase()}`,
            ambiguous: step.mode === 'ambiguous',
            rateLimited: step.mode === 'rate_limited',
            retryAfterMs:
              step.mode === 'rate_limited'
                ? ORACLE_CONSTANTS.rateLimitDelayMs
                : undefined,
            authFailure: false,
          },
          now
        );
      }
    } else if (step.kind === 'report') {
      const entry = byApp.get(step.app);
      if (entry?.inFlight) {
        const rev = shaToRev(entry.inFlight.sha);
        const dispatchId = entry.inFlight.dispatchId;
        const dispatchStep = inFlightStep.get(step.app)!;
        const res = call(
          {
            op: 'report',
            app: step.app,
            dispatchId,
            outcome: step.outcome,
            runId: 2000 + stepIdx,
            reason: step.outcome === 'succeeded' ? null : step.outcome,
          },
          now
        );
        const applied =
          res.ok && Boolean((res.value as { applied?: boolean }).applied);
        if (applied)
          lastCompleted.set(step.app, { id: dispatchId, rev, dispatchStep });
        observe('complete', {
          step: stepIdx,
          dispatchStep,
          app: step.app,
          rev,
          outcome: step.outcome,
          applied,
        } satisfies CompletionEvent);
      }
    } else if (step.kind === 'complete') {
      const entry = byApp.get(step.app);
      if (entry?.inFlight) {
        const rev = shaToRev(entry.inFlight.sha);
        const dispatchId = entry.inFlight.dispatchId;
        const dispatchStep = inFlightStep.get(step.app)!;
        const res = call(
          {
            op: 'notifyEnvEvent',
            app: step.app,
            kind: 'completed',
            sha: entry.inFlight.sha,
            outcome: step.outcome,
          },
          now
        );
        const applied =
          res.ok && Boolean((res.value as { applied?: boolean }).applied);
        if (applied)
          lastCompleted.set(step.app, { id: dispatchId, rev, dispatchStep });
        observe('complete', {
          step: stepIdx,
          dispatchStep,
          app: step.app,
          rev,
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
            runId: 3000 + stepIdx,
            reason: null,
          },
          now
        );
        const applied =
          res.ok && Boolean((res.value as { applied?: boolean }).applied);
        observe('complete', {
          step: stepIdx,
          dispatchStep: prev.dispatchStep,
          app: step.app,
          rev: prev.rev,
          outcome: step.outcome,
          applied,
        } satisfies CompletionEvent);
      }
    } else if (step.kind === 'settle_timeouts') {
      call({ op: 'settleTimeouts' }, now);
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
              blockedByEnv: entry?.blockedByEnv ?? false,
              liveDiverged: entry?.liveDiverged ?? false,
              liveDivergedEpoch: entry?.liveDivergedEpoch ?? 0,
            },
          ];
        })
      ) as SnapshotObs['apps'],
    } satisfies SnapshotObs);
  }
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
    if (step.kind === 'enqueue' && prev && curr) {
      const p = prev.apps[step.app];
      const c = curr.apps[step.app];
      if (step.rev <= 0 && p.liveRev > 0 && c.liveDiverged)
        states.add('diverged delivery latched');
      if (
        step.rev <= 0 &&
        p.liveDiverged &&
        c.liveDivergedEpoch === p.liveDivergedEpoch + 1
      )
        states.add('repeat diverged observation bumped epoch');
      if (p.liveDiverged && c.liveDiverged && step.rev > p.liveRev) {
        if (step.epochOffset === -1)
          states.add('pre-divergence ahead proof kept latch');
        if (step.epochOffset === 1)
          states.add('future-epoch ahead proof kept latch');
      }
      if (p.liveDiverged && !c.liveDiverged)
        states.add('post-divergence ahead proof cleared latch');
    }
    if (step.kind === 'live_advance' && prev && curr) {
      if (prev.apps[step.app].liveDiverged && curr.apps[step.app].liveDiverged)
        states.add('live change kept latch');
    }
    if (step.kind === 'resolve_diverged' && prev && curr) {
      const p = prev.apps[step.app];
      const c = curr.apps[step.app];
      if (p.liveDiverged && c.liveDiverged && step.epochOffset !== 0)
        states.add('wrong-epoch resolution refused');
      if (p.liveDiverged && !c.liveDiverged)
        states.add('operator resolution cleared latch');
    }
    if (step.kind === 'duplicate_complete') {
      const ev = completions.find((c) => c.step === idx);
      if (ev && !ev.applied) states.add('duplicate completion ignored');
    }
    if (step.kind === 'stop') states.add('stop fence activated');
    if (step.kind === 'fail' && prev && curr) {
      if (prev.apps[step.app].inFlightRev !== null) {
        states.add(`fail_${step.mode}`);
      }
    }
    if (step.kind === 'report' && prev && curr) {
      const p = prev.apps[step.app];
      const c = curr.apps[step.app];
      if (p.inFlightRev !== null) {
        states.add(`report_${step.outcome}`);
        if (
          p.liveRev > p.inFlightRev &&
          c.inFlightRev === null &&
          c.queuedRev === null
        )
          states.add('live advance blocked stale requeue');
      }
    }
    if (step.kind === 'settle_timeouts' && prev && curr) {
      for (const app of APPS) {
        if (
          prev.apps[app].inFlightRev !== null &&
          curr.apps[app].inFlightRev === null
        )
          states.add('timeout settled');
      }
    }
    if (step.kind === 'env_sync_resume' && prev && curr) {
      if (prev.apps[step.app].blockedByEnv && !curr.apps[step.app].blockedByEnv)
        states.add('env unblock reconciled');
    }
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
