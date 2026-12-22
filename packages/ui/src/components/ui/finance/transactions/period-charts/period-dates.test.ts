import { describe, expect, it } from 'vitest';
import { getPeriodDates } from './period-dates';

const timezone = 'Asia/Ho_Chi_Minh';

describe('getPeriodDates', () => {
  it.each([
    ['weekly', '2026-12-13T17:00:00+00:00', '2026-12-14', '2026-12-20'],
    ['monthly', '2026-11-30T17:00:00+00:00', '2026-12-01', '2026-12-31'],
    ['yearly', '2025-12-31T17:00:00+00:00', '2026-01-01', '2026-12-31'],
    ['daily', '2026-12-13T17:00:00+00:00', '2026-12-14', '2026-12-14'],
  ] as const)(
    'covers the local days of a %s period',
    (viewMode, periodStart, start, end) => {
      expect(getPeriodDates({ periodStart, timezone, viewMode })).toEqual({
        end,
        start,
      });
    }
  );

  it('keeps plain dates in every time zone', () => {
    for (const zone of ['UTC', timezone, 'America/Los_Angeles'])
      expect(
        getPeriodDates({
          periodStart: '2028-02-01',
          timezone: zone,
          viewMode: 'monthly',
        })
      ).toEqual({ end: '2028-02-29', start: '2028-02-01' });
  });

  it('uses the end the server sends', () => {
    expect(
      getPeriodDates({
        periodEnd: '2026-12-20T16:59:59.999Z',
        periodStart: '2026-12-13T17:00:00Z',
        timezone,
        viewMode: 'weekly',
      })
    ).toEqual({ end: '2026-12-20', start: '2026-12-14' });
  });
});
