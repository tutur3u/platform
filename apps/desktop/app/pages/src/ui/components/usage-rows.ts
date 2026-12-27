import type { UsageGroup } from '../../usage/types';
import type { UsageRow } from '../lib/usage-columns';
import { stepStart, type Step } from '../lib/usage-period';

/** Days put together into days, weeks or months. A sum is unknown only when every part of it is. */
export function usageRows(rows: readonly UsageGroup[], step: Step): UsageRow[] {
  const groups = new Map<string, UsageRow>();
  const sum = (a: number | null | undefined, b: number | null) => a == null && b === null ? null : (a ?? 0) + (b ?? 0);
  for (const row of rows) {
    const name = stepStart(row.name, step);
    const before = groups.get(name);
    groups.set(name, { name, requests: (before?.requests ?? 0) + row.requests, tokens: sum(before?.tokens, row.totalTokens), cost: sum(before?.cost, row.costUsd) });
  }
  return [...groups.values()];
}
