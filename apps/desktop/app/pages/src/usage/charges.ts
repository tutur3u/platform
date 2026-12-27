import type { UsageCharge } from './types';

/** What several requests for one answer cost together. Not known for one of them means not known for all. */
export function addCharges(charges: readonly (UsageCharge | undefined)[]): UsageCharge | undefined {
  const known = charges.filter((charge) => charge !== undefined);
  if (!known.length) return undefined;
  const sum = (key: 'inputTokens' | 'outputTokens' | 'totalTokens' | 'costUsd') =>
    known.reduce<number | null>((total, charge) => total === null || charge[key] === null ? null : total + charge[key], 0);
  const low = known.reduce((count, { atLeast }) => count + (atLeast ?? 0), 0);
  // One of them that is not known in full makes the sum a lower limit too.
  return { inputTokens: sum('inputTokens'), outputTokens: sum('outputTokens'), totalTokens: sum('totalTokens'), costUsd: sum('costUsd'), ...(low ? { atLeast: low } : {}) };
}
