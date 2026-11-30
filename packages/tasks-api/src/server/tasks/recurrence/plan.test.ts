import type { CalendarRecurrenceRule } from '@tuturuuu/types/primitives/calendar-recurrence';
import {
  isTaskOccurrenceSkipped,
  type TaskRecurrenceSchedule,
} from '@tuturuuu/utils/task-recurrence';
import { describe, expect, it } from 'vitest';
import { planRecurrenceStep } from './plan';

const ICT = 'Asia/Ho_Chi_Minh';

const schedule = (
  anchorDate: string,
  rule: Partial<CalendarRecurrenceRule> = {},
  timing: Partial<
    Pick<TaskRecurrenceSchedule, 'dueTime' | 'startOffsetDays'>
  > = {}
): TaskRecurrenceSchedule => ({
  rule: {
    version: 1,
    frequency: 'daily',
    interval: 1,
    timeZone: ICT,
    end: { type: 'never' },
    ...rule,
  },
  anchorDate,
  dueTime: null,
  startOffsetDays: 0,
  ...timing,
});

describe('planRecurrenceStep', () => {
  it('schedules the next ICT occurrence at local midnight across a month and year boundary', () => {
    expect(planRecurrenceStep(schedule('2026-12-31'))).toEqual({
      version: 1,
      date: '2026-12-31',
      next_date: '2027-01-01',
      next_at: '2026-12-31T17:00:00Z',
      start_at: '2026-12-31T16:59:59.999Z',
      end_at: '2026-12-31T16:59:59.999Z',
      anchor_at: '2026-12-30T17:00:00Z',
      skip: false,
    });
  });

  it('steps a day-31 monthly series from a clamped short month back to day 31', () => {
    const monthly31 = schedule('2026-01-31', {
      frequency: 'monthly',
      monthDay: 31,
      monthDayOverflow: 'last-day',
    });

    expect(planRecurrenceStep(monthly31).next_date).toBe('2026-02-28');
    expect(planRecurrenceStep(monthly31, '2026-02-28', 1).next_date).toBe(
      '2026-03-31'
    );
  });

  it('plans no further occurrence once the COUNT is consumed or the last supported year is reached', () => {
    const counted = schedule('2026-11-01', {
      end: { type: 'count', count: 3 },
    });

    expect(planRecurrenceStep(counted, '2026-11-02', 1)).toMatchObject({
      next_date: '2026-11-03',
      next_at: '2026-11-02T17:00:00Z',
    });
    expect(planRecurrenceStep(counted, '2026-11-03', 2)).toMatchObject({
      date: '2026-11-03',
      next_date: null,
      next_at: null,
      skip: false,
    });
    // Progress carried onto a re-anchored series still ends it at COUNT,
    // even though the rule alone would allow two more dates.
    const reanchored = schedule('2026-11-10', {
      end: { type: 'count', count: 3 },
    });
    expect(planRecurrenceStep(reanchored, '2026-11-10', 1).next_date).toBe(
      '2026-11-11'
    );
    expect(planRecurrenceStep(reanchored, '2026-11-10', 2)).toMatchObject({
      next_date: null,
      next_at: null,
    });

    const lastYear = planRecurrenceStep(
      schedule('2999-12-31', {
        frequency: 'yearly',
        month: 12,
        monthDay: 31,
        monthDayOverflow: 'last-day',
      })
    );

    expect(lastYear.next_date).toBeNull();
    expect(lastYear.next_at).toBeNull();
    expect(lastYear.end_at).not.toBeNull();
  });

  it('agrees with the shared skip rule and withholds instants for a missing local day', () => {
    const apia = (date: string, startOffsetDays = 0) =>
      planRecurrenceStep(
        schedule(date, { timeZone: 'Pacific/Apia' }, { startOffsetDays }),
        date
      );
    const timing = (startOffsetDays = 0) => ({
      timeZone: 'Pacific/Apia',
      dueTime: null,
      startOffsetDays,
    });

    for (const [date, offset] of [
      ['2011-12-29', 0],
      ['2011-12-30', 0],
      ['2011-12-31', 0],
      ['2011-12-31', 1],
    ] as const) {
      const plan = apia(date, offset);
      expect(plan.skip).toBe(isTaskOccurrenceSkipped(timing(offset), date));
      expect(plan.start_at === null).toBe(plan.skip);
      expect(plan.end_at === null).toBe(plan.skip);
    }
    expect(apia('2011-12-30').skip).toBe(true);
    expect(apia('2011-12-31').skip).toBe(false);
  });
});
