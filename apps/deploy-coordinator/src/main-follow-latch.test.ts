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

describe('GH-8471 diverged latch is fail-closed (fail-closed, option A)', () => {
  type Rel = 'ahead' | 'diverged' | 'none';
  const enqueueOp = (
    candidate: string,
    live: string,
    vsLive: Rel,
    epoch: number | undefined,
    queued: string | null = null
  ): MainFollowOperation => ({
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
  const cal = (call: ReturnType<typeof harness>['call'], now: number) =>
    call({ op: 'status' }, now).apps.find(
      (a: AppQueueState) => a.app === 'calendar'
    ) as AppQueueState;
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
    const resolve = (expectedEpoch: number, now: number) =>
      runMainFollowOperation(
        store,
        (w) => w(),
        {
          op: 'resolveLiveDiverged',
          app: 'calendar',
          actor: 'release-owner',
          operator: 'ops-bot',
          reason: 'checked live',
          ackId: 'DESK-ACK-1',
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

    // Replay: no second clear, no second audit record.
    const replay = resolve(1, T0 + 7);
    expect(replay.ok).toBe(false);
    expect(cal(call, T0 + 7).liveDivergedResolutions).toHaveLength(1);

    // A later divergence latches again; the old resolution cannot cover it.
    call(enqueueOp(DIVERGED, sha(1), 'diverged', 1, sha(2)), T0 + 8);
    expect(cal(call, T0 + 8).liveDiverged).toBe(true);
    expect(resolve(1, T0 + 9).ok).toBe(false);
    expect(cal(call, T0 + 9).liveDiverged).toBe(true);
    expect(cal(call, T0 + 9).liveDivergedResolutions).toHaveLength(1);

    // Resolving the new epoch appends; the first record is kept intact.
    expect(resolve(2, T0 + 10).ok).toBe(true);
    const audit = cal(call, T0 + 10).liveDivergedResolutions ?? [];
    expect(audit.map((r) => [r.epoch, r.resolvedAt])).toEqual([
      [1, T0 + 6],
      [2, T0 + 10],
    ]);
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
    const entry = cal(call, T0);
    expect(entry.queued).toBeNull();
    expect(entry.liveDiverged).toBe(false);
  });
});
