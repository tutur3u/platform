import type { VersionedPlanTier } from './plan-quota-policy';

export type PlanTier = VersionedPlanTier | 'BUSINESS';

/** `upcoming` plans are announced. `live` plans can be bought or used. */
export type PlanState = 'upcoming' | 'live';

export type PlanLimits = Readonly<{
  /** List price in whole USD. Business starts at this price. */
  monthlyUsd: number;
  aiCredits: number;
  driveGiB: number;
  meetPersonMinutes: number;
}>;

/**
 * The only place that holds plan prices and limits, per person and month.
 * Pages, the workspace catalog and plan quotas read them from here.
 */
export const PLAN_LIMITS: Readonly<Record<PlanTier, PlanLimits>> = {
  FREE: limits(0, 5_000, 1, 120),
  PLUS: limits(10, 25_000, 30, 300),
  PRO: limits(20, 50_000, 100, 1_000),
  BUSINESS: limits(25, 60_000, 120, 1_200),
  MAX: limits(100, 300_000, 500, 4_000),
  ULTRA: limits(200, 600_000, 1_000, 8_000),
};

/**
 * What pages say about a plan. All paid plans open together. These switches
 * change text only: they turn on no limit, price or checkout, so set one to
 * `live` only after its limits and checkout are verified.
 */
const FREE_PLAN_STATE: PlanState = 'upcoming';
const PAID_PLANS_STATE: PlanState = 'upcoming';

export function planState(tier: PlanTier): PlanState {
  return tier === 'FREE' ? FREE_PLAN_STATE : PAID_PLANS_STATE;
}

/** Member cap shown for Free workspaces. Null until the cap is enforced. */
export const SHOWN_FREE_MEMBER_LIMIT: number | null = null;

function limits(
  monthlyUsd: number,
  aiCredits: number,
  driveGiB: number,
  meetPersonMinutes: number
): PlanLimits {
  return { monthlyUsd, aiCredits, driveGiB, meetPersonMinutes };
}
