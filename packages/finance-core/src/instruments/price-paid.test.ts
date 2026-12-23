import { describe, expect, it } from 'vitest';
import {
  bestSale,
  compareRollover,
  type LotContext,
  type PlanOptions,
  terminalValue,
} from './optimiser';
import {
  type ProjectionLotInput,
  simulateReinvestScenario,
} from './projection';
import { createSaleScan } from './sale-scan';
import type { InstrumentLot, RateTable } from './types';
import { rateChanges, saleBreakdown } from './valuation';

const FACE = 100_000_000;
const PRICE = 101_500_000;

/** T1 up to 200,000,000 at 7.70%, T2 above at 8.10%; both 5.00% from day 184. */
const TABLE: RateTable = {
  bands: [
    { maxDays: 183, minDays: 1 },
    { maxDays: 1830, minDays: 184 },
  ],
  effectiveFrom: '2025-01-01',
  effectiveTo: null,
  id: 'price-table',
  rates: [
    [770, 810],
    [500, 500],
  ],
  tiers: [
    { maxAmount: 200_000_000, minAmount: 0 },
    { maxAmount: null, minAmount: 200_000_001 },
  ],
  version: 1,
};

function lot(
  quantity: number,
  tierIndex: number,
  pricePerCertificate?: number
): InstrumentLot {
  return {
    faceValue: FACE,
    id: 'LOT',
    ...(pricePerCertificate === undefined ? {} : { pricePerCertificate }),
    purchaseDate: '2026-01-10',
    quantity,
    rateTableId: TABLE.id,
    tierIndex,
  };
}
/** 83 days after the purchase. */
const SALE = '2026-04-03';

const OPTIONS: PlanOptions = {
  alternativeRate: 400,
  from: '2026-02-01',
  horizon: '2026-12-31',
};
const context = (held: InstrumentLot): LotContext => ({
  coupons: [{ amountPerCertificate: 4_000_000, payDate: '2026-03-10' }],
  lot: held,
  table: TABLE,
});

describe('a lot bought for another price than face value', () => {
  // The database tests check the same three sales.
  it.each([
    [1, 0, PRICE, 101_500_000, 1_777_223],
    [1, 0, undefined, 100_000_000, 1_750_959],
    [3, 1, PRICE, 304_500_000, 5_608_641],
  ])(
    'gives back what was paid and a return on it (%i certificates)',
    (quantity, tier, price, principal, tableReturn) => {
      expect(
        saleBreakdown(lot(quantity, tier, price), TABLE, [], SALE)
      ).toMatchObject({
        daysHeld: 83,
        principal,
        proceeds: principal + tableReturn,
        tableReturn,
      });
    }
  );

  it('rounds one certificate, so parts add up to the whole lot', () => {
    const held = lot(7, 1, 101_234_567);
    const whole = saleBreakdown(held, TABLE, [], SALE);
    const one = saleBreakdown(held, TABLE, [], SALE, 1);
    const rest = saleBreakdown({ ...held, quantity: 6 }, TABLE, [], SALE);
    expect(one.proceeds + rest.proceeds).toBe(whole.proceeds);
    expect(one.principal + rest.principal).toBe(7 * 101_234_567);
  });

  it.each([0, -1, 1.5, Number.NaN])('refuses a price of %s', (price) => {
    expect(() => saleBreakdown(lot(1, 0, price), TABLE, [], SALE)).toThrow(
      /price paid/i
    );
  });

  it('shows the rate changes ahead on the price paid', () => {
    const [change] = rateChanges(lot(3, 1, PRICE), TABLE, '2026-02-01');
    // 101,500,000 x 8.1% x 183/365 and x 5% x 184/365, for three.
    expect(change).toMatchObject({
      tableReturnAfter: 3 * 2_558_356,
      tableReturnBefore: 3 * 4_122_012,
    });
  });
});

describe('plans use the price paid', () => {
  const ctx = context(lot(3, 1, PRICE));

  it('prices every day of the scan like a sale on that day', () => {
    const scan = createSaleScan(ctx, OPTIONS);
    for (let day = scan.firstDay; day <= scan.lastDay; day += 1) {
      const date = new Date(Date.UTC(2026, 0, 10 + day))
        .toISOString()
        .slice(0, 10);
      expect(scan.proceedsAt(day)).toBe(
        saleBreakdown(ctx.lot, TABLE, ctx.coupons, date).proceeds
      );
    }
  });

  it('values the best sale day with it', () => {
    const paid = bestSale(ctx, OPTIONS);
    const atFace = bestSale(context(lot(3, 1)), OPTIONS);
    expect(paid.value).toBe(terminalValue(ctx, paid.saleDate, OPTIONS));
    expect(paid.value - atFace.value).toBeGreaterThan(3 * (PRICE - FACE));
  });

  it('compares a rollover with new certificates at face value', () => {
    const fresh = {
      ...ctx,
      coupons: [],
      lot: { ...lot(3, 1), purchaseDate: OPTIONS.from },
    };
    const paid = compareRollover(ctx, fresh, OPTIONS);
    const atFace = compareRollover(context(lot(3, 1)), fresh, OPTIONS);
    // Selling the dearer lot brings in more, so less has to be added.
    expect(paid.topUp).toBeLessThan(atFace.topUp);
    expect(() =>
      compareRollover(
        ctx,
        { ...fresh, lot: { ...fresh.lot, pricePerCertificate: PRICE } },
        OPTIONS
      )
    ).toThrow(RangeError);
  });

  it('projects from it', () => {
    const project = (input: Partial<ProjectionLotInput>, held = ctx.lot) =>
      simulateReinvestScenario(
        [
          {
            coupons: [],
            lot: held,
            planSaleDate: '2026-07-06',
            table: TABLE,
            ...input,
          },
        ],
        {
          alternativeRateBp: 400,
          horizonYears: 5,
          inflationBp: 0,
          rateOffsetBp: 0,
          reinvest: true,
          reinvestTable: TABLE,
          rollDay: 184,
          today: '2026-02-01',
          wholeCertificates: true,
        }
      ).milestones.map(({ nominal }) => nominal);
    const paid = project({});
    expect(paid.length).toBeGreaterThan(0);
    expect(paid).toEqual(project({ initialValue: 3 * PRICE }, lot(3, 1)));
    expect(paid).not.toEqual(project({}, lot(3, 1)));
  });
});
