import { describe, expect, it } from 'vitest';
import {
  type DraftProblem,
  endsEarly,
  firstDayOf,
  hasFallingRate,
  type RatesDraft,
  readRates,
} from './first-rates';

const draft = (over: Partial<RatesDraft> = {}): RatesDraft => ({
  from: '2026-01-01',
  limitRule: 'from',
  limits: ['100.000.000', '1.000.000.000'],
  periods: [
    { rates: ['3', '3.5', '4'], to: '180' },
    { rates: ['8,2', '8.6', '8,75'], to: '365' },
  ],
  ...over,
});
const single = (...periods: Array<[to: string, rate: string]>) =>
  draft({
    limitRule: null,
    limits: [],
    periods: periods.map(([to, rate]) => ({ rates: [rate], to })),
  });

describe('the first rates of a product', () => {
  it.each(['en', 'vi'])('are read the same way in %s', (locale) => {
    const { problem, table } = readRates(draft(), locale);
    expect(problem).toBeNull();
    expect(table).toEqual({
      bands: [
        { max_days: 180, min_days: 1 },
        { max_days: 365, min_days: 181 },
      ],
      cells: [
        [0, 0, 3],
        [0, 1, 3.5],
        [0, 2, 4],
        [1, 0, 8.2],
        [1, 1, 8.6],
        [1, 2, 8.75],
      ].map(([band_index, tier_index, annual_rate]) => ({
        annual_rate,
        band_index,
        tier_index,
      })),
      effective_from: '2026-01-01',
      tiers: [
        { max_amount: 99_999_999, min_amount: 0 },
        { max_amount: 999_999_999, min_amount: 100_000_000 },
        { max_amount: null, min_amount: 1_000_000_000 },
      ],
    });
  });

  it.each<[months: number, lastDay: string, isEarly: boolean]>([
    [36, '365', true],
    [36, '1079', true],
    [36, '1080', false],
    [36, '1095', false],
    [18, '540', false],
    [12, '364', false],
  ])('for %i months that end on day %s', (months, lastDay, isEarly) => {
    const { table } = readRates(single(['30', '3'], [lastDay, '8']), 'en');
    expect(endsEarly(table!, months)).toBe(isEarly);
  });

  it('puts the amount itself where the bank does', () => {
    const { table } = readRates(draft({ limitRule: 'over' }), 'en');
    expect(table?.tiers).toEqual([
      { max_amount: 100_000_000, min_amount: 0 },
      { max_amount: 1_000_000_000, min_amount: 100_000_001 },
      { max_amount: null, min_amount: 1_000_000_001 },
    ]);
    expect(readRates(single(['365', '8']), 'en').table?.tiers).toEqual([
      { max_amount: null, min_amount: 0 },
    ]);
  });

  it.each<[string, RatesDraft, DraftProblem]>([
    ['no start', draft({ from: '' }), { kind: 'start' }],
    [
      'an empty amount',
      draft({ limits: ['100000000', ' '] }),
      { kind: 'limit', number: 2 },
    ],
    [
      'an amount that can be read in two ways',
      draft({ limits: ['100,000.5', '1'] }),
      { amount: 'decimals', kind: 'amount' },
    ],
    [
      'amounts that go down',
      draft({ limits: ['200000000', '100000000'] }),
      { kind: 'limit_order', number: 2 },
    ],
    [
      'the same amount twice',
      draft({ limits: ['200000000', '200000000'] }),
      { kind: 'limit_order', number: 2 },
    ],
    [
      'no word on the amount itself',
      draft({ limitRule: null }),
      { kind: 'rule' },
    ],
    ['no last day', single(['', '8']), { kind: 'last_day', number: 1 }],
    ['a last day of zero', single(['0', '8']), { kind: 'last_day', number: 1 }],
    ['part of a day', single(['30.5', '8']), { kind: 'last_day', number: 1 }],
    [
      'a period that ends before it starts',
      single(['180', '8'], ['180', '9']),
      { firstDay: 181, kind: 'day_order', number: 2 },
    ],
    [
      'more days than can be saved',
      single(['36501', '8']),
      { kind: 'day_limit', number: 1 },
    ],
    [
      'an empty rate',
      single(['180', '8'], ['365', '']),
      { kind: 'rate', number: 2, tier: 0 },
    ],
    [
      'a rate with three decimals',
      single(['180', '8.125']),
      { kind: 'rate', number: 1, tier: 0 },
    ],
    [
      'a negative rate',
      single(['180', '-1']),
      { kind: 'rate', number: 1, tier: 0 },
    ],
    [
      'a rate above 50',
      single(['180', '86']),
      { kind: 'rate_limit', number: 1, tier: 0 },
    ],
  ])('are refused with %s', (_name, entered, problem) => {
    expect(readRates(entered, 'en')).toEqual({ problem, table: null });
  });

  it('start each period the day after the one before', () => {
    const { periods } = single(['180', '3'], ['', '8'], ['', '9']);
    expect([0, 1, 2].map((index) => firstDayOf(periods, index))).toEqual([
      1,
      181,
      null,
    ]);
  });

  it('say when a longer time brings a lower rate', () => {
    const falls = (...rates: string[]) =>
      hasFallingRate(
        readRates(
          single(...rates.map((r, i): [string, string] => [`${i + 1}00`, r])),
          'en'
        ).table!
      );
    expect(falls('3', '8.6', '7')).toBe(true);
    expect(falls('3', '8.6', '8.6')).toBe(false);
  });
});
