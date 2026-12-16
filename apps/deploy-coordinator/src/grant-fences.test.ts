import { describe, expect, it } from 'vitest';
import { LIMITS } from './core';
import { harness, STORES } from './test-support';

const T0 = Date.UTC(2026, 10, 20, 12);
describe.each(STORES)('grant fences (%s store)', (_, store) => {
  it('keeps concurrent preview locks independent across lanes', () => {
    const h = harness(store, 'preview');
    const first = h.deploy(100, T0, { lane: 'feature/first' });
    const second = h.deploy(101, T0, { lane: 'feature/second' });

    const a = h.claim(first.id, T0, 'worker-a');
    const b = h.claim(second.id, T0, 'worker-b');
    expect(a).toMatchObject({
      decision: 'granted',
      grant: { epoch: 1, targetLockId: 'calendar:preview:feature/first' },
    });
    expect(b).toMatchObject({
      decision: 'granted',
      grant: { epoch: 1, targetLockId: 'calendar:preview:feature/second' },
    });

    h.complete(first.id, a.grant, T0 + 1);
    expect(h.store.readLane(first.lane)?.lockDeploymentId).toBeNull();
    expect(h.store.readLane(second.lane)?.lockDeploymentId).toBe(second.id);
    expect(h.claim(second.id, T0 + 2, 'worker-b').grant).toEqual(b.grant);
  });

  it('keeps a rollback marker queued until the publisher releases its lock', () => {
    const h = harness(store);
    const target = h.deploy(100, T0);
    h.complete(target.id, h.claim(target.id, T0).grant, T0 + 1);
    const live = h.deploy(101, T0 + 2);
    h.complete(live.id, h.claim(live.id, T0 + 2).grant, T0 + 3);
    const publisher = h.deploy(102, T0 + 4);
    const { grant } = h.claim(publisher.id, T0 + 4);
    const { deployment: marker } = h.call(
      { op: 'rollback', id: target.id, actor: 'operator' },
      T0 + 5
    );
    const resolve = {
      op: 'resolve',
      id: marker.id,
      outcome: 'succeeded',
      actor: 'operator',
      url: null,
    } as const;

    expect(() => h.call(resolve, T0 + 6)).toThrow('Lane is publishing');
    expect(h.store.readDeployment(marker.id)?.status).toBe('queued');
    expect(h.store.readLane('default')?.lockDeploymentId).toBe(publisher.id);
    expect(h.store.current('default')?.id).toBe(live.id);

    h.complete(publisher.id, grant, T0 + 7);
    expect(h.call(resolve, T0 + 8).status).toBe('succeeded');
    expect(h.store.current('default')?.id).toBe(marker.id);
  });

  it('fences new effects at the exact lease deadline and accepts completion in grace', () => {
    const h = harness(store);
    const deployment = h.deploy(100, T0);
    const { grant } = h.claim(deployment.id, T0);
    const check = {
      op: 'check',
      id: deployment.id,
      grant,
      runId: null,
    } as const;
    const deadline = T0 + LIMITS.leaseMs;

    expect(h.call(check, deadline - 1)).toEqual(grant);
    expect(() => h.call(check, deadline)).toThrow('LEASE_EXPIRED');
    expect(h.store.readLane('default')?.lockDeploymentId).toBe(deployment.id);
    expect(h.complete(deployment.id, grant, deadline + 1)).toMatchObject({
      status: 'succeeded',
      reconciled: false,
    });
  });

  it('requires the original epoch when retrying a completed attempt', () => {
    const h = harness(store);
    const deployment = h.deploy(100, T0);
    const { grant } = h.claim(deployment.id, T0);
    const completed = h.complete(deployment.id, grant, T0 + 1);

    expect(() =>
      h.complete(deployment.id, { ...grant, epoch: grant.epoch + 1 }, T0 + 2)
    ).toThrow('STALE_GRANT');
    expect(h.complete(deployment.id, grant, T0 + 3)).toEqual(completed);
  });

  it('refuses forward checks once a newer deploy run registers while allowing recovery checks', () => {
    const h = harness(store);
    const current = h.deploy(100, T0);
    const { grant } = h.claim(current.id, T0);
    const forwardCheck = {
      op: 'check',
      id: current.id,
      grant,
      runId: 100,
      requireLatest: true,
    } as const;
    const recoveryCheck = {
      op: 'check',
      id: current.id,
      grant,
      runId: 100,
    } as const;

    expect(h.call(forwardCheck, T0 + 1)).toEqual(grant);
    h.deploy(101, T0 + 2);
    expect(() => h.call(forwardCheck, T0 + 3)).toThrow('NEWER_RUN_EXISTS');
    expect(h.call(recoveryCheck, T0 + 3)).toEqual(grant);
  });

  it('fences older runs after a provider-reached failed or unknown deploy, while allowing retry of the same run and ignoring LEASE_SETUP_FAILED', () => {
    const h = harness(store);
    const failed = h.deploy(200, T0);
    const { grant: g200 } = h.claim(failed.id, T0);
    h.complete(failed.id, g200, T0 + 1, 'failed');

    // Older run re-run must be superseded so it cannot downgrade a partial write.
    const olderAfterFailed = h.deploy(150, T0 + 2, {
      idempotencyKey: 'ci:150:2:default',
    });
    expect(olderAfterFailed).toMatchObject({
      status: 'superseded',
      failureReason: 'NEWER_RUN_EXISTS',
    });

    // Re-running attempt 2 of run 200 itself stays permitted.
    const retrySameRun = h.deploy(200, T0 + 3, {
      idempotencyKey: 'ci:200:2:default',
    });
    expect(retrySameRun.status).toBe('queued');
    h.call(
      { op: 'skip', id: retrySameRun.id, runId: 200, reason: 'CANCELLED' },
      T0 + 4
    );

    // An unknown (lapsed) deploy also keeps older runs fenced within its reconcile window.
    const lapsed = h.deploy(1000, T0 + 5);
    h.claim(lapsed.id, T0 + 5);
    const afterLapse = T0 + 5 + LIMITS.leaseMs + LIMITS.graceMs + 1;
    for (let i = 0; i < LIMITS.retainPerLane + 2; i++) {
      const old = h.deploy(210 + i, afterLapse + i);
      expect(old).toMatchObject({
        status: 'superseded',
        failureReason: 'NEWER_RUN_EXISTS',
      });
    }

    // A LEASE_SETUP_FAILED deploy never reached the provider and does not raise the watermark.
    const h2 = harness(store);
    const setupFail = h2.deploy(400, T0);
    const { grant: g400 } = h2.claim(setupFail.id, T0);
    h2.call(
      {
        op: 'complete',
        id: setupFail.id,
        runId: 400,
        input: {
          grant: g400,
          outcome: 'failed',
          url: null,
          artifact: null,
          failureReason: 'LEASE_SETUP_FAILED',
        },
      },
      T0 + 1
    );
    const earlier = h2.deploy(350, T0 + 2);
    expect(earlier.status).toBe('queued');
  });
});
