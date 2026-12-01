import { describe, expect, it } from 'vitest';
import { LIMITS } from './core';
import { QUALIFIED_QUEUE_LIMIT } from './qualification';
import { SqlEnvironmentStore } from './sql-store';
import { MemoryStore } from './store';
import { harness, meteredSql, STORES } from './test-support';
import type { Deployment } from './types';

const start = Date.UTC(2026, 10, 29);
const sealedArtifact = {
  kind: 'actions',
  id: 'sealed',
  digest: `sha256:${'a'.repeat(64)}`,
};
const liveSha = 'f'.repeat(40);

describe.each(STORES)('queue and retention boundaries (%s)', (_, store) => {
  it('expires only entries strictly older than the queue TTL', () => {
    const h = harness(store, 'preview');
    const older = h.deploy(1, start, { lane: 'feature/old' });
    const boundary = h.deploy(2, start + 1, { lane: 'feature/boundary' });
    const fresh = h.deploy(3, start + 2, { lane: 'feature/fresh' });
    const cutoff = start + LIMITS.queueTtlMs + 1;
    const get = (id: string, now: number) =>
      h.call<Deployment>({ op: 'get', id }, now);

    expect(get(older.id, cutoff - 1).status).toBe('queued');
    expect(get(older.id, cutoff)).toMatchObject({
      status: 'cancelled',
      failureReason: 'QUEUE_EXPIRED',
      finishedAt: cutoff,
    });
    expect(get(boundary.id, cutoff).status).toBe('queued');
    expect(get(fresh.id, cutoff).status).toBe('queued');
    expect(get(boundary.id, cutoff + 1).status).toBe('cancelled');
    expect(get(fresh.id, cutoff + 1).status).toBe('queued');
  });

  it('prunes the oldest terminal rows even when out-of-order runs are superseded on arrival', () => {
    const h = harness(store);
    const newest = h.deploy(1000, start);
    const late = Array.from({ length: LIMITS.retainPerLane + 2 }, (_, index) =>
      h.deploy(index + 1, start + index + 1)
    );
    const now = start + late.length;
    const oldest = late.at(0)!;
    const boundary = late.at(2)!;
    const latest = late.at(-1)!;

    expect(h.attempt({ op: 'get', id: oldest.id }, now)).toMatchObject({
      ok: false,
      code: 'NOT_FOUND',
    });
    expect(h.attempt({ op: 'get', id: late[1]!.id }, now)).toMatchObject({
      ok: false,
      code: 'NOT_FOUND',
    });
    expect(
      h.call<Deployment>({ op: 'get', id: boundary.id }, now)
    ).toMatchObject({
      id: boundary.id,
      status: 'superseded',
      failureReason: 'NEWER_RUN_EXISTS',
    });
    expect(h.call<Deployment>({ op: 'get', id: latest.id }, now).status).toBe(
      'superseded'
    );
    expect(h.claim(latest.id, now)).toEqual({
      decision: 'superseded',
      supersededBy: null,
    });
    expect(h.claim(newest.id, now)).toMatchObject({ decision: 'granted' });
  });

  it.each(['promotion', 'rollback'] as const)(
    'keeps older runs fenced after a successful %s becomes current',
    (kind) => {
      const h = harness(store);
      const earlier = h.deploy(1, start);
      h.complete(earlier.id, h.claim(earlier.id, start).grant, start);
      const highest = h.deploy(1000, start + 1);
      h.complete(highest.id, h.claim(highest.id, start + 1).grant, start + 1);

      const staging = harness(store, 'staging');
      const candidate = staging.deploy(2000, start + 2);
      const source = staging.complete(
        candidate.id,
        staging.claim(candidate.id, start + 2).grant,
        start + 2
      );
      const { deployment: marker } = h.call<{ deployment: Deployment }>(
        kind === 'promotion'
          ? { op: 'promotion', source, actor: 'operator' }
          : { op: 'rollback', id: earlier.id, actor: 'operator' },
        start + 3
      );
      h.call(
        {
          op: 'resolve',
          id: marker.id,
          outcome: 'succeeded',
          actor: 'operator',
          url: null,
        },
        start + 4
      );
      if (kind === 'rollback')
        h.call({ op: 'releaseHold', lane: 'default' }, start + 5);

      for (let index = 0; index < LIMITS.retainPerLane; index++) {
        expect(h.deploy(index + 2, start + 6 + index).status).toBe(
          'superseded'
        );
      }
      const now = start + 6 + LIMITS.retainPerLane;
      expect(h.call({ op: 'snapshot' }, now).lanes[0].current).toMatchObject({
        id: marker.id,
        kind,
        status: 'succeeded',
      });

      const late = h.deploy(999, now);
      expect(h.claim(late.id, now)).toEqual({
        decision: 'superseded',
        supersededBy: null,
      });
      expect(
        h.call<Deployment>({ op: 'get', id: highest.id }, now)
      ).toMatchObject({
        runId: 1000,
        status: 'succeeded',
      });
    }
  );

  it('never picks an expired queued entry and frees qualified capacity for fresh entries', () => {
    const h = harness(store, 'production', 'upskii');
    const expired = Array.from({ length: QUALIFIED_QUEUE_LIMIT }, (_, index) =>
      h.deploy(index + 1, start + index, { artifact: sealedArtifact })
    );
    const oldest = expired[0]!;
    const cutoff = start + LIMITS.queueTtlMs + 1;

    expect(
      h.call(
        {
          op: 'claim',
          id: oldest.id,
          workerId: 'ci',
          runId: oldest.runId,
          proof: { liveSha, ancestors: [liveSha], coveredByLive: false },
        },
        cutoff
      )
    ).toEqual({ decision: 'terminal', status: 'cancelled' });
    expect(h.store.readLane('default')?.lockDeploymentId).toBeNull();
    expect(h.call({ op: 'ready' }, cutoff).queuedShas).not.toContain(
      oldest.sha
    );

    const fresh = h.deploy(QUALIFIED_QUEUE_LIMIT + 1, cutoff, {
      artifact: sealedArtifact,
    });
    const allExpiredAt =
      start + QUALIFIED_QUEUE_LIMIT - 1 + LIMITS.queueTtlMs + 1;
    expect(h.call({ op: 'ready' }, allExpiredAt).queuedShas).toEqual([
      fresh.sha,
    ]);
    expect(
      h.call(
        {
          op: 'claim',
          id: fresh.id,
          workerId: 'ci',
          runId: fresh.runId,
          proof: { liveSha, ancestors: [liveSha], coveredByLive: false },
        },
        allExpiredAt
      )
    ).toMatchObject({ decision: 'granted' });
  });

  it.each([
    [
      'standard production prunes unknown strictly past reconcileMs',
      'calendar',
      true,
    ],
    ['satellite production retains unknown past reconcileMs', 'chat', false],
  ] as const)('%s', (_, project, prunedPastWindow) => {
    const h = harness(store, 'production', project);
    const stuck = h.deploy(1, start);
    h.claim(stuck.id, start);
    const lapsedAt = start + LIMITS.leaseMs + LIMITS.graceMs + 1;
    expect(
      h.call<Deployment>({ op: 'get', id: stuck.id }, lapsedAt)
    ).toMatchObject({ status: 'unknown', finishedAt: lapsedAt });
    for (let run = 2; run <= LIMITS.retainPerLane + 3; run++) {
      const queued = h.deploy(run, lapsedAt + run);
      h.call(
        { op: 'skip', id: queued.id, runId: run, reason: 'SKIP' },
        lapsedAt + run
      );
    }

    const atBoundary = lapsedAt + LIMITS.reconcileMs;
    const atBoundarySkip = h.deploy(500, atBoundary);
    h.call(
      { op: 'skip', id: atBoundarySkip.id, runId: 500, reason: 'SKIP' },
      atBoundary
    );
    expect(
      h.call<Deployment>({ op: 'get', id: stuck.id }, atBoundary).status
    ).toBe('unknown');

    const pastBoundary = atBoundary + 1;
    const pastBoundarySkip = h.deploy(501, pastBoundary);
    h.call(
      { op: 'skip', id: pastBoundarySkip.id, runId: 501, reason: 'SKIP' },
      pastBoundary
    );
    const lookup = h.attempt({ op: 'get', id: stuck.id }, pastBoundary);
    if (prunedPastWindow) {
      expect(lookup).toMatchObject({ ok: false, code: 'NOT_FOUND' });
    } else {
      expect(lookup).toMatchObject({
        ok: true,
        value: { id: stuck.id, status: 'unknown' },
      });
    }
  });

  it('orders lanes and failures deterministically on timestamp ties', () => {
    const preview = harness(store, 'preview');
    preview.deploy(1, start, { lane: 'feature/b', idempotencyKey: 'k:b' });
    preview.deploy(2, start, { lane: 'feature/a', idempotencyKey: 'k:a' });
    preview.deploy(3, start + 10, { lane: 'feature/c', idempotencyKey: 'k:c' });
    expect(preview.store.listLanes().map((lane) => lane.lane)).toEqual([
      'feature/c',
      'feature/a',
      'feature/b',
    ]);

    const prod = harness(store, 'production');
    const first = prod.deploy(10, start);
    prod.complete(
      first.id,
      prod.claim(first.id, start).grant,
      start + 5,
      'failed'
    );
    const second = prod.deploy(11, start + 1);
    prod.complete(
      second.id,
      prod.claim(second.id, start + 1).grant,
      start + 5,
      'failed'
    );
    expect(prod.store.lastFailure('default')?.id).toBe(second.id);
  });
});

