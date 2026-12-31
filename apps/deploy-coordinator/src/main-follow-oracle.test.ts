/**
 * Law-based oracle property test for the Main-Follow queue state machine.
 */
import { type ConstructedHistory, oracleProperty } from '@tanstack/oracles';
import fc from 'fast-check';
import { driver, reached } from './main-follow-oracle-driver';
import {
  APPS,
  type CompletionEvent,
  check,
  type DispatchEvent,
  type FailMode,
  type History,
  model,
  type OracleApp,
  type ReportOutcome,
  type SnapshotObs,
  type Step,
} from './main-follow-oracle-model';

// GH-8471: built per app set, so one history branch can focus on a single
// app where latch, epoch and resolution steps actually meet; `focus` also
// raises the latch-step weights there.
const makeStepArb = (
  apps: ReadonlyArray<OracleApp>,
  focus = false
): fc.Arbitrary<Step> =>
  fc.oneof(
    {
      weight: 7,
      arbitrary: fc.record({
        kind: fc.constant('enqueue' as const),
        app: fc.constantFrom(...apps),
        rev: fc.integer({ min: 0, max: 6 }),
        affecting: fc.boolean(),
      }),
    },
    {
      // GH-8471: diverged deliveries, so latches and repeat observations
      // (epoch bumps) are common, not a 1-in-7 side effect of the branch above.
      weight: focus ? 5 : 2,
      arbitrary: fc.record({
        kind: fc.constant('enqueue' as const),
        app: fc.constantFrom(...apps),
        rev: fc.constant(0),
        affecting: fc.boolean(),
      }),
    },
    {
      // GH-8471: proofs echoing a pre-divergence (-1) or never-issued (+1) epoch.
      weight: focus ? 5 : 3,
      arbitrary: fc.record({
        kind: fc.constant('enqueue' as const),
        app: fc.constantFrom(...apps),
        rev: fc.integer({ min: 0, max: 6 }),
        affecting: fc.boolean(),
        epochOffset: fc.constantFrom(-1 as const, 1 as const),
      }),
    },
    {
      weight: focus ? 5 : 3,
      arbitrary: fc.record({
        kind: fc.constant('resolve_diverged' as const),
        app: fc.constantFrom(...apps),
        epochOffset: fc.constantFrom(-1 as const, 0 as const, 1 as const),
      }),
    },
    {
      weight: 5,
      arbitrary: fc.record({
        kind: fc.constant('claim' as const),
        confirm: fc.boolean(),
      }),
    },
    {
      weight: 3,
      arbitrary: fc.record({
        kind: fc.constant('fail' as const),
        app: fc.constantFrom(...apps),
        mode: fc.constantFrom<FailMode>(
          'transient',
          'rate_limited',
          'ambiguous'
        ),
      }),
    },
    {
      weight: 4,
      arbitrary: fc.record({
        kind: fc.constant('report' as const),
        app: fc.constantFrom(...apps),
        outcome: fc.constantFrom<ReportOutcome>(
          'succeeded',
          'failed',
          'cancelled',
          'infra_failed'
        ),
      }),
    },
    {
      weight: 4,
      arbitrary: fc.record({
        kind: fc.constant('complete' as const),
        app: fc.constantFrom(...apps),
        outcome: fc.constantFrom('succeeded' as const, 'failed' as const),
      }),
    },
    {
      weight: 2,
      arbitrary: fc.record({
        kind: fc.constant('duplicate_complete' as const),
        app: fc.constantFrom(...apps),
        outcome: fc.constantFrom('succeeded' as const, 'failed' as const),
      }),
    },
    {
      weight: 2,
      arbitrary: fc.record({
        kind: fc.constant('live_advance' as const),
        app: fc.constantFrom(...apps),
      }),
    },
    {
      weight: 1,
      arbitrary: fc.record({
        kind: fc.constant('env_stop' as const),
        app: fc.constantFrom(...apps),
      }),
    },
    {
      weight: 2,
      arbitrary: fc.record({
        kind: fc.constant('env_sync_resume' as const),
        app: fc.constantFrom(...apps),
      }),
    },
    {
      weight: 2,
      arbitrary: fc.record({
        kind: fc.constant('settle_timeouts' as const),
        advanceMs: fc.constantFrom(60_000, 11 * 60_000, 96 * 60_000),
      }),
    },
    {
      weight: 1,
      arbitrary: fc.record({ kind: fc.constant('stop' as const) }),
    },
    {
      weight: 1,
      arbitrary: fc.record({ kind: fc.constant('resume' as const) }),
    }
  );

