import { describe, expect, it } from 'vitest';
import {
  computeNextAlarmAt,
  runMainFollowOperation,
  selectDispatchCandidates,
} from './main-follow-core';
import {
  type MainFollowStore,
  MemoryMainFollowStore,
  SqlMainFollowStore,
} from './main-follow-store';
import {
  autoDispatchTargets,
  findMainFollowTarget,
  MAIN_FOLLOW_TARGETS,
  RELEASE_TAG_PATTERN,
  releaseTagName,
  releaseTagRef,
} from './main-follow-targets';
import {
  MAIN_FOLLOW_LIMITS,
  type AppQueueState,
  type MainFollowOperation,
} from './main-follow-types';
import { nodeSql } from './test-support';

const T0 = Date.UTC(2026, 11, 16, 12, 0, 0);
const sha = (n: number) => n.toString(16).padStart(40, '0');

function harness(store: MainFollowStore) {
  const attempt = (operation: MainFollowOperation, now: number) =>
    runMainFollowOperation(store, (work) => work(), operation, now);
  const call = <T = any>(operation: MainFollowOperation, now: number): T => {
    const result = attempt(operation, now);
    if (!result.ok) throw new Error(`${result.code}: ${result.message}`);
    return result.value as T;
  };
  return { attempt, call };
}

const STORES: Array<[string, () => MainFollowStore]> = [
  ['memory', () => new MemoryMainFollowStore()],
  ['sqlite', () => new SqlMainFollowStore(nodeSql())],
];

describe('main-follow target priority table', () => {
  it('defines P0 > P1 > P2 in one table with roadmap, web, apps in P0 and satellites in P1', () => {
    expect(findMainFollowTarget('roadmap')?.priority).toBe('P0');
    expect(findMainFollowTarget('web')?.priority).toBe('P0');
    expect(findMainFollowTarget('web')?.autoDispatch).toBe(false);
    expect(findMainFollowTarget('apps')?.priority).toBe('P0');
    expect(findMainFollowTarget('calendar')?.priority).toBe('P1');
    expect(findMainFollowTarget('tasks')?.priority).toBe('P1');
    expect(findMainFollowTarget('chat')?.priority).toBe('P1');
    expect(findMainFollowTarget('mastermind')?.priority).toBe('P2');
    expect(findMainFollowTarget('deploy-coordinator')?.autoDispatch).toBe(
      false
    );

    const ids = MAIN_FOLLOW_TARGETS.map((t) => t.app);
    expect(new Set(ids).size).toBe(ids.length);
    expect(autoDispatchTargets().every((t) => t.autoDispatch)).toBe(true);
    expect(autoDispatchTargets().some((t) => t.app === 'web')).toBe(false);
  });

  it('builds S1 release tag refs and inputs', () => {
    const commit = '20252d906c4a' + '0'.repeat(28);
    expect(releaseTagRef('calendar', commit)).toBe(
      'refs/tags/release/calendar/20252d906c4a'
    );
    expect(releaseTagName('calendar', commit)).toBe(
      'release/calendar/20252d906c4a'
    );
    expect(RELEASE_TAG_PATTERN.test(releaseTagRef('calendar', commit))).toBe(
      true
    );
    expect(findMainFollowTarget('tasks')?.buildInputs(commit)).toEqual({
      release: true,
      source_sha: commit,
    });
  });
});

