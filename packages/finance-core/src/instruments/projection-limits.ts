import { daysBetween, toDayNumber } from './dates';
import type { ProjectionLotInput } from './projection-helpers';
import { lastBandDay } from './rate-table';
import type { IsoDate, RateTable } from './types';

/**
 * Most work one projection may do. A unit is about one lot priced on one day;
 * the four scenarios of 20 lots over 20 years come to roughly 100,000.
 */
export const MAX_PROJECTION_WORK = 1_000_000;
const SCENARIOS = 4;
/** A daily chart point is priced, then sent to the browser. */
const DAILY_POINT_WORK = 2;
/** A reinvestment works out a weekday date and a new tier. */
const ROLL_WORK = 4;
/** Coupons are cheap to add up, so this many count as one unit. */
const COUPONS_PER_UNIT = 8;

/** Upper estimate of the work for the charts and scenarios, without doing it. */
export function estimateProjectionWork(
  lots: ProjectionLotInput[],
  opts: {
    today: IsoDate;
    horizonYears: number;
    rollDay: number;
    reinvestTable: RateTable;
  }
): number {
  if (lots.length === 0) return 0;
  const firstDay = Math.min(
    ...lots.map((l) => toDayNumber(l.lot.purchaseDate))
  );
  const lastDay = Math.max(...lots.map((l) => toDayNumber(l.planSaleDate)));
  let work = (lastDay - firstDay + 1) * lots.length * DAILY_POINT_WORK;

  const horizonDays = opts.horizonYears * 366;
  const pricedDays = horizonDays / 7 + 5;
  for (const lot of lots) {
    const daysToSale = daysBetween(opts.today, lot.planSaleDate);
    // Coupons are only added up until the lot is sold.
    const couponDays = Math.max(0, Math.min(horizonDays, daysToSale)) / 7 + 5;
    work +=
      SCENARIOS *
      (pricedDays + (couponDays * lot.coupons.length) / COUPONS_PER_UNIT);
    const maxHeld = lastBandDay(lot.reinvestTable ?? opts.reinvestTable);
    // Near the last band a weekend moves the roll up to two days earlier.
    const shortestRoll =
      opts.rollDay + 2 <= maxHeld
        ? opts.rollDay
        : Math.max(1, Math.min(opts.rollDay, maxHeld) - 2);
    const rollingDays = Math.max(0, horizonDays - daysToSale);
    // The scenario without reinvesting never rolls.
    work += ((SCENARIOS - 1) * ROLL_WORK * rollingDays) / shortestRoll;
  }
  return work;
}
