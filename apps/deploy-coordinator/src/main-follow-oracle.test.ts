/**
 * Law-based oracle property test for the Main-Follow queue state machine.
 */
import { type ConstructedHistory, oracleProperty } from '@tanstack/oracles';
import fc from 'fast-check';
import {
  APPS,
  type CompletionEvent,
  check,
  type DispatchEvent,
  driver,
  type History,
  model,
  type OracleApp,
  reached,
  type SnapshotObs,
  type Step,
} from './main-follow-oracle-model';

const stepArb: fc.Arbitrary<Step> = fc.oneof(
  {
    weight: 5,
    arbitrary: fc.record({
      kind: fc.constant('enqueue' as const),
      app: fc.constantFrom(...APPS),
      rev: fc.integer({ min: 0, max: 8 }),
      affecting: fc.boolean(),
    }),
  },
  {
    weight: 4,
    arbitrary: fc.record({ kind: fc.constant('claim' as const) }),
  },
  {
    weight: 3,
    arbitrary: fc.record({
      kind: fc.constant('complete' as const),
      app: fc.constantFrom(...APPS),
      outcome: fc.constantFrom('succeeded' as const, 'failed' as const),
    }),
  },
  {
    weight: 2,
    arbitrary: fc.record({
      kind: fc.constant('duplicate_complete' as const),
      app: fc.constantFrom(...APPS),
      outcome: fc.constantFrom('succeeded' as const, 'failed' as const),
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

const historiesArb: fc.Arbitrary<History> = fc.record({
  steps: fc.array(stepArb, { minLength: 1, maxLength: 25 }),
});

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
        { kind: 'claim' },
        { kind: 'enqueue', app: 'calendar', rev: 2, affecting: true },
        { kind: 'enqueue', app: 'calendar', rev: 4, affecting: true },
        { kind: 'enqueue', app: 'calendar', rev: 3, affecting: true },
        { kind: 'complete', app: 'calendar', outcome: 'succeeded' },
        { kind: 'duplicate_complete', app: 'calendar', outcome: 'succeeded' },
        { kind: 'enqueue', app: 'calendar', rev: 1, affecting: true },
        { kind: 'claim' },
        { kind: 'complete', app: 'calendar', outcome: 'succeeded' },
        // After rev 4 is live with queued=null & inFlight=null, older rev 2 MUST be rejected by vsLive!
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
        { kind: 'claim' },
        { kind: 'stop' },
        { kind: 'enqueue', app: 'apps', rev: 2, affecting: true },
        { kind: 'claim' },
        { kind: 'resume' },
        { kind: 'claim' },
      ],
    }),
  },
];

oracleProperty({
  id: 'main-follow-queue-laws',
  owns: [
    'src/main-follow-core.ts',
    'src/main-follow-scheduling.ts',
    'src/main-follow-transitions.ts',
  ],
  law: {
    statement:
      'For every app on main, newest SHA by main ancestry supersedes older queued SHAs; no SHA older than, equal to, or diverged from live is ever enqueued or dispatched; running deploys are never preempted; at most one deploy is in flight per app and at most 4 globally with 1 slot reserved for P0; duplicate enqueue and completion deliveries complete at most once; ready dispatches run in strict P0 > P1 > P2 order; deterministic failures back off until an affecting SHA arrives; and an active stop fence halts new claims while still recording enqueues.',
    authority:
      'Main-Follow continuous production rollout specification (apps/deploy-coordinator)',
    limits:
      'Models linear main ancestry plus diverged SHAs across 5 representative apps spanning P0/P1/P2 against MemoryMainFollowStore; OIDC verification, tagger custody, workflow contracts, and SQLite row-write bounds are covered in main-follow-http.test.ts, main-follow-cost.test.ts, and scripts/ci/main-follow-*.test.mjs.',
  },
  histories: {
    arbitrary: historiesArb,
    runs: 200,
    fixedSeeds: [20_261_216],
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
