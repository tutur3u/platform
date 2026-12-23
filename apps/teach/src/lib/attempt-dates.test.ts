import type { TypedSupabaseClient } from '@tuturuuu/supabase/types';
import { describe, expect, it, vi } from 'vitest';
import {
  formatAttemptTime,
  getAttemptDateRange,
  getAttemptTimeZone,
  resolveAttemptTimeZone,
} from './attempt-dates';

const VIETNAM = 'Asia/Ho_Chi_Minh';

describe('formatAttemptTime', () => {
  const submittedAt = '2026-12-22T18:00:00Z';

  it("shows the workspace's local time in Vietnamese", () => {
    const shown = formatAttemptTime(submittedAt, 'vi', VIETNAM);

    expect(shown).toContain('01:00');
    expect(shown).toContain('23/12/2026');
  });

  it("shows the workspace's local time in English", () => {
    const shown = formatAttemptTime(submittedAt, 'en', VIETNAM);

    expect(shown).toContain('12/23/2026');
    expect(shown).toMatch(/1:00:00\sAM/u);
  });
});

describe('getAttemptDateRange', () => {
  function includes(submittedAt: string, dateFrom: string, dateTo: string) {
    const { before, from } = getAttemptDateRange({ dateFrom, dateTo }, VIETNAM);
    const time = Date.parse(submittedAt);
    return time >= Date.parse(from ?? '') && time < Date.parse(before ?? '');
  }

  it.each([
    ['23:59 the day before', '2026-12-22T16:59:59Z', false],
    ['the first moment', '2026-12-22T17:00:00Z', true],
    ['01:00', '2026-12-22T18:00:00Z', true],
    ['23:59', '2026-12-23T16:59:59Z', true],
    ['00:00 the day after', '2026-12-23T17:00:00Z', false],
  ])('from 23 to 23 December handles %s', (_, submittedAt, expected) => {
    expect(includes(submittedAt, '2026-12-23', '2026-12-23')).toBe(expected);
  });

  it('covers a whole day of 23 or 25 hours', () => {
    const zone = 'America/New_York';
    const day = (date: string) =>
      getAttemptDateRange({ dateFrom: date, dateTo: date }, zone);

    expect(day('2026-03-08')).toEqual({
      before: '2026-03-09T04:00:00.000Z',
      from: '2026-03-08T05:00:00.000Z',
    });
    expect(day('2026-11-01')).toEqual({
      before: '2026-11-02T05:00:00.000Z',
      from: '2026-11-01T04:00:00.000Z',
    });
  });

  it('crosses the end of a year', () => {
    expect(getAttemptDateRange({ dateTo: '2026-12-31' }, VIETNAM).before).toBe(
      '2026-12-31T17:00:00.000Z'
    );
  });

  it.each([
    undefined,
    '',
    'yesterday',
    '2026-02-30',
    '2026-13-01',
    '23/12/2026',
  ])('sets no limit for %j', (value) => {
    const range = getAttemptDateRange(
      { dateFrom: value, dateTo: value },
      VIETNAM
    );

    expect(range.from).toBeUndefined();
    expect(range.before).toBeUndefined();
  });

  it('sets no limit for a day given twice', () => {
    const dateTo = ['2026-12-23', '2026-12-24'];

    expect(getAttemptDateRange({ dateTo }, VIETNAM).before).toBeUndefined();
  });

  it('keeps one valid day when the other is invalid', () => {
    expect(
      getAttemptDateRange({ dateFrom: 'x', dateTo: '2026-12-23' }, VIETNAM)
    ).toEqual({ before: '2026-12-23T17:00:00.000Z', from: undefined });
    expect(
      getAttemptDateRange({ dateFrom: '2026-12-23', dateTo: 'x' }, VIETNAM)
    ).toEqual({ from: '2026-12-22T17:00:00.000Z' });
  });
});

describe('time zone', () => {
  it.each([null, undefined, '', 'auto', 'Not/AZone'])(
    'uses Vietnam when %j is saved',
    (saved) => {
      expect(resolveAttemptTimeZone(saved)).toBe(VIETNAM);
    }
  );

  it("reads the workspace's saved zone", async () => {
    const eq = vi.fn(() => ({
      maybeSingle: async () => ({
        data: { timezone: 'Asia/Tokyo' },
        error: null,
      }),
    }));
    const from = vi.fn(() => ({ select: () => ({ eq }) }));

    expect(
      await getAttemptTimeZone(
        { from } as unknown as TypedSupabaseClient,
        'ws-1'
      )
    ).toBe('Asia/Tokyo');
    expect(from).toHaveBeenCalledWith('workspaces');
    expect(eq).toHaveBeenCalledWith('id', 'ws-1');
  });
});
