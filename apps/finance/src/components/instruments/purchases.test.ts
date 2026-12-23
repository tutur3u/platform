import { addDays } from '@tuturuuu/finance-core/instruments';
import { describe, expect, it } from 'vitest';
import { formatDay, formatRate } from './format';
import {
  bestLaterChange,
  groupPurchases,
  interestMayBeMissing,
  mainChange,
  upcomingChanges,
} from './purchases';
import { rateTableState, tableInForce } from './rate-table-state';
import { withToday } from './sale-date-chart';
import type {
  InstrumentCoupon,
  InstrumentLotRow,
  InstrumentRateTable,
  InstrumentSeries,
  LotValuationItem,
  RateChangeItem,
  ValuationResponse,
} from './types';

const AS_OF = '2026-12-20';

function lot(id: string, over: Partial<InstrumentLotRow> = {}) {
  return {
    id,
    product_id: 'prod-1',
    series_id: null,
    tier_index: 0,
    quantity: 1,
    purchase_date: '2026-01-15',
    is_redacted: false,
    status: 'holding',
    coupons: [],
    ...over,
  } as unknown as InstrumentLotRow;
}

function change(
  date: string,
  rateBefore: number,
  rateAfter: number
): RateChangeItem {
  return {
    date,
    day: 1,
    kind: rateAfter > rateBefore ? 'rise' : 'drop',
    rateAfter,
    rateBefore,
    tableReturnAfter: rateAfter,
    tableReturnBefore: rateBefore,
  };
}

function priced(lots: Record<string, RateChangeItem[]>, redacted = false) {
  return {
    asOf: AS_OF,
    lots: Object.entries(lots).map(
      ([lotId, rateChanges]) =>
        ({ isRedacted: redacted, lotId, rateChanges }) as LotValuationItem
    ),
  } as ValuationResponse;
}

function changesOf(
  lots: InstrumentLotRow[],
  rateChanges: Record<string, RateChangeItem[]>
) {
  return upcomingChanges(groupPurchases(lots, [], priced(rateChanges)));
}

describe('purchases', () => {
  it('groups held certificates by product and day, newest first', () => {
    const purchases = groupPurchases(
      [
        lot('a'),
        lot('b', { purchase_date: '2026-03-20' }),
        lot('c'),
        lot('d', { product_id: 'prod-2' }),
        lot('sold', { status: 'sold' }),
        lot('void', { status: 'void' }),
      ],
      [],
      null
    );
    expect(purchases.map((p) => p.lines.map((line) => line.lot.id))).toEqual([
      ['b'],
      ['a', 'c'],
      ['d'],
    ]);
  });

  it('joins lines that change alike and keeps other tiers apart', () => {
    const same = change('2027-01-12', 860, 740);
    const changes = changesOf([lot('a'), lot('b'), lot('c')], {
      a: [same],
      b: [same],
      c: [change('2027-01-12', 880, 760)],
    });
    expect(
      changes.map((c) => [c.rateBefore, c.lines.map((line) => line.lot.id)])
    ).toEqual([
      [860, ['a', 'b']],
      [880, ['c']],
    ]);
  });

  it('never lists a change of a certificate the reader may not see', () => {
    const drop = { a: [change('2027-01-12', 860, 740)] };
    expect(
      upcomingChanges(
        groupPurchases([lot('a', { is_redacted: true })], [], priced(drop))
      )
    ).toEqual([]);
    expect(
      upcomingChanges(groupPurchases([lot('a')], [], priced(drop, true)))
    ).toEqual([]);
  });
});

describe('the change on the main card', () => {
  const lots = [lot('a'), lot('b', { purchase_date: '2026-03-20' })];
  const pick = (a: RateChangeItem[], b: RateChangeItem[]) =>
    mainChange(changesOf(lots, { a, b }), AS_OF);

  it('puts a drop within 30 days before an earlier rise', () => {
    const rise = change('2026-12-24', 770, 830);
    expect(pick([rise], [change('2027-01-12', 860, 740)])?.date).toBe(
      '2027-01-12'
    );
    expect(pick([rise], [change('2027-01-19', 860, 740)])?.kind).toBe('drop');
    expect(pick([rise], [change('2027-01-20', 860, 740)])?.kind).toBe('rise');
  });

  it('shows the nearest of several drops, else the nearest date', () => {
    expect(
      pick([change('2027-01-12', 860, 740)], [change('2026-12-28', 830, 770)])
        ?.date
    ).toBe('2026-12-28');
    expect(
      pick([change('2027-06-01', 770, 830)], [change('2027-05-01', 860, 740)])
        ?.date
    ).toBe('2027-05-01');
    expect(pick([], [])).toBeNull();
  });

  it('names a later rate only when it beats both rates of the change', () => {
    const later = (...rates: Array<[string, number, number]>) => {
      const changes = changesOf([lot('a')], {
        a: rates.map(([date, before, after]) => change(date, before, after)),
      });
      return bestLaterChange(changes, changes[0]!)?.date ?? null;
    };
    const rise: [string, number, number] = ['2026-12-24', 770, 830];
    expect(later(rise, ['2027-03-20', 830, 860])).toBe('2027-03-20');
    expect(later(rise, ['2027-03-20', 830, 800])).toBeNull();
    expect(
      later(rise, ['2027-03-20', 830, 860], ['2027-06-20', 860, 890])
    ).toBe('2027-06-20');
    expect(
      later(['2027-01-12', 860, 740], ['2027-03-20', 740, 860])
    ).toBeNull();
  });

  it('never borrows a better rate from another purchase', () => {
    const changes = changesOf(lots, {
      a: [change('2026-12-24', 770, 830)],
      b: [change('2027-03-20', 830, 860)],
    });
    expect(bestLaterChange(changes, changes[0]!)).toBeNull();
  });
});

