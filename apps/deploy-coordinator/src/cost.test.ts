import { describe, expect, it } from 'vitest';
import { LIMITS } from './core';
import { type Operation, runOperation } from './environment-service';
import type { EnvironmentName } from './projects';
import { QUALIFIED_QUEUE_LIMIT } from './qualification';
import { SqlEnvironmentStore } from './sql-store';
import { meteredSql } from './test-support';

// Cloudflare bills every row a write touches in a table and in each of its
// indexes. Each table's weight is its own b-tree plus the secondary indexes the
// schema in sql-store.ts creates on it; text-keyed tables are WITHOUT ROWID, so
// their primary key is the table itself. Every changed row is counted at full
// weight, whether or not the write moved an indexed column.
const WEIGHT: Record<string, number> = {
  // table (keyed by id), idempotency_key unique, (lane, seq), (status, created_at)
  deployments: 4,
  lanes: 1,
  // integer primary key is the rowid
  meta: 1,
  budget: 1,
};

const T0 = Date.UTC(2026, 10, 20, 12);

function metered(
  environment: EnvironmentName = 'production',
  project = 'calendar'
) {
  const { sql, meter } = meteredSql(WEIGHT);
  let store = new SqlEnvironmentStore(sql);
  let counter = 0;
  const newId = () =>
    `00000000-0000-4000-8000-${(++counter).toString().padStart(12, '0')}`;
  // Returns the operation's result and the rows it wrote.
  const attempt = (operation: Operation, now: number) => {
    const before = meter.rows;
    const result = runOperation(
      store,
      (work) => work(),
      { project, environment },
      operation,
      now,
      newId
    );
    return { result, rows: meter.rows - before };
  };
  const run = (operation: Operation, now: number) => {
    const { result, rows } = attempt(operation, now);
    if (!result.ok) throw new Error(result.code);
    return { value: result.value as any, rows };
  };
  const create = (runId: number, now: number, lane = 'default') =>
    run(
      {
        op: 'create',
        input: {
          project,
          environment,
          lane,
          kind: 'deploy',
          sha: runId.toString(16).padStart(40, '0'),
          ref: 'refs/heads/production',
          plan: null,
          sourceDeploymentId: null,
          artifact:
            project === 'upskii'
              ? {
                  kind: 'actions',
                  id: 'fixture',
                  digest: `sha256:${'a'.repeat(64)}`,
                }
              : null,
          logsUrl: null,
          actor: 'github:ci',
          runId,
          idempotencyKey: `ci:${runId}:1:${lane}`,
          bodyDigest: `digest-${runId}`,
        },
      },
      now
    );
  return {
    run,
    attempt,
    create,
    meter,
    restart() {
      store = new SqlEnvironmentStore(sql);
    },
  };
}

