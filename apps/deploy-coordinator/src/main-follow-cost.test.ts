import { describe, expect, it } from 'vitest';
import { runMainFollowOperation } from './main-follow-core';
import { SqlMainFollowStore } from './main-follow-store';
import {
  MAIN_FOLLOW_LIMITS,
  type MainFollowOperation,
  type MainFollowStatus,
} from './main-follow-types';
import { instrumentedSql, meteredSql } from './test-support';

// Weight = table b-tree only (mf_apps and mf_budget are WITHOUT ROWID with no
// secondary indexes; mf_meta uses INTEGER PRIMARY KEY).
const WEIGHT = { mf_meta: 1, mf_apps: 1, mf_budget: 1 };
const T0 = Date.UTC(2026, 11, 16, 12, 0, 0);
const DAY = 24 * 60 * 60_000;
const sha = (n: number) => n.toString(16).padStart(40, '0');

describe('main-follow H4 budget model, 50%/80% alerts, record-while-over-budget, and op-counts', () => {
  it('pins exact row writes and writes zero rows on duplicates, older SHAs, and status reads', () => {
    const { sql, meter, measure } = instrumentedSql(WEIGHT);
    let store = new SqlMainFollowStore(sql);
    const transact = <T>(work: () => T): T => {
      meter.transactions += 1;
      return work();
    };
    const run = (op: MainFollowOperation, now: number) =>
      measure(() => runMainFollowOperation(store, transact, op, now));

    // First enqueue of 1 app: mf_budget (1) + mf_apps (1) + mf_meta (1) = 3 rows.
    const first = run(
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
    expect(first.value.ok).toBe(true);
    expect(first.counts.transactions).toBe(1);
    expect(first.counts.writeRows).toBe(3);

    // Duplicate enqueue writes 0 rows.
    const dup = run(
      {
        op: 'enqueue',
        sha: sha(2),
        items: [
          {
            app: 'calendar',
            ancestry: {
              vsLive: 'none',
              vsInFlight: 'none',
              vsQueued: 'identical',
            },
          },
        ],
      },
      T0 + 1
    );
    expect(dup.counts.writeRows).toBe(0);

    // Older SHA writes 0 rows.
    const older = run(
      {
        op: 'enqueue',
        sha: sha(1),
        items: [
          {
            app: 'calendar',
            ancestry: {
              vsLive: 'none',
              vsInFlight: 'none',
              vsQueued: 'behind',
            },
          },
        ],
      },
      T0 + 2
    );
    expect(older.counts.writeRows).toBe(0);

    // Status read writes 0 rows.
    expect(run({ op: 'status' }, T0 + 3).counts.writeRows).toBe(0);

    // Stop writes 1 row; repeat stop writes 0 rows.
    expect(
      run({ op: 'stop', actor: 'op', reason: 'drill' }, T0 + 4).counts.writeRows
    ).toBe(1);
    expect(
      run({ op: 'stop', actor: 'op', reason: 'again' }, T0 + 5).counts.writeRows
    ).toBe(0);

    // H1: Enqueue while stopped STILL records newest SHA (never drops!) with bounded 2 rows (mf_apps + mf_meta).
    const whileStopped = run(
      {
        op: 'enqueue',
        sha: sha(3),
        items: [
          {
            app: 'calendar',
            ancestry: { vsLive: 'none', vsInFlight: 'none', vsQueued: 'ahead' },
          },
        ],
      },
      T0 + 6
    );
    expect(whileStopped.value.ok).toBe(true);
    expect(whileStopped.counts.writeRows).toBe(2);

    // Restart preserves stop fence and recorded newest queued SHA.
    store = new SqlMainFollowStore(sql);
    const afterRestart = run({ op: 'status' }, T0 + 7);
    const st = (afterRestart.value as { ok: true; value: MainFollowStatus })
      .value;
    expect(st.meta.stopped).toBe(true);
    expect(st.apps[0]!.queued?.sha).toBe(sha(3));
  });

  it('H4: surfaces 50% and 80% budget alerts, blocks claims at 100%, yet still records enqueues without dropping', () => {
    const { sql, meter } = meteredSql(WEIGHT);
    let store = new SqlMainFollowStore(sql);
    const exec = (op: MainFollowOperation, now: number) => {
      const before = meter.rows;
      const result = runMainFollowOperation(store, (w) => w(), op, now);
      return { result, rows: meter.rows - before };
    };

    const half = Math.ceil(MAIN_FOLLOW_LIMITS.dailyBudget * 0.5);
    const eighty = Math.ceil(MAIN_FOLLOW_LIMITS.dailyBudget * 0.8);

    for (let i = 1; i <= MAIN_FOLLOW_LIMITS.dailyBudget; i++) {
      const res = exec(
        {
          op: 'enqueue',
          sha: sha(i),
          items: [
            {
              app: 'tasks',
              ancestry: {
                vsLive: 'none',
                vsInFlight: 'none',
                vsQueued: i === 1 ? 'none' : 'ahead',
              },
            },
          ],
        },
        T0 + i
      );
      expect(res.result.ok).toBe(true);
      if (i === half) {
        const st = (
          exec({ op: 'status' }, T0 + i).result as {
            ok: true;
            value: MainFollowStatus;
          }
        ).value;
        expect(st.budget.alert).toBe('warn_50');
      }
      if (i === eighty) {
        const st = (
          exec({ op: 'status' }, T0 + i).result as {
            ok: true;
            value: MainFollowStatus;
          }
        ).value;
        expect(st.budget.alert).toBe('warn_80');
      }
    }

    // Restart preserves exhausted budget.
    const T_OVER = T0 + MAIN_FOLLOW_LIMITS.dailyBudget + 10;
    store = new SqlMainFollowStore(sql);
    const stFull = (
      exec({ op: 'status' }, T_OVER).result as {
        ok: true;
        value: MainFollowStatus;
      }
    ).value;
    expect(stFull.budget.alert).toBe('exhausted');

    // Claiming dispatch is blocked with BUDGET_EXHAUSTED and writes 0 rows.
    const deniedClaim = exec({ op: 'claim', maxCount: 1 }, T_OVER + 1);
    expect(deniedClaim.result).toMatchObject({
      ok: false,
      code: 'BUDGET_EXHAUSTED',
    });
    expect(deniedClaim.rows).toBe(0);

    // H1 + H4: Enqueue STILL records newest SHA while over budget (never dropped!).
    const enqOverBudget = exec(
      {
        op: 'enqueue',
        sha: sha(99_999),
        items: [
          {
            app: 'tasks',
            ancestry: { vsLive: 'none', vsInFlight: 'none', vsQueued: 'ahead' },
          },
        ],
      },
      T_OVER + 2
    );
    expect(enqOverBudget.result).toMatchObject({
      ok: true,
      value: { recordedWhilePaused: true },
    });

    // Next UTC day resets budget and lets claim proceed for sha(99_999).
    const nextClaim = exec({ op: 'claim', maxCount: 1 }, T0 + DAY);
    expect(nextClaim.result).toMatchObject({
      ok: true,
      value: {
        decision: 'claimed',
        claimed: [{ app: 'tasks', sha: sha(99_999) }],
      },
    });
  });

  it('N4: charges 0 budget for reads and no-op enqueues, and enforces a separate 400/day GitHub write cap', () => {
    const { sql, meter } = meteredSql(WEIGHT);
    const store = new SqlMainFollowStore(sql);
    const exec = (op: MainFollowOperation, now: number) => {
      const before = meter.rows;
      const result = runMainFollowOperation(store, (w) => w(), op, now);
      return { result, rows: meter.rows - before };
    };

    // Reads charge 0 ops and write 0 rows.
    const stateBefore = exec({ op: 'state' }, T0);
    expect(stateBefore.result.ok).toBe(true);
    expect(stateBefore.rows).toBe(0);
    const status0 = (
      exec({ op: 'status' }, T0).result as { ok: true; value: MainFollowStatus }
    ).value;
    expect(status0.budget.used).toBe(0);
    expect(status0.budget.limit).toBe(6_000);
    expect(status0.githubWriteBudget.limit).toBe(400);
    expect(status0.githubWriteBudget.used).toBe(0);

    // First enqueue charges 1 op; identical no-op enqueue charges 0 ops!
    exec(
      {
        op: 'enqueue',
        sha: sha(1),
        items: [
          {
            app: 'calendar',
            ancestry: { vsLive: 'none', vsInFlight: 'none', vsQueued: 'none' },
          },
        ],
      },
      T0 + 1
    );
    const afterFirst = (
      exec({ op: 'status' }, T0 + 1).result as {
        ok: true;
        value: MainFollowStatus;
      }
    ).value;
    expect(afterFirst.budget.used).toBe(1);

    const noop = exec(
      {
        op: 'enqueue',
        sha: sha(1),
        items: [
          {
            app: 'calendar',
            ancestry: {
              vsLive: 'none',
              vsInFlight: 'none',
              vsQueued: 'identical',
            },
          },
        ],
      },
      T0 + 2
    );
    expect(noop.rows).toBe(0);
    const afterNoop = (
      exec({ op: 'status' }, T0 + 2).result as {
        ok: true;
        value: MainFollowStatus;
      }
    ).value;
    expect(afterNoop.budget.used).toBe(1);

    // 200 dispatches × 2 GitHub writes = 400 writes hits the separate GitHub write cap
    // while DO ops budget (6000) is still far below exhausted!
    for (let i = 1; i <= 200; i++) {
      const s = sha(10 + i);
      exec(
        {
          op: 'enqueue',
          sha: s,
          items: [
            {
              app: 'calendar',
              ancestry: {
                vsLive: i === 1 ? 'none' : 'ahead',
                vsInFlight: 'none',
                vsQueued: i === 1 ? 'ahead' : 'none',
              },
            },
          ],
        },
        T0 + 100 + i * 10
      );
      const claimRes = exec(
        { op: 'claim', maxCount: 1 },
        T0 + 100 + i * 10 + 1
      );
      expect(claimRes.result.ok).toBe(true);
      exec(
        {
          op: 'notifyEnvEvent',
          app: 'calendar',
          kind: 'completed',
          sha: s,
          outcome: 'succeeded',
        },
        T0 + 100 + i * 10 + 2
      );
    }

    const afterCap = (
      exec({ op: 'status' }, T0 + 10_000).result as {
        ok: true;
        value: MainFollowStatus;
      }
    ).value;
    expect(afterCap.githubWriteBudget.used).toBe(400);
    expect(afterCap.githubWriteBudget.alert).toBe('exhausted');
    expect(afterCap.budget.alert).toBe('none');

    // 201st claim is blocked by the 400/day GitHub write cap, while enqueue still records!
    const enq201 = exec(
      {
        op: 'enqueue',
        sha: sha(999),
        items: [
          {
            app: 'calendar',
            ancestry: { vsLive: 'ahead', vsInFlight: 'none', vsQueued: 'none' },
          },
        ],
      },
      T0 + 10_001
    );
    expect(enq201.result.ok).toBe(true);
    const claim201 = exec({ op: 'claim', maxCount: 1 }, T0 + 10_002);
    expect(claim201.result).toMatchObject({
      ok: false,
      code: 'BUDGET_EXHAUSTED',
    });
  });
});
