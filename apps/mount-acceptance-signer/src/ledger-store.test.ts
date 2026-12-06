import { describe, expect, it } from 'vitest';
import { memorySql } from './__tests__/sqlite';
import {
  createLedgerStore,
  DAILY_BUDGET,
  DAY_MS,
  MAX_LIVE_RUNS,
  RUN_ID_TTL_MS,
  SWEEP_LIMIT,
} from './ledger-store';

const NOW = Date.parse('2026-12-01T10:00:00Z');
const make = () => {
  const { sql, transaction } = memorySql();
  return { sql, store: createLedgerStore(sql, transaction) };
};
const run = (n: number) => `qa-run-${String(n).padStart(8, '0')}`;

describe('signer ledger', () => {
  it('admits a run id once and refuses its replay', () => {
    const { store } = make();
    expect(store.admit(run(1), NOW)).toEqual({ ok: true });
    expect(store.admit(run(1), NOW + 1000)).toEqual({
      ok: false,
      error: 'replayed',
    });
    expect(store.admit(run(2), NOW)).toEqual({ ok: true });
    expect(store.liveCount()).toBe(2);
  });

  it('keeps a run id for a week, then forgets it', () => {
    const { store } = make();
    store.admit(run(1), NOW);
    expect(store.admit(run(1), NOW + RUN_ID_TTL_MS - 1)).toMatchObject({
      error: 'replayed',
    });
    expect(store.admit(run(1), NOW + RUN_ID_TTL_MS)).toEqual({ ok: true });
  });

  it('caps signatures per UTC day and a replay spends no budget', () => {
    const { store, sql } = make();
    for (let n = 0; n < DAILY_BUDGET; n += 1) {
      expect(store.admit(run(n), NOW)).toEqual({ ok: true });
    }
    expect(store.admit(run(0), NOW)).toMatchObject({ error: 'replayed' });
    expect(store.admit(run(DAILY_BUDGET), NOW)).toEqual({
      ok: false,
      error: 'budget_exhausted',
    });
    const total = sql.exec('SELECT total FROM budget_day').toArray()[0]?.total;
    expect(total).toBe(DAILY_BUDGET);
    // The next UTC day starts a fresh budget and keeps one budget row.
    expect(store.admit(run(DAILY_BUDGET), NOW + DAY_MS)).toEqual({ ok: true });
    expect(sql.exec('SELECT day FROM budget_day').toArray()).toHaveLength(1);
  });

  it('does not claim the run id when the budget refuses', () => {
    const { store } = make();
    for (let n = 0; n < DAILY_BUDGET; n += 1) store.admit(run(n), NOW);
    store.admit(run(9999), NOW);
    expect(store.admit(run(9999), NOW + DAY_MS)).toEqual({ ok: true });
  });

  it('sweeps a bounded number of expired rows per admission', () => {
    const { store } = make();
    for (let n = 0; n < SWEEP_LIMIT + 8; n += 1) store.admit(run(n), NOW);
    expect(store.liveCount()).toBe(SWEEP_LIMIT + 8);
    store.admit(run(5000), NOW + RUN_ID_TTL_MS + 1);
    expect(store.liveCount()).toBe(8 + 1);
  });

  it('fails closed at the live-row cap', () => {
    const { store, sql } = make();
    sql.exec(
      "INSERT INTO ledger_meta (k, v) VALUES ('live', ?) ON CONFLICT (k) DO UPDATE SET v = excluded.v",
      MAX_LIVE_RUNS
    );
    expect(store.admit(run(1), NOW)).toEqual({
      ok: false,
      error: 'replay_capacity',
    });
    expect(sql.exec('SELECT 1 FROM signed_run').toArray()).toHaveLength(0);
  });

  it('is atomic: a thrown insert leaves no run id and no budget spent', () => {
    const { store, sql } = make();
    sql.exec('DROP TABLE budget_day');
    expect(() => store.admit(run(1), NOW)).toThrow();
    expect(sql.exec('SELECT 1 FROM signed_run').toArray()).toHaveLength(0);
  });
});
