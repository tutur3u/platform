import { describe, expect, it } from 'vitest';
import { PLAN_LIMITS, type PlanTier, planState } from './plan-limits';
import { PLAN_QUOTAS, type VersionedPlanTier } from './plan-quota-policy';

describe('plan limits', () => {
  it('pins the approved price, credits, Drive and Meet minutes', () => {
    const rows = Object.entries(PLAN_LIMITS).map(([tier, plan]) => [
      tier,
      plan.monthlyUsd,
      plan.aiCredits,
      plan.driveGiB,
      plan.meetPersonMinutes,
    ]);
    expect(rows).toEqual([
      ['FREE', 0, 5_000, 1, 120],
      ['PLUS', 10, 25_000, 30, 300],
      ['PRO', 20, 50_000, 100, 1_000],
      ['BUSINESS', 25, 60_000, 120, 1_200],
      ['MAX', 100, 300_000, 500, 4_000],
      ['ULTRA', 200, 600_000, 1_000, 8_000],
    ]);
  });

  it('feeds the plan quotas', () => {
    for (const tier of Object.keys(PLAN_QUOTAS) as VersionedPlanTier[]) {
      expect(PLAN_QUOTAS[tier].monthlyAiCredits.credits).toBe(
        PLAN_LIMITS[tier].aiCredits
      );
      expect(PLAN_QUOTAS[tier].driveGiB).toBe(PLAN_LIMITS[tier].driveGiB);
      expect(PLAN_QUOTAS[tier].meetMonthlyParticipantMinutes).toBe(
        PLAN_LIMITS[tier].meetPersonMinutes
      );
    }
  });

  it('opens every paid plan together', () => {
    const paid = (Object.keys(PLAN_LIMITS) as PlanTier[]).filter(
      (tier) => tier !== 'FREE'
    );
    expect(new Set(paid.map(planState)).size).toBe(1);
  });
});
