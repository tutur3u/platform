import { describe, expect, it } from 'vitest';
import { runMainFollowOperation } from './main-follow-core';
import { MemoryMainFollowStore, SqlMainFollowStore } from './main-follow-store';
import type { AppQueueState, MainFollowOperation } from './main-follow-types';
import { nodeSql } from './test-support';

const T0 = Date.UTC(2026, 11, 16, 12, 0, 0);
const sha = (n: number) => n.toString(16).padStart(40, '0');

function harness(store: MemoryMainFollowStore | SqlMainFollowStore) {
  const transact = <T>(work: () => T) => work();
  const call = (op: MainFollowOperation, now = T0) => {
    const res = runMainFollowOperation(store, transact, op, now);
    if (!res.ok) throw new Error(`${res.code}: ${res.message ?? ''}`);
    return res.value as any;
  };
  return { store, call };
}

describe('main-follow production safety guards (liveSha authority, backoff, blockers, and workflow permissions)', () => {
  it('N2: report(succeeded) NEVER sets liveSha or clears dirty; ONLY <app>:production currentSha sets liveSha', () => {
    const { call } = harness(new MemoryMainFollowStore());
    call(
      {
        op: 'enqueue',
        sha: sha(2),
        items: [
          {
            app: 'calendar',
            ancestry: { vsLive: 'none', vsInFlight: 'none', vsQueued: 'none' },
          },
        ],
      },
      T0
    );
    const c = call({ op: 'claim', maxCount: 1 }, T0 + 1).claimed[0];
    // Publisher exits 0 due to hold/rehearsal/SKIP without updating <app>:production currentSha
    call(
      {
        op: 'report',
        app: 'calendar',
        dispatchId: c.dispatchId,
        outcome: 'succeeded',
        runId: 4001,
        reason: null,
      },
      T0 + 50
    );
    const afterReport = call({ op: 'status' }, T0 + 50);
    const cal = afterReport.apps.find(
      (a: AppQueueState) => a.app === 'calendar'
    );
    expect(cal.liveSha).toBeNull();
    expect(cal.dirty).toBe(true);
    expect(cal.inFlight).toBeNull();
    expect(cal.queued?.nextAttemptAt).toBeGreaterThan(T0 + 50);

    // Authoritative <app>:production currentSha via notifyEnvEvent sets liveSha & clears dirty!
    call(
      {
        op: 'notifyEnvEvent',
        app: 'calendar',
        kind: 'completed',
        sha: sha(2),
        outcome: 'succeeded',
      },
      T0 + 60
    );
    const afterEnv = call({ op: 'status' }, T0 + 60);
    const calDone = afterEnv.apps.find(
      (a: AppQueueState) => a.app === 'calendar'
    );
    expect(calDone.liveSha).toBe(sha(2));
    expect(calDone.dirty).toBe(false);
    expect(calDone.queued).toBeNull();
  });

  it('H5 nit: confirm accepts confirming phase after 10m alarm flip', () => {
    const { call } = harness(new MemoryMainFollowStore());
    call(
      {
        op: 'enqueue',
        sha: sha(1),
        items: [
          {
            app: 'tasks',
            ancestry: { vsLive: 'none', vsInFlight: 'none', vsQueued: 'none' },
          },
        ],
      },
      T0
    );
    const c = call({ op: 'claim', maxCount: 1 }, T0 + 1).claimed[0];
    call(
      {
        op: 'fail',
        app: 'tasks',
        dispatchId: c.dispatchId,
        reason: 'AMBIGUOUS_TIMEOUT',
        ambiguous: true,
        rateLimited: false,
        authFailure: false,
      },
      T0 + 10
    );
    const confirmed = call(
      {
        op: 'confirm',
        app: 'tasks',
        dispatchId: c.dispatchId,
        runId: 5001,
      },
      T0 + 20
    );
    expect(confirmed.applied).toBe(true);
    const st = call({ op: 'status' }, T0 + 20);
    const t = st.apps.find((a: AppQueueState) => a.app === 'tasks');
    expect(t.inFlight.phase).toBe('running');
    expect(t.inFlight.runId).toBe(5001);
  });

  it('N6: deterministic failure applies exponential backoff (15m..6h), preserves backoff on unrelated SHA, resets on affecting SHA', () => {
    const { call } = harness(new MemoryMainFollowStore());
    call(
      {
        op: 'enqueue',
        sha: sha(1),
        items: [
          {
            app: 'finance',
            ancestry: { vsLive: 'none', vsInFlight: 'none', vsQueued: 'none' },
          },
        ],
      },
      T0
    );
    const c1 = call({ op: 'claim', maxCount: 1 }, T0 + 1).claimed[0];
    call(
      {
        op: 'report',
        app: 'finance',
        dispatchId: c1.dispatchId,
        outcome: 'failed',
        runId: 6001,
        reason: 'BUILD_ERROR',
      },
      T0 + 100
    );
    const afterFail = call({ op: 'status' }, T0 + 100);
    const fin = afterFail.apps.find((a: AppQueueState) => a.app === 'finance');
    expect(fin.dirty).toBe(true);
    expect(fin.queued?.sha).toBe(sha(1));
    expect(fin.queued.nextAttemptAt).toBe(T0 + 100 + 15 * 60_000);

    // Unrelated SHA advances queued.sha but PRESERVES deterministic backoff!
    call(
      {
        op: 'enqueue',
        sha: sha(2),
        items: [
          {
            app: 'finance',
            affectedSinceLastFailure: false,
            ancestry: {
              vsLive: 'none',
              vsInFlight: 'none',
              vsQueued: 'ahead',
            },
          },
        ],
      },
      T0 + 200
    );
    const afterUnrelated = call({ op: 'status' }, T0 + 200).apps.find(
      (a: AppQueueState) => a.app === 'finance'
    );
    expect(afterUnrelated.queued.sha).toBe(sha(2));
    expect(afterUnrelated.queued.nextAttemptAt).toBe(T0 + 100 + 15 * 60_000);
    expect(call({ op: 'claim', maxCount: 1 }, T0 + 201).claimed).toHaveLength(
      0
    );

    // Newer SHA that DOES affect finance immediately clears deterministic backoff!
    call(
      {
        op: 'enqueue',
        sha: sha(3),
        items: [
          {
            app: 'finance',
            affectedSinceLastFailure: true,
            ancestry: {
              vsLive: 'none',
              vsInFlight: 'none',
              vsQueued: 'ahead',
            },
          },
        ],
      },
      T0 + 300
    );
    const claimedFix = call({ op: 'claim', maxCount: 1 }, T0 + 301);
    expect(claimedFix.claimed).toHaveLength(1);
    expect(claimedFix.claimed[0].sha).toBe(sha(3));
  });

  it('N1 + N9 + H2: surfaces NO_GREEN_SHA_OVER_2H blocker, classifies workflowPermissionRefused without fleet stop, and returns observedCurrentSha on claim', () => {
    const { call } = harness(new MemoryMainFollowStore());
    call({ op: 'observeNoGreenSha' }, T0);
    expect(call({ op: 'status' }, T0 + 60_000).blockerAlerts).toEqual([]);
    const after2h = call({ op: 'status' }, T0 + 2 * 60 * 60_000 + 1);
    expect(after2h.blockerAlerts).toContainEqual(
      expect.objectContaining({ code: 'NO_GREEN_SHA_OVER_2H' })
    );

    call(
      { op: 'syncLive', app: 'tasks', liveSha: sha(1) },
      T0 + 2 * 60 * 60_000 + 10
    );
    call(
      {
        op: 'enqueue',
        sha: sha(2),
        items: [
          {
            app: 'tasks',
            ancestry: { vsLive: 'ahead', vsInFlight: 'none', vsQueued: 'none' },
          },
        ],
      },
      T0 + 2 * 60 * 60_000 + 20
    );
    const c = call({ op: 'claim', maxCount: 1 }, T0 + 2 * 60 * 60_000 + 21)
      .claimed[0];
    expect(c.observedCurrentSha).toBe(sha(1));
    expect('workflow' in c).toBe(false);
    expect('inputs' in c).toBe(false);

    // N9: workflowPermissionRefused NEVER trips fleet stop even after 3 occurrences!
    let now = T0 + 2 * 60 * 60_000 + 25;
    for (let i = 0; i < 3; i++) {
      const claimRes =
        i === 0 ? { claimed: [c] } : call({ op: 'claim', maxCount: 1 }, now);
      const item = claimRes.claimed[0];
      call(
        {
          op: 'fail',
          app: 'tasks',
          dispatchId: item.dispatchId,
          reason: 'WORKFLOW_PERMISSION_REFUSED',
          ambiguous: false,
          rateLimited: false,
          authFailure: false,
          workflowPermissionRefused: true,
        },
        now + 1
      );
      const st = call({ op: 'status' }, now + 1);
      expect(st.meta.stopped).toBe(false);
      expect(st.meta.consecutiveAuthFailures).toBe(0);
      expect(st.blockerAlerts).toContainEqual(
        expect.objectContaining({
          code: 'WORKFLOW_TAG_PERMISSION_REFUSED',
          app: 'tasks',
        })
      );
      const t = st.apps.find((a: AppQueueState) => a.app === 'tasks');
      now = t.queued.nextAttemptAt + 1;
    }
  });

  // HIGH-1 reproducer (all 6 store x outcome combinations + fail retry + confirm expiry):
  for (const outcome of [
    'succeeded',
    'cancelled',
    'infra_failed',
    'failed',
  ] as const) {
    for (const [name, mk] of [
      ['memory', () => new MemoryMainFollowStore()],
      ['sqlite', () => new SqlMainFollowStore(nodeSql())],
    ] as const) {
      it(`HIGH-1 [${name}] report(${outcome}) NEVER re-queues SHA older than live after live advanced mid-flight`, () => {
        const L = sha(1);
        const X = sha(5);
        const Y = sha(9);
        const { call } = harness(mk());
        call({ op: 'syncLive', app: 'calendar', liveSha: L }, T0);
        call(
          {
            op: 'enqueue',
            sha: X,
            items: [
              {
                app: 'calendar',
                ancestry: {
                  vsLive: 'ahead',
                  vsInFlight: 'none',
                  vsQueued: 'none',
                  expectedLiveSha: L,
                  expectedInFlightSha: null,
                  expectedQueuedSha: null,
                },
              },
            ],
          },
          T0 + 1
        );
        const c1 = call({ op: 'claim', maxCount: 1 }, T0 + 2);
        const id = c1.claimed[0].dispatchId;
        call(
          { op: 'confirm', app: 'calendar', dispatchId: id, runId: 100 },
          T0 + 3
        );
        // External deploy of newer Y completes while X is in flight.
        call(
          {
            op: 'notifyEnvEvent',
            app: 'calendar',
            kind: 'completed',
            sha: Y,
            outcome: 'succeeded',
          },
          T0 + 4
        );
        // X's superseded/cancelled/failed run reports back.
        call(
          {
            op: 'report',
            app: 'calendar',
            dispatchId: id,
            outcome,
            runId: 100,
            reason: null,
          },
          T0 + 5
        );
        const st = call({ op: 'state' }, T0 + 6);
        const app = st.apps.find((a: AppQueueState) => a.app === 'calendar');
        expect(app.liveSha).toBe(Y);
        expect(app.queued).toBeNull();
        expect(app.inFlight).toBeNull();
        // Even after backoff, X is NEVER handed out again.
        const later = T0 + 7 * 60 * 60_000;
        expect(call({ op: 'claim', maxCount: 1 }, later).claimed).toHaveLength(
          0
        );
      });
    }
  }

  it('HIGH-1: rejects enqueue whose ancestry basis SHAs no longer match current state', () => {
    const { call } = harness(new MemoryMainFollowStore());
    call({ op: 'syncLive', app: 'calendar', liveSha: sha(9) }, T0);
    const res = call(
      {
        op: 'enqueue',
        sha: sha(5),
        items: [
          {
            app: 'calendar',
            ancestry: {
              vsLive: 'ahead',
              vsInFlight: 'none',
              vsQueued: 'none',
              expectedLiveSha: sha(1), // stale basis!
              expectedInFlightSha: null,
              expectedQueuedSha: null,
            },
          },
        ],
      },
      T0 + 1
    );
    expect(res.changed).toBe(0);
    expect(res.results[0].action).toBe('ignored_stale_ancestry_basis');
  });

  it('HIGH-2: syncLive reconciles blockedByEnv from envStopped and surfaces ENV_STOPPED blocker alert', () => {
    const { call } = harness(new MemoryMainFollowStore());
    call({ op: 'syncLive', app: 'calendar', liveSha: sha(1) }, T0);
    call(
      { op: 'notifyEnvEvent', app: 'calendar', kind: 'env_stopped' },
      T0 + 1
    );
    const stoppedStatus = call({ op: 'status' }, T0 + 2);
    expect(stoppedStatus.blockerAlerts).toContainEqual(
      expect.objectContaining({ code: 'ENV_STOPPED', app: 'calendar' })
    );
    // Hydrate/sync observes production DO is no longer stopped -> clears blockedByEnv!
    call(
      { op: 'syncLive', app: 'calendar', liveSha: sha(2), envStopped: false },
      T0 + 3
    );
    const cleared = call({ op: 'status' }, T0 + 4);
    const cal = cleared.apps.find((a: AppQueueState) => a.app === 'calendar');
    expect(cal.blockedByEnv).toBe(false);
    expect(
      cleared.blockerAlerts.filter(
        (b: { code: string; app?: string }) =>
          b.code === 'ENV_STOPPED' && b.app === 'calendar'
      )
    ).toHaveLength(0);
  });

  it('MED-3 + LOW-7: dirty app with nothing queued counts as due work, and /state settles expired confirm timers', () => {
    const { call } = harness(new MemoryMainFollowStore());
    call(
      {
        op: 'enqueue',
        sha: sha(1),
        items: [
          {
            app: 'tasks',
            ancestry: { vsLive: 'none', vsInFlight: 'none', vsQueued: 'none' },
          },
        ],
      },
      T0
    );
    const c = call({ op: 'claim', maxCount: 1 }, T0 + 1).claimed[0];
    call(
      { op: 'confirm', app: 'tasks', dispatchId: c.dispatchId, runId: 505 },
      T0 + 2
    );
    // Expire the 95m in-flight deadline -> /state settles it to dirty=true, queued=null, inFlight=null, exhaustedSha=sha(1)
    const afterDeadline = T0 + 96 * 60_000;
    const st = call({ op: 'state' }, afterDeadline);
    const t = st.apps.find((a: AppQueueState) => a.app === 'tasks');
    expect(t.inFlight).toBeNull();
    expect(t.dirty).toBe(true);
    expect(t.queued).toBeNull();
    expect(t.exhaustedSha).toBe(sha(1));
    // H3: Exhausted SHA does NOT wake the cron in an infinite loop.
    expect(st.hasDueWork).toBe(false);
    expect(c.app).toBe('tasks');

    // MED-3: An unexhausted dirty app with queued=null (e.g. wantedSha=sha(3) after syncLive(sha(2)) cleared queued) STILL reports hasDueWork=true!
    call(
      {
        op: 'enqueue',
        sha: sha(3),
        items: [
          {
            app: 'calendar',
            ancestry: {
              vsLive: 'none',
              vsInFlight: 'none',
              vsQueued: 'none',
              expectedLiveSha: null,
              expectedInFlightSha: null,
              expectedQueuedSha: null,
            },
          },
        ],
      },
      afterDeadline + 1
    );
    call(
      { op: 'syncLive', app: 'calendar', liveSha: sha(2) },
      afterDeadline + 2
    );
    const st2 = call({ op: 'state' }, afterDeadline + 3);
    const cal = st2.apps.find((a: AppQueueState) => a.app === 'calendar');
    expect(cal.dirty).toBe(true);
    expect(cal.queued).toBeNull();
    expect(cal.exhaustedSha).toBeNull();
    expect(st2.hasDueWork).toBe(true);
  });

  it('treats failed run report as succeeded without backoff when liveSha already equals dispatched SHA', () => {
    const { call } = harness(new MemoryMainFollowStore());
    call(
      {
        op: 'enqueue',
        sha: sha(1),
        items: [
          {
            app: 'tools',
            ancestry: { vsLive: 'none', vsInFlight: 'none', vsQueued: 'none' },
          },
        ],
      },
      T0
    );
    const c = call({ op: 'claim', maxCount: 1 }, T0 + 1).claimed[0];
    call(
      { op: 'confirm', app: 'tools', dispatchId: c.dispatchId, runId: 601 },
      T0 + 2
    );
    // Live production snapshot already reflects sha(1) (e.g. tools published, then an unrelated summary job failed).
    call({ op: 'syncLive', app: 'tools', liveSha: sha(1) }, T0 + 5000);
    call(
      {
        op: 'report',
        app: 'tools',
        dispatchId: c.dispatchId,
        outcome: 'failed',
        runId: 601,
        reason: 'RUN_FAILURE',
      },
      T0 + 6000
    );
    const st = call({ op: 'status' }, T0 + 7000);
    const tools = st.apps.find((a: AppQueueState) => a.app === 'tools');
    expect(tools.inFlight).toBeNull();
    expect(tools.queued).toBeNull();
    expect(tools.dirty).toBe(false);
    expect(tools.deterministicFailureCount).toBe(0);
    expect(tools.lastOutcome?.outcome).toBe('succeeded');
    expect(tools.lastOutcome?.reason).toBeNull();
  });

  it('PRODUCTION_PUBLICATION_HELD failDispatch terminates immediately without retry loop', () => {
    const { call } = harness(new MemoryMainFollowStore());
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
              expectedLiveSha: null,
              expectedInFlightSha: null,
              expectedQueuedSha: null,
            },
          },
        ],
      },
      T0
    );
    const c = call({ op: 'claim', maxCount: 1 }, T0 + 1).claimed[0];
    const failRes = call(
      {
        op: 'fail',
        app: 'tasks',
        dispatchId: c.dispatchId,
        reason: 'PRODUCTION_PUBLICATION_HELD',
        ambiguous: false,
        rateLimited: false,
        authFailure: false,
      },
      T0 + 2
    );
    expect(failRes.terminal).toBe(true);
    const st = call({ op: 'status' }, T0 + 3);
    const tasks = st.apps.find((a: AppQueueState) => a.app === 'tasks');
    expect(tasks.inFlight).toBeNull();
    expect(tasks.queued).toBeNull();
    expect(tasks.exhaustedSha).toBe(sha(1));
    expect(tasks.lastOutcome?.reason).toBe('PRODUCTION_PUBLICATION_HELD');
    expect(call({ op: 'state' }, T0 + 4).hasDueWork).toBe(false);
    // L-C: operator releaseApp on a PRODUCTION_PUBLICATION_HELD app must NOT
    // leave dirty=true to churn scheduled wakes on every tick.
    call({ op: 'releaseApp', app: 'tasks' }, T0 + 5);
    const afterRelease = call({ op: 'status' }, T0 + 6).apps.find(
      (a: AppQueueState) => a.app === 'tasks'
    );
    expect(afterRelease.dirty).toBe(false);
    expect(call({ op: 'state' }, T0 + 7).hasDueWork).toBe(false);
  });

  it('L1: LIVE_DIVERGED failDispatch re-queues as pause without burning retry attempts or exhausting SHA', () => {
    const { call } = harness(new MemoryMainFollowStore());
    let now = T0;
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
              expectedLiveSha: null,
              expectedInFlightSha: null,
              expectedQueuedSha: null,
            },
          },
        ],
      },
      now
    );
    for (let i = 0; i < 5; i += 1) {
      const c = call({ op: 'claim', maxCount: 1 }, now).claimed[0];
      expect(c).toBeTruthy();
      const f = call(
        {
          op: 'fail',
          app: 'tasks',
          dispatchId: c.dispatchId,
          reason: 'LIVE_DIVERGED',
          ambiguous: false,
          rateLimited: false,
          authFailure: false,
        },
        now + 1
      );
      expect(f.terminal).toBe(false);
      const tasks = call({ op: 'status' }, now + 2).apps.find(
        (a: AppQueueState) => a.app === 'tasks'
      );
      expect(tasks.exhaustedSha ?? null).toBeNull();
      expect(tasks.queued?.attempts).toBe(0);
      now += 1000;
    }
  });

  it('L2 + L3: held fail preserves operator hold and global STOP; non-held exhausting fails keep dirty=true', () => {
    const none = {
      vsLive: 'none' as const,
      vsInFlight: 'none' as const,
      vsQueued: 'none' as const,
    };
    const r1 = harness(new MemoryMainFollowStore());
    r1.call(
      { op: 'enqueue', sha: sha(1), items: [{ app: 'tasks', ancestry: none }] },
      T0
    );
    const c1 = r1.call({ op: 'claim', maxCount: 1 }, T0 + 1).claimed[0];
    r1.call({ op: 'holdApp', app: 'tasks', reason: 'operator-pause' }, T0 + 2);
    r1.call({ op: 'stop', actor: 'op', reason: 'incident' }, T0 + 3);
    r1.call(
      {
        op: 'fail',
        app: 'tasks',
        dispatchId: c1.dispatchId,
        reason: 'PRODUCTION_PUBLICATION_HELD',
        ambiguous: false,
        rateLimited: false,
        authFailure: false,
      },
      T0 + 4
    );
    const t1 = r1
      .call({ op: 'status' }, T0 + 5)
      .apps.find((a: AppQueueState) => a.app === 'tasks');
    expect(t1.held).toBe(true);
    expect(t1.holdReason).toBe('operator-pause');
    expect(t1.dirty).toBe(false);
    expect(r1.call({ op: 'state' }, T0 + 5).meta.stopped).toBe(true);

    for (const reason of ['VERIFY_STOP_UNAVAILABLE', 'DISPATCH_500']) {
      const r4 = harness(new MemoryMainFollowStore());
      let now = T0;
      r4.call(
        {
          op: 'enqueue',
          sha: sha(1),
          items: [{ app: 'mastermind', ancestry: none }],
        },
        now
      );
      for (let i = 0; i < 10; i += 1) {
        const cm = r4.call({ op: 'claim', maxCount: 1 }, now).claimed[0];
        if (!cm) break;
        const res = r4.call(
          {
            op: 'fail',
            app: 'mastermind',
            dispatchId: cm.dispatchId,
            reason,
            ambiguous: false,
            rateLimited: false,
            authFailure: false,
          },
          now + 1
        );
        if (res.terminal) break;
        now += 15 * 60_000;
      }
      const mm = r4
        .call({ op: 'status' }, now + 5)
        .apps.find((a: AppQueueState) => a.app === 'mastermind');
      expect(mm.exhaustedSha, reason).toBe(sha(1));
      expect(mm.dirty, reason).toBe(true);
    }
  });
});