// Rows written per call, pinned. A change to the schema or the state machine
// that moves these numbers must update the cost ceiling in
// apps/docs/build/devops/deployment-coordinator.mdx.
describe('rows written per call', () => {
  it('pins the direct cost of each CI call', () => {
    const m = metered();
    const first = m.create(100, T0);
    // budget 1, sequence 1 (2 when the meta row is first written), lane 1,
    // deployment 4
    expect(first.rows).toBe(8);
    const id = first.value.deployment.id;

    const claim = m.run({ op: 'claim', id, workerId: 'w', runId: 100 }, T0);
    expect(claim.rows).toBe(6);
    const grant = claim.value.grant;

    const second = m.create(101, T0 + 1);
    expect(second.rows).toBe(7);
    const waiting = m.run(
      {
        op: 'claim',
        id: second.value.deployment.id,
        workerId: 'w',
        runId: 101,
      },
      T0 + 2
    );
    expect(waiting.value.decision).toBe('wait');
    expect(waiting.rows).toBe(1);

    const beat = m.run({ op: 'heartbeat', id, grant, runId: 100 }, T0 + 3);
    expect(beat.rows).toBe(5);

    const done = m.run(
      {
        op: 'complete',
        id,
        runId: 100,
        input: {
          grant,
          outcome: 'succeeded',
          url: null,
          artifact: null,
          failureReason: null,
        },
      },
      T0 + 4
    );
    expect(done.rows).toBe(6);

    // Operator reads, stop and resume are not counted against the budget.
    expect(m.run({ op: 'snapshot' }, T0 + 5).rows).toBe(0);
    expect(m.run({ op: 'status' }, T0 + 5).rows).toBe(0);
    expect(m.run({ op: 'get', id }, T0 + 5).rows).toBe(0);
    expect(m.run({ op: 'stop', actor: 'op', reason: 'x' }, T0 + 5).rows).toBe(
      1
    );
  });

  it('bounds ready reads and the largest Upskii supersession', () => {
    const m = metered('production', 'upskii');
    let id = '';
    for (let run = 1; run <= QUALIFIED_QUEUE_LIMIT; run++)
      id = m.create(run, T0).value.deployment.id;
    const ready = m.run({ op: 'ready' }, T0);
    expect(ready.rows).toBe(1);
    const liveSha = 'f'.repeat(40);
    const claim = m.run(
      {
        op: 'claim',
        id,
        workerId: 'worker',
        runId: QUALIFIED_QUEUE_LIMIT,
        proof: {
          liveSha,
          ancestors: [liveSha, ...ready.value.queuedShas],
          coveredByLive: false,
        },
      },
      T0
    );
    expect(claim.rows).toBe(6);
    const complete = m.run(
      {
        op: 'complete',
        id,
        runId: QUALIFIED_QUEUE_LIMIT,
        input: {
          grant: claim.value.grant,
          outcome: 'succeeded',
          url: null,
          artifact: null,
          failureReason: null,
        },
      },
      T0
    );
    expect(complete.rows).toBe(6 + (QUALIFIED_QUEUE_LIMIT - 1) * 5);
  });

  it('pins resolving a marker', () => {
    const m = metered();
    const publish = (runId: number, now: number) => {
      const id = m.create(runId, now).value.deployment.id;
      const { grant } = m.run(
        { op: 'claim', id, workerId: 'w', runId },
        now
      ).value;
      m.run(
        {
          op: 'complete',
          id,
          runId,
          input: {
            grant,
            outcome: 'succeeded',
            url: null,
            artifact: null,
            failureReason: null,
          },
        },
        now
      );
      return id;
    };
    const good = publish(100, T0);
    publish(101, T0 + 1);
    const marker = m.run({ op: 'rollback', id: good, actor: 'op' }, T0 + 2)
      .value.deployment;
    // budget 1, lane epoch 1, then the terminal transition: lane 1 and
    // deployment 4, charged to the marker's create in the ceiling.
    const resolved = m.run(
      {
        op: 'resolve',
        id: marker.id,
        outcome: 'succeeded',
        actor: 'op',
        url: null,
      },
      T0 + 3
    );
    expect(resolved.rows).toBe(7);
  });

  it('replaces the budget row on the first call of a UTC day', () => {
    const m = metered();
    m.create(100, T0);
    const tomorrow = T0 + 24 * 60 * 60_000;
    const claim = m.run(
      {
        op: 'claim',
        id: '00000000-0000-4000-8000-000000000001',
        workerId: 'w',
        runId: 100,
      },
      tomorrow
    );
    // Yesterday's counter is deleted (1) and today's inserted (1), on top of
    // the claim's own writes.
    expect(claim.rows).toBe(2 + 5);
  });

  it('pins a create that supersedes and prunes at full retention', () => {
    const m = metered();
    for (let run = 1; run <= LIMITS.retainPerLane + 1; run += 1)
      m.create(run, T0 + run);
    // The newest create supersedes the one queued deploy (finish: lane 1,
    // deployment 4) and prunes the oldest finished row past retention (4).
    const next = m.create(LIMITS.retainPerLane + 2, T0 + 1_000);
    expect(next.rows).toBe(7 + 5 + 4);
  });

  it('bounds the amortized rows of a worst-case deployment lifecycle', () => {
    const m = metered();
    const start = m.meter.rows;
    let calls = 0;
    const call = (operation: Operation, now: number) => {
      calls += 1;
      return m.run(operation, now).value;
    };
    // An earlier run holds the lane, so this one polls for the client's full
    // 30-minute wait (a dozen backed-off polls), then heartbeats every four
    // minutes for the 90-minute attempt ceiling.
    calls += 1;
    const other = m.create(99, T0).value.deployment.id;
    const held = call({ op: 'claim', id: other, workerId: 'a', runId: 99 }, T0);
    calls += 1;
    const id = m.create(100, T0).value.deployment.id;
    for (let poll = 0; poll < 12; poll += 1)
      expect(
        call({ op: 'claim', id, workerId: 'w', runId: 100 }, T0 + poll).decision
      ).toBe('wait');
    call(
      {
        op: 'complete',
        id: other,
        runId: 99,
        input: {
          grant: held.grant,
          outcome: 'succeeded',
          url: null,
          artifact: null,
          failureReason: null,
        },
      },
      T0 + 95
    );
    const { grant } = call(
      { op: 'claim', id, workerId: 'w', runId: 100 },
      T0 + 96
    );
    for (let beat = 0; beat < 23; beat += 1)
      call({ op: 'heartbeat', id, grant, runId: 100 }, T0 + 97 + beat);
    call(
      {
        op: 'complete',
        id,
        runId: 100,
        input: {
          grant,
          outcome: 'succeeded',
          url: null,
          artifact: null,
          failureReason: null,
        },
      },
      T0 + 200
    );
    // About four rows a call, including the environment's first sequence row.
    expect(calls).toBe(41);
    expect(m.meter.rows - start).toBe(166);
  });
});

