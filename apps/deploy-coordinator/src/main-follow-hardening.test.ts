import { describe, expect, it } from 'vitest';
import { computeNextAlarmAt, runMainFollowOperation } from './main-follow-core';
import { MemoryMainFollowStore } from './main-follow-store';
import {
  type AppQueueState,
  MAIN_FOLLOW_LIMITS,
  type MainFollowOperation,
} from './main-follow-types';

const sha = (n: number) => n.toString(16).padStart(40, '0');
const T0 = Date.UTC(2026, 11, 16, 12, 0, 0);

function harness(store: MemoryMainFollowStore) {
  return {
    store,
    call(op: MainFollowOperation, now = T0) {
      const res = runMainFollowOperation(store, (w) => w(), op, now);
      if (!res.ok) throw new Error(`${res.code}: ${res.message ?? ''}`);
      // biome-ignore lint/suspicious/noExplicitAny: test harness return helper
      return res.value as any;
    },
  };
}

describe('main-follow hardening regressions (live-advance queue clear, verifyStop, exhaustion fence, allowlist, alarm)', () => {
  it('H1: clears stale queued SHA unconditionally on any liveSha advance to Y != X', () => {
    const { call } = harness(new MemoryMainFollowStore());
    const L1 = sha(1);
    const X = sha(5);
    const Y = sha(9);
    call({ op: 'syncLive', app: 'calendar', liveSha: L1 }, T0);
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
              expectedLiveSha: L1,
              expectedInFlightSha: null,
              expectedQueuedSha: null,
            },
          },
        ],
      },
      T0 + 1
    );
    call(
      {
        op: 'notifyEnvEvent',
        app: 'calendar',
        kind: 'completed',
        sha: Y,
        outcome: 'succeeded',
      },
      T0 + 2
    );
    const afterEnv = call({ op: 'status' }, T0 + 2).apps.find(
      (a: AppQueueState) => a.app === 'calendar'
    );
    expect(afterEnv.liveSha).toBe(Y);
    expect(afterEnv.queued).toBeNull();
    expect(call({ op: 'claim', maxCount: 1 }, T0 + 3).claimed).toHaveLength(0);

    const X2 = sha(10);
    const Z = sha(12);
    call(
      {
        op: 'enqueue',
        sha: X2,
        items: [
          {
            app: 'calendar',
            ancestry: {
              vsLive: 'ahead',
              vsInFlight: 'none',
              vsQueued: 'none',
              expectedLiveSha: Y,
              expectedInFlightSha: null,
              expectedQueuedSha: null,
            },
          },
        ],
      },
      T0 + 4
    );
    call({ op: 'syncLive', app: 'calendar', liveSha: Z }, T0 + 5);
    const afterSync = call({ op: 'status' }, T0 + 5).apps.find(
      (a: AppQueueState) => a.app === 'calendar'
    );
    expect(afterSync.liveSha).toBe(Z);
    expect(afterSync.queued).toBeNull();
  });

  it('H2: verifyStop refuses held, blockedByEnv, liveDiverged, and live-advanced dispatches', () => {
    const { call } = harness(new MemoryMainFollowStore());
    call({ op: 'syncLive', app: 'calendar', liveSha: sha(1) }, T0);
    call(
      {
        op: 'enqueue',
        sha: sha(2),
        items: [
          {
            app: 'calendar',
            ancestry: {
              vsLive: 'ahead',
              vsInFlight: 'none',
              vsQueued: 'none',
              expectedLiveSha: sha(1),
              expectedInFlightSha: null,
              expectedQueuedSha: null,
            },
          },
        ],
      },
      T0 + 1
    );
    const c = call({ op: 'claim', maxCount: 1 }, T0 + 2).claimed[0];
    call({ op: 'holdApp', app: 'calendar', reason: 'incident' }, T0 + 3);
    const heldCheck = call(
      {
        op: 'verifyStop',
        app: 'calendar',
        dispatchId: c.dispatchId,
        stopRevision: c.stopRevision,
      },
      T0 + 4
    );
    expect(heldCheck.allowed).toBe(false);
    expect(heldCheck.reason).toBe('APP_HELD');

    call({ op: 'releaseApp', app: 'calendar' }, T0 + 5);
    call(
      { op: 'notifyEnvEvent', app: 'calendar', kind: 'env_stopped' },
      T0 + 6
    );
    const envStopCheck = call(
      {
        op: 'verifyStop',
        app: 'calendar',
        dispatchId: c.dispatchId,
        stopRevision: c.stopRevision,
      },
      T0 + 7
    );
    expect(envStopCheck.allowed).toBe(false);
    expect(envStopCheck.reason).toBe('ENV_STOPPED');

    call(
      { op: 'syncLive', app: 'calendar', liveSha: sha(5), envStopped: false },
      T0 + 8
    );
    const liveMovedCheck = call(
      {
        op: 'verifyStop',
        app: 'calendar',
        dispatchId: c.dispatchId,
        stopRevision: c.stopRevision,
      },
      T0 + 9
    );
    expect(liveMovedCheck.allowed).toBe(false);
    expect(liveMovedCheck.reason).toBe('LIVE_ADVANCED_SINCE_CLAIM');
  });

  it('H3: terminal exhaustion fences the SHA from re-enqueue and hasDueWork until a newer SHA arrives', () => {
    const { call } = harness(new MemoryMainFollowStore());
    let now = T0;
    const L1 = sha(1);
    const X = sha(2);
    const Y = sha(3);
    call({ op: 'syncLive', app: 'tasks', liveSha: L1 }, now);
    call(
      {
        op: 'enqueue',
        sha: X,
        items: [
          {
            app: 'tasks',
            ancestry: {
              vsLive: 'ahead',
              vsInFlight: 'none',
              vsQueued: 'none',
              expectedLiveSha: L1,
              expectedInFlightSha: null,
              expectedQueuedSha: null,
            },
          },
        ],
      },
      now
    );
    for (let a = 1; a <= MAIN_FOLLOW_LIMITS.maxRetries; a += 1) {
      const c = call({ op: 'claim', maxCount: 1 }, now).claimed[0];
      call(
        {
          op: 'fail',
          app: 'tasks',
          dispatchId: c.dispatchId,
          reason: 'TAG_CREATE_422_REFUSED',
          ambiguous: false,
          rateLimited: false,
          authFailure: false,
        },
        now + 1
      );
      now += 15 * 60_000;
    }
    expect(call({ op: 'state' }, now).hasDueWork).toBe(false);
    const reEnq = call(
      {
        op: 'enqueue',
        sha: X,
        items: [
          {
            app: 'tasks',
            ancestry: {
              vsLive: 'ahead',
              vsInFlight: 'none',
              vsQueued: 'none',
              expectedLiveSha: L1,
              expectedInFlightSha: null,
              expectedQueuedSha: null,
            },
          },
        ],
      },
      now + 1
    );
    expect(reEnq.results[0].action).toBe('ignored_exhausted');
    expect(reEnq.changed).toBe(0);

    // Neither a repeated completion nor a repeated delivery of the live SHA
    // may lift that fence.
    call(
      {
        op: 'notifyEnvEvent',
        app: 'tasks',
        kind: 'completed',
        sha: L1,
        outcome: 'succeeded',
      },
      now + 1
    );
    const fenced = call({ op: 'state' }, now + 1);
    expect(
      fenced.apps.find((a: AppQueueState) => a.app === 'tasks').exhaustedSha
    ).toBe(X);
    expect(fenced.hasDueWork).toBe(false);
    for (const [sha, vsLive, action] of [
      [L1, 'identical', 'ignored_older_or_equal_live'],
      [X, 'ahead', 'ignored_exhausted'],
    ] as const) {
      const repeated = call(
        {
          op: 'enqueue',
          sha,
          items: [
            {
              app: 'tasks',
              ancestry: {
                vsLive,
                vsInFlight: 'none',
                vsQueued: 'none',
                expectedLiveSha: L1,
                expectedInFlightSha: null,
                expectedQueuedSha: null,
              },
            },
          ],
        },
        now + 1
      );
      expect(repeated.results[0].action).toBe(action);
      expect(repeated.changed).toBe(0);
    }

    const newer = call(
      {
        op: 'enqueue',
        sha: Y,
        items: [
          {
            app: 'tasks',
            ancestry: {
              vsLive: 'ahead',
              vsInFlight: 'none',
              vsQueued: 'none',
              expectedLiveSha: L1,
              expectedInFlightSha: null,
              expectedQueuedSha: null,
            },
          },
        ],
      },
      now + 2
    );
    expect(newer.results[0].action).toBe('enqueued');
  });

  it('M1 + M2: enqueue allowlists vsLive/vsInFlight=ahead when non-null, and computeNextAlarmAt returns null when nothing is inFlight', () => {
    const store = new MemoryMainFollowStore();
    const { call } = harness(store);
    call({ op: 'syncLive', app: 'calendar', liveSha: sha(9) }, T0);
    const bypass = call(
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
              expectedLiveSha: sha(9),
              expectedInFlightSha: null,
              expectedQueuedSha: null,
            },
          },
        ],
      },
      T0 + 1
    );
    expect(bypass.results[0].action).toBe('ignored_older_or_equal_live');
    expect(call({ op: 'claim', maxCount: 1 }, T0 + 2).claimed).toHaveLength(0);

    call(
      {
        op: 'enqueue',
        sha: sha(10),
        items: [
          {
            app: 'calendar',
            ancestry: {
              vsLive: 'ahead',
              vsInFlight: 'none',
              vsQueued: 'none',
              expectedLiveSha: sha(9),
              expectedInFlightSha: null,
              expectedQueuedSha: null,
            },
          },
        ],
      },
      T0 + 3
    );
    const st = call({ op: 'status' }, T0 + 3);
    expect(computeNextAlarmAt(st.meta, st.apps, T0 + 3)).toBeNull();
  });

  it('N1: clean app stays clean on out-of-band live advance; enqueue clears stale dirty on behind/identical; deadline checks live advance', () => {
    const { call } = harness(new MemoryMainFollowStore());
    const X = sha(1);
    const Y = sha(2);
    const Z = sha(3);
    // Deploy X cleanly to live: wantedSha=X, liveSha=X, dirty=false
    call(
      {
        op: 'enqueue',
        sha: X,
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
      T0
    );
    call({ op: 'claim', maxCount: 1 }, T0 + 1);
    call(
      {
        op: 'notifyEnvEvent',
        app: 'calendar',
        kind: 'completed',
        sha: X,
        outcome: 'succeeded',
      },
      T0 + 2
    );
    const clean = call({ op: 'status' }, T0 + 2).apps.find(
      (a: AppQueueState) => a.app === 'calendar'
    );
    expect(clean.dirty).toBe(false);

    // Out-of-band deploy advances liveSha to Y via syncLive -> clean app MUST stay dirty=false!
    call({ op: 'syncLive', app: 'calendar', liveSha: Y }, T0 + 3);
    const afterSync = call({ op: 'status' }, T0 + 3).apps.find(
      (a: AppQueueState) => a.app === 'calendar'
    );
    expect(afterSync.liveSha).toBe(Y);
    expect(afterSync.dirty).toBe(false);
    expect(call({ op: 'state' }, T0 + 3).hasDueWork).toBe(false);

    // Out-of-band notifyEnvEvent(completed, succeeded, Z) -> clean app MUST stay dirty=false!
    call(
      {
        op: 'notifyEnvEvent',
        app: 'calendar',
        kind: 'completed',
        sha: Z,
        outcome: 'succeeded',
      },
      T0 + 4
    );
    const afterNotify = call({ op: 'status' }, T0 + 4).apps.find(
      (a: AppQueueState) => a.app === 'calendar'
    );
    expect(afterNotify.liveSha).toBe(Z);
    expect(afterNotify.dirty).toBe(false);

    // Dirty app with older wantedSha cleared when enqueue sees vsLive=identical/behind
    const A = sha(4);
    const B = sha(5);
    call(
      {
        op: 'enqueue',
        sha: A,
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
      T0 + 5
    );
    call({ op: 'syncLive', app: 'tasks', liveSha: B }, T0 + 6);
    expect(
      call({ op: 'status' }, T0 + 6).apps.find(
        (a: AppQueueState) => a.app === 'tasks'
      ).dirty
    ).toBe(true);
    call(
      {
        op: 'enqueue',
        sha: A,
        items: [
          {
            app: 'tasks',
            ancestry: {
              vsLive: 'behind',
              vsInFlight: 'none',
              vsQueued: 'none',
              expectedLiveSha: B,
              expectedInFlightSha: null,
              expectedQueuedSha: null,
            },
          },
        ],
      },
      T0 + 7
    );
    const cleared = call({ op: 'status' }, T0 + 7).apps.find(
      (a: AppQueueState) => a.app === 'tasks'
    );
    expect(cleared.dirty).toBe(false);
    expect(cleared.wantedSha).toBe(B);

    // settleTimeouts deadline checks hasLiveChangedSinceClaim -> does not set exhaustedSha or dirty=true when live moved to deployed SHA
    const C = sha(6);
    call(
      {
        op: 'enqueue',
        sha: C,
        items: [
          {
            app: 'tasks',
            ancestry: {
              vsLive: 'ahead',
              vsInFlight: 'none',
              vsQueued: 'none',
              expectedLiveSha: B,
              expectedInFlightSha: null,
              expectedQueuedSha: null,
            },
          },
        ],
      },
      T0 + 8
    );
    const c = call({ op: 'claim', maxCount: 1 }, T0 + 9).claimed[0];
    call(
      { op: 'confirm', app: 'tasks', dispatchId: c.dispatchId, runId: 77 },
      T0 + 10
    );
    call({ op: 'syncLive', app: 'tasks', liveSha: C }, T0 + 11);
    call({ op: 'settleTimeouts' }, T0 + 96 * 60_000);
    const afterDeadline = call({ op: 'status' }, T0 + 96 * 60_000).apps.find(
      (a: AppQueueState) => a.app === 'tasks'
    );
    expect(afterDeadline.inFlight).toBeNull();
    expect(afterDeadline.dirty).toBe(false);
    expect(afterDeadline.exhaustedSha ?? null).toBeNull();
    expect(afterDeadline.lastOutcome?.outcome).toBe('succeeded');
  });

  it('N2: exhaustedSha can be cleared via releaseApp (even when not held), env_resumed, and syncLive blockedByEnv true->false', () => {
    const exhaustApp = (app: string) => {
      const h = harness(new MemoryMainFollowStore());
      let now = T0;
      h.call({ op: 'syncLive', app, liveSha: sha(1) }, now);
      h.call(
        {
          op: 'enqueue',
          sha: sha(2),
          items: [
            {
              app,
              ancestry: {
                vsLive: 'ahead',
                vsInFlight: 'none',
                vsQueued: 'none',
                expectedLiveSha: sha(1),
                expectedInFlightSha: null,
                expectedQueuedSha: null,
              },
            },
          ],
        },
        now
      );
      for (let i = 0; i < MAIN_FOLLOW_LIMITS.maxRetries; i += 1) {
        const c = h.call({ op: 'claim', maxCount: 1 }, now).claimed[0];
        h.call(
          {
            op: 'fail',
            app,
            dispatchId: c.dispatchId,
            reason: 'TAG_FAILED',
            ambiguous: false,
            rateLimited: false,
            authFailure: false,
          },
          now + 1
        );
        now += 15 * 60_000;
      }
      return { h, now };
    };

    // 1. releaseApp clears exhaustedSha even when entry.held === false
    const r1 = exhaustApp('tasks');
    r1.h.call({ op: 'releaseApp', app: 'tasks' }, r1.now);
    expect(
      r1.h
        .call({ op: 'status' }, r1.now)
        .apps.find((a: AppQueueState) => a.app === 'tasks').exhaustedSha
    ).toBeNull();

    // 2. notifyEnvEvent(env_resumed) clears exhaustedSha even when !blockedByEnv && detFailures === 0
    const r2 = exhaustApp('tasks');
    const ev = r2.h.call(
      { op: 'notifyEnvEvent', app: 'tasks', kind: 'env_resumed' },
      r2.now
    );
    expect(ev.applied).toBe(true);
    expect(
      r2.h
        .call({ op: 'status' }, r2.now)
        .apps.find((a: AppQueueState) => a.app === 'tasks').exhaustedSha
    ).toBeNull();

    // 3. syncLive blockedByEnv true -> false clears exhaustedSha
    const r3 = exhaustApp('tasks');
    r3.h.call(
      { op: 'notifyEnvEvent', app: 'tasks', kind: 'env_stopped' },
      r3.now
    );
    r3.h.call(
      { op: 'syncLive', app: 'tasks', liveSha: null, envStopped: false },
      r3.now + 1
    );
    expect(
      r3.h
        .call({ op: 'status' }, r3.now + 1)
        .apps.find((a: AppQueueState) => a.app === 'tasks').exhaustedSha
    ).toBeNull();
  });

  it('N4: stop and hold failDispatch refusals at maxRetries re-queue without burning an attempt or setting exhaustedSha', () => {
    const { call } = harness(new MemoryMainFollowStore());
    let now = T0;
    call(
      {
        op: 'enqueue',
        sha: sha(2),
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
    // Burn 4 real failures so next claim is attempt 5 (maxRetries)
    for (let i = 0; i < MAIN_FOLLOW_LIMITS.maxRetries - 1; i += 1) {
      const c = call({ op: 'claim', maxCount: 1 }, now).claimed[0];
      call(
        {
          op: 'fail',
          app: 'tasks',
          dispatchId: c.dispatchId,
          reason: 'DISPATCH_500',
          ambiguous: false,
          rateLimited: false,
          authFailure: false,
        },
        now + 1
      );
      now += 15 * 60_000;
    }
    const c5 = call({ op: 'claim', maxCount: 1 }, now).claimed[0];
    expect(c5.dispatchId).toContain(':5:');
    const f = call(
      {
        op: 'fail',
        app: 'tasks',
        dispatchId: c5.dispatchId,
        reason: 'STOPPED',
        ambiguous: false,
        rateLimited: false,
        authFailure: false,
      },
      now + 1
    );
    expect(f.terminal).toBe(false);
    const after = call({ op: 'status' }, now + 2).apps.find(
      (a: AppQueueState) => a.app === 'tasks'
    );
    expect(after.exhaustedSha ?? null).toBeNull();
    expect(after.queued?.sha).toBe(sha(2));
    expect(after.queued?.attempts).toBe(MAIN_FOLLOW_LIMITS.maxRetries - 1);
  });

  it('Follow-up LOW: ENV_SNAPSHOT_UNAVAILABLE and VERIFY_STOP_UNAVAILABLE use bounded infraRetries + backoff, not unbounded free re-queues', () => {
    for (const reason of [
      'ENV_SNAPSHOT_UNAVAILABLE',
      'VERIFY_STOP_UNAVAILABLE',
      'STOPPED_BEFORE_TAG',
    ]) {
      const { call } = harness(new MemoryMainFollowStore());
      let now = T0;
      call(
        {
          op: 'enqueue',
          sha: sha(2),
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
      let terminalSeen = false;
      for (let i = 0; i <= MAIN_FOLLOW_LIMITS.maxInfraRetries; i += 1) {
        const claimed = call({ op: 'claim', maxCount: 1 }, now).claimed;
        expect(claimed.length, `${reason} cycle ${i}`).toBe(1);
        const failRes = call(
          {
            op: 'fail',
            app: 'tasks',
            dispatchId: claimed[0].dispatchId,
            reason,
            ambiguous: false,
            rateLimited: false,
            authFailure: false,
          },
          now + 1
        );
        const app = call({ op: 'status' }, now + 2).apps.find(
          (a: AppQueueState) => a.app === 'tasks'
        );
        if (i < MAIN_FOLLOW_LIMITS.maxInfraRetries) {
          expect(failRes.terminal).toBe(false);
          expect(app.queued?.infraRetries).toBe(i + 1);
          expect(app.queued?.nextAttemptAt).toBe(
            now + 1 + MAIN_FOLLOW_LIMITS.infraRetryDelayMs
          );
          now += MAIN_FOLLOW_LIMITS.infraRetryDelayMs + 10;
        } else {
          expect(failRes.terminal).toBe(true);
          expect(app.exhaustedSha).toBe(sha(2));
          expect(app.queued).toBeNull();
          terminalSeen = true;
        }
      }
      expect(terminalSeen).toBe(true);
    }
  });
});