describe('interest that may be missing', () => {
  const received = { status: 'received' } as InstrumentCoupon;
  const waiting = { status: 'needs_review' } as InstrumentCoupon;
  const series = [
    {
      id: 'ser-1',
      coupon_dates: [
        { pay_date: '2026-01-15' },
        { pay_date: '2026-06-20' },
        { pay_date: '2026-12-20' },
        { pay_date: '2027-06-20' },
      ],
    },
  ] as InstrumentSeries[];
  const missing = (coupons: InstrumentCoupon[], over = {}) =>
    interestMayBeMissing(
      lot('a', { coupons, series_id: 'ser-1', ...over }),
      series,
      AS_OF
    );

  it('compares payments received with those due since the purchase', () => {
    expect(missing([])).toBe(true);
    expect(missing([received])).toBe(true);
    expect(missing([received, waiting])).toBe(true);
    expect(missing([received, received])).toBe(false);
  });

  it('asks for one recorded payment when no dates are saved', () => {
    expect(missing([], { series_id: null })).toBe(true);
    expect(missing([received], { series_id: null })).toBe(false);
  });

  it('does not ask on the days right after the purchase', () => {
    const boughtOn = (purchase_date: string) =>
      missing([], { purchase_date, series_id: null });
    expect(boughtOn(AS_OF)).toBe(false);
    expect(boughtOn(addDays(AS_OF, -27))).toBe(false);
    expect(boughtOn(addDays(AS_OF, -28))).toBe(true);
  });

  it('says nothing about sold or hidden certificates', () => {
    expect(missing([], { status: 'sold' })).toBe(false);
    expect(missing([], { is_redacted: true })).toBe(false);
  });
});

describe('the rate table in force', () => {
  const table = (
    id: string,
    effective_from: string,
    effective_to: string | null,
    status = 'active'
  ) => ({ effective_from, effective_to, id, status }) as InstrumentRateTable;

  it('skips drafts, ended tables and tables that start later', () => {
    const tables = [
      table('old', '2026-01-01', '2026-06-30', 'superseded'),
      // Closed ahead of time by the next table, yet still the one that applies.
      table('now', '2026-07-01', '2026-12-31', 'superseded'),
      table('next', '2027-01-01', null),
      table('draft', '2026-12-01', null, 'draft'),
    ];
    expect(tableInForce(tables, AS_OF)?.id).toBe('now');
    expect(tableInForce(tables, '2026-06-30')?.id).toBe('old');
    expect(tableInForce(tables, '2027-01-01')?.id).toBe('next');
    expect(tableInForce([tables[2]!, tables[3]!], AS_OF)).toBeNull();
    expect(tableInForce([tables[0]!, tables[2]!], AS_OF)?.id).toBe('old');
    expect(tables.map((item) => rateTableState(item, AS_OF))).toEqual([
      'ended',
      'inForce',
      'later',
      'draft',
    ]);
  });
});

describe('the days of the earnings chart', () => {
  const at = (day: number) => ({
    date: `2026-12-${day}`,
    day,
    proceeds: day,
    rate: 860,
    tableReturn: day,
  });
  const today = {
    bandIndex: 0,
    couponsNetted: 0,
    daysHeld: 20,
    principal: 0,
    proceeds: 7,
    quantity: 1,
    rate: 770,
    tableReturn: 5,
  };

  it('adds today in its place, with the figures the server gave', () => {
    const points = withToday([at(17), at(23)], '2026-12-20', today);
    expect(points.map((point) => point.day)).toEqual([17, 20, 23]);
    expect(points[1]).toEqual({
      date: '2026-12-20',
      day: 20,
      proceeds: 7,
      rate: 770,
      tableReturn: 5,
    });
  });

  it('changes nothing when today is there or has no price', () => {
    const points = [at(17), at(20)];
    expect(withToday(points, '2026-12-20', today)).toBe(points);
    expect(withToday([at(17)], '2026-12-20', null)).toHaveLength(1);
    expect(withToday([], '2026-12-20', today)).toEqual([]);
  });
});

describe('dates and rates in words', () => {
  it('keeps the calendar day and the marks of each language', () => {
    expect(formatDay('2027-01-01', 'en')).toBe('1\u00a0Jan\u00a02027');
    expect(formatDay('2027-01-01', 'vi')).toBe('1\u00a0thg\u00a01,\u00a02027');
    expect(formatDay('2027-01-01', 'vi', 'short')).toBe('1\u00a0thg\u00a01');
    expect(formatDay(null, 'en')).toBe('—');
    expect(formatRate(800, 'en')).toBe('8.0%');
    expect(formatRate(825, 'vi')).toBe('8,25%');
    expect(formatRate(null, 'en')).toBe('—');
  });
});
