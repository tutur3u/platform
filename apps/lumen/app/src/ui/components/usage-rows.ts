import { knownCost } from '../../usage/charges';
import type { UsageGroup } from '../../usage/types';
import type { UsageRow } from '../lib/usage-columns';
import { stepStart, type Step } from '../lib/usage-period';

type Part = Pick<UsageGroup, 'name' | 'requests' | 'unpriced' | 'totalTokens' | 'costUsd' | 'atLeast'>;

export function usageRow(part: Part): UsageRow {
  return { name: part.name, requests: part.requests, tokens: part.totalTokens, ...knownCost(part) };
}

/** Days put together into days, weeks or months. A sum of tokens is unknown only when every part of it is. */
export function usageRows(rows: readonly Part[], step: Step): UsageRow[] {
  const groups = new Map<string, Part>();
  const sum = (a: number | null | undefined, b: number | null | undefined) => a == null && b == null ? null : (a ?? 0) + (b ?? 0);
  for (const row of rows) {
    const name = stepStart(row.name, step);
    const before = groups.get(name);
    // What is missing is added up too, and only the whole sum says what is known.
    groups.set(name, { name, requests: (before?.requests ?? 0) + row.requests, unpriced: (before?.unpriced ?? 0) + row.unpriced, totalTokens: sum(before?.totalTokens, row.totalTokens),
      costUsd: sum(before?.costUsd, row.costUsd), atLeast: sum(before?.atLeast, row.atLeast) });
  }
  return [...groups.values()].map(usageRow);
}
