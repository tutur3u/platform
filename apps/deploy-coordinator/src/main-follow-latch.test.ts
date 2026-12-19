import { describe, expect, it } from 'vitest';
import { runMainFollowOperation } from './main-follow-core';
import { MemoryMainFollowStore } from './main-follow-store';
import type { AppQueueState, MainFollowOperation } from './main-follow-types';

// GH-8471: the diverged latch is fail-closed and only cleared by a
// post-divergence 'ahead' enqueue or an exact-epoch operator resolution.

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

describe('GH-8471 diverged latch is fail-closed (option A)', () => {
  type Rel = 'ahead' | 'diverged' | 'none';
  type EnqueueOperation = Extract<MainFollowOperation, { op: 'enqueue' }>;
  const enqueueOp = (
    candidate: string,
    live: string,
    vsLive: Rel,
    epoch: number | undefined,
    queued: string | null = null
  ): EnqueueOperation => ({
    op: 'enqueue',
    sha: candidate,
    items: [
      {
        app: 'calendar',
        ancestry: {
          vsLive,
          vsInFlight: vsLive === 'diverged' ? 'diverged' : 'none',
          vsQueued:
            queued === null
              ? vsLive === 'diverged'
                ? 'diverged'
                : 'none'
              : vsLive,
          expectedLiveSha: live,
          expectedInFlightSha: null,
          expectedQueuedSha: queued,
          ...(epoch === undefined ? {} : { expectedLiveDivergedEpoch: epoch }),
        },
      },
    ],
  });
  const row = (call: ReturnType<typeof harness>['call'], now: number) =>
    call({ op: 'status' }, now).apps.find(
      (a: AppQueueState) => a.app === 'calendar'
    ) as AppQueueState | undefined;
  const cal = (call: ReturnType<typeof harness>['call'], now: number) => {
    const entry = row(call, now);
    if (!entry) throw new Error('calendar row missing');
    return entry;
  };
  const DIVERGED = 'd'.repeat(40);

  function latchedWithQueuedAhead() {
    const h = harness(new MemoryMainFollowStore());
    h.call({ op: 'syncLive', app: 'calendar', liveSha: sha(1) }, T0);
    h.call(enqueueOp(sha(2), sha(1), 'ahead', 0), T0 + 1);
    const res = h.call(
      enqueueOp(DIVERGED, sha(1), 'diverged', 0, sha(2)),
      T0 + 2
    );
    expect(res.results[0].action).toBe('ignored_live_diverged');
    return h;
  }

  it('a queued SHA proven ahead before the divergence never dispatches', () => {
    const { call } = latchedWithQueuedAhead();
    const entry = cal(call, T0 + 3);
    expect(entry.liveDiverged).toBe(true);
    expect(entry.liveDivergedEpoch).toBe(1);
    expect(entry.queued?.sha).toBe(sha(2));
    expect(call({ op: 'claim', maxCount: 1 }, T0 + 4).claimed).toHaveLength(0);
  });

  it('stale-diverged-after-ahead: a proof read before the latest divergence stays latched', () => {
    const { call } = latchedWithQueuedAhead();
    for (const epoch of [0, undefined]) {
      const res = call(
        enqueueOp(sha(3), sha(1), 'ahead', epoch, sha(2)),
        T0 + 5
      );
      expect(res.results[0].action).toBe('ignored_live_diverged');
      const entry = cal(call, T0 + 5);
      expect(entry.liveDiverged).toBe(true);
      expect(entry.queued?.sha).toBe(sha(2));
    }
    expect(call({ op: 'claim', maxCount: 1 }, T0 + 6).claimed).toHaveLength(0);
  });

  it('every diverged observation bumps the epoch, so an earlier fresh read goes stale', () => {
    const { call } = latchedWithQueuedAhead();
    call(enqueueOp(DIVERGED, sha(1), 'diverged', 1, sha(2)), T0 + 5);
    expect(cal(call, T0 + 5).liveDivergedEpoch).toBe(2);
    const res = call(enqueueOp(sha(3), sha(1), 'ahead', 1, sha(2)), T0 + 6);
    expect(res.results[0].action).toBe('ignored_live_diverged');
    expect(cal(call, T0 + 6).liveDiverged).toBe(true);
    // The LIVE_DIVERGED alert keeps the age of the FIRST observation (T0 + 2).
    const alert = call({ op: 'status' }, T0 + 7).blockerAlerts.find(
      (a: { code: string; app?: string }) =>
        a.code === 'LIVE_DIVERGED' && a.app === 'calendar'
    );
    expect(alert?.since).toBe(T0 + 2);
  });

  it('fresh-ahead-after-diverged: a post-divergence ahead proof that is enqueued clears', () => {
    const { call } = latchedWithQueuedAhead();
    const res = call(enqueueOp(sha(3), sha(1), 'ahead', 1, sha(2)), T0 + 5);
    expect(res.results[0].action).toBe('superseded_queued');
    const entry = cal(call, T0 + 5);
    expect(entry.liveDiverged).toBe(false);
    expect(entry.queued?.sha).toBe(sha(3));
    expect(call({ op: 'claim', maxCount: 1 }, T0 + 6).claimed).toHaveLength(1);
  });

  it('live changes and completions never clear the latch', () => {
    const { call } = latchedWithQueuedAhead();
    call({ op: 'syncLive', app: 'calendar', liveSha: sha(4) }, T0 + 5);
    expect(cal(call, T0 + 5).liveDiverged).toBe(true);
    call(
      {
        op: 'notifyEnvEvent',
        app: 'calendar',
        kind: 'completed',
        sha: sha(5),
        outcome: 'succeeded',
      },
      T0 + 6
    );
    const entry = cal(call, T0 + 6);
    expect(entry.liveSha).toBe(sha(5));
    expect(entry.liveDiverged).toBe(true);
    // No timer clears it either.
    call({ op: 'settleTimeouts' }, T0 + 24 * 60 * 60_000);
    expect(cal(call, T0 + 24 * 60 * 60_000).liveDiverged).toBe(true);
  });

  it('only an operator resolution naming the current epoch clears it, and is recorded once', () => {
    const { call, store } = latchedWithQueuedAhead();
    const resolve = (
      expectedEpoch: number,
      now: number,
      ackId = 'DESK-ACK-1'
    ) =>
      runMainFollowOperation(
        store,
        (w) => w(),
        {
          op: 'resolveLiveDiverged',
          app: 'calendar',
          actor: 'release-owner',
          operator: 'ops-bot',
          reason: 'checked live',
          ackId,
          expectedEpoch,
        },
        now
      );
    const before = JSON.stringify(cal(call, T0 + 4));
    const metaBefore = JSON.stringify(call({ op: 'status' }, T0 + 4).meta);
    const stale = resolve(0, T0 + 5);
    expect(stale.ok).toBe(false);
    expect(stale.ok ? null : stale.code).toBe('CONFLICT');
    expect(JSON.stringify(cal(call, T0 + 4))).toBe(before);

    expect(resolve(1, T0 + 6).ok).toBe(true);
    const entry = cal(call, T0 + 6);
    expect(entry.liveDiverged).toBe(false);
    expect(entry.liveDivergedEpoch).toBe(1);
    expect(entry.liveDivergedResolutions).toEqual([
      {
        epoch: 1,
        actor: 'release-owner',
        operator: 'ops-bot',
        reason: 'checked live',
        ackId: 'DESK-ACK-1',
        resolvedAt: T0 + 6,
      },
    ]);
    // No enqueue, no wake, no dispatch, no live write.
    expect(entry.queued?.sha).toBe(sha(2));
    expect(entry.liveSha).toBe(sha(1));
    expect(entry.inFlight).toBeNull();
    expect(JSON.stringify(call({ op: 'status' }, T0 + 6).meta)).toBe(
      metaBefore
    );

    // Replay: no second clear, no second audit record, with the same ACK id
    // or a fresh one (the latch, not only the ACK id, refuses it).
    for (const ackId of ['DESK-ACK-1', 'DESK-ACK-9']) {
      const replay = resolve(1, T0 + 7, ackId);
      expect(replay.ok ? null : replay.code).toBe('CONFLICT');
      expect(cal(call, T0 + 7).liveDivergedResolutions).toHaveLength(1);
    }

    // A later divergence latches again; the old resolution cannot cover it.
    call(enqueueOp(DIVERGED, sha(1), 'diverged', 1, sha(2)), T0 + 8);
    expect(cal(call, T0 + 8).liveDiverged).toBe(true);
    expect(resolve(1, T0 + 9, 'DESK-ACK-2').ok).toBe(false);
    expect(cal(call, T0 + 9).liveDiverged).toBe(true);
    expect(cal(call, T0 + 9).liveDivergedResolutions).toHaveLength(1);

    // One ACK clears one epoch: the first ACK id, in any letter case, is
    // refused on the new epoch with no write.
    const latched = JSON.stringify(cal(call, T0 + 9));
    for (const reused of ['DESK-ACK-1', 'desk-ack-1', 'Desk-Ack-1']) {
      const again = resolve(2, T0 + 9, reused);
      expect(again.ok ? null : again.code).toBe('CONFLICT');
      expect(JSON.stringify(cal(call, T0 + 9))).toBe(latched);
    }

    // Resolving the new epoch with a fresh ACK appends; the first record is
    // kept intact.
    expect(resolve(2, T0 + 10, 'DESK-ACK-2').ok).toBe(true);
    const audit = cal(call, T0 + 10).liveDivergedResolutions ?? [];
    expect(audit.map((r) => [r.epoch, r.resolvedAt])).toEqual([
      [1, T0 + 6],
      [2, T0 + 10],
    ]);
  });

  it('an ACK id is single-use across all apps: one used on calendar is refused on tasks', () => {
    const { call, store } = harness(new MemoryMainFollowStore());
    const latchApp = (app: string, at: number) => {
      call({ op: 'syncLive', app, liveSha: sha(1) }, at);
      const res = call(
        {
          op: 'enqueue',
          sha: DIVERGED,
          items: [
            {
              app,
              ancestry: {
                vsLive: 'diverged',
                vsInFlight: 'diverged',
                vsQueued: 'diverged',
                expectedLiveSha: sha(1),
                expectedInFlightSha: null,
                expectedQueuedSha: null,
                expectedLiveDivergedEpoch: 0,
              },
            },
          ],
        },
        at + 1
      );
      expect(res.results[0].action).toBe('ignored_live_diverged');
    };
    const resolveApp = (app: string, ackId: string, now: number) =>
      runMainFollowOperation(
        store,
        (w) => w(),
        {
          op: 'resolveLiveDiverged',
          app,
          actor: 'release-owner',
          operator: 'ops-bot',
          reason: 'checked live',
          ackId,
          expectedEpoch: 1,
        },
        now
      );
    const rowOf = (app: string, now: number) =>
      call({ op: 'status' }, now).apps.find(
        (a: AppQueueState) => a.app === app
      ) as AppQueueState | undefined;
    latchApp('calendar', T0);
    latchApp('tasks', T0 + 2);
    expect(resolveApp('calendar', 'DESK-ACK-1', T0 + 4).ok).toBe(true);
    expect(rowOf('calendar', T0 + 4)?.liveDiverged).toBe(false);

    // tasks is latched at the epoch named, so only the ACK id can refuse it.
    const status = JSON.stringify(call({ op: 'status' }, T0 + 5));
    for (const reused of ['DESK-ACK-1', 'desk-ack-1', 'Desk-Ack-1']) {
      const again = resolveApp('tasks', reused, T0 + 5);
      expect(again.ok ? null : again.code).toBe('CONFLICT');
      expect(JSON.stringify(call({ op: 'status' }, T0 + 5))).toBe(status);
    }
    expect(rowOf('tasks', T0 + 5)?.liveDiverged).toBe(true);
    expect(rowOf('tasks', T0 + 5)?.liveDivergedResolutions ?? []).toEqual([]);

    // A fresh ACK id still clears tasks, and records on tasks only.
    expect(resolveApp('tasks', 'DESK-ACK-2', T0 + 6).ok).toBe(true);
    expect(rowOf('tasks', T0 + 6)?.liveDiverged).toBe(false);
    expect(
      (rowOf('tasks', T0 + 6)?.liveDivergedResolutions ?? []).map(
        (r) => r.ackId
      )
    ).toEqual(['DESK-ACK-2']);
    expect(
      (rowOf('calendar', T0 + 6)?.liveDivergedResolutions ?? []).map(
        (r) => r.ackId
      )
    ).toEqual(['DESK-ACK-1']);
  });

  it('no rev <= 0 bypass: a diverged delivery with no recorded live never latches or enqueues', () => {
    const { call } = harness(new MemoryMainFollowStore());
    const res = call(
      {
        op: 'enqueue',
        sha: DIVERGED,
        items: [
          {
            app: 'calendar',
            ancestry: {
              vsLive: 'diverged',
              vsInFlight: 'diverged',
              vsQueued: 'diverged',
              expectedLiveSha: null,
              expectedInFlightSha: null,
              expectedQueuedSha: null,
            },
          },
        ],
      },
      T0
    );
    expect(res.results[0].action).toBe('ignored_live_diverged');
    // No row is written at all: nothing latched, nothing queued.
    expect(row(call, T0)).toBeUndefined();
  });

  it('an echo above the current epoch never clears (enqueue ignored, resolve 409)', () => {
    const { call, store } = latchedWithQueuedAhead();
    for (const epoch of [2, 3, 1000, Number.MAX_SAFE_INTEGER]) {
      const res = call(
        enqueueOp(sha(3), sha(1), 'ahead', epoch, sha(2)),
        T0 + 5
      );
      expect(res.results[0].action).toBe('ignored_live_diverged');
      const resolved = runMainFollowOperation(
        store,
        (w) => w(),
        {
          op: 'resolveLiveDiverged',
          app: 'calendar',
          actor: 'operator',
          operator: 'ops',
          reason: 'checked live',
          ackId: 'DESK-ACK-1',
          expectedEpoch: epoch,
        },
        T0 + 5
      );
      expect(resolved.ok ? null : resolved.code).toBe('CONFLICT');
    }
    const entry = cal(call, T0 + 6);
    expect(entry.liveDiverged).toBe(true);
    expect(entry.liveDivergedEpoch).toBe(1);
    expect(entry.queued?.sha).toBe(sha(2));
  });

  it('after two divergences only the latest epoch echo clears', () => {
    const { call } = latchedWithQueuedAhead();
    call(enqueueOp(DIVERGED, sha(1), 'diverged', 1, sha(2)), T0 + 5);
    expect(cal(call, T0 + 5).liveDivergedEpoch).toBe(2);
    for (const epoch of [0, 1, 3]) {
      call(enqueueOp(sha(3), sha(1), 'ahead', epoch, sha(2)), T0 + 6);
      expect(cal(call, T0 + 6).liveDiverged).toBe(true);
    }
    const res = call(enqueueOp(sha(3), sha(1), 'ahead', 2, sha(2)), T0 + 7);
    expect(res.results[0].action).toBe('superseded_queued');
    expect(cal(call, T0 + 7).liveDiverged).toBe(false);
  });

  it('a current-epoch proof that queues nothing does not clear', () => {
    const { call } = latchedWithQueuedAhead();
    // Older than the queued SHA: proven ahead of live, but not enqueued.
    const older = {
      ...enqueueOp(sha(3), sha(1), 'ahead', 1, sha(2)),
    } as Extract<MainFollowOperation, { op: 'enqueue' }>;
    older.items[0]!.ancestry.vsQueued = 'behind';
    const res = call(older, T0 + 5);
    expect(res.results[0].action).toBe('ignored_older_than_queued');
    expect(cal(call, T0 + 5).liveDiverged).toBe(true);
    // Duplicate of the queued SHA: also not a new enqueue.
    const dup = call(enqueueOp(sha(2), sha(1), 'ahead', 1, sha(2)), T0 + 6);
    expect(dup.results[0].action).toBe('duplicate_queued');
    expect(cal(call, T0 + 6).liveDiverged).toBe(true);
  });

  it('the latch survives confirm, report, completion, syncLive and timeouts while claimed', () => {
    const { call } = harness(new MemoryMainFollowStore());
    call({ op: 'syncLive', app: 'calendar', liveSha: sha(1) }, T0);
    call(enqueueOp(sha(2), sha(1), 'ahead', 0), T0 + 1);
    const c = call({ op: 'claim', maxCount: 1 }, T0 + 2).claimed[0];
    call(
      {
        op: 'enqueue',
        sha: DIVERGED,
        items: [
          {
            app: 'calendar',
            ancestry: {
              vsLive: 'diverged',
              vsInFlight: 'diverged',
              vsQueued: 'diverged',
              expectedLiveSha: sha(1),
              expectedInFlightSha: sha(2),
              expectedQueuedSha: null,
            },
          },
        ],
      },
      T0 + 3
    );
    expect(cal(call, T0 + 3).liveDiverged).toBe(true);
    const steps: MainFollowOperation[] = [
      { op: 'confirm', app: 'calendar', dispatchId: c.dispatchId, runId: 7 },
      {
        op: 'report',
        app: 'calendar',
        dispatchId: c.dispatchId,
        outcome: 'succeeded',
        runId: 7,
        reason: null,
      },
      {
        op: 'notifyEnvEvent',
        app: 'calendar',
        kind: 'completed',
        sha: sha(2),
        outcome: 'succeeded',
      },
      { op: 'syncLive', app: 'calendar', liveSha: sha(4) },
      { op: 'settleTimeouts' },
    ];
    let now = T0 + 4;
    for (const op of steps) {
      call(op, now);
      expect(cal(call, now).liveDiverged).toBe(true);
      now += 60 * 60_000;
    }
  });

  describe('two items for one app in one enqueue are refused in the core', () => {
    const pair = (
      first: 'diverged' | 'ahead',
      second: 'diverged' | 'ahead',
      epoch: number
    ): MainFollowOperation => {
      const item = (rel: 'diverged' | 'ahead') =>
        enqueueOp(
          rel === 'ahead' ? sha(3) : DIVERGED,
          sha(1),
          rel,
          epoch,
          sha(2)
        ).items[0]!;
      return { op: 'enqueue', sha: sha(3), items: [item(first), item(second)] };
    };

    function queuedAhead() {
      const h = harness(new MemoryMainFollowStore());
      h.call({ op: 'syncLive', app: 'calendar', liveSha: sha(1) }, T0);
      h.call(enqueueOp(sha(2), sha(1), 'ahead', 0), T0 + 1);
      return h;
    }

    const cases: Array<
      [string, 'diverged' | 'ahead', 'diverged' | 'ahead', boolean]
    > = [
      ['[diverged, ahead] unlatched', 'diverged', 'ahead', false],
      ['[ahead, diverged] unlatched', 'ahead', 'diverged', false],
      ['[ahead, ahead] unlatched', 'ahead', 'ahead', false],
      ['[diverged, ahead@E] latched at E', 'diverged', 'ahead', true],
      ['[ahead@E, diverged] latched at E', 'ahead', 'diverged', true],
    ];
    for (const [name, first, second, latched] of cases) {
      it(`${name}: INVALID_STATE, nothing read into or written to the store`, () => {
        const h = latched ? latchedWithQueuedAhead() : queuedAhead();
        const now = T0 + 5;
        const before = JSON.stringify(h.call({ op: 'status' }, now));
        const res = runMainFollowOperation(
          h.store,
          (w) => w(),
          pair(first, second, latched ? 1 : 0),
          now
        );
        expect(res.ok).toBe(false);
        expect(res.ok ? null : res.code).toBe('INVALID_STATE');
        expect(JSON.stringify(h.call({ op: 'status' }, now))).toBe(before);
      });
    }

    it('the same delivery with one item per app is accepted (control)', () => {
      const { call } = queuedAhead();
      const one = pair('ahead', 'ahead', 0) as EnqueueOperation;
      const res = call({ ...one, items: [one.items[0]!] }, T0 + 5);
      expect(res.results.map((r: { action: string }) => r.action)).toEqual([
        'superseded_queued',
      ]);
      expect(cal(call, T0 + 5).queued?.sha).toBe(sha(3));
    });
  });
});
