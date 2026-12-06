/**
 * `SignerLedger` over SQLite: one signature per QA run id, and a hard daily
 * cap on signatures. Both are decided in one SQLite transaction, strongly
 * consistent, so a replay to another isolate or region is refused. Never KV
 * or isolate memory.
 *
 * Bounds: each admission first deletes at most `SWEEP_LIMIT` expired run ids,
 * then inserts at most one row. Live rows are counted in a meta row (no table
 * scans) and capped at `MAX_LIVE_RUNS`; at the cap the store refuses new
 * runs, failing closed, until sweeps free space. Run ids are kept for
 * `RUN_ID_TTL_MS`, long past the five-minute window in which a QA pass can
 * be signed. Only the current UTC day's budget row is kept. There is no alarm.
 */
import { firstRow, type SqlRunner, type Transaction } from './sql';

export const SWEEP_LIMIT = 32;
export const MAX_LIVE_RUNS = 5_000;
export const RUN_ID_TTL_MS = 7 * 24 * 60 * 60 * 1000;
export const DAILY_BUDGET = 200;
export const DAY_MS = 24 * 60 * 60 * 1000;

export type AdmitResult =
  | Readonly<{ ok: true }>
  | Readonly<{
      ok: false;
      error: 'replayed' | 'replay_capacity' | 'budget_exhausted';
    }>;

export function utcDay(nowMs: number): string {
  return new Date(nowMs).toISOString().slice(0, 10);
}

export function createLedgerStore(sql: SqlRunner, transaction: Transaction) {
  for (const statement of [
    `CREATE TABLE IF NOT EXISTS signed_run (
      run_id TEXT PRIMARY KEY,
      expires_at INTEGER NOT NULL
    )`,
    'CREATE INDEX IF NOT EXISTS signed_run_expiry ON signed_run (expires_at)',
    `CREATE TABLE IF NOT EXISTS ledger_meta (
      k TEXT PRIMARY KEY,
      v INTEGER NOT NULL
    )`,
    `CREATE TABLE IF NOT EXISTS budget_day (
      day TEXT PRIMARY KEY,
      total INTEGER NOT NULL
    )`,
  ]) {
    sql.exec(statement);
  }

  const live = () =>
    Number(firstRow(sql, "SELECT v FROM ledger_meta WHERE k = 'live'")?.v ?? 0);
  const setLive = (value: number) =>
    sql.exec(
      "INSERT INTO ledger_meta (k, v) VALUES ('live', ?) ON CONFLICT (k) DO UPDATE SET v = excluded.v",
      Math.max(0, value)
    );

  return Object.freeze({
    /**
     * Claims the run id and one unit of the daily budget, or neither. A
     * replayed run id spends no budget.
     */
    admit(runId: string, nowMs: number): AdmitResult {
      return transaction(() => {
        const swept = sql
          .exec(
            `DELETE FROM signed_run WHERE rowid IN (
              SELECT rowid FROM signed_run WHERE expires_at <= ?
              ORDER BY expires_at LIMIT ?
            ) RETURNING 1`,
            nowMs,
            SWEEP_LIMIT
          )
          .toArray().length;
        const count = live() - swept;
        setLive(count);
        if (
          firstRow(
            sql,
            'SELECT 1 AS hit FROM signed_run WHERE run_id = ?',
            runId
          )
        ) {
          return { ok: false, error: 'replayed' } as const;
        }
        if (count + 1 > MAX_LIVE_RUNS) {
          return { ok: false, error: 'replay_capacity' } as const;
        }
        const day = utcDay(nowMs);
        sql.exec('DELETE FROM budget_day WHERE day <> ?', day);
        const total = Number(
          firstRow(sql, 'SELECT total FROM budget_day WHERE day = ?', day)
            ?.total ?? 0
        );
        if (total >= DAILY_BUDGET) {
          return { ok: false, error: 'budget_exhausted' } as const;
        }
        sql.exec(
          'INSERT INTO signed_run (run_id, expires_at) VALUES (?, ?)',
          runId,
          nowMs + RUN_ID_TTL_MS
        );
        setLive(count + 1);
        sql.exec(
          `INSERT INTO budget_day (day, total) VALUES (?, 1)
           ON CONFLICT (day) DO UPDATE SET total = total + 1`,
          day
        );
        return { ok: true } as const;
      });
    },

    liveCount: live,
  });
}
