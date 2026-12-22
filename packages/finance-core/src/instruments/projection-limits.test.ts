import { describe, expect, it } from 'vitest';
import {
  addYears,
  buildLotReturnSeries,
  buildReturnVsCouponsSeries,
  certificateReturn,
  couponsReceived,
  estimateProjectionWork,
  growAtRate,
  MAX_PROJECTION_WORK,
  type ProjectionLotInput,
  rateFor,
  saleBreakdown,
  simulateFourScenarios,
  simulateReinvestScenario,
  tierAtPurchase,
  todayIn,
} from './index';
import { resolveRollDate } from './projection-helpers';
import { ctx, FACE, makeLot, PUBLIC_TABLE_V3 } from './test-fixtures';

const START = '2026-12-21';

function held(id: string, planSaleDate = '2027-06-25'): ProjectionLotInput {
  return { ...ctx(makeLot(id, 3, '2026-06-01', 'v3')), planSaleDate };
}

/** Follows every reinvestment by date and prices one day only. */
function valueOn(lot: ProjectionLotInput, rollDay: number, date: string) {
  const alternativeRate = 500;
  let buyDate = lot.planSaleDate;
  let cash = saleBreakdown(lot.lot, lot.table, [], buyDate).proceeds;
  const valueAfter = (until: string, days: number) => {
    const certs = Math.floor(cash / FACE);
    const tier = tierAtPurchase(PUBLIC_TABLE_V3, FACE, certs);
    const rate = days > 0 ? rateFor(PUBLIC_TABLE_V3, tier, days) : 0;
    return (
      certs * FACE +
      certs * certificateReturn(FACE, rate, days) +
      growAtRate(cash - certs * FACE, alternativeRate, buyDate, until)
    );
  };
  for (;;) {
    const roll = resolveRollDate(buyDate, rollDay, PUBLIC_TABLE_V3);
    if (!roll) throw new Error('No roll date');
    if (roll.sellDate > date) {
      const days = (Date.parse(date) - Date.parse(buyDate)) / 86_400_000;
      return days === 0 ? cash : valueAfter(date, days);
    }
    cash = valueAfter(roll.sellDate, roll.held);
    buyDate = roll.sellDate;
  }
}

describe('projection accuracy', () => {
  it.each([1, 3, 40])(
    'makes every reinvestment between the days it prices (roll day %i)',
    (rollDay) => {
      const lot = { ...held('A'), coupons: [] };
      const { weeklySeries } = simulateReinvestScenario([lot], {
        alternativeRateBp: 500,
        horizonYears: 2,
        reinvestTable: PUBLIC_TABLE_V3,
        rollDay,
        today: START,
      });
      const afterSale = weeklySeries.filter((p) => p.date > lot.planSaleDate);
      expect(afterSale.length).toBeGreaterThan(70);
      for (const point of afterSale) {
        expect(
          Math.abs(point.nominal - valueOn(lot, rollDay, point.date))
        ).toBeLessThanOrEqual(1);
      }
    }
  );

  it('adds up coupons as a daily recount does', () => {
    const lots = [
      held('A'),
      { ...held('B', '2027-02-26'), ...ctx(makeLot('B', 5, START, 'v3')) },
    ];
    for (const point of buildReturnVsCouponsSeries(lots, START).series) {
      const recount = lots
        .flatMap(({ coupons, lot }) =>
          couponsReceived(lot, coupons, point.date).map(
            (c) => lot.quantity * c.amountPerCertificate
          )
        )
        .reduce((sum, amount) => sum + amount, 0);
      expect(point.cumulativeCoupons).toBe(recount);
    }
  });
});

describe('projection limits', () => {
  /** A held lot, with its usual coupons or `coupons` of them. */
  const heldWith = (id: string, coupons?: number): ProjectionLotInput => {
    const lot = held(id);
    if (coupons === undefined) return lot;
    const coupon = { amountPerCertificate: 1, payDate: '2026-09-10' };
    return { ...lot, coupons: Array.from({ length: coupons }, () => coupon) };
  };
  const estimate = (
    lots: number,
    horizonYears: number,
    rollDay: number,
    coupons?: number
  ) =>
    estimateProjectionWork(
      Array.from({ length: lots }, (_, i) => heldWith(`L${i}`, coupons)),
      { horizonYears, reinvestTable: PUBLIC_TABLE_V3, rollDay, today: START }
    );

  it('accepts a large normal portfolio and refuses an excessive one', () => {
    expect(estimate(20, 20, 184)).toBeLessThan(MAX_PROJECTION_WORK / 4);
    expect(estimate(100, 20, 184)).toBeLessThan(MAX_PROJECTION_WORK);
    expect(estimate(2_000, 50, 1)).toBeGreaterThan(MAX_PROJECTION_WORK);
    expect(estimate(500, 50, 184)).toBeGreaterThan(MAX_PROJECTION_WORK);
  });

  it.each([
    ['daily rolls over 50 years', 50, 1, undefined],
    ['the default roll day over 50 years', 50, 184, undefined],
    ['the default roll day over 1 year', 1, 184, undefined],
    ['1,000 coupons a lot', 1, 184, 1_000],
  ])(
    'finishes the largest accepted request: %s',
    (label, years, rollDay, coupons) => {
      const count = Math.floor(
        MAX_PROJECTION_WORK / estimate(1, years, rollDay, coupons)
      );
      expect(count).toBeGreaterThan(0);
      const lots = Array.from({ length: count }, (_, i) =>
        heldWith(`L${i}`, coupons)
      );
      const started = performance.now();
      const series = buildLotReturnSeries(lots, START);
      buildReturnVsCouponsSeries(lots, START, series);
      simulateFourScenarios(lots, {
        alternativeRateBp: 500,
        horizonYears: years,
        reinvestTable: PUBLIC_TABLE_V3,
        rollDay,
        today: START,
      });
      const elapsed = performance.now() - started;
      console.info(`${label}: ${count} lots, ${elapsed.toFixed(0)} ms`);
      expect(elapsed).toBeLessThan(4_000);
    },
    20_000
  );
});

describe('todayIn', () => {
  it('follows the calendar of the time zone, not UTC', () => {
    const lateEveningUtc = new Date('2026-12-21T18:30:00Z');
    expect(todayIn('Asia/Ho_Chi_Minh', lateEveningUtc)).toBe('2026-12-22');
    expect(todayIn('UTC', lateEveningUtc)).toBe('2026-12-21');
    expect(todayIn('America/New_York', lateEveningUtc)).toBe('2026-12-21');
    expect(addYears(todayIn('UTC', new Date('2026-01-05T00:00:00Z')), 1)).toBe(
      '2027-01-05'
    );
  });
});
