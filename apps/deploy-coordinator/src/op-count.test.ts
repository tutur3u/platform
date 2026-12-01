import { describe, expect, it } from 'vitest';
import {
  CI_LIMITS,
  type CiOperation,
  type CiRegistrationInput,
  runCiOperation,
} from './ci-registry';
import { SqlCiStore } from './ci-store';
import { LIMITS } from './core';
import type { Operation } from './environment-service';
import { instrumentedEnv, instrumentedSql } from './test-support';
import type { Deployment } from './types';

const CI_WEIGHT = { ci_registrations: 1, ci_meta: 1, ci_budget: 1 };
const T0 = Date.UTC(2026, 10, 20, 12);
const LIVE_SHA = 'f'.repeat(40);

describe('environment storage op-counts and idempotent retries', () => {
  it('bounds reads, writes and transactions across lifecycle and retries', () => {
    const env = instrumentedEnv();
    const input = env.createInput(100);
    const id = env.run<{ deployment: Deployment }>({ op: 'create', input }, T0)
      .value.deployment.id;
    const grant = env.run({ op: 'claim', id, workerId: 'w1', runId: 100 }, T0)
      .value.grant;

    const cases: Array<[string, Operation, number, string[]]> = [
      ['idempotent create retry', { op: 'create', input }, 1, ['budget']],
      [
        'conflicting create retry',
        { op: 'create', input: { ...input, bodyDigest: 'other' } },
        1,
        ['budget'],
      ],
      [
        'idempotent claim retry',
        { op: 'claim', id, workerId: 'w1', runId: 100 },
        1,
        ['budget'],
      ],
      [
        'contending worker wait',
        { op: 'claim', id, workerId: 'w2', runId: 100 },
        1,
        ['budget'],
      ],
      [
        'plain lease check',
        { op: 'check', id, grant, runId: 100 },
        1,
        ['budget'],
      ],
      [
        'stale grant heartbeat',
        {
          op: 'heartbeat',
          id,
          grant: { ...grant, epoch: grant.epoch + 1 },
          runId: 100,
        },
        1,
        ['budget'],
      ],
      [
        'complete publishing',
        env.complete(id, grant, 100),
        6,
        ['budget', 'deployments', 'lanes'],
      ],
      [
        'idempotent complete retry',
        env.complete(id, grant, 100),
        1,
        ['budget'],
      ],
      [
        'conflicting complete retry',
        env.complete(id, grant, 100, 'failed'),
        1,
        ['budget'],
      ],
      [
        'claim on terminal deployment',
        { op: 'claim', id, workerId: 'w1', runId: 100 },
        1,
        ['budget'],
      ],
      [
        'stop fence activation',
        { op: 'stop', actor: 'op', reason: 'x' },
        1,
        ['meta'],
      ],
      [
        'idempotent stop retry',
        { op: 'stop', actor: 'op', reason: 'y' },
        0,
        [],
      ],
      ['resume from stop', { op: 'resume' }, 1, ['meta']],
      ['idempotent resume retry', { op: 'resume' }, 0, []],
      ['exempt snapshot read', { op: 'snapshot' }, 0, []],
      ['exempt status read', { op: 'status' }, 0, []],
      ['exempt get read', { op: 'get', id }, 0, []],
    ];

    // Exact SQL statement counts per operation: a cheap read or idempotent
    // retry that gains extra zero-row statements or an N+1 read loop fails here.
    const statements: Record<string, [reads: number, writes: number]> = {
      'idempotent create retry': [4, 2],
      'conflicting create retry': [4, 2],
      'idempotent claim retry': [6, 2],
      'contending worker wait': [6, 2],
      'plain lease check': [5, 2],
      'stale grant heartbeat': [4, 2],
      'complete publishing': [6, 5],
      'idempotent complete retry': [4, 2],
      'conflicting complete retry': [4, 2],
      'claim on terminal deployment': [6, 2],
      'stop fence activation': [3, 1],
      'idempotent stop retry': [3, 0],
      'resume from stop': [3, 1],
      'idempotent resume retry': [3, 0],
      'exempt snapshot read': [6, 0],
      'exempt status read': [7, 0],
      'exempt get read': [3, 0],
    };

    for (const [label, op, writeRows, tablesWritten] of cases) {
      const { counts } = env.attempt(op, T0 + 1);
      expect(counts.writeRows, label).toBe(writeRows);
      expect(counts.tablesWritten, label).toEqual(tablesWritten);
      expect(counts.transactions, label).toBe(3);
      expect([counts.readOps, counts.writeOps], label).toEqual(
        statements[label]
      );
    }
  });

  it('bounds op-counts for skip, cancel, rollback, hold, satellite and attach', () => {
    const env = instrumentedEnv();
    const idempotentOps: Array<[string, () => Operation, number]> = [
      [
        'skip',
        () => ({
          op: 'skip',
          id: env.create(100, T0).id,
          runId: 100,
          reason: 'SKIP',
        }),
        6,
      ],
      [
        'cancel',
        () => ({ op: 'cancel', id: env.create(101, T0 + 1).id, actor: 'op' }),
        6,
      ],
      [
        'rollback',
        () => {
          const good = env.publish(102, T0 + 2);
          env.publish(103, T0 + 3);
          return { op: 'rollback', id: good.id, actor: 'op' };
        },
        7,
      ],
    ];
    for (const [label, makeOp, firstRows] of idempotentOps) {
      const op = makeOp();
      expect(env.run(op, T0 + 4).counts.writeRows, label).toBe(firstRows);
      expect(env.run(op, T0 + 4).counts, `${label} repeat`).toMatchObject({
        writeRows: 1,
        tablesWritten: ['budget'],
      });
    }
    expect(
      env.run({ op: 'releaseHold', lane: 'default' }, T0 + 5).counts.writeRows
    ).toBe(2);

    const sat = instrumentedEnv('production', 'chat');
    const satDep = sat.create(200, T0);
    const satGrant = sat.run(
      { op: 'claim', id: satDep.id, workerId: 'w', runId: 200 },
      T0
    ).value.grant;
    const intent = {
      operation: 'upload' as const,
      requestId: '30000000-0000-4000-8000-000000000000',
      baselineVersion: '20000000-0000-4000-8000-000000000000',
      expectedDeployment: '10000000-0000-4000-8000-000000000000',
    };
    const satCheck: Operation = {
      op: 'check',
      id: satDep.id,
      grant: satGrant,
      runId: 200,
      intent,
    };
    expect(sat.run(satCheck, T0 + 1).counts.writeRows).toBe(5);
    const dup = sat.attempt(satCheck, T0 + 2);
    expect(dup.result).toMatchObject({ ok: false, code: 'CONFLICT' });
    expect(dup.counts).toMatchObject({
      writeRows: 1,
      tablesWritten: ['budget'],
    });

    const upskii = instrumentedEnv('production', 'upskii');
    const uInput = upskii.createInput(300);
    const uDep = upskii.run<{ deployment: Deployment }>(
      { op: 'create', input: uInput },
      T0
    ).value.deployment;
    const idCtx = {
      id: uDep.id,
      sha: uInput.sha,
      idempotencyKey: uInput.idempotencyKey,
    };
    upskii.run(
      {
        op: 'claim',
        id: uDep.id,
        workerId: 'w',
        runId: 300,
        proof: {
          liveSha: LIVE_SHA,
          ancestors: [LIVE_SHA],
          coveredByLive: false,
        },
      },
      T0 + 1,
      idCtx
    );
    expect(
      upskii.run({ op: 'attach', id: uDep.id, runId: 300 }, T0 + 2, idCtx)
        .counts
    ).toMatchObject({
      writeRows: 5,
      transactions: 3,
      tablesWritten: ['budget', 'deployments'],
    });
  });

  it('short-circuits in one transaction with zero writes at daily budget', () => {
    const env = instrumentedEnv();
    const dep = env.create(100, T0);
    for (let i = 1; i < LIMITS.dailyBudget; i += 1) {
      env.attempt({ op: 'claim', id: dep.id, workerId: 'w', runId: 999 }, T0);
    }
    const denied = env.attempt(
      { op: 'claim', id: dep.id, workerId: 'w', runId: 100 },
      T0
    );
    expect(denied.result).toMatchObject({
      ok: false,
      code: 'BUDGET_EXHAUSTED',
    });
    expect(denied.counts).toMatchObject({
      writeRows: 0,
      writeOps: 0,
      readOps: 1,
      transactions: 1,
      tablesWritten: [],
    });
  });
});