const historiesArb: fc.Arbitrary<History> = fc.oneof(
  {
    weight: 3,
    arbitrary: fc.record({
      steps: fc.array(makeStepArb(APPS), { minLength: 1, maxLength: 35 }),
    }),
  },
  {
    // GH-8471: single-app histories that start from a known live SHA, so
    // latch, repeat-diverged, stale/future epoch proofs and resolutions hit
    // the same app often. Every step still comes from the step arbitrary.
    weight: 2,
    arbitrary: fc
      .array(makeStepArb(['calendar'], true), {
        minLength: 1,
        maxLength: 34,
      })
      .map((steps): History => ({
        steps: [{ kind: 'live_advance', app: 'calendar' }, ...steps],
      })),
  }
);

const constructed: ReadonlyArray<ConstructedHistory<History>> = [
  {
    name: 'supersede_and_no_preemption',
    enters: [
      'newest superseded queued',
      'queued behind in-flight without preemption',
      'rejected older than live',
      'duplicate completion ignored',
    ],
    build: () => ({
      steps: [
        { kind: 'enqueue', app: 'calendar', rev: 1, affecting: true },
        { kind: 'claim', confirm: true },
        { kind: 'enqueue', app: 'calendar', rev: 2, affecting: true },
        { kind: 'enqueue', app: 'calendar', rev: 4, affecting: true },
        { kind: 'enqueue', app: 'calendar', rev: 3, affecting: true },
        { kind: 'complete', app: 'calendar', outcome: 'succeeded' },
        { kind: 'duplicate_complete', app: 'calendar', outcome: 'succeeded' },
        { kind: 'enqueue', app: 'calendar', rev: 1, affecting: true },
        { kind: 'claim', confirm: true },
        { kind: 'complete', app: 'calendar', outcome: 'succeeded' },
        { kind: 'enqueue', app: 'calendar', rev: 2, affecting: true },
        { kind: 'enqueue', app: 'calendar', rev: 4, affecting: true },
      ],
    }),
  },
  {
    name: 'priority_and_stop_records_enqueue',
    enters: [
      'duplicate enqueue ignored',
      'enqueued while stopped without dropping',
      'stop fence activated',
      'P0 dispatched ahead of lower priority',
    ],
    build: () => ({
      steps: [
        { kind: 'enqueue', app: 'mastermind', rev: 1, affecting: true },
        { kind: 'enqueue', app: 'tasks', rev: 1, affecting: true },
        { kind: 'enqueue', app: 'roadmap', rev: 1, affecting: true },
        { kind: 'enqueue', app: 'roadmap', rev: 1, affecting: true },
        { kind: 'claim', confirm: true },
        { kind: 'stop' },
        { kind: 'enqueue', app: 'apps', rev: 2, affecting: true },
        { kind: 'claim', confirm: true },
        { kind: 'resume' },
        { kind: 'claim', confirm: true },
      ],
    }),
  },
  {
    name: 'fail_report_timeouts_and_external_live_advance',
    enters: [
      'fail_transient',
      'fail_rate_limited',
      'fail_ambiguous',
      'report_succeeded',
      'report_failed',
      'report_cancelled',
      'report_infra_failed',
      'live advance blocked stale requeue',
      'timeout settled',
      'env unblock reconciled',
    ],
    build: () => ({
      steps: [
        // Fail transient + rate_limited + ambiguous + confirm timeout
        { kind: 'enqueue', app: 'calendar', rev: 1, affecting: true },
        { kind: 'claim', confirm: false },
        { kind: 'fail', app: 'calendar', mode: 'transient' },
        { kind: 'settle_timeouts', advanceMs: 60_000 },
        { kind: 'claim', confirm: false },
        { kind: 'fail', app: 'calendar', mode: 'rate_limited' },
        { kind: 'settle_timeouts', advanceMs: 11 * 60_000 },
        { kind: 'claim', confirm: false },
        { kind: 'fail', app: 'calendar', mode: 'ambiguous' },
        { kind: 'settle_timeouts', advanceMs: 11 * 60_000 },
        // All 4 report outcomes
        { kind: 'claim', confirm: true },
        { kind: 'report', app: 'calendar', outcome: 'cancelled' },
        { kind: 'settle_timeouts', advanceMs: 11 * 60_000 },
        { kind: 'claim', confirm: true },
        { kind: 'report', app: 'calendar', outcome: 'infra_failed' },
        { kind: 'settle_timeouts', advanceMs: 11 * 60_000 },
        { kind: 'claim', confirm: true },
        { kind: 'report', app: 'calendar', outcome: 'failed' },
        { kind: 'enqueue', app: 'calendar', rev: 2, affecting: true },
        { kind: 'claim', confirm: true },
        { kind: 'report', app: 'calendar', outcome: 'succeeded' },
        // HIGH-1: external live advance mid-flight prevents stale requeue
        { kind: 'enqueue', app: 'tasks', rev: 1, affecting: true },
        { kind: 'claim', confirm: true },
        { kind: 'live_advance', app: 'tasks' },
        { kind: 'report', app: 'tasks', outcome: 'failed' },
        // HIGH-2: env_stop blocks dispatch; env_sync_resume unblocks
        { kind: 'env_stop', app: 'roadmap' },
        { kind: 'enqueue', app: 'roadmap', rev: 1, affecting: true },
        { kind: 'claim', confirm: true },
        { kind: 'env_sync_resume', app: 'roadmap' },
        { kind: 'claim', confirm: true },
      ],
    }),
  },
  {
    // GH-8471: diverged latch is fail-closed. A queued SHA already
    // proven ahead does NOT dispatch after a diverged observation; a proof read
    // before the latest divergence never clears it; live changes never clear
    // it; only a post-divergence ahead enqueue or an exact-epoch operator
    // resolution does.
    name: 'diverged_latch_fail_closed',
    enters: [
      'diverged delivery latched',
      'pre-divergence ahead proof kept latch',
      'post-divergence ahead proof cleared latch',
      'future-epoch ahead proof kept latch',
      'live change kept latch',
      'repeat diverged observation bumped epoch',
      'wrong-epoch resolution refused',
      'operator resolution cleared latch',
    ],
    build: () => ({
      steps: [
        { kind: 'enqueue', app: 'calendar', rev: 1, affecting: true },
        { kind: 'claim', confirm: true },
        { kind: 'complete', app: 'calendar', outcome: 'succeeded' },
        { kind: 'enqueue', app: 'calendar', rev: 2, affecting: true },
        { kind: 'enqueue', app: 'calendar', rev: 0, affecting: true },
        { kind: 'claim', confirm: true },
        {
          kind: 'enqueue',
          app: 'calendar',
          rev: 3,
          affecting: true,
          epochOffset: -1,
        },
        { kind: 'claim', confirm: true },
        {
          kind: 'enqueue',
          app: 'calendar',
          rev: 3,
          affecting: true,
          epochOffset: 1,
        },
        { kind: 'claim', confirm: true },
        { kind: 'enqueue', app: 'calendar', rev: 3, affecting: true },
        { kind: 'claim', confirm: true },
        { kind: 'complete', app: 'calendar', outcome: 'succeeded' },
        { kind: 'enqueue', app: 'calendar', rev: 0, affecting: true },
        { kind: 'live_advance', app: 'calendar' },
        { kind: 'enqueue', app: 'calendar', rev: 0, affecting: true },
        { kind: 'resolve_diverged', app: 'calendar', epochOffset: -1 },
        { kind: 'resolve_diverged', app: 'calendar', epochOffset: 1 },
        { kind: 'claim', confirm: true },
        { kind: 'resolve_diverged', app: 'calendar', epochOffset: 0 },
        { kind: 'enqueue', app: 'calendar', rev: 6, affecting: true },
        { kind: 'claim', confirm: true },
      ],
    }),
  },
  {
    // GH-8471 minimal counterexample (seeds -9325444 and 1831482855): a SHA
    // proven ahead and queued must NOT dispatch once a later diverged delivery
    // latches the app.
    name: 'gh8471_minimal_counterexample',
    enters: ['diverged delivery latched'],
    build: () => ({
      steps: [
        { kind: 'live_advance', app: 'mastermind' },
        { kind: 'enqueue', app: 'mastermind', rev: 2, affecting: false },
        { kind: 'enqueue', app: 'mastermind', rev: 0, affecting: false },
        { kind: 'claim', confirm: false },
      ],
    }),
  },
  {
    // Minimal counterexample of seed -1768414796, plus a late duplicate. A run
    // that succeeds without a live advance is dispatched again after a back-off.
    // The repeated report of the first dispatch must not settle the second.
    name: 'same_sha_dispatched_again_after_unconfirmed_success',
    enters: ['report_succeeded', 'duplicate completion ignored'],
    build: () => ({
      steps: [
        { kind: 'enqueue', app: 'mastermind', rev: 1, affecting: false },
        { kind: 'claim', confirm: false },
        { kind: 'report', app: 'mastermind', outcome: 'succeeded' },
        { kind: 'settle_timeouts', advanceMs: 96 * 60_000 },
        { kind: 'claim', confirm: false },
        {
          kind: 'duplicate_complete',
          app: 'mastermind',
          outcome: 'succeeded',
        },
        { kind: 'report', app: 'mastermind', outcome: 'succeeded' },
      ],
    }),
  },
];

