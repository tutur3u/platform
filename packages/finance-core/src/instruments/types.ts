/**
 * Certificates of deposit (CCTG) held as lots. Amounts are integers in the
 * currency's smallest unit (VND has none below 1 đồng). Rates are integers in
 * hundredths of a percent a year (9.1% = 910), so valuation stays exact.
 */

/** ISO calendar date, `YYYY-MM-DD`. Times and time zones never apply. */
export type IsoDate = string;

export interface RateBand {
  /** First day held in this band, inclusive. */
  minDays: number;
  /** Last day held in this band, inclusive. */
  maxDays: number;
}

export interface RateTier {
  /** Lot value at purchase, inclusive lower bound. */
  minAmount: number;
  /** Inclusive upper bound; `null` means no upper bound. */
  maxAmount: number | null;
}

export interface RateTable {
  id: string;
  version: number;
  effectiveFrom: IsoDate;
  /** Inclusive; `null` while the table is in force. */
  effectiveTo: IsoDate | null;
  bands: RateBand[];
  tiers: RateTier[];
  /** `rates[bandIndex][tierIndex]`, hundredths of a percent a year. */
  rates: number[][];
}

export interface InstrumentLot {
  id: string;
  /** Certificates still held in this lot. */
  quantity: number;
  /** Face value of one certificate. */
  faceValue: number;
  /** What one certificate of this lot cost. Absent when bought at face value. */
  pricePerCertificate?: number;
  purchaseDate: IsoDate;
  /** Pinned at purchase, never changed (also kept on partial sales). */
  rateTableId: string;
  /** Pinned at purchase from the lot value, never changed. */
  tierIndex: number;
}

export interface CouponPayment {
  payDate: IsoDate;
  /** Amount for ONE certificate, rounded down when the bank paid a total. */
  amountPerCertificate: number;
  /**
   * What the bank's total leaves over after `amountPerCertificate` for every
   * certificate. It belongs to the lot, not to one certificate.
   */
  remainder?: number;
}

export interface SaleBreakdown {
  daysHeld: number;
  /** `-1` when no band covers the day count (day 0 or past the last band). */
  bandIndex: number;
  rate: number;
  quantity: number;
  principal: number;
  tableReturn: number;
  couponsNetted: number;
  /** Cash received on sale: principal + table return - coupons netted. */
  proceeds: number;
}

export type RateChangeKind = 'rise' | 'drop';

export interface RateChange {
  /** First day held at the new rate. */
  day: number;
  date: IsoDate;
  kind: RateChangeKind;
  rateBefore: number;
  rateAfter: number;
  /** Table return if sold the day before, and on the change day. */
  tableReturnBefore: number;
  tableReturnAfter: number;
}