describe('CI registry storage op-counts and transaction bounds', () => {
  const sha = (n: number) => n.toString(16).padStart(40, '0');
  const regInput = (n: number): CiRegistrationInput => ({
    sha: sha(n),
    before: sha(n - 1),
    base: null,
    plan: [
      {
        workflow: 'type-check.yaml',
        run: true,
        reason: 'affected',
        closureKey: 'ab'.repeat(16),
      },
    ],
    runId: 1_000 + n,
    runAttempt: 1,
    actor: 'github:pusher',
    logsUrl: `https://github.com/tutur3u/platform/actions/runs/${1_000 + n}/attempts/1`,
  });

  it('pins single-transaction op-counts for every CI registry operation', () => {
    const { sql, meter, measure } = instrumentedSql(CI_WEIGHT);
    const store = new SqlCiStore(sql);
    const transact = <T>(work: () => T): T => {
      meter.transactions += 1;
      return work();
    };
    const call = (op: CiOperation, now: number) =>
      measure(() => runCiOperation(store, transact, op, now));

    // Columns: label, operation, rows written, tables written, SQL reads, SQL writes.
    const cases: Array<
      [string, CiOperation, number, string[], number, number]
    > = [
      [
        'new',
        { op: 'register', input: regInput(1) },
        2,
        ['ci_budget', 'ci_registrations'],
        3,
        4,
      ],
      ['repeat', { op: 'register', input: regInput(1) }, 0, [], 2, 0],
      ['list', { op: 'list', limit: 10 }, 0, [], 1, 0],
      ['get', { op: 'get', sha: sha(1) }, 0, [], 1, 0],
      ['status', { op: 'status' }, 0, [], 3, 0],
      [
        'stop',
        { op: 'stop', actor: 'op', reason: 'drill' },
        1,
        ['ci_meta'],
        1,
        1,
      ],
      [
        'repeat stop',
        { op: 'stop', actor: 'op', reason: 'again' },
        0,
        [],
        1,
        0,
      ],
      ['stopped register', { op: 'register', input: regInput(2) }, 0, [], 1, 0],
      ['resume', { op: 'resume' }, 1, ['ci_meta'], 1, 1],
      ['repeat resume', { op: 'resume' }, 0, [], 1, 0],
    ];

    for (const [label, op, writeRows, tablesWritten, reads, writes] of cases) {
      const { counts } = call(op, T0);
      expect(counts.transactions, label).toBe(1);
      expect(counts.writeRows, label).toBe(writeRows);
      expect(counts.tablesWritten, label).toEqual(tablesWritten);
      expect([counts.readOps, counts.writeOps], label).toEqual([reads, writes]);
    }

    for (let n = 2; n <= CI_LIMITS.dailyBudget; n += 1) {
      call({ op: 'register', input: regInput(n) }, T0);
    }
    const over = call({ op: 'register', input: regInput(9_999) }, T0);
    expect(over.value).toMatchObject({ ok: false, code: 'BUDGET_EXHAUSTED' });
    expect(over.counts).toMatchObject({
      transactions: 1,
      writeRows: 0,
      writeOps: 0,
      tablesWritten: [],
    });
  });
});
