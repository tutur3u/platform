import { describe, expect, it } from 'vitest';
import {
  formatTutoringDate,
  formatTutoringTimeRange,
  getTutoringWeekdayLabel,
  hasTutoringClassOn,
  selectTutoringClassTime,
  selectTutoringShiftSchedule,
  TUTORING_VALUE_UNKNOWN,
  type TutoringClassTimeSession,
  type TutoringShiftScheduleRule,
} from './tutoring-message-values';

const classAt = (
  startsAt: string,
  endsAt: string,
  overrides: Partial<TutoringClassTimeSession> = {}
): TutoringClassTimeSession => ({
  endsAt,
  startTimezone: 'Asia/Ho_Chi_Minh',
  startsAt,
  status: 'scheduled',
  ...overrides,
});

describe('tutoring time range', () => {
  it('adds the duration to the start time', () => {
    expect(formatTutoringTimeRange('15:15', 45)).toBe('15:15-16:00');
    expect(formatTutoringTimeRange('15:15:00', 45)).toBe('15:15-16:00');
    expect(formatTutoringTimeRange('09:30', 60)).toBe('09:30-10:30');
  });

  it('wraps past midnight and keeps an unreadable start as given', () => {
    expect(formatTutoringTimeRange('23:30', 45)).toBe('23:30-00:15');
    expect(formatTutoringTimeRange('soon', 45)).toBe('soon');
  });
});

describe('tutoring weekday', () => {
  it('names Monday to Saturday as thứ 2 to thứ 7', () => {
    expect(getTutoringWeekdayLabel('2026-10-26')).toBe('thứ 2');
    expect(getTutoringWeekdayLabel('2026-10-27')).toBe('thứ 3');
    expect(getTutoringWeekdayLabel('2026-10-28')).toBe('thứ 4');
    expect(getTutoringWeekdayLabel('2026-10-29')).toBe('thứ 5');
    expect(getTutoringWeekdayLabel('2026-10-30')).toBe('thứ 6');
    expect(getTutoringWeekdayLabel('2026-10-31')).toBe('thứ 7');
  });

  it('names Sunday Chủ nhật, across a month and year boundary', () => {
    expect(getTutoringWeekdayLabel('2026-11-01')).toBe('Chủ nhật');
    expect(getTutoringWeekdayLabel('2027-01-03')).toBe('Chủ nhật');
    expect(getTutoringWeekdayLabel('2027-01-04')).toBe('thứ 2');
  });

  it('returns the unknown value for a malformed date', () => {
    expect(getTutoringWeekdayLabel('31/10/2026')).toBe(TUTORING_VALUE_UNKNOWN);
    expect(getTutoringWeekdayLabel('')).toBe(TUTORING_VALUE_UNKNOWN);
    expect(getTutoringWeekdayLabel('2026-02-31')).toBe(TUTORING_VALUE_UNKNOWN);
    expect(formatTutoringDate('2026-10-31')).toBe('31/10/2026');
  });
});

