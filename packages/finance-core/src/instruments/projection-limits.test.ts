import { describe, expect, it } from 'vitest';
import {
  addYears,
  buildLotReturnSeries,
  buildReturnVsCouponsSeries,
  certificateReturn,
  couponsReceived,
  daysBetween,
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

  const couponsPerLot = 1_000;

  it('totals the coupons at full and half chart size', () => {
    const count = Math.floor(
      MAX_PROJECTION_WORK / estimate(1, 1, 184, couponsPerLot)
    );
    for (const divisor of [1, 2]) {
      const lots = Array.from({ length: count }, (_, i) =>
        heldWith(`L${i}`, couponsPerLot / divisor)
      );
      const first = lots[0]!;
      const days = daysBetween(first.lot.purchaseDate, first.planSaleDate) + 1;
      const series = buildLotReturnSeries(lots, START).slice(0, days / divisor);
      const result = buildReturnVsCouponsSeries(lots, START, series);
      expect(result.series).toHaveLength(days / divisor);
      expect(result.series.at(-1)?.cumulativeCoupons).toBe(
        first.lot.quantity * count * (couponsPerLot / divisor)
      );
    }
  });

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
    ['1,000 coupons a lot', 1, 184, couponsPerLot],
  ])(
    'bounds the work of the largest accepted request: %s',
    (_label, years, rollDay, coupons) => {
      const perLot = estimate(1, years, rollDay, coupons);
      const count = Math.floor(MAX_PROJECTION_WORK / perLot);
      expect(count).toBeGreaterThan(0);
      expect(estimate(count, years, rollDay, coupons)).toBeLessThanOrEqual(
        MAX_PROJECTION_WORK
      );
      expect(estimate(count + 1, years, rollDay, coupons)).toBeGreaterThan(
        MAX_PROJECTION_WORK
      );

      // Count actual prices and coupon visits, including rolls between chart
      // points. Repricing every day or recounting every coupon exceeds the plan.
      let prices = 0;
      let visits = 0;
      const table = {
        ...PUBLIC_TABLE_V3,
        get rates() {
          prices++;
          return PUBLIC_TABLE_V3.rates;
        },
      };
      const numericLots = Array.from({ length: count }, (_, i) =>
        heldWith(`L${i}`, coupons)
      );
      const lots = numericLots.map((input) => {
        return {
          ...input,
          table,
          coupons: input.coupons.map((coupon) => ({
            ...coupon,
            get payDate() {
              visits++;
              return coupon.payDate;
            },
          })),
        };
      });
      // A spread keeps the same amount object. Count its numeric conversion
      // when the chart adds it, even if the payment has been copied.
      let paymentCount = 0;
      let amountAdditions = 0;
      let payDateReads = 0;
      const chartLots = lots.slice();
      chartLots.flatMap = (callback, thisArg) => {
        const payments = lots.flatMap(callback, thisArg);
        paymentCount += payments.length;
        for (const payment of payments) {
          const { amount, payDate } = payment as {
            amount: number;
            payDate: string;
          };
          Object.defineProperties(payment, {
            amount: {
              value: {
                valueOf() {
                  amountAdditions++;
                  return amount;
                },
              },
            },
            payDate: {
              get() {
                payDateReads++;
                return payDate;
              },
            },
          });
        }
        return payments;
      };

      const series = buildLotReturnSeries(lots, START);
      const comparison = buildReturnVsCouponsSeries(chartLots, START, series);
      const scenarios = simulateFourScenarios(lots, {
        alternativeRateBp: 500,
        horizonYears: years,
        reinvestTable: table,
        rollDay,
        today: START,
      });
      expect(paymentCount).toBeGreaterThan(0);
      expect(amountAdditions, 'one addition per payment').toBe(paymentCount);
      // Allow twice n log2(n) comparisons with two dates per comparison.
      // The walk consumes each payment and looks ahead once per chart date.
      const sortReads = 4 * paymentCount * Math.ceil(Math.log2(paymentCount));
      expect(payDateReads).toBeGreaterThanOrEqual(paymentCount);
      expect(
        payDateReads,
        'one sort and one pass over payment dates'
      ).toBeLessThanOrEqual(sortReads + paymentCount + series.length);
      expect(series.at(-1)?.date).toBe(lots[0]!.planSaleDate);
      expect(comparison.series).toHaveLength(series.length);
      expect(comparison).toEqual(
        buildReturnVsCouponsSeries(numericLots, START, series)
      );
      expect(Object.keys(scenarios)).toHaveLength(4);
      for (const scenario of Object.values(scenarios))
        expect(scenario.weeklySeries.at(-1)?.date).toBe(addYears(START, years));
      expect(prices).toBeGreaterThan(0);
      expect(visits).toBeGreaterThan(0);
      // The estimator also budgets one unit per daily value sent to the client.
      expect(prices + visits + series.length * count).toBeLessThanOrEqual(
        perLot * count
      );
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
