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

/** Convert an exact amount back to a number, refusing unsafe values. */
function toSafeAmount(n: bigint): number {
  if (
    n > BigInt(Number.MAX_SAFE_INTEGER) ||
    n < -BigInt(Number.MAX_SAFE_INTEGER)
  ) {
    throw new RangeError('The sale amounts exceed the safe integer range.');
  }
  return Number(n);
}

/** The lot must be priced on the table it is pinned to. */
function assertPinnedTable(lot: InstrumentLot, table: RateTable): void {
  if (table.id !== lot.rateTableId) {
    throw new Error(
      `Lot ${lot.id} is pinned to table ${lot.rateTableId}, not ${table.id}.`
    );
  }
}

/**
 * Each coupon is a whole, non-negative amount per certificate. Checked one by
 * one: a total can look valid while its parts are not (0.5 + 0.5).
 */
export function assertCoupon(c: CouponPayment): void {
  if (
    !Number.isSafeInteger(c.amountPerCertificate) ||
    c.amountPerCertificate < 0
  ) {
    throw new RangeError(
      `Coupon paid on ${c.payDate} is not a safe integer amount (whole, non-negative) per certificate.`
    );
  }
  if (
    c.remainder !== undefined &&
    (!Number.isSafeInteger(c.remainder) || c.remainder < 0)
  ) {
    throw new RangeError(
      `Coupon paid on ${c.payDate} has a remainder that is not a safe integer amount (whole, non-negative).`
    );
  }
}

/**
 * What a coupon counts for when `quantity` certificates of a lot are sold. The
 * remainder stays with the certificates still held, so only the sale that ends
 * the lot includes it, and all sales together deduct exactly the coupon.
 * `dispose_finance_instrument_lot` in the database does the same.
 */
export function couponAmount(
  coupon: CouponPayment,
  lot: Pick<InstrumentLot, 'quantity'>,
  quantity: number = lot.quantity
): number {
  const remainder = quantity === lot.quantity ? (coupon.remainder ?? 0) : 0;
  return quantity * coupon.amountPerCertificate + remainder;
}

/** Round a non-negative rational n / d half up, exactly. */
function roundHalfUp(n: bigint, d: bigint): number {
  if (n < 0n || d <= 0n)
    throw new RangeError('roundHalfUp expects n >= 0, d > 0');
  return Number((2n * n + d) / (2n * d));
}

/**
 * What one certificate of the lot cost. The bank pays the return on this
 * amount, and gives it back when the certificate is sold.
 */
export function certificatePrice(
  lot: Pick<InstrumentLot, 'faceValue' | 'pricePerCertificate'>
): number {
  return lot.pricePerCertificate ?? lot.faceValue;
}

/**
 * Table return of ONE certificate bought for `price` and sold after `days` days
 * at `rate` (hundredths of a percent a year): round(price * rate * days / 365).
 * Rounding is per certificate, as the bank does it; a lot's return is quantity
 * times this. `dispose_finance_instrument_lot` in the database does the same.
 */
export function certificateReturn(
  price: number,
  rate: number,
  days: number
): number {
  if (days <= 0 || rate === 0) return 0;
  if (Number.isSafeInteger(price) && Number.isSafeInteger(rate)) {
    // Exact in plain numbers while the doubled numerator is a safe integer.
    const scale = Number(RATE_SCALE) * DAY_COUNT_BASIS;
    const doubled = 2 * price * rate * days + scale;
    if (
      price >= 0 &&
      rate > 0 &&
      Number.isInteger(days) &&
      Number.isSafeInteger(doubled)
    ) {
      return Math.floor(doubled / (2 * scale));
    }
  }
  return roundHalfUp(
    BigInt(price) * BigInt(rate) * BigInt(days),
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
  assertPinnedTable(lot, table);
  if (!Number.isSafeInteger(lot.faceValue) || lot.faceValue <= 0) {
    throw new RangeError('The face value must be a positive safe integer.');
  }
  const price = certificatePrice(lot);
  if (!Number.isSafeInteger(price) || price <= 0) {
    throw new RangeError('The price paid must be a positive safe integer.');
  }
  if (!Number.isInteger(quantity) || quantity < 1 || quantity > lot.quantity) {
    throw new RangeError(`Quantity must be 1..${lot.quantity}.`);
  }
  const daysHeld = daysBetween(lot.purchaseDate, saleDate);
  if (daysHeld < 0)
    throw new RangeError('Sale date is before the purchase date.');
  const rate = rateFor(table, lot.tierIndex, daysHeld);
  const received = couponsReceived(lot, coupons, saleDate);
  received.forEach(assertCoupon);
  // Exact arithmetic: intermediate sums can pass 2^53 even when the result
  // is safe, and a float sum there is off by a unit.
  const q = BigInt(quantity);
  const principalN = q * BigInt(price);
  const tableReturnN = q * BigInt(certificateReturn(price, rate, daysHeld));
  const remainderN =
    quantity === lot.quantity
      ? received.reduce((s, c) => s + BigInt(c.remainder ?? 0), 0n)
      : 0n;
  const couponsNettedN =
    q * received.reduce((s, c) => s + BigInt(c.amountPerCertificate), 0n) +
    remainderN;
  const principal = toSafeAmount(principalN);
  const tableReturn = toSafeAmount(tableReturnN);
  const couponsNetted = toSafeAmount(couponsNettedN);
  const proceeds = toSafeAmount(principalN + tableReturnN - couponsNettedN);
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
  assertPinnedTable(lot, table);
  const held = daysBetween(lot.purchaseDate, fromDate);
  const price = certificatePrice(lot);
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
      tableReturnBefore: toSafeAmount(
        BigInt(lot.quantity) *
          BigInt(certificateReturn(price, before, band.minDays - 1))
      ),
      tableReturnAfter: toSafeAmount(
        BigInt(lot.quantity) *
          BigInt(certificateReturn(price, after, band.minDays))
      ),
    });
  });
  return out;
}
