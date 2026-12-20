import { describe, it, expect } from 'vitest';
import {
  groupFlow,
  previous,
  resolvePeriod,
  presetPeriod,
  validPeriod,
} from './period';
describe('finance report periods', () => {
  it('uses equal length calendar windows, including leap days', () => {
    expect(previous(presetPeriod('month', '2024-03-02'))).toEqual({
      startDate: '2024-02-28',
      endDate: '2024-02-29',
    });
    expect(presetPeriod('last30', '2026-01-03').startDate).toBe('2025-12-05');
    expect(presetPeriod('week', '2026-01-04').startDate).toBe('2025-12-29');
  });
  it('expands legacy month links without spilling into the next month', () => {
    expect(
      resolvePeriod({ view: 'month', startDate: '2024-02-01' }, '2026-01-01')
        .range.endDate
    ).toBe('2024-02-29');
    expect(
      validPeriod({ startDate: '2025-02-29', endDate: '2025-03-01' })
    ).toBe(false);
    expect(
      validPeriod({ startDate: '2025-01-01', endDate: '2026-01-02' })
    ).toBe(false);
  });
  it('keeps partial weeks, zero days and signed net across month boundaries', () => {
    const rows = ['2026-01-31', '2026-02-01', '2026-02-02'].map(
      (period, i) => ({
        period,
        total_income: i === 1 ? 9 : 0,
        total_expense: i === 0 ? 13 : 0,
      })
    );
    expect(groupFlow(rows, 'weekly')).toEqual([
      { period: '2026-01-31', income: 9, expense: 13, net: -4 },
      { period: '2026-02-02', income: 0, expense: 0, net: 0 },
    ]);
    expect(groupFlow(rows, 'monthly').map((b) => b.net)).toEqual([-13, 9]);
    expect(groupFlow(rows, 'daily').map((b) => b.net)).toEqual([-13, 9, 0]);
  });
  it('accepts the 366-day ceiling and rejects reversed and 367-day ranges', () => {
    const startDate = '2025-05-01';
    expect(validPeriod({ startDate, endDate: '2026-05-01' })).toBe(true);
    expect(validPeriod({ startDate, endDate: '2026-05-02' })).toBe(false);
    expect(validPeriod({ startDate, endDate: '2025-04-30' })).toBe(false);
  });
  it('keeps legacy year links and resets invalid presets to the current month', () => {
    expect(
      resolvePeriod({ view: 'year', startDate: '2024-02-29' }, '2026-01-07')
    ).toEqual({
      key: 'custom',
      range: { startDate: '2024-01-01', endDate: '2024-12-31' },
    });
    expect(resolvePeriod({ period: 'unknown' }, '2026-01-07')).toEqual({
      key: 'month',
      range: { startDate: '2026-01-01', endDate: '2026-01-07' },
    });
  });
});
