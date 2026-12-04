import type { WorkspaceUserGroupSession } from '@tuturuuu/internal-api';
import { EASY_CENTER_TUTORING_POLICY } from '@tuturuuu/internal-api/tutoring-policy';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  applyTutoringSuggestions,
  localClassDate,
  resolveTutoringClassSchedule,
} from './tutoring-suggestion-apply';
import type { TutoringFormValues } from './tutoring-types';

const GROUP = '11111111-1111-4111-8111-111111111111';

function classAt(startsAt: string) {
  return {
    groupId: GROUP,
    startTimezone: 'Asia/Ho_Chi_Minh',
    startsAt,
    status: 'scheduled',
  } as WorkspaceUserGroupSession;
}

const slot = {
  durationMinutes: 45,
  sessionDate: '',
  startTime: '',
  teacherUserId: '',
};
const form = {
  groupId: GROUP,
  reasonType: 'ABSENT_RECOVERY',
  sessionSlots: [slot, slot, slot],
} as unknown as TutoringFormValues;

describe('applying make-up suggestions', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-10-26T11:00:00Z'));
  });
  afterEach(() => vi.useRealTimers());

  it('keeps a partial plan and leaves the remaining slots blank', () => {
    // Only one Wednesday 18:00 class falls inside the window.
    const result = applyTutoringSuggestions({
      form,
      fromDate: '2026-10-05',
      policy: EASY_CENTER_TUTORING_POLICY,
      schedule: [classAt('2026-10-28T11:00:00Z')],
    });
    expect(result.message).toEqual({
      key: 'suggestion_partial',
      values: { found: 1, total: 3 },
    });
    expect(result.form?.sessionSlots).toMatchObject([
      { sessionDate: '2026-10-28', startTime: '17:15' },
      { sessionDate: '', startTime: '' },
      { sessionDate: '', startTime: '' },
    ]);
  });

  it('suggests only the weekdays the learner can attend', () => {
    // Wednesday 28 and Friday 30 October classes; the learner takes Fridays.
    const result = applyTutoringSuggestions({
      availableWeekdays: [5],
      form,
      fromDate: '2026-10-05',
      policy: EASY_CENTER_TUTORING_POLICY,
      schedule: [
        classAt('2026-10-28T11:00:00Z'),
        classAt('2026-10-30T11:00:00Z'),
      ],
    });
    expect(result.form?.sessionSlots[0]).toMatchObject({
      sessionDate: '2026-10-30',
    });
    expect(result.form?.sessionSlots[1]).toMatchObject({ sessionDate: '' });
  });

  it('explains classes whose times match no shift rule', () => {
    const result = applyTutoringSuggestions({
      form,
      fromDate: '2026-10-05',
      policy: EASY_CENTER_TUTORING_POLICY,
      schedule: [classAt('2026-10-28T00:00:00Z')],
    });
    expect(result).toEqual({
      form: null,
      message: { key: 'suggestion_unmatched', values: { count: 1 } },
    });
  });

  it('compares class dates in the center time zone', () => {
    // 01:00 on 28 October in Asia/Ho_Chi_Minh is still 27 October in UTC.
    const lateUtc = classAt('2026-10-27T18:00:00Z');
    expect(localClassDate(lateUtc)).toBe('2026-10-28');
    expect(
      applyTutoringSuggestions({
        form,
        fromDate: '2026-10-27',
        policy: EASY_CENTER_TUTORING_POLICY,
        schedule: [lateUtc],
      }).message
    ).toEqual({ key: 'suggestion_unmatched', values: { count: 1 } });
  });

  it('reports an empty calendar separately', () => {
    expect(
      applyTutoringSuggestions({
        form,
        fromDate: '2026-10-05',
        policy: EASY_CENTER_TUTORING_POLICY,
        schedule: [],
      }).message
    ).toEqual({ key: 'suggestion_unavailable', values: { days: 56 } });
  });

  it('falls back to the assigned shift only for a loaded empty calendar', () => {
    const policy = {
      ...EASY_CENTER_TUTORING_POLICY,
      shiftByGroupId: { [GROUP]: 'Shift 2' },
    };
    const args = { groupId: GROUP, policy, today: '2026-10-26' };
    expect(
      resolveTutoringClassSchedule({ ...args, calendar: [], loaded: true })
    ).not.toHaveLength(0);
    expect(
      resolveTutoringClassSchedule({ ...args, calendar: [], loaded: false })
    ).toEqual([]);
    const calendar = [classAt('2026-10-27T11:00:00Z')];
    expect(
      resolveTutoringClassSchedule({ ...args, calendar, loaded: true })
    ).toBe(calendar);
  });
});

describe('excluded classes', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-10-26T11:00:00Z'));
  });
  afterEach(() => vi.useRealTimers());

  it('fills no slot for a DDT class and says why', () => {
    const result = applyTutoringSuggestions({
      form,
      fromDate: '2026-10-05',
      groupName: 'Starters DDT 2',
      policy: EASY_CENTER_TUTORING_POLICY,
      schedule: [classAt('2026-10-28T11:00:00Z')],
    });
    expect(result).toEqual({
      form: null,
      message: { key: 'suggestion_excluded', values: {} },
    });
  });

  it('derives no shift classes for an excluded class', () => {
    const policy = {
      ...EASY_CENTER_TUTORING_POLICY,
      shiftByGroupId: { [GROUP]: 'Shift 2' },
    };
    const args = {
      calendar: [],
      groupId: GROUP,
      loaded: true,
      policy,
      today: '2026-10-26',
    };
    expect(
      resolveTutoringClassSchedule({ ...args, groupName: 'Mẫu giáo A' })
    ).toEqual([]);
    expect(
      resolveTutoringClassSchedule({ ...args, groupName: 'English A1' }).length
    ).toBeGreaterThan(0);
  });
});

describe('tag-excluded classes', () => {
  it('fills no slot for a class excluded by its tag', () => {
    const policy = {
      ...EASY_CENTER_TUTORING_POLICY,
      groupExclusions: [
        {
          scope: 'all' as const,
          match: 'exact' as const,
          value: 'DDT',
          target: 'tag' as const,
        },
      ],
    };
    expect(
      applyTutoringSuggestions({
        form,
        fromDate: '2026-10-05',
        groupName: 'English A1',
        groupTags: ['ddt'],
        policy,
        schedule: [classAt('2026-10-28T11:00:00Z')],
      }).message
    ).toEqual({ key: 'suggestion_excluded', values: {} });
    expect(
      resolveTutoringClassSchedule({
        calendar: [],
        groupId: GROUP,
        groupName: 'English A1',
        groupTags: ['DDT'],
        loaded: true,
        policy: { ...policy, shiftByGroupId: { [GROUP]: 'Shift 2' } },
        today: '2026-10-26',
      })
    ).toEqual([]);
  });
});
