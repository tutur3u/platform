import { daysBetween } from './dates';
import type { LotContext, PlanOptions } from './optimiser';
import { addYears } from './projection-helpers';
import { lastBandDay } from './rate-table';
import { saleDayRange } from './sale-scan';
import type { RateTable } from './types';

/** Longest plan, matching the projection's longest horizon. */
export const MAX_OPTIMISER_HORIZON_YEARS = 50;
/** Most back-to-back reinvestments one plan may simulate. */
export const MAX_OPTIMISER_ROLLS = 600;
/**
 * Most work one request may do, in simulated reinvestments (tens of
 * nanoseconds each). Pricing one sale day counts as SALE_DAY_WORK of them.
 */
export const MAX_OPTIMISER_WORK = 800_000;
const SALE_DAY_WORK = 2;
/** Coupons are cheap to add up, so this many count as one unit. */
const COUPONS_PER_UNIT = 32;
/**
 * Work before the first day is priced, however short the plan: checking the
 * lot, and reading and sorting its coupon dates.
 */
const LOT_WORK = 25;
const COUPON_WORK = 3;

/** Reason the dates and roll day are out of bounds, or null when allowed. */
export function optimiserBoundsIssue(
  opts: Pick<PlanOptions, 'from' | 'horizon'>,
  rollDay: number | null
): string | null {
  if (opts.horizon > addYears(opts.from, MAX_OPTIMISER_HORIZON_YEARS)) {
    return `Horizon must be within ${MAX_OPTIMISER_HORIZON_YEARS} years of the start date`;
  }
  if (
    rollDay !== null &&
    daysBetween(opts.from, opts.horizon) / rollDay > MAX_OPTIMISER_ROLLS
  ) {
    return 'Roll day is too short for this horizon; choose a longer roll day or a closer horizon';
  }
  return null;
}

/**
 * Upper estimate of the work to find one lot's best sale day, without doing
 * it. With `reinvest`, it covers the plain scan and the reinvesting scan.
 */
export function estimateOptimiserWork(
  ctx: LotContext,
  opts: PlanOptions,
  reinvest?: { table: RateTable; rollDay: number }
): number {
  const { firstDay, lastDay } = saleDayRange(ctx, opts);
  const days = lastDay - firstDay + 1;
  const perScan = LOT_WORK + COUPON_WORK * ctx.coupons.length;
  if (days <= 0) return perScan;
  const perDay = SALE_DAY_WORK + ctx.coupons.length / COUPONS_PER_UNIT;
  const plainScan = perScan + days * perDay;
  if (!reinvest) return plainScan;

  const maxHeld = lastBandDay(reinvest.table);
  // A roll day past the table is refused before any reinvesting.
  if (reinvest.rollDay > maxHeld) return plainScan;
  // Near the last band a weekend moves the roll up to two days earlier.
  const shortestRoll =
    reinvest.rollDay + 2 <= maxHeld
      ? reinvest.rollDay
      : Math.max(1, reinvest.rollDay - 2);
  const horizonHeld = daysBetween(ctx.lot.purchaseDate, opts.horizon);
  const averageDaysLeft = horizonHeld - (firstDay + lastDay) / 2;
  return 2 * plainScan + days * (averageDaysLeft / shortestRoll);
}