describe.each(STORES)(
  'main-follow queue state machine (%s)',
  (_name, makeStore) => {
    it('H1: carries durable dirty marker forward and records enqueues while stopped without dropping', () => {
      const { call } = harness(makeStore());
      // Stop first, then enqueue: MUST record newest queued SHA and dirty=true (pause dispatch only).
      call({ op: 'stop', actor: 'op', reason: 'maintenance' }, T0);
      const enqWhileStopped = call(
        {
          op: 'enqueue',
          sha: sha(1),
          items: [
            {
              app: 'calendar',
              ancestry: {
                vsLive: 'none',
                vsInFlight: 'none',
                vsQueued: 'none',
              },
            },
          ],
        },
        T0 + 1
      );
      expect(enqWhileStopped.recordedWhilePaused).toBe(true);
      expect(enqWhileStopped.results[0].action).toBe('enqueued');

      // Claiming while stopped returns stopped (no dispatch).
      const deniedClaim = call({ op: 'claim', maxCount: 2 }, T0 + 2);
      expect(deniedClaim.decision).toBe('stopped');
      expect(deniedClaim.claimed).toEqual([]);

      // Resume -> dirty queued SHA is immediately claimable!
      call({ op: 'resume' }, T0 + 3);
      const claimed = call({ op: 'claim', maxCount: 2 }, T0 + 4);
      expect(claimed.decision).toBe('claimed');
      expect(claimed.claimed).toHaveLength(1);
      expect(claimed.claimed[0]).toMatchObject({
        app: 'calendar',
        sha: sha(1),
        stopRevision: 1,
        observedCurrentSha: null,
      });
      expect(claimed.claimed[0].nonce).toMatch(/^[a-f0-9]{12}$/u);

      // Failed deploy keeps dirty=true so next green SHA advances it automatically.
      call(
        {
          op: 'confirm',
          app: 'calendar',
          dispatchId: claimed.claimed[0].dispatchId,
          runId: 1001,
        },
        T0 + 5
      );
      call(
        {
          op: 'report',
          app: 'calendar',
          dispatchId: claimed.claimed[0].dispatchId,
          outcome: 'failed',
          runId: 1001,
          reason: 'BUILD_ERROR',
        },
        T0 + 10
      );
      const st = call({ op: 'status' }, T0 + 11);
      const cal = st.apps.find((a: AppQueueState) => a.app === 'calendar');
      expect(cal.dirty).toBe(true);
      expect(cal.wantedSha).toBe(sha(1));
    });

    it('LOW 4: records and surfaces liveDiverged as an explicit blocker in status', () => {
      const { call } = harness(makeStore());
      call({ op: 'syncLive', app: 'tasks', liveSha: sha(99) }, T0);
      const res = call(
        {
          op: 'enqueue',
          sha: sha(10),
          items: [
            {
              app: 'tasks',
              ancestry: {
                vsLive: 'diverged',
                vsInFlight: 'none',
                vsQueued: 'none',
              },
            },
          ],
        },
        T0 + 1
      );
      expect(res.results[0].action).toBe('ignored_live_diverged');
      const st = call({ op: 'status' }, T0 + 2);
      expect(st.blockers.map((b: AppQueueState) => b.app)).toEqual(['tasks']);
      expect(st.blockers[0].liveDiverged).toBe(true);
    });

    it('M1: reserves one slot exclusively for P0 and ages waiting P2 apps up after 30 minutes', () => {
      const { call } = harness(makeStore());
      // Enqueue 4 P1 apps + 1 P2 app at T0.
      for (const [idx, app] of [
        'calendar',
        'tasks',
        'mail',
        'finance',
        'mastermind',
      ].entries()) {
        call(
          {
            op: 'enqueue',
            sha: sha(1),
            items: [
              {
                app,
                ancestry: {
                  vsLive: 'none',
                  vsInFlight: 'none',
                  vsQueued: 'none',
                },
              },
            ],
          },
          T0 + idx
        );
      }

      // Global cap is 4 with 1 slot reserved for P0 -> P1/P2 can take at most 3 slots!
      const status1 = call({ op: 'status' }, T0 + 10);
      const firstPick = selectDispatchCandidates(
        status1.apps,
        T0 + 10,
        MAIN_FOLLOW_LIMITS.maxConcurrentDispatches
      );
      expect(firstPick).toHaveLength(3);
      expect(firstPick.map((c) => c.app)).toEqual([
        'calendar',
        'tasks',
        'mail',
      ]);

      // Claim those 3 P1 apps (2 per claim cap) so 3 slots are occupied.
      const claimA = call({ op: 'claim', maxCount: 2 }, T0 + 10);
      const claimB = call({ op: 'claim', maxCount: 2 }, T0 + 11);
      const claimedP1 = { claimed: [...claimA.claimed, ...claimB.claimed] };
      expect(claimedP1.claimed).toHaveLength(3);

      // 4th P1 app ('finance') CANNOT take the reserved P0 slot.
      const blockedP1 = call({ op: 'claim', maxCount: 2 }, T0 + 11);
      expect(blockedP1.claimed).toEqual([]);

      // Enqueue P0 ('roadmap') -> IMMEDIATELY claims the 4th (reserved P0) slot!
      call(
        {
          op: 'enqueue',
          sha: sha(1),
          items: [
            {
              app: 'roadmap',
              ancestry: {
                vsLive: 'none',
                vsInFlight: 'none',
                vsQueued: 'none',
              },
            },
          ],
        },
        T0 + 12
      );
      const claimedP0 = call({ op: 'claim', maxCount: 2 }, T0 + 13);
      expect(claimedP0.claimed.map((c: any) => c.app)).toEqual(['roadmap']);

      // Complete all 4 running deploys via authoritative <app>:production completion (N2),
      // then enqueue a fresh P1 ('chat') at T0 + 35m.
      for (const c of [...claimedP1.claimed, ...claimedP0.claimed]) {
        call(
          {
            op: 'notifyEnvEvent',
            app: c.app,
            kind: 'completed',
            sha: c.sha,
            outcome: 'succeeded',
          },
          T0 + 35 * 60_000
        );
      }
      // 'mastermind' (P2) has waited 35m > 30m aging threshold, so it beats a fresh P1 ('chat')!
      const agedNow = T0 + 35 * 60_000 + 1000;
      call(
        {
          op: 'enqueue',
          sha: sha(2),
          items: [
            {
              app: 'chat',
              ancestry: {
                vsLive: 'none',
                vsInFlight: 'none',
                vsQueued: 'none',
              },
            },
          ],
        },
        agedNow
      );
      const statusAged = call({ op: 'status' }, agedNow);
      const agedPick = selectDispatchCandidates(statusAged.apps, agedNow, 4);
      expect(agedPick.map((c) => c.app)).toEqual([
        'finance',
        'mastermind',
        'chat',
      ]);
    });

    it('H5: treats dispatching on wake as ambiguous confirming for 10m before allowing retry', () => {
      const { call } = harness(makeStore());
      call(
        {
          op: 'enqueue',
          sha: sha(1),
          items: [
            {
              app: 'tasks',
              ancestry: {
                vsLive: 'none',
                vsInFlight: 'none',
                vsQueued: 'none',
              },
            },
          ],
        },
        T0
      );
      const claimed = call({ op: 'claim', maxCount: 1 }, T0 + 1);
      const d = claimed.claimed[0];
      expect(d.phase).toBe('dispatching');

      // Crash/wake after 1m: settles dispatching -> confirming, does NOT immediately re-dispatch!
      call({ op: 'settleTimeouts' }, T0 + 60_000);
      const mid = call({ op: 'status' }, T0 + 60_000);
      const tasksMid = mid.apps.find((a: AppQueueState) => a.app === 'tasks');
      expect(tasksMid.inFlight.phase).toBe('confirming');
      expect(call({ op: 'claim', maxCount: 1 }, T0 + 60_000).claimed).toEqual(
        []
      );

      // After 10-minute confirm window elapses without seeing the run -> requeues cleanly!
      const afterConfirm = T0 + 1 + MAIN_FOLLOW_LIMITS.confirmWindowMs + 1;
      call({ op: 'settleTimeouts' }, afterConfirm);
      const after = call({ op: 'status' }, afterConfirm);
      const tasksAfter = after.apps.find(
        (a: AppQueueState) => a.app === 'tasks'
      );
      expect(tasksAfter.inFlight).toBeNull();
      expect(tasksAfter.queued.sha).toBe(sha(1));
    });

    it('M2: backs off on 403 rate limit without stopping; trips stop only after >=2 consecutive auth failures', () => {
      const { call } = harness(makeStore());
      call(
        {
          op: 'enqueue',
          sha: sha(1),
          items: [
            {
              app: 'calendar',
              ancestry: {
                vsLive: 'none',
                vsInFlight: 'none',
                vsQueued: 'none',
              },
            },
          ],
        },
        T0
      );

      // Rate limit (403 with Retry-After): backs off, does NOT trip stop fence.
      const c1 = call({ op: 'claim', maxCount: 1 }, T0 + 1);
      call(
        {
          op: 'fail',
          app: 'calendar',
          dispatchId: c1.claimed[0].dispatchId,
          reason: 'GITHUB_RATE_LIMITED',
          ambiguous: false,
          rateLimited: true,
          retryAfterMs: 120_000,
          authFailure: false,
        },
        T0 + 2
      );
      expect(call({ op: 'status' }, T0 + 2).meta.stopped).toBe(false);

      // 1st auth failure does not stop yet; 2nd consecutive auth failure trips durable stop fence!
      const c2 = call({ op: 'claim', maxCount: 1 }, T0 + 125_000);
      call(
        {
          op: 'fail',
          app: 'calendar',
          dispatchId: c2.claimed[0].dispatchId,
          reason: 'GITHUB_AUTH_401',
          ambiguous: false,
          rateLimited: false,
          authFailure: true,
        },
        T0 + 125_001
      );
      expect(call({ op: 'status' }, T0 + 125_001).meta.stopped).toBe(false);

      const c3 = call({ op: 'claim', maxCount: 1 }, T0 + 300_000);
      call(
        {
          op: 'fail',
          app: 'calendar',
          dispatchId: c3.claimed[0].dispatchId,
          reason: 'GITHUB_AUTH_401',
          ambiguous: false,
          rateLimited: false,
          authFailure: true,
        },
        T0 + 300_001
      );
      const st = call({ op: 'status' }, T0 + 300_001);
      expect(st.meta.stopped).toBe(true);
      expect(st.meta.stopReason).toBe('GITHUB_AUTH_REJECTED');
    });

    it('M3: verifyStop rejects immediately when stopRevision changed after claim', () => {
      const { call } = harness(makeStore());
      call(
        {
          op: 'enqueue',
          sha: sha(1),
          items: [
            {
              app: 'calendar',
              ancestry: {
                vsLive: 'none',
                vsInFlight: 'none',
                vsQueued: 'none',
              },
            },
          ],
        },
        T0
      );
      const c = call({ op: 'claim', maxCount: 1 }, T0 + 1).claimed[0];
      expect(
        call(
          {
            op: 'verifyStop',
            app: 'calendar',
            dispatchId: c.dispatchId,
            stopRevision: c.stopRevision,
          },
          T0 + 2
        ).allowed
      ).toBe(true);

      // Operator stops mid-dispatch -> verifyStop IMMEDIATELY returns allowed: false!
      call({ op: 'stop', actor: 'op', reason: 'halt now' }, T0 + 3);
      expect(
        call(
          {
            op: 'verifyStop',
            app: 'calendar',
            dispatchId: c.dispatchId,
            stopRevision: c.stopRevision,
          },
          T0 + 4
        ).allowed
      ).toBe(false);
    });

    it('M5 & M6: cancelled and infra-failed runs retry cleanly (bounded) while newest & not live', () => {
      const { call } = harness(makeStore());
      call(
        {
          op: 'enqueue',
          sha: sha(1),
          items: [
            {
              app: 'tasks',
              ancestry: {
                vsLive: 'none',
                vsInFlight: 'none',
                vsQueued: 'none',
              },
            },
          ],
        },
        T0
      );
      const c1 = call({ op: 'claim', maxCount: 1 }, T0 + 1).claimed[0];
      call(
        {
          op: 'report',
          app: 'tasks',
          dispatchId: c1.dispatchId,
          outcome: 'cancelled',
          runId: 2001,
          reason: 'CONCURRENCY_CANCELLED',
        },
        T0 + 10
      );
      const afterCancel = call({ op: 'status' }, T0 + 10);
      const tasksAfterCancel = afterCancel.apps.find(
        (a: AppQueueState) => a.app === 'tasks'
      );
      expect(tasksAfterCancel.inFlight).toBeNull();
      expect(tasksAfterCancel.queued.sha).toBe(sha(1));
      expect(tasksAfterCancel.dirty).toBe(true);

      // Infra failure retries up to maxInfraRetries (2), then stops retrying same SHA (stays dirty).
      let now = tasksAfterCancel.queued.nextAttemptAt;
      for (let i = 1; i <= MAIN_FOLLOW_LIMITS.maxInfraRetries + 1; i++) {
        const c = call({ op: 'claim', maxCount: 1 }, now).claimed[0];
        call(
          {
            op: 'report',
            app: 'tasks',
            dispatchId: c.dispatchId,
            outcome: 'infra_failed',
            runId: 2010 + i,
            reason: 'RUNNER_LOST',
          },
          now + 10
        );
        const st = call({ op: 'status' }, now + 10);
        const t = st.apps.find((a: AppQueueState) => a.app === 'tasks');
        if (i <= MAIN_FOLLOW_LIMITS.maxInfraRetries) {
          expect(t.queued?.sha).toBe(sha(1));
          now = t.queued.nextAttemptAt;
        } else {
          expect(t.queued).toBeNull();
          expect(t.dirty).toBe(true);
        }
      }
    });

    it('isolates only a confirmed pre-write failure from the bound publisher', () => {
      for (const runId of [3001, 3002, undefined]) {
        const store = makeStore();
        const { call } = harness(store);
        call(
          {
            op: 'enqueue',
            sha: sha(1),
            items: [
              {
                app: 'roadmap',
                ancestry: {
                  vsLive: 'none',
                  vsInFlight: 'none',
                  vsQueued: 'none',
                },
              },
            ],
          },
          T0
        );
        const claim = call({ op: 'claim', maxCount: 1 }, T0 + 1).claimed[0];
        call(
          {
            op: 'confirm',
            app: 'roadmap',
            dispatchId: claim.dispatchId,
            runId: 3001,
            driverRunId: '9000',
          },
          T0 + 2
        );
        call(
          {
            op: 'notifyEnvEvent',
            app: 'roadmap',
            kind: 'completed',
            sha: sha(1),
            outcome: 'failed',
            failedBeforeWriteRunId: runId,
          },
          T0 + 3
        );
        const state = store.readApp('roadmap')!;
        expect(state.inFlight).toBeNull();
        expect(state.liveSha).toBeNull();
        if (runId === 3001) {
          expect(state.queued).toBeNull();
          expect(state.preWriteFailure).toEqual({
            sha: sha(1),
            runId: 3001,
            driverRunId: '9000',
            count: 1,
            at: T0 + 3,
          });
        } else {
          expect(state.queued?.lastError).toBe('ENV_DEPLOY_FAILED');
          expect(state.preWriteFailure).toBeUndefined();
          const until = state.queued!.nextAttemptAt;
          const defer = {
            op: 'deferRecovery',
            app: 'roadmap',
            sha: sha(1),
            publisher: 3001,
            driver: '9000',
            recovery: '9001',
            finishedAt: T0 + 3,
            nextAttemptAt: until,
          } as const;
          expect(call({ ...defer, driver: '9002' }, T0 + 4).applied).toBe(
            false
          );
          expect(call(defer, T0 + 5).applied).toBe(true);
          expect(call(defer, T0 + 6).applied).toBe(false);
          expect(store.readApp('roadmap')!.queued).toEqual(state.queued);
          expect(
            call({ op: 'claim', maxCount: 1 }, until - 1).claimed
          ).toHaveLength(0);
          call(
            {
              op: 'enqueue',
              sha: sha(2),
              items: [
                {
                  app: 'roadmap',
                  affectedSinceLastFailure: false,
                  ancestry: {
                    vsLive: 'none',
                    vsInFlight: 'none',
                    vsQueued: 'ahead',
                    expectedQueuedSha: sha(1),
                  },
                },
              ],
            },
            until + 1
          );
          const next = store.readApp('roadmap')!;
          expect(next.lastOutcome?.deferredBy).toBe('9001');
          expect(next.queued?.sha).toBe(sha(2));
          expect(next.queued?.lastError).toBeNull();
        }
      }
    });

    it('H4 & M4: event-driven notifyEnvEvent completes in-flight and clears env block on resume; 10m fallback alarm', () => {
      const { call } = harness(makeStore());
      call(
        {
          op: 'enqueue',
          sha: sha(1),
          items: [
            {
              app: 'calendar',
              ancestry: {
                vsLive: 'none',
                vsInFlight: 'none',
                vsQueued: 'none',
              },
            },
          ],
        },
        T0
      );
      const c = call({ op: 'claim', maxCount: 1 }, T0 + 1).claimed[0];
      call(
        {
          op: 'confirm',
          app: 'calendar',
          dispatchId: c.dispatchId,
          runId: 3001,
        },
        T0 + 2
      );

      const runningStatus = call({ op: 'status' }, T0 + 2);
      expect(
        computeNextAlarmAt(runningStatus.meta, runningStatus.apps, T0 + 2)
      ).toBe(T0 + 2 + MAIN_FOLLOW_LIMITS.fallbackPollMs);

      // Event-driven completion from <app>:production DO updates liveSha & clears dirty!
      call(
        {
          op: 'notifyEnvEvent',
          app: 'calendar',
          kind: 'completed',
          sha: sha(1),
          outcome: 'succeeded',
        },
        T0 + 50
      );
      const done = call({ op: 'status' }, T0 + 50);
      const cal = done.apps.find((a: AppQueueState) => a.app === 'calendar');
      expect(cal.liveSha).toBe(sha(1));
      expect(cal.inFlight).toBeNull();
      expect(cal.dirty).toBe(false);
      expect(computeNextAlarmAt(done.meta, done.apps, T0 + 50)).toBeNull();

      // App env stop marks blockedByEnv; app env resume clears it!
      call(
        { op: 'notifyEnvEvent', app: 'calendar', kind: 'env_stopped' },
        T0 + 60
      );
      expect(
        call({ op: 'status' }, T0 + 60).apps.find(
          (a: AppQueueState) => a.app === 'calendar'
        ).blockedByEnv
      ).toBe(true);
      call(
        { op: 'notifyEnvEvent', app: 'calendar', kind: 'env_resumed' },
        T0 + 70
      );
      expect(
        call({ op: 'status' }, T0 + 70).apps.find(
          (a: AppQueueState) => a.app === 'calendar'
        ).blockedByEnv
      ).toBe(false);
    });
  }
);