oracleProperty({
  id: 'main-follow-queue-laws',
  owns: [
    'src/main-follow-core.ts',
    'src/main-follow-enqueue.ts',
    'src/main-follow-scheduling.ts',
    'src/main-follow-transitions.ts',
  ],
  law: {
    statement:
      'For every app on main, newest SHA by main ancestry supersedes older queued SHAs; no SHA older than, equal to, or diverged from live is ever enqueued, dispatched, or re-queued after live advances; running deploys are never preempted; at most one deploy is in flight per app and at most 4 globally with 1 slot reserved for P0; duplicate deliveries complete at most once; ready dispatches run in effective P0 > P1 > P2 order; fail/report/timeout transitions preserve bounded retries and backoff; blocked environments halt dispatches until reconciled; an active stop fence halts new claims while still recording enqueues; and a delivery diverged from a known live latches that app fail-closed (no claims) until either an ahead SHA proven against a read taken after the latest diverged observation is actually enqueued, or an operator resolution naming the current diverged epoch is recorded — live changes, completions, timers and retries never clear it.',
    authority:
      'Main-Follow continuous production rollout specification (apps/deploy-coordinator)',
    limits:
      'Models linear main ancestry plus diverged SHAs across 5 representative apps spanning P0/P1/P2 against MemoryMainFollowStore; OIDC verification, tagger custody, workflow contracts, and SQLite row-write bounds are covered in main-follow-http.test.ts, main-follow-cost.test.ts, and scripts/ci/main-follow-*.test.mjs.',
  },
  histories: {
    arbitrary: historiesArb,
    runs: 400,
    // GH-8471: -9_325_444 and 1_831_482_855 found the unmodelled latch.
    // -729_130_875 found an old delivery lifting the exhaustion fence.
    // -1_768_414_796 found this check counting a second dispatch as a repeat.
    fixedSeeds: [
      20_261_216, 1_831_482_855, -9_325_444, -729_130_875, -1_768_414_796,
    ],
    constructed,
    states: [
      'newest superseded queued',
      'queued behind in-flight without preemption',
      'rejected older than live',
      'duplicate enqueue ignored',
      'enqueued while stopped without dropping',
      'duplicate completion ignored',
      'stop fence activated',
      'P0 dispatched ahead of lower priority',
      'fail_transient',
      'fail_rate_limited',
      'fail_ambiguous',
      'report_succeeded',
      'report_failed',
      'report_cancelled',
      'report_infra_failed',
      'live advance blocked stale requeue',
      'timeout settled',
      'env unblock reconciled',
      'diverged delivery latched',
      'pre-divergence ahead proof kept latch',
      'post-divergence ahead proof cleared latch',
      'future-epoch ahead proof kept latch',
      'live change kept latch',
      'repeat diverged observation bumped epoch',
      'wrong-epoch resolution refused',
      'operator resolution cleared latch',
    ],
  },
  model,
  reached,
  driver,
  check,
  calibrations: [
    {
      name: 'rejects_older_than_live_dispatch',
      law: 'never older than live',
      history: { constructed: 'supersede_and_no_preemption' },
      corrupt: (trace) =>
        trace.map((obs) =>
          obs.checkpoint === 'dispatch'
            ? {
                ...obs,
                value: { ...(obs.value as DispatchEvent), liveBefore: 99 },
              }
            : obs
        ),
    },
    {
      name: 'rejects_requeue_older_than_live',
      law: 'never requeue older than live',
      history: {
        constructed: 'fail_report_timeouts_and_external_live_advance',
      },
      corrupt: (trace) => {
        let patched = false;
        return trace.map((obs) => {
          if (obs.checkpoint === 'snapshot' && !patched) {
            const snap = obs.value as SnapshotObs;
            if (
              snap.apps.tasks.liveRev >= 2 &&
              snap.apps.tasks.inFlightRev === null
            ) {
              patched = true;
              return {
                ...obs,
                value: {
                  ...snap,
                  apps: {
                    ...snap.apps,
                    tasks: { ...snap.apps.tasks, queuedRev: 1 },
                  },
                },
              };
            }
          }
          return obs;
        });
      },
    },
    {
      name: 'rejects_dispatch_while_env_stopped',
      law: 'blocked environment halts dispatches',
      history: {
        constructed: 'fail_report_timeouts_and_external_live_advance',
      },
      corrupt: (trace) =>
        trace.map((obs) =>
          obs.checkpoint === 'dispatch' &&
          (obs.value as DispatchEvent).app === 'roadmap'
            ? {
                ...obs,
                value: {
                  ...(obs.value as DispatchEvent),
                  blockedByEnvBefore: true,
                },
              }
            : obs
        ),
    },
    {
      name: 'rejects_double_in_flight_same_app',
      law: 'at most one in flight per app',
      history: { constructed: 'supersede_and_no_preemption' },
      corrupt: (trace) =>
        trace.map((obs) =>
          obs.checkpoint === 'dispatch'
            ? {
                ...obs,
                value: {
                  ...(obs.value as DispatchEvent),
                  inFlightAppsBefore: [(obs.value as DispatchEvent).app],
                },
              }
            : obs
        ),
    },
    {
      name: 'rejects_preemption_mid_flight',
      law: 'no preemption',
      history: { constructed: 'supersede_and_no_preemption' },
      corrupt: (trace) => {
        let patched = false;
        return trace.map((obs) => {
          if (obs.checkpoint === 'snapshot') {
            const snap = obs.value as SnapshotObs;
            if (
              snap.apps.calendar.inFlightRev === 1 &&
              !patched &&
              snap.step >= 2
            ) {
              patched = true;
              return {
                ...obs,
                value: {
                  ...snap,
                  apps: {
                    ...snap.apps,
                    calendar: { ...snap.apps.calendar, inFlightRev: 4 },
                  },
                },
              };
            }
          }
          return obs;
        });
      },
    },
    {
      name: 'rejects_duplicate_completion',
      law: 'duplicate deliveries complete once',
      history: { constructed: 'supersede_and_no_preemption' },
      corrupt: (trace) =>
        trace.map((obs) =>
          obs.checkpoint === 'complete'
            ? {
                ...obs,
                value: { ...(obs.value as CompletionEvent), applied: true },
              }
            : obs
        ),
    },
    {
      name: 'rejects_priority_inversion',
      law: 'priority P0 > P1 > P2',
      history: { constructed: 'priority_and_stop_records_enqueue' },
      corrupt: (trace) =>
        trace.map((obs) =>
          obs.checkpoint === 'dispatch' &&
          (obs.value as DispatchEvent).app === 'roadmap'
            ? {
                ...obs,
                value: {
                  ...(obs.value as DispatchEvent),
                  app: 'mastermind' as OracleApp,
                },
              }
            : obs
        ),
    },
    {
      name: 'rejects_dispatch_while_live_diverged',
      law: 'diverged latch halts dispatches',
      history: { constructed: 'diverged_latch_fail_closed' },
      corrupt: (trace) =>
        trace.map((obs) =>
          obs.checkpoint === 'dispatch'
            ? {
                ...obs,
                value: {
                  ...(obs.value as DispatchEvent),
                  liveDivergedBefore: true,
                },
              }
            : obs
        ),
    },
    {
      // GH-8471: a store that stops counting repeat diverged observations
      // ends on a lower epoch than the model.
      name: 'rejects_missed_epoch_bump',
      law: 'diverged latch halts dispatches',
      history: { constructed: 'diverged_latch_fail_closed' },
      corrupt: (trace) => {
        const last = trace.reduce(
          (found, obs, idx) => (obs.checkpoint === 'snapshot' ? idx : found),
          -1
        );
        return trace.map((obs, idx) => {
          if (idx !== last) return obs;
          const snap = obs.value as SnapshotObs;
          return {
            ...obs,
            value: {
              ...snap,
              apps: {
                ...snap.apps,
                calendar: {
                  ...snap.apps.calendar,
                  liveDivergedEpoch: snap.apps.calendar.liveDivergedEpoch - 1,
                },
              },
            },
          };
        });
      },
    },
    {
      name: 'rejects_dispatch_while_stopped',
      law: 'stop fence halts dispatches',
      history: { constructed: 'priority_and_stop_records_enqueue' },
      corrupt: (trace) =>
        trace.map((obs) =>
          obs.checkpoint === 'dispatch'
            ? {
                ...obs,
                value: {
                  ...(obs.value as DispatchEvent),
                  stoppedBefore: true,
                },
              }
            : obs
        ),
    },
  ],
});
