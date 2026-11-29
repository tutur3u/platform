import { describe, expect, it } from 'vitest';
import { LIMITS } from './core';
import { SqlEnvironmentStore } from './sql-store';
import { MemoryStore } from './store';
import { harness, meteredSql, STORES } from './test-support';
import type { Deployment } from './types';

const start = Date.UTC(2026, 10, 29);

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