describe('durable limits across coordinator restarts', () => {
  it('settles the maximum expired preview queue only once, even when the triggering operation fails', () => {
    const m = metered('preview');
    for (let run = 1; run <= LIMITS.openPreviewLanes; run++)
      m.create(run, T0, `feature/${run}`);

    const expired = T0 + LIMITS.queueTtlMs + 1;
    const missing = '00000000-0000-4000-8000-999999999999';
    const claim = {
      op: 'claim',
      id: missing,
      workerId: 'ci',
      runId: 99,
    } as const;
    expect(m.attempt(claim, expired)).toMatchObject({
      result: { ok: false, code: 'NOT_FOUND' },
      rows: 1 + LIMITS.openPreviewLanes * 5,
    });

    m.restart();
    expect(m.attempt(claim, expired)).toMatchObject({
      result: { ok: false, code: 'NOT_FOUND' },
      rows: 1,
    });
    const status = m.run({ op: 'snapshot' }, expired);
    expect(status.rows).toBe(0);
    expect(
      status.value.lanes.map(
        ({
          deployments,
        }: {
          deployments: Array<{ status: string; failureReason: string }>;
        }) =>
          deployments.map(({ status, failureReason }) => [
            status,
            failureReason,
          ])
      )
    ).toEqual(
      Array.from({ length: LIMITS.openPreviewLanes }, () => [
        ['cancelled', 'QUEUE_EXPIRED'],
      ])
    );
  });

  it('keeps the daily budget charged across restart after rejected operations', () => {
    const m = metered();
    const midnight = Date.UTC(2026, 10, 21);
    const beforeMidnight = midnight - 1;
    const { id } = m.create(100, beforeMidnight).value.deployment;
    const denied = { op: 'claim', id, workerId: 'ci', runId: 101 } as const;
    for (let call = 1; call < LIMITS.dailyBudget; call++)
      expect(m.attempt(denied, beforeMidnight)).toMatchObject({
        result: { ok: false, code: 'RUN_MISMATCH' },
        rows: 1,
      });

    m.restart();
    const correct = { ...denied, runId: 100 };
    expect(m.attempt(correct, beforeMidnight)).toMatchObject({
      result: { ok: false, code: 'BUDGET_EXHAUSTED' },
      rows: 0,
    });
    expect(m.run({ op: 'get', id }, beforeMidnight)).toMatchObject({
      value: { id, status: 'queued' },
      rows: 0,
    });
    expect(m.run(correct, midnight)).toMatchObject({
      value: { decision: 'granted' },
      rows: 7,
    });
  });
});