describe('official class time', () => {
  // 16:00-17:30 in Ho Chi Minh (UTC+7).
  const saturday = classAt('2026-10-31T09:00:00Z', '2026-10-31T10:30:00Z');
  const nextTuesday = classAt('2026-11-03T11:00:00Z', '2026-11-03T12:30:00Z');

  it('uses the class on the tutoring date', () => {
    expect(
      selectTutoringClassTime([nextTuesday, saturday], '2026-10-31', '15:15')
    ).toBe('16:00-17:30');
  });

  it('reads the class date and time in the session time zone', () => {
    // 02:00 UTC on the 31st is 09:00 on the 31st in Ho Chi Minh, and 19:00 on
    // the 30th in Los Angeles.
    const early = classAt('2026-10-31T02:00:00Z', '2026-10-31T03:30:00Z');
    expect(selectTutoringClassTime([early], '2026-10-31', '08:00')).toBe(
      '09:00-10:30'
    );
    const la = classAt('2026-10-31T02:00:00Z', '2026-10-31T03:30:00Z', {
      startTimezone: 'America/Los_Angeles',
    });
    expect(selectTutoringClassTime([la], '2026-10-30', '08:00')).toBe(
      '19:00-20:30'
    );
  });

  it('keeps the local class time on both sides of a clock change', () => {
    // New York leaves daylight time on 2026-11-01: 16:00 is 20:00 UTC before
    // it and 21:00 UTC after it.
    const inNewYork = { startTimezone: 'America/New_York' };
    const before = classAt(
      '2026-10-31T20:00:00Z',
      '2026-10-31T21:30:00Z',
      inNewYork
    );
    const after = classAt(
      '2026-11-01T21:00:00Z',
      '2026-11-01T22:30:00Z',
      inNewYork
    );
    for (const date of ['2026-10-31', '2026-11-01'])
      expect(selectTutoringClassTime([before, after], date, '15:15')).toBe(
        '16:00-17:30'
      );
  });

  it('files a class that runs past midnight under its start date', () => {
    // 22:30 on the 31st to 00:30 on the 1st in Ho Chi Minh.
    const late = classAt('2026-10-31T15:30:00Z', '2026-10-31T17:30:00Z');
    expect(selectTutoringClassTime([late], '2026-10-31', '15:15')).toBe(
      '22:30-00:30'
    );
    expect(selectTutoringClassTime([late], '2026-11-01', '15:15')).toBe(
      TUTORING_VALUE_UNKNOWN
    );
  });

  it('skips a class whose time zone or timestamp cannot be read', () => {
    const badZone = classAt('2026-10-31T02:00:00Z', '2026-10-31T03:00:00Z', {
      startTimezone: 'Not/AZone',
    });
    const badStart = classAt('', '2026-10-31T03:00:00Z');
    expect(
      selectTutoringClassTime(
        [badZone, badStart, saturday],
        '2026-10-31',
        '15:15'
      )
    ).toBe('16:00-17:30');
    expect(selectTutoringClassTime([badZone], '2026-10-31', '15:15')).toBe(
      TUTORING_VALUE_UNKNOWN
    );
  });

  it('selects only a same-day class when requested', () => {
    expect(
      selectTutoringClassTime(
        [nextTuesday, saturday],
        '2026-10-31',
        '15:15',
        true
      )
    ).toBe('16:00-17:30');
    expect(
      selectTutoringClassTime([nextTuesday], '2026-10-31', '15:15', true)
    ).toBe(TUTORING_VALUE_UNKNOWN);
    expect(selectTutoringClassTime([], '2026-10-31', '15:15', true)).toBe(
      TUTORING_VALUE_UNKNOWN
    );
  });

  it('falls to the next class, with its date, when none falls on the day', () => {
    expect(
      selectTutoringClassTime([nextTuesday, saturday], '2026-11-01', '15:15')
    ).toBe('18:00-19:30 ngày 03/11/2026');
  });

  it('skips earlier and cancelled classes', () => {
    const cancelled = classAt('2026-11-02T09:00:00Z', '2026-11-02T10:30:00Z', {
      status: 'cancelled',
    });
    expect(
      selectTutoringClassTime(
        [saturday, cancelled, nextTuesday],
        '2026-11-01',
        '15:15'
      )
    ).toBe('18:00-19:30 ngày 03/11/2026');
  });

  it('is undetermined when no class follows', () => {
    expect(selectTutoringClassTime([saturday], '2026-11-01', '15:15')).toBe(
      'Chưa xác định'
    );
    expect(selectTutoringClassTime([], '2026-10-31', '15:15')).toBe(
      'Chưa xác định'
    );
  });

  describe('with legacy sessions on their placeholder time', () => {
    // 00:00-01:00 UTC is 07:00-08:00 in Ho Chi Minh.
    const placeholder = (
      date: string,
      source = 'legacy_workspace_user_groups.sessions'
    ) => classAt(`${date}T00:00:00Z`, `${date}T01:00:00Z`, { source });

    it.each([
      'legacy_workspace_user_groups.sessions',
      'legacy_classes.sessions',
    ])('does not show 07:00-08:00 for %s', (source) => {
      const sessions = [placeholder('2026-10-31', source)];
      expect(selectTutoringClassTime(sessions, '2026-10-31', '15:15')).toBe(
        TUTORING_VALUE_UNKNOWN
      );
      expect(
        selectTutoringClassTime(sessions, '2026-10-31', '15:15', true)
      ).toBe(TUTORING_VALUE_UNKNOWN);
      expect(selectTutoringClassTime(sessions, '2026-10-30', '15:15')).toBe(
        TUTORING_VALUE_UNKNOWN
      );
    });

    it('prefers the real class over a placeholder on the same day', () => {
      expect(
        selectTutoringClassTime(
          [placeholder('2026-10-31'), saturday],
          '2026-10-31',
          '15:15'
        )
      ).toBe('16:00-17:30');
      expect(
        selectTutoringClassTime(
          [placeholder('2026-11-03'), nextTuesday],
          '2026-11-01',
          '15:15'
        )
      ).toBe('18:00-19:30 ngày 03/11/2026');
    });

    it('does not name a later class when an untimed class comes first', () => {
      for (const date of ['2026-11-01', '2026-11-02'])
        expect(
          selectTutoringClassTime(
            [placeholder(date), nextTuesday],
            '2026-11-01',
            '15:15'
          )
        ).toBe(TUTORING_VALUE_UNKNOWN);
    });

    it('keeps a corrected legacy session and a real 07:00 class', () => {
      const corrected = {
        ...saturday,
        source: 'legacy_workspace_user_groups.sessions',
      };
      expect(selectTutoringClassTime([corrected], '2026-10-31', '15:15')).toBe(
        '16:00-17:30'
      );
      expect(
        selectTutoringClassTime(
          [placeholder('2026-10-31', 'admin')],
          '2026-10-31',
          '15:15'
        )
      ).toBe('07:00-08:00');
    });
  });
});

