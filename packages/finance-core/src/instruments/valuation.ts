import { addDays, addMonths, daysBetween, toDayNumber } from './dates';
import { findBandIndex, lastBandDay, rateFor } from './rate-table';
import type {
  CouponPayment,
  InstrumentLot,
  IsoDate,
  RateChange,
  RateTable,
  SaleBreakdown,
} from './types';

/** Day-count base confirmed against the bank's figures (actual / 365). */
export const DAY_COUNT_BASIS = 365;
const RATE_SCALE = 10_000n; // hundredths of a percent

/** Round a non-negative rational n / d half up, exactly. */
function roundHalfUp(n: bigint, d: bigint): number {
  if (n < 0n || d <= 0n)
    throw new RangeError('roundHalfUp expects n >= 0, d > 0');
  return Number((2n * n + d) / (2n * d));
}

/**
 * Table return of ONE certificate sold after `days` days at `rate`
 * (hundredths of a percent a year): round(face * rate * days / 365).
 * Rounding is per certificate; a lot's return is quantity times this.
 */
export function certificateReturn(
  faceValue: number,
  rate: number,
  days: number
): number {
  if (days <= 0 || rate === 0) return 0;
  return roundHalfUp(
    BigInt(faceValue) * BigInt(rate) * BigInt(days),
    RATE_SCALE * BigInt(DAY_COUNT_BASIS)
  );
}

/** Coupon for one certificate over a period of actual days. */
export function couponForPeriod(
  faceValue: number,
  rate: number,
  from: IsoDate,
  to: IsoDate
): number {
  return certificateReturn(faceValue, rate, daysBetween(from, to));
}

/**
 * Coupon dates every `intervalMonths` months from `anchor`, strictly after
 * `after` and on or before `until`. Each date is computed from the anchor, so
 * month-end clamping never drifts.
 */
export function projectCouponDates(
  anchor: IsoDate,
  intervalMonths: number,
  after: IsoDate,
  until: IsoDate
): IsoDate[] {
  if (!Number.isInteger(intervalMonths) || intervalMonths <= 0) {
    throw new RangeError('intervalMonths must be a positive integer');
  }
  const lo = toDayNumber(after);
  const hi = toDayNumber(until);
  const out: IsoDate[] = [];
  for (let k = 0; ; k++) {
    const date = addMonths(anchor, k * intervalMonths);
    const day = toDayNumber(date);
    if (day > hi) break;
    if (day > lo) out.push(date);
  }
  return out;
}

/**
 * Coupons the holder of this lot received: paid strictly after purchase and
 * on or before `until` (open point O1: a buyer on the coupon date gets none).
 */
export function couponsReceived(
  lot: Pick<InstrumentLot, 'purchaseDate'>,
  coupons: CouponPayment[],
  until: IsoDate
): CouponPayment[] {
  const lo = toDayNumber(lot.purchaseDate);
  const hi = toDayNumber(until);
  return coupons.filter((c) => {
    const day = toDayNumber(c.payDate);
    return day > lo && day <= hi;
  });
}

/**
 * Value of selling `quantity` certificates of a lot on `saleDate`.
 * The rate of the band reached on the sale day applies to every day held;
 * the tier is the lot's pinned tier. Proceeds net out coupons already paid.
 * Throws past the table's last band (see `lastSaleDate`), and when any
 * amount is not a safe integer: amounts are whole units of the currency, so
 * a fractional coupon or an oversized lot is refused rather than rounded.
 */
export function saleBreakdown(
  lot: InstrumentLot,
  table: RateTable,
  coupons: CouponPayment[],
  saleDate: IsoDate,
  quantity: number = lot.quantity
): SaleBreakdown {
  if (table.id !== lot.rateTableId) {
    throw new Error(
      `Lot ${lot.id} is pinned to table ${lot.rateTableId}, not ${table.id}.`
    );
  }
  if (!Number.isInteger(quantity) || quantity < 1 || quantity > lot.quantity) {
    throw new RangeError(`Quantity must be 1..${lot.quantity}.`);
  }
  const daysHeld = daysBetween(lot.purchaseDate, saleDate);
  if (daysHeld < 0)
    throw new RangeError('Sale date is before the purchase date.');
  const rate = rateFor(table, lot.tierIndex, daysHeld);
  const tableReturn =
    quantity * certificateReturn(lot.faceValue, rate, daysHeld);
  const couponsNetted =
    quantity *
    couponsReceived(lot, coupons, saleDate).reduce(
      (s, c) => s + c.amountPerCertificate,
      0
    );
  const principal = quantity * lot.faceValue;
  const proceeds = principal + tableReturn - couponsNetted;
  if (
    ![principal, tableReturn, couponsNetted, proceeds].every(
      Number.isSafeInteger
    )
  ) {
    throw new RangeError('The sale amounts exceed the safe integer range.');
  }
  return {
    daysHeld,
    bandIndex: findBandIndex(table, daysHeld),
    rate,
    quantity,
    principal,
    tableReturn,
    couponsNetted,
    proceeds,
  };
}

/**
 * Last date the lot's table prices a sale. After it `saleBreakdown` throws:
 * the table gives no rate, so S6 alerts should treat it as a sell-by date.
 */
export function lastSaleDate(
  lot: Pick<InstrumentLot, 'purchaseDate'>,
  table: RateTable
): IsoDate {
  return addDays(lot.purchaseDate, lastBandDay(table));
}

/**
 * Sale-unit rule of the product: one certificate, or the whole lot.
 * Several single-certificate sales on one day are separate transfers.
 */
export function isAllowedSaleQuantity(
  lot: Pick<InstrumentLot, 'quantity'>,
  quantity: number
): boolean {
  return quantity === 1 || quantity === lot.quantity;
}

/**
 * Days after `fromDate` where the rate for this lot changes, up to the last
 * band. A drop applies to every day held, so the day before is a sell-by day.
 */
export function rateChanges(
  lot: InstrumentLot,
  table: RateTable,
  fromDate: IsoDate
): RateChange[] {
  const held = daysBetween(lot.purchaseDate, fromDate);
  const out: RateChange[] = [];
  table.bands.forEach((band, i) => {
    if (i === 0 || band.minDays <= held) return;
    const before = rateFor(table, lot.tierIndex, band.minDays - 1);
    const after = rateFor(table, lot.tierIndex, band.minDays);
    if (before === after) return;
    out.push({
      day: band.minDays,
      date: addDays(lot.purchaseDate, band.minDays),
      kind: after > before ? 'rise' : 'drop',
      rateBefore: before,
      rateAfter: after,
      tableReturnBefore:
        lot.quantity *
        certificateReturn(lot.faceValue, before, band.minDays - 1),
      tableReturnAfter:
        lot.quantity * certificateReturn(lot.faceValue, after, band.minDays),
    });
  });
  return out;
}
