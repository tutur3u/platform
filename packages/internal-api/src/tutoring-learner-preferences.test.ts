import type { WorkspaceUserGroupSession } from '@tuturuuu/internal-api';
import { describe, expect, it } from 'vitest';
import {
  EMPTY_TUTORING_LEARNER_PREFERENCES,
  fromTutoringLearnerPreferencesRow,
  isTutoringDateAvailable,
  normalizeTutoringWeekdays,
  parseTutoringLearnerPreferencesInput,
  resolveTutoringSessionCampus,
} from './tutoring-learner-preferences';
import { STANDARD_TUTORING_POLICY } from './tutoring-policy';
import { suggestTutoringSlots } from './tutoring-suggestion';

const GROUP = '11111111-1111-4111-8111-111111111111';
const policy = {
  ...STANDARD_TUTORING_POLICY,
  campusOptions: ['CS1', 'CS2'],
  campusByGroupId: { [GROUP]: 'CS1' },
};

describe('tutoring learner weekdays', () => {
  it('sorts valid weekdays and rejects anything else', () => {
    expect(normalizeTutoringWeekdays([5, 0, 3])).toEqual([0, 3, 5]);
    expect(normalizeTutoringWeekdays([])).toEqual([]);
    expect(normalizeTutoringWeekdays([7])).toBeNull();
    expect(normalizeTutoringWeekdays([1, 1])).toBeNull();
    expect(normalizeTutoringWeekdays([1.5])).toBeNull();
    expect(normalizeTutoringWeekdays('1')).toBeNull();
  });

  it('treats an empty list as every day', () => {
    expect(isTutoringDateAvailable([], '2026-09-27')).toBe(true);
    expect(isTutoringDateAvailable([0], '2026-09-27')).toBe(true);
    expect(isTutoringDateAvailable([3], '2026-09-27')).toBe(false);
  });
});

describe('tutoring learner preferences input', () => {
  it('accepts a campus from the workspace choices and trims fields', () => {
    expect(
      parseTutoringLearnerPreferencesInput(
        {
          campusLabel: ' CS2 ',
          availableWeekdays: [5, 3],
          skipAbsenceMakeUp: true,
          note: '  Only after school ',
        },
        policy
      )
    ).toEqual({
      ok: true,
      value: {
        campusLabel: 'CS2',
        availableWeekdays: [3, 5],
        skipAbsenceMakeUp: true,
        note: 'Only after school',
      },
    });
  });

  it('refuses a campus outside the workspace choices', () => {
    expect(
      parseTutoringLearnerPreferencesInput({ campusLabel: 'CS9' }, policy)
    ).toEqual({ ok: false, error: 'unknown_campus' });
  });

  it('keeps a stored label that left the campus list', () => {
    expect(
      parseTutoringLearnerPreferencesInput(
        { campusLabel: 'Old campus' },
        policy,
        'Old campus'
      )
    ).toMatchObject({ ok: true, value: { campusLabel: 'Old campus' } });
  });

  it('clears blank values and rejects malformed input', () => {
    expect(
      parseTutoringLearnerPreferencesInput(
        { campusLabel: ' ', note: '' },
        policy
      )
    ).toEqual({ ok: true, value: EMPTY_TUTORING_LEARNER_PREFERENCES });
    for (const input of [
      null,
      [],
      { availableWeekdays: [8] },
      { skipAbsenceMakeUp: 'yes' },
      { campusLabel: 3 },
      { note: 'x'.repeat(501) },
    ])
      expect(parseTutoringLearnerPreferencesInput(input, policy)).toEqual({
        ok: false,
        error: 'invalid',
      });
  });

  it('reads a missing row as the defaults', () => {
    expect(fromTutoringLearnerPreferencesRow(null)).toEqual(
      EMPTY_TUTORING_LEARNER_PREFERENCES
    );
    expect(
      fromTutoringLearnerPreferencesRow({
        campus_label: 'CS2',
        available_weekdays: [6, 0],
        skip_absence_make_up: true,
        note: null,
      })
    ).toEqual({
      campusLabel: 'CS2',
      availableWeekdays: [0, 6],
      skipAbsenceMakeUp: true,
      note: null,
    });
  });
});

describe('tutoring session campus', () => {
  it('prefers the learner campus, then the class mapping, then the name', () => {
    expect(resolveTutoringSessionCampus(policy, GROUP, 'Lớp A', 'CS2')).toBe(
      'CS2'
    );
    expect(resolveTutoringSessionCampus(policy, GROUP, 'Lớp A', null)).toBe(
      'CS1'
    );
    expect(
      resolveTutoringSessionCampus(policy, 'other', 'Lớp B CS2', undefined)
    ).toBe('CS2');
    expect(resolveTutoringSessionCampus(policy, 'other', 'Lớp B', '')).toBe(
      null
    );
  });
});

describe('suggestions narrowed to learner weekdays', () => {
  const session = (startsAt: string) =>
    ({
      startTimezone: 'Asia/Ho_Chi_Minh',
      startsAt,
      status: 'scheduled',
    }) as WorkspaceUserGroupSession;
  const schedule = [
    session('2026-09-27T11:00:00Z'), // Sunday
    session('2026-09-30T11:00:00Z'), // Wednesday
    session('2026-10-03T11:00:00Z'), // Saturday
  ];
  const now = new Date('2026-09-25T00:00:00Z');

  it('skips classes on days the learner cannot attend', () => {
    expect(
      suggestTutoringSlots(
        schedule,
        '2026-09-26',
        3,
        STANDARD_TUTORING_POLICY,
        'separate',
        now,
        { availableWeekdays: [3, 6] }
      ).map((slot) => slot.sessionDate)
    ).toEqual(['2026-09-30', '2026-10-03']);
  });

  it('keeps every class when the learner has no weekday limit', () => {
    expect(
      suggestTutoringSlots(
        schedule,
        '2026-09-26',
        3,
        STANDARD_TUTORING_POLICY,
        'separate',
        now,
        { availableWeekdays: [] }
      )
    ).toHaveLength(3);
  });
});
