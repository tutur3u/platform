import { describe, expect, it } from 'vitest';
import {
  type LotContext,
  type PlanOptions,
  planCashNeed,
  terminalValue,
} from './optimiser';
import { createSaleScan } from './sale-scan';
import type { CouponPayment, InstrumentLot, RateTable } from './types';
import { couponAmount, saleBreakdown } from './valuation';

/** No return, so an amount in a result only comes from the price and coupons. */
const TABLE: RateTable = {
  bands: [{ maxDays: 1830, minDays: 1 }],
  effectiveFrom: '2025-01-01',
  effectiveTo: null,
  id: 'coupon-table',
  rates: [[0]],
  tiers: [{ maxAmount: null, minAmount: 0 }],
  version: 1,
};
const PRICE = 10_000_000_000;

function lot(quantity: number): InstrumentLot {
  return {
    faceValue: PRICE,
    id: 'LOT',
    purchaseDate: '2026-01-10',
    quantity,
    rateTableId: TABLE.id,
    tierIndex: 0,
  };
}

function coupon(certificates: number, total: number): CouponPayment {
  const amountPerCertificate = Math.floor(total / certificates);
  return {
    amountPerCertificate,
    payDate: '2026-03-10',
    remainder: total - amountPerCertificate * certificates,
  };
}

const OPTIONS: PlanOptions = {
  alternativeRate: 0,
  from: '2026-04-01',
  horizon: '2026-06-30',
};

function context(quantity: number, coupons: CouponPayment[]): LotContext {
  return { coupons, lot: lot(quantity), table: TABLE };
}

// The same cases are in finance-instruments-coupon-total.sql, which checks the
// sale the database records.
const CASES: Array<[number, number, number[], number[]]> = [
  [3, 10, [3], [10]],
  [3, 10, [1, 1, 1], [3, 3, 4]],
  [3, 10, [1, 2], [3, 7]],
  [3, 11, [1, 1, 1], [3, 3, 5]],
  [3, 9, [1, 1, 1], [3, 3, 3]],
  [3, 1, [1, 1, 1], [0, 0, 1]],
  [1, 7, [1], [7]],
  [3, 10_000_001, [1, 2], [3_333_333, 6_666_668]],
];

describe('a coupon total that does not divide evenly', () => {
  it.each(CASES)(
    '%i certificates, %i paid, sold as %j',
    (n, total, sales, want) => {
      const paid = [coupon(n, total)];
      let held = n;
      const deducted = sales.map((quantity) => {
        const sale = saleBreakdown(
          lot(held),
          TABLE,
          paid,
          '2026-04-02',
          quantity
        );
        expect(sale.proceeds).toBe(quantity * PRICE - sale.couponsNetted);
        held -= quantity;
        return sale.couponsNetted;
      });
      expect(deducted).toEqual(want);
      expect(deducted.reduce((a, b) => a + b, 0)).toBe(total);
    }
  );

  it('counts only once the coupon is paid', () => {
    const sale = saleBreakdown(lot(3), TABLE, [coupon(3, 10)], '2026-03-09');
    expect(sale.couponsNetted).toBe(0);
  });

  it('treats a coupon without a remainder as before', () => {
    const plain = { amountPerCertificate: 4, payDate: '2026-03-10' };
    expect(couponAmount(plain, lot(3))).toBe(12);
    expect(couponAmount(plain, lot(3), 1)).toBe(4);
  });

  it.each([-1, 0.5, Number.NaN])('refuses a remainder of %s', (remainder) => {
    const bad = { amountPerCertificate: 3, payDate: '2026-03-10', remainder };
    expect(() => saleBreakdown(lot(3), TABLE, [bad], '2026-04-02')).toThrow(
      RangeError
    );
  });
});

describe('plans', () => {
  it('price every day like a sale', () => {
    const ctx = context(3, [
      coupon(3, 11),
      { ...coupon(3, 10), payDate: '2026-05-10' },
    ]);
    const scan = createSaleScan(ctx, OPTIONS);
    for (let day = scan.firstDay; day <= scan.lastDay; day++) {
      const date = new Date(Date.UTC(2026, 0, 10 + day))
        .toISOString()
        .slice(0, 10);
      expect(scan.proceedsAt(day)).toBe(
        saleBreakdown(ctx.lot, TABLE, ctx.coupons, date).proceeds
      );
    }
  });

  it('keep the whole value of a coupon that is still to come', () => {
    const ctx = context(3, [{ ...coupon(3, 11), payDate: '2026-05-10' }]);
    // With no return, a coupon only moves money from the sale to its own day.
    expect(terminalValue(ctx, '2026-05-20', OPTIONS)).toBe(3 * PRICE);
    expect(terminalValue(ctx, '2026-05-20', OPTIONS, 1)).toBe(PRICE);
  });

  it('do not promise more cash than selling every certificate brings', () => {
    const ctx = {
      ...context(3, [coupon(3, 11)]),
      // Better kept until the last day of the plan.
      table: {
        ...TABLE,
        bands: [
          { maxDays: 100, minDays: 1 },
          { maxDays: 1830, minDays: 101 },
        ],
        rates: [[0], [500]],
      },
    };
    const all = 3 * PRICE - 11;
    const enough = planCashNeed([ctx], all, '2026-04-02', OPTIONS);
    expect(enough.options).toMatchObject([{ proceeds: all, quantity: 3 }]);
    const short = planCashNeed([ctx], all + 1, '2026-04-02', OPTIONS);
    expect(short.options).toEqual([]);
  });
});