describe('class days', () => {
  it('counts a scheduled class on its local date, whatever its time', () => {
    const classes = [
      // 07:00 on 23 December and 06:30 on the 24th in Vietnam.
      classAt('2026-12-23T00:00:00Z', '2026-12-23T01:00:00Z'),
      classAt('2026-12-23T23:30:00Z', '2026-12-24T01:00:00Z'),
    ];
    expect(hasTutoringClassOn(classes, '2026-12-23')).toBe(true);
    expect(hasTutoringClassOn(classes, '2026-12-24')).toBe(true);
    expect(hasTutoringClassOn(classes, '2026-12-22')).toBe(false);
  });

  it('ignores a cancelled class and an unreadable time', () => {
    const end = '2026-12-23T01:00:00Z';
    expect(
      hasTutoringClassOn(
        [
          classAt('2026-12-23T00:00:00Z', end, { status: 'cancelled' }),
          classAt('soon', end),
        ],
        '2026-12-23'
      )
    ).toBe(false);
  });
});

describe('official schedule from shift rules', () => {
  const shift = (
    label: string,
    hours: string,
    classWeekdays: number[],
    tutoringStartTime: string,
    weekdays = classWeekdays,
    durationMinutes = 45
  ): TutoringShiftScheduleRule => {
    const [classStartTime = '', classEndTime] = hours.split('-');
    return {
      classStartTime,
      classWeekdays,
      durationMinutes,
      label,
      tutoringStartTime,
      weekdays,
      ...(classEndTime ? { classEndTime } : {}),
    };
  };
  const evening = shift('Ca A', '18:00-19:30', [1, 3, 5], '17:15', [3, 5]);
  const rules = [
    evening,
    shift('Ca B', '18:00-19:30', [2, 4], '17:15'),
    shift('Ca C', '08:00-09:30', [0, 6], '09:30', [0, 6], 60),
    shift('Ca D', '18:00-19:30', [0, 6], '17:15'),
    shift('Ca E', '19:00', [0, 6], '18:15'),
  ];
  // 2026-12-21 is a Monday.
  const select = (
    date: string,
    startTime = '17:15:00',
    options: { assignedShift?: string; durationMinutes?: number } = {},
    from = rules
  ) =>
    selectTutoringShiftSchedule(from, {
      date,
      durationMinutes: 45,
      startTime,
      ...options,
    });

  it.each([
    ['Monday', '2026-12-21', TUTORING_VALUE_UNKNOWN],
    ['Tuesday', '2026-12-22', '18:00–19:30 · T3, T5'],
    ['Wednesday', '2026-12-23', '18:00–19:30 · T2, T4, T6'],
    ['Thursday', '2026-12-24', '18:00–19:30 · T3, T5'],
    ['Friday', '2026-12-25', '18:00–19:30 · T2, T4, T6'],
    ['Saturday', '2026-12-26', '18:00–19:30 · CN, T7'],
    ['Sunday', '2026-12-27', '18:00–19:30 · CN, T7'],
  ])('matches 17:15 on %s by weekday as well as time', (_, date, expected) => {
    expect(select(date)).toBe(expected);
  });

  it('shows only the parts a shift has, never its name', () => {
    expect(select('2026-12-26', '18:15')).toBe('19:00 · CN, T7');
    const { classWeekdays: _, ...withoutDays } = evening;
    expect(select('2026-12-23', '17:15', {}, [withoutDays])).toBe(
      '18:00–19:30'
    );
  });

  it('does not guess when no shift or more than one fits', () => {
    expect(select('2026-12-23', '16:30')).toBe(TUTORING_VALUE_UNKNOWN);
    expect(select('2026-12-23', '17:15', { durationMinutes: 60 })).toBe(
      TUTORING_VALUE_UNKNOWN
    );
    expect(select('soon')).toBe(TUTORING_VALUE_UNKNOWN);
    expect(select('2026-12-23', '17:15', {}, [])).toBe(TUTORING_VALUE_UNKNOWN);
    const second = shift('Ca F', '19:30-21:00', [3], '17:15');
    expect(select('2026-12-23', '17:15', {}, [...rules, second])).toBe(
      TUTORING_VALUE_UNKNOWN
    );
    // The class's own shift settles which of the two it is.
    expect(
      select('2026-12-23', '17:15', { assignedShift: 'Ca F' }, [
        ...rules,
        second,
      ])
    ).toBe('19:30–21:00 · T4');
  });

  it("prefers the class's own shift and stops when the slot belongs to another", () => {
    expect(select('2026-12-23', '17:15', { assignedShift: 'Ca A' })).toBe(
      '18:00–19:30 · T2, T4, T6'
    );
    expect(select('2026-12-23', '17:15', { assignedShift: 'Ca B' })).toBe(
      TUTORING_VALUE_UNKNOWN
    );
    // A moved session fits no shift, so nothing contradicts the class's own.
    expect(select('2026-12-21', '14:00', { assignedShift: 'Ca B' })).toBe(
      '18:00–19:30 · T3, T5'
    );
    // The class belonged to a shift that no longer exists, not to this one.
    expect(select('2026-12-23', '17:15', { assignedShift: 'Ca X' })).toBe(
      TUTORING_VALUE_UNKNOWN
    );
    // Two shifts with the assigned name do not tell which one it is.
    expect(
      select('2026-12-21', '14:00', { assignedShift: 'Ca A' }, [
        evening,
        shift('Ca A', '16:00-17:30', [0], '15:15'),
      ])
    ).toBe(TUTORING_VALUE_UNKNOWN);
  });
});
