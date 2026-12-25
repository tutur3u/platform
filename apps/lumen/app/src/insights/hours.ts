import type { Database } from 'bun:sqlite';
import type { UsageGroup } from '../usage/types';

type Hour = Pick<UsageGroup, 'name' | 'requests' | 'unpriced' | 'totalTokens' | 'costUsd'>;

/** What was used in each hour of the person's own clock, named as YYYY-MM-DDTHH. Only read, never stored. */
export function usageHours(db: Database, start: number, end: number, timezone?: string): Hour[] {
  const options = { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23' } as const;
  let format: Intl.DateTimeFormat;
  try { format = new Intl.DateTimeFormat('en-CA', { ...options, timeZone: timezone }); } catch { format = new Intl.DateTimeFormat('en-CA', options); }
  // Clocks differ by quarters of an hour, so whole hours would mix two of them in some places.
  const rows = db.query(`SELECT ts / 900000 * 900000 AS at, count(*) AS requests, count(*) - count(cost_nanos) AS unpriced, sum(total_tokens) AS totalTokens, sum(cost_nanos) / 1000000000.0 AS costUsd
    FROM ai_usage WHERE ts >= ? AND ts <= ? GROUP BY at ORDER BY at`).all(start, end) as (Omit<Hour, 'name'> & { at: number })[];
  const hours = new Map<string, Hour>();
  const sum = (a: number | null, b: number | null) => a === null && b === null ? null : (a ?? 0) + (b ?? 0);
  for (const { at, ...row } of rows) {
    const part = Object.fromEntries(format.formatToParts(at).map(({ type, value }) => [type, value]));
    const name = `${part.year}-${part.month}-${part.day}T${part.hour}`;
    const before = hours.get(name);
    hours.set(name, before ? { name, requests: before.requests + row.requests, unpriced: before.unpriced + row.unpriced, totalTokens: sum(before.totalTokens, row.totalTokens), costUsd: sum(before.costUsd, row.costUsd) } : { name, ...row });
  }
  return [...hours.values()];
}
