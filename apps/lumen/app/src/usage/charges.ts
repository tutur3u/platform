import type { Spent } from './no-answer';
import type { UsageCharge } from './types';

export type Sum = Pick<UsageCharge, 'costUsd' | 'atLeast'> & { unpriced?: number };
/** What a sum says when requests of unknown cost are missing from it: it is a lower limit, and nothing at all while the rest was free. */
export function knownCost({ costUsd, unpriced, atLeast }: Sum) {
  const low = Boolean(unpriced || atLeast);
  return { cost: low && !costUsd ? null : costUsd, low };
}

/** What requests without an answer cost together, as far as that is known. */
export function spentOn(charges: readonly (UsageCharge | undefined)[]): Spent | undefined {
  const asked = charges.filter((charge) => charge !== undefined);
  if (!asked.length) return undefined;
  // One of unknown cost makes the sum a lower limit, as one that is not known in full does.
  const atLeast = asked.reduce((count, charge) => count + (charge.costUsd === null ? 1 : charge.atLeast ?? 0), 0);
  const { cost } = knownCost({ costUsd: asked.reduce((sum, { costUsd }) => sum + (costUsd ?? 0), 0), atLeast });
  return { costUsd: cost, ...(cost !== null && atLeast ? { atLeast } : {}) };
}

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
