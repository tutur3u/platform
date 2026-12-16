import { describe, expect, it } from 'vitest';
import { runMainFollowOperation } from './main-follow-core';
import { MemoryMainFollowStore } from './main-follow-store';
import type { AppQueueState, MainFollowOperation } from './main-follow-types';

const T0 = Date.UTC(2026, 11, 16, 12, 0, 0);
const sha = (n: number) => n.toString(16).padStart(40, '0');

function harness(store: MemoryMainFollowStore) {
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
});
