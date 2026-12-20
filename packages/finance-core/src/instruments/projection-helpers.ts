import { fromDayNumber, toDayNumber } from './dates';
import { growAtRate } from './optimiser';
import { lastBandDay, rateFor } from './rate-table';
import type { CouponPayment, InstrumentLot, IsoDate, RateTable } from './types';
import { certificateReturn } from './valuation';

export const DEFAULT_ROLL_DAY = 184;
export const DEFAULT_INFLATION_BP = 400; // 4.00% a year
export const DEFAULT_HORIZON_YEARS = 20;

/** First weekday (Mon–Fri) on or after `date`. */
export function nextWeekday(date: IsoDate): IsoDate {
  let day = toDayNumber(date);
  while (true) {
    const dow = new Date(day * 86_400_000).getUTCDay();
    if (dow !== 0 && dow !== 6) return fromDayNumber(day);
    day += 1;
  }
}

/** Last weekday (Mon–Fri) on or before `date`. */
export function prevWeekday(date: IsoDate): IsoDate {
  let day = toDayNumber(date);
  while (true) {
    const dow = new Date(day * 86_400_000).getUTCDay();
    if (dow !== 0 && dow !== 6) return fromDayNumber(day);
    day -= 1;
  }
}

/** Same month/day `years` later (clamping Feb 29 to Feb 28 on non-leap years). */
export function addYears(date: IsoDate, years: number): IsoDate {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number];
  const targetY = y + years;
  const lastDay = new Date(Date.UTC(targetY, m, 0)).getUTCDate();
  const clamped = Math.min(d, lastDay);
  const mm = String(m).padStart(2, '0');
  const dd = String(clamped).padStart(2, '0');
  return `${targetY}-${mm}-${dd}`;
}

export interface ProjectionLotInput {
  lot: InstrumentLot;
  table: RateTable;
  coupons: CouponPayment[];
  /** Planned sale date for this initial holding (e.g. weekday on/before day 389). */
  planSaleDate: IsoDate;
  /**
   * Optional total initial value when reproducing continuous reference fixtures
   * whose per-certificate amount is non-integer (test-only). Defaults to `quantity * faceValue`.
   */
  initialValue?: number;
  /** Per-holding reinvestment table (defaults to scenario reinvestTable). */
  reinvestTable?: RateTable;
  /** Per-holding reinvestment certificate face value (defaults to lot.faceValue). */
  reinvestFaceValue?: number;
}

/**
 * Resolves the weekday roll date from `buyDate + rollDay` clamped to `table`'s
 * final band. If weekend adjustment pushes past `lastBandDay(table)`, falls back
 * to the earlier weekday within `[1, maxDay]`, or returns `null` if no weekday
 * fits (e.g. a Friday purchase on a 1-day table).
 */
export function resolveRollDate(
  buyDate: IsoDate,
  rollDay: number,
  table: RateTable
): { sellDate: IsoDate; held: number } | null {
  const maxDay = lastBandDay(table);
  if (maxDay < 1) return null;
  const buyNum = toDayNumber(buyDate);
  const targetDay = Math.min(rollDay, maxDay);
  let candidate = nextWeekday(fromDayNumber(buyNum + targetDay));
  let held = toDayNumber(candidate) - buyNum;
  if (held > maxDay) {
    candidate = prevWeekday(fromDayNumber(buyNum + maxDay));
    held = toDayNumber(candidate) - buyNum;
  }
  if (held < 1 || held > maxDay) {
    return null;
  }
  return { sellDate: candidate, held };
}

export function initialLotReturn(
  item: ProjectionLotInput,
  daysHeld: number
): number {
  if (daysHeld <= 0) return 0;
  const r = rateFor(item.table, item.lot.tierIndex, daysHeld);
  if (item.initialValue !== undefined) {
    const per = item.initialValue / item.lot.quantity;
    return (
      item.lot.quantity *
      Math.floor(((per * r) / 10_000) * (daysHeld / 365) + 0.5)
    );
  }
  return item.lot.quantity * certificateReturn(item.lot.faceValue, r, daysHeld);
}

export function couponReinvestInterest(
  item: ProjectionLotInput,
  asOfDay: number,
  altRateBp: number
): number {
  if (altRateBp <= 0) return 0;
  const buyDay = toDayNumber(item.lot.purchaseDate);
  const asOfDate = fromDayNumber(asOfDay);
  let extra = 0;
  for (const c of item.coupons) {
    const payDay = toDayNumber(c.payDate);
    if (payDay > buyDay && payDay < asOfDay) {
      const amt = item.lot.quantity * c.amountPerCertificate;
      extra += growAtRate(amt, altRateBp, c.payDate, asOfDate) - amt;
    }
  }
  return extra;
}

export function tierForAmount(table: RateTable, amount: number): number {
  for (let i = 0; i < table.tiers.length; i++) {
    const t = table.tiers[i]!;
    if (
      amount >= t.minAmount &&
      (t.maxAmount === null || amount <= t.maxAmount)
    ) {
      return i;
    }
  }
  throw new RangeError(`No tier covers amount ${amount}`);
}

export function effectiveAnnualRate(
  startValue: number,
  endValue: number,
  days: number
): number {
  if (startValue <= 0 || endValue <= 0 || days <= 0) return 0;
  return (endValue / startValue) ** (365 / days) - 1;
}

export function doublingTimeYears(effectiveRate: number): number | null {
  if (!Number.isFinite(effectiveRate) || effectiveRate <= 0) return null;
  return Math.LN2 / Math.log(1 + effectiveRate);
}

export function deflateAmount(
  nominal: number,
  inflationBp: number,
  daysFromStart: number
): number {
  if (inflationBp === 0 || daysFromStart <= 0) return nominal;
  const factor = (1 + inflationBp / 10_000) ** (daysFromStart / 365);
  return nominal / factor;
}