it('bounds pruning writes when a new publish replaces a marker and the preserved run', () => {
  const { sql, meter } = meteredSql({ deployments: 4 });
  const production = harness(() => new SqlEnvironmentStore(sql));
  const staging = harness(() => new MemoryStore(), 'staging');
  function publish(
    env: ReturnType<typeof harness>,
    runId: number,
    now: number
  ) {
    const { id } = env.deploy(runId, now);
    return env.complete(id, env.claim(id, now).grant, now);
  }

  const highest = publish(production, 1000, start);
  const source = publish(staging, 2000, start + 1);
  const { deployment: marker } = production.call<{ deployment: Deployment }>(
    { op: 'promotion', source, actor: 'operator' },
    start + 2
  );
  production.call(
    {
      op: 'resolve',
      id: marker.id,
      actor: 'operator',
      outcome: 'succeeded',
      url: null,
    },
    start + 3
  );
  for (let index = 0; index < LIMITS.retainPerLane; index++)
    production.deploy(index + 1, start + 4 + index);

  const now = start + 4 + LIMITS.retainPerLane;
  const beforeLate = meter.rows;
  expect(production.deploy(999, now).status).toBe('superseded');
  expect(meter.rows - beforeLate).toBe(7 + 4);

  const { id } = production.deploy(1001, now);
  const { grant } = production.claim(id, now);
  const beforeComplete = meter.rows;
  expect(production.complete(id, grant, now)).toMatchObject({
    id,
    status: 'succeeded',
  });
  expect(meter.rows - beforeComplete).toBe(6 + 2 * 4);
  for (const pruned of [highest, marker])
    expect(production.attempt({ op: 'get', id: pruned.id }, now)).toMatchObject(
      {
        ok: false,
        code: 'NOT_FOUND',
      }
    );
});