describe('GitHub stop after a lost publisher confirmation', () => {
  it.each([sha(1), sha(3)])(
    'blocks a second app after syncLive at %s',
    async (liveSha) => {
      const { interlock } =
        await import('../../../scripts/ci/main-follow-interlock.mjs');
      const store = new MemoryMainFollowStore();
      const { call } = harness(store);
      let now = T0;
      const enqueue = (app: string, source: string) =>
        call(
          {
            op: 'enqueue',
            sha: source,
            items: [
              {
                app,
                ancestry: {
                  vsLive: app === 'chat' ? 'ahead' : 'none',
                  vsInFlight: 'none',
                  vsQueued: 'none',
                },
              },
            ],
          },
          now++
        );
      call(
        { op: 'syncLive', app: 'chat', liveSha: sha(1), envStopped: false },
        now++
      );
      enqueue('chat', sha(2));
      for (let i = 0; i < MAIN_FOLLOW_LIMITS.maxRetries; i++) {
        expect(call({ op: 'claim', maxCount: 1 }, now++).claimed).toHaveLength(
          1
        );
        now += MAIN_FOLLOW_LIMITS.confirmWindowMs + 1;
        call({ op: 'settleTimeouts' }, now++);
      }
      expect(store.readApp('chat')?.exhaustedSha).toBe(sha(2));
      call(
        { op: 'syncLive', app: 'chat', liveSha: sha(1), envStopped: true },
        now++
      );
      call({ op: 'syncLive', app: 'chat', liveSha, envStopped: false }, now++);
      enqueue('roadmap', sha(4));
      const release = (manual: boolean) => {
        interlock(
          {
            GITHUB_REF: 'refs/heads/main',
            GITHUB_REPOSITORY: 'tutur3u/platform',
            GITHUB_RUN_ATTEMPT: '1',
            GITHUB_EVENT_NAME: manual ? 'workflow_dispatch' : 'schedule',
            RECOVER_RUN: manual ? '17' : '',
            RECOVER_REASON: manual ? 'Checked publisher and live version' : '',
          },
          (path) => {
            if (path.includes('/actions/runs/17/jobs'))
              return {
                total_count: 1,
                jobs: [
                  {
                    name: 'tag-and-dispatch',
                    status: 'completed',
                    conclusion: 'failure',
                    steps: [
                      {
                        name: 'Claim and validate catalog dispatches (no deploy key)',
                        conclusion: 'success',
                      },
                    ],
                  },
                ],
              };
            return path.includes('main-follow-driver')
              ? {
                  total_count: 1,
                  workflow_runs: [
                    {
                      id: 17,
                      head_branch: 'main',
                      status: 'completed',
                      conclusion: 'failure',
                    },
                  ],
                }
              : { total_count: 0, workflow_runs: [] };
          }
        );
        return call({ op: 'claim', maxCount: 1 }, now++).claimed;
      };
      expect(() => release(false)).toThrow(/acknowledge driver run/);
      expect(store.readApp('roadmap')?.inFlight).toBeNull();
      expect(release(true)).toMatchObject([{ app: 'roadmap' }]);
    }
  );
});
