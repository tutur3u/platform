import type {
  Credits,
  Cycle,
  OfferedPlan,
  Plan,
} from '../../shared/account-plan.ts';
import { line } from '../profile/account.ts';
import { type AccountReads, isRecord, timeOf } from './account-reads.ts';

/** "Tuturuuu Workspace Plus Monthly" reads as "Plus". */
const nameOf = (value: unknown): string => {
  const name = line(value);
  return (
    name
      .replace(/^Tuturuuu\s+(?:Workspace\s+)?/iu, '')
      .replace(/\s+(?:Monthly|Yearly|Annual)$/iu, '')
      .trim() || name
  );
};
const cycleOf = (value: unknown): Cycle | null =>
  value === 'month' || value === 'year' ? value : null;
const amountOf = (value: unknown): number | null =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0
    ? value
    : null;

/** One line for each kind of plan, the cheapest first. */
function offeredIn(
  plans: readonly Record<string, unknown>[],
  current: Record<string, unknown> | null
): OfferedPlan[] {
  const byTier = new Map<unknown, OfferedPlan>();
  for (const one of plans) {
    const isFree = one.tier === 'FREE';
    const isPerSeat = one.pricingModel === 'seat_based';
    const cycle = cycleOf(one.billingCycle);
    const cents = amountOf(isPerSeat ? one.pricePerSeat : one.price);
    const name = nameOf(one.name);
    // A plan whose price isn't clear is left out, never shown as free.
    if (!name || (!isFree && (!cycle || !cents))) continue;
    const known = byTier.get(one.tier) ?? {
      ...{ name, isPerSeat: isPerSeat && !isFree, prices: [] },
      isCurrent: current ? current.tier === one.tier : isFree,
    };
    byTier.set(one.tier, known);
    if (
      !isFree &&
      cycle &&
      cents &&
      !known.prices.some((price) => price.cycle === cycle)
    )
      known.prices.push({ cycle, cents });
  }
  const all = [...byTier.values()];
  for (const { prices } of all)
    prices.sort((a, b) => a.cycle.localeCompare(b.cycle));
  const cost = ({ prices: [first] }: OfferedPlan) =>
    first ? first.cents / (first.cycle === 'year' ? 12 : 1) : 0;
  return all.sort((a, b) => cost(a) - cost(b));
}

function planIn(answer: unknown): Plan | null {
  if (!isRecord(answer) || !Array.isArray(answer.plans)) return null;
  const { currentPlan: current, plans } = answer;
  // Null is the free one. Anything else that is no plan says nothing.
  if (current !== null && !isRecord(current)) return null;
  if (!plans.every(isRecord)) return null;
  if (current && !nameOf(current.name)) return null;
  return {
    current: current && {
      name: nameOf(current.name),
      cycle: cycleOf(current.billingCycle),
      seats: amountOf(current.seatCount),
      until: timeOf(current.currentPeriodEnd),
      isEnding: current.cancelAtPeriodEnd === true,
    },
    offered: offeredIn(plans, current),
  };
}

/** What is left of those that come with the plan and those bought on top. */
function creditsIn(answer: unknown): Credits | null {
  if (!isRecord(answer)) return null;
  const { remaining, totalAllocated, bonusCredits } = answer;
  const total = amountOf(totalAllocated);
  if (typeof remaining !== 'number' || !Number.isFinite(remaining)) return null;
  if (total === null) return null;
  return {
    left: Math.max(0, remaining),
    total: total + (amountOf(bonusCredits) ?? 0),
    until: timeOf(answer.periodEnd),
  };
}

/** Of the person's own workspace, which holds the plan of the account. */
export const PLAN_READS: AccountReads = {
  'settings.plan': {
    at: '/api/v1/workspaces/personal/billing/upgrade-options',
    read: planIn,
  },
  'settings.credits': {
    at: '/api/v1/workspaces/personal/ai/credits',
    read: creditsIn,
  },
};
