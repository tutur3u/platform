import {
  buildAgendaDayGroups,
  calendarEventOverlapsDay,
  detectFirstDayOfWeekFromLocale,
  formatWallIso8601WithOffset,
  getCalendarDraftEnd,
  getCalendarToolbarStart,
  getEventsForDay,
  getFetchRangeForView,
  getNextAgendaForwardRange,
  getVisibleRangeForView,
  getWeekDisplayMonth,
  getWorkingLocationKind,
  isCalendarEventAllDay,
  makeWallDateTime,
  projectCalendarEvent,
  resolveFirstDayOfWeekIndex,
  wallDateTimeInZone,
  wallDateTimeToUtc,
  type CalendarEvent,
} from '../index';

function makeEvent(overrides: Partial<CalendarEvent> = {}): CalendarEvent {
  return {
    id: 'ev-1',
    title: 'Meeting',
    description: null,
    location: null,
    startAt: new Date('2026-06-15T09:00:00.000Z'),
    endAt: new Date('2026-06-15T10:00:00.000Z'),
    color: 'BLUE',
    sourceColor: null,
    sourceCalendarId: null,
    provider: null,
    schedulingMetadata: null,
    wsId: 'ws-1',
    createdAt: null,
    isAllDayOverride: null,
    ...overrides,
  };
}

describe('calendar ranges and first day of week', () => {
  test('resolves first day of week with User > Workspace > Locale priority', () => {
    expect(detectFirstDayOfWeekFromLocale('vi')).toBe('monday');
    expect(detectFirstDayOfWeekFromLocale('ar')).toBe('saturday');
    expect(detectFirstDayOfWeekFromLocale('en')).toBe('sunday');
    expect(detectFirstDayOfWeekFromLocale(null)).toBe('sunday');

    expect(resolveFirstDayOfWeekIndex('saturday', 'monday', 'en')).toBe(6);
    expect(resolveFirstDayOfWeekIndex('auto', 'monday', 'en')).toBe(1);
    expect(resolveFirstDayOfWeekIndex('auto', 'auto', 'vi')).toBe(1);
    expect(resolveFirstDayOfWeekIndex('auto', 'auto', 'ar')).toBe(6);
    expect(resolveFirstDayOfWeekIndex('auto', 'auto', 'en')).toBe(0);
  });

  test('computes visible and fetch ranges across day, 3-day, week, month, agenda, and year boundaries', () => {
    // 2026-12-31 is Thursday (weekday 4).
    const anchor = { year: 2026, month: 12, day: 31 };

    expect(getVisibleRangeForView(anchor, 'day', 0)).toEqual({
      start: { year: 2026, month: 12, day: 31 },
      end: { year: 2027, month: 1, day: 1 },
    });
    expect(getVisibleRangeForView(anchor, 'threeDays', 0)).toEqual({
      start: { year: 2026, month: 12, day: 31 },
      end: { year: 2027, month: 1, day: 3 },
    });
    // Week starting Sunday -> Sun Dec 27 .. Sun Jan 3 (supports both JS 0 and ISO 7).
    expect(getVisibleRangeForView(anchor, 'week', 0)).toEqual({
      start: { year: 2026, month: 12, day: 27 },
      end: { year: 2027, month: 1, day: 3 },
    });
    expect(getVisibleRangeForView(anchor, 'week', 7)).toEqual({
      start: { year: 2026, month: 12, day: 27 },
      end: { year: 2027, month: 1, day: 3 },
    });
    // Week starting Monday -> Mon Dec 28 .. Mon Jan 4.
    expect(getVisibleRangeForView(anchor, 'week', 1)).toEqual({
      start: { year: 2026, month: 12, day: 28 },
      end: { year: 2027, month: 1, day: 4 },
    });
    // Week starting Saturday -> Sat Dec 26 .. Sat Jan 2.
    expect(getVisibleRangeForView(anchor, 'week', 6)).toEqual({
      start: { year: 2026, month: 12, day: 26 },
      end: { year: 2027, month: 1, day: 2 },
    });

    // Month 2024-02 (leap year!): Feb 1, 2024 is Thursday (4). With Monday first (1), offset = 3 -> Jan 29 + 42 days = Mar 11.
    expect(
      getVisibleRangeForView({ year: 2024, month: 2, day: 29 }, 'month', 1)
    ).toEqual({
      start: { year: 2024, month: 1, day: 29 },
      end: { year: 2024, month: 3, day: 11 },
    });

    // Fetch ranges: 3-month window [month-1, month+2) across year change.
    expect(getFetchRangeForView(anchor, 'agenda')).toEqual({
      start: { year: 2026, month: 11, day: 1 },
      end: { year: 2027, month: 2, day: 1 },
    });
    expect(getFetchRangeForView(anchor, 'year')).toEqual({
      start: { year: 2026, month: 1, day: 1 },
      end: { year: 2027, month: 1, day: 1 },
    });
    expect(getNextAgendaForwardRange({ year: 2027, month: 2, day: 1 })).toEqual(
      {
        start: { year: 2027, month: 2, day: 1 },
        end: { year: 2027, month: 4, day: 1 },
      }
    );

    // Week display month focuses selected day if inside week, else midpoint (start + 3).
    expect(
      getWeekDisplayMonth(
        { year: 2026, month: 12, day: 28 },
        { year: 2027, month: 1, day: 2 }
      )
    ).toEqual({ year: 2027, month: 1, day: 1 });
    expect(
      getWeekDisplayMonth(
        { year: 2026, month: 12, day: 28 },
        { year: 2026, month: 11, day: 10 }
      )
    ).toEqual({ year: 2026, month: 12, day: 1 });
  });
});

describe('calendar DST, all-day, multi-day, and over-midnight projection', () => {
  test('rejects nonexistent DST spring-forward times and resolves fall-back deterministically', () => {
    // 2026-03-08 02:30 does not exist in America/New_York (clocks jump 02:00 -> 03:00).
    const skipped = makeWallDateTime(2026, 3, 8, 2, 30, 0);
    expect(() => wallDateTimeToUtc(skipped, 'America/New_York')).toThrow(
      'Nonexistent calendar local time'
    );
    expect(formatWallIso8601WithOffset(skipped, 'America/New_York')).toBe(
      '2026-03-08T02:30:00'
    );

    // 2026-11-01 01:30 occurs twice in America/New_York (05:30Z EDT, then 06:30Z EST).
    // First occurrence (EDT, -04:00) is selected.
    const ambiguous = makeWallDateTime(2026, 11, 1, 1, 30, 0);
    expect(wallDateTimeToUtc(ambiguous, 'America/New_York').toISOString()).toBe(
      '2026-11-01T05:30:00.000Z'
    );
    expect(formatWallIso8601WithOffset(ambiguous, 'America/New_York')).toBe(
      '2026-11-01T01:30:00-04:00'
    );

    // Positive zone without DST.
    const hcm = makeWallDateTime(2026, 10, 26, 9, 0, 0);
    expect(formatWallIso8601WithOffset(hcm, 'Asia/Ho_Chi_Minh')).toBe(
      '2026-10-26T09:00:00+07:00'
    );
    expect(
      wallDateTimeInZone(
        new Date('2026-10-26T02:00:00.000Z'),
        'Asia/Ho_Chi_Minh'
      )
    ).toEqual(hcm);

    // Valid post-DST local times in zones beyond +-4h UTC must resolve without throwing.
    expect(
      wallDateTimeToUtc(
        makeWallDateTime(2026, 3, 8, 3, 30, 0),
        'America/Los_Angeles'
      ).toISOString()
    ).toBe('2026-03-08T10:30:00.000Z');
    expect(
      wallDateTimeToUtc(
        makeWallDateTime(2026, 3, 8, 3, 30, 0),
        'America/Chicago'
      ).toISOString()
    ).toBe('2026-03-08T08:30:00.000Z');
    expect(
      wallDateTimeToUtc(
        makeWallDateTime(2026, 10, 4, 3, 30, 0),
        'Australia/Sydney'
      ).toISOString()
    ).toBe('2026-10-03T16:30:00.000Z');
    expect(
      wallDateTimeToUtc(
        makeWallDateTime(2026, 9, 27, 3, 30, 0),
        'Pacific/Auckland'
      ).toISOString()
    ).toBe('2026-09-26T14:30:00.000Z');

    // Fall-back in UTC+ zones selects the first (earlier) occurrence.
    expect(
      wallDateTimeToUtc(
        makeWallDateTime(2026, 10, 25, 1, 30, 0),
        'Europe/London'
      ).toISOString()
    ).toBe('2026-10-25T00:30:00.000Z');
    expect(
      wallDateTimeToUtc(
        makeWallDateTime(2026, 10, 25, 2, 30, 0),
        'Europe/Berlin'
      ).toISOString()
    ).toBe('2026-10-25T00:30:00.000Z');
    expect(() =>
      wallDateTimeToUtc(makeWallDateTime(2026, 3, 29, 0, 0, 0), 'Asia/Beirut')
    ).toThrow('Nonexistent calendar local time');
  });

  test('detects all-day events across 23h/25h DST days and preserves legacy UTC date-only rows', () => {
    // 23-hour spring-forward day in America/New_York: 00:00 EST (05:00Z) to 00:00 EDT (04:00Z next day).
    const dstAllDay = makeEvent({
      id: 'dst-all-day',
      startAt: new Date('2026-03-08T05:00:00.000Z'),
      endAt: new Date('2026-03-09T04:00:00.000Z'),
    });
    expect(isCalendarEventAllDay(dstAllDay)).toBe(false);
    const projectedDst = projectCalendarEvent(dstAllDay, 'America/New_York');
    expect(projectedDst.isAllDay).toBe(true);
    expect(
      calendarEventOverlapsDay(projectedDst, { year: 2026, month: 3, day: 8 })
    ).toBe(true);
    expect(
      calendarEventOverlapsDay(projectedDst, { year: 2026, month: 3, day: 9 })
    ).toBe(false);

    // Legacy UTC date-only all-day row stays on Dec 25..26 even in negative timezone America/Los_Angeles.
    const legacyAllDay = makeEvent({
      id: 'legacy-all-day',
      startAt: new Date('2026-12-25T00:00:00.000Z'),
      endAt: new Date('2026-12-27T00:00:00.000Z'),
    });
    const projectedLegacy = projectCalendarEvent(
      legacyAllDay,
      'America/Los_Angeles'
    );
    expect(projectedLegacy.isAllDay).toBe(true);
    expect(projectedLegacy.wallStart).toEqual(makeWallDateTime(2026, 12, 25));
    expect(projectedLegacy.wallEnd).toEqual(makeWallDateTime(2026, 12, 27));
    expect(
      calendarEventOverlapsDay(projectedLegacy, {
        year: 2026,
        month: 12,
        day: 24,
      })
    ).toBe(false);
    expect(
      calendarEventOverlapsDay(projectedLegacy, {
        year: 2026,
        month: 12,
        day: 26,
      })
    ).toBe(true);
    expect(
      calendarEventOverlapsDay(projectedLegacy, {
        year: 2026,
        month: 12,
        day: 27,
      })
    ).toBe(false);
  });

  test('handles over-midnight timed events, exact-midnight end, day sorting, and agenda Now indicator', () => {
    const allDay = projectCalendarEvent(
      makeEvent({
        id: 'all-day',
        title: 'Offsite',
        startAt: new Date('2026-06-01T00:00:00.000Z'),
        endAt: new Date('2026-06-03T00:00:00.000Z'),
      }),
      'UTC'
    );
    const endsAtMidnight = projectCalendarEvent(
      makeEvent({
        id: 'to-midnight',
        title: 'Late Shift',
        startAt: new Date('2026-06-01T22:00:00.000Z'),
        endAt: new Date('2026-06-02T00:00:00.000Z'),
      }),
      'UTC'
    );
    const overMidnight = projectCalendarEvent(
      makeEvent({
        id: 'over-midnight',
        title: 'Deployment',
        startAt: new Date('2026-06-01T23:00:00.000Z'),
        endAt: new Date('2026-06-02T01:30:00.000Z'),
      }),
      'UTC'
    );

    expect(
      calendarEventOverlapsDay(endsAtMidnight, { year: 2026, month: 6, day: 1 })
    ).toBe(true);
    expect(
      calendarEventOverlapsDay(endsAtMidnight, { year: 2026, month: 6, day: 2 })
    ).toBe(false);
    expect(
      calendarEventOverlapsDay(overMidnight, { year: 2026, month: 6, day: 2 })
    ).toBe(true);

    // Day sorting puts all-day before timed, then ascending start time.
    const day1 = getEventsForDay([overMidnight, endsAtMidnight, allDay], {
      year: 2026,
      month: 6,
      day: 1,
    });
    expect(day1.map((p) => p.event.id)).toEqual([
      'all-day',
      'to-midnight',
      'over-midnight',
    ]);

    // Agenda groups multi-day all-day across Jun 1 and Jun 2 (not Jun 3) and places Now after past timed events.
    const earlyDone = projectCalendarEvent(
      makeEvent({
        id: 'early',
        startAt: new Date('2026-06-01T08:00:00.000Z'),
        endAt: new Date('2026-06-01T09:00:00.000Z'),
      }),
      'UTC'
    );
    const agenda = buildAgendaDayGroups(
      [allDay, earlyDone, overMidnight],
      { year: 2026, month: 6, day: 1 },
      makeWallDateTime(2026, 6, 1, 10, 0, 0)
    );
    expect(agenda.map((g) => g.day)).toEqual([
      { year: 2026, month: 6, day: 1 },
      { year: 2026, month: 6, day: 2 },
    ]);
    // On Jun 1: [all-day (isPast: false), early (isPast: true), <NOW index=2>, over-midnight (isPast: false)]
    expect(agenda[0]?.nowIndicatorIndex).toBe(2);
    expect(agenda[0]?.nowIndicatorBeforeDay).toBe(false);
    expect(
      agenda[0]?.entries.map((e) => [e.projected.event.id, e.isPast])
    ).toEqual([
      ['all-day', false],
      ['early', true],
      ['over-midnight', false],
    ]);

    // When today has no events, the standalone Now indicator precedes the first future day.
    const futureOnly = [
      projectCalendarEvent(
        makeEvent({
          id: 'past-ev',
          startAt: new Date('2026-05-31T08:00:00.000Z'),
          endAt: new Date('2026-05-31T09:00:00.000Z'),
        }),
        'UTC'
      ),
      projectCalendarEvent(
        makeEvent({
          id: 'tomorrow-ev',
          startAt: new Date('2026-06-02T09:00:00.000Z'),
          endAt: new Date('2026-06-02T10:00:00.000Z'),
        }),
        'UTC'
      ),
      projectCalendarEvent(
        makeEvent({
          id: 'later-ev',
          startAt: new Date('2026-06-03T09:00:00.000Z'),
          endAt: new Date('2026-06-03T10:00:00.000Z'),
        }),
        'UTC'
      ),
    ];
    const emptyTodayAgenda = buildAgendaDayGroups(
      futureOnly,
      { year: 2026, month: 5, day: 31 },
      makeWallDateTime(2026, 6, 1, 10, 0, 0)
    );
    expect(emptyTodayAgenda.map((g) => g.nowIndicatorBeforeDay)).toEqual([
      false,
      true,
      false,
    ]);
    expect(emptyTodayAgenda.every((g) => g.nowIndicatorIndex === null)).toBe(
      true
    );
  });

  test('computes toolbar start, draft end, and working location kinds', () => {
    expect(
      getCalendarToolbarStart(
        { year: 2026, month: 6, day: 15 },
        makeWallDateTime(2026, 6, 15, 9, 14, 0)
      )
    ).toEqual(makeWallDateTime(2026, 6, 15, 9, 30, 0));
    expect(
      getCalendarToolbarStart(
        { year: 2026, month: 6, day: 15 },
        makeWallDateTime(2026, 6, 15, 23, 50, 0)
      )
    ).toEqual(makeWallDateTime(2026, 6, 15, 23, 30, 0));

    expect(
      getCalendarDraftEnd(
        makeWallDateTime(2026, 6, 15, 23, 30),
        makeWallDateTime(2026, 6, 15, 23, 0),
        false
      )
    ).toEqual(makeWallDateTime(2026, 6, 16, 0, 30));
    expect(
      getCalendarDraftEnd(
        makeWallDateTime(2026, 6, 15),
        makeWallDateTime(2026, 6, 10),
        true
      )
    ).toEqual(makeWallDateTime(2026, 6, 15));

    const homeEv = makeEvent({
      title: 'Home',
      startAt: new Date('2026-06-15T00:00:00.000Z'),
      endAt: new Date('2026-06-16T00:00:00.000Z'),
    });
    expect(getWorkingLocationKind(homeEv)).toBe('home');
    expect(
      getWorkingLocationKind(
        makeEvent({
          schedulingMetadata: {
            google_event_type: 'workingLocation',
            google_working_location_type: 'customLocation',
            google_working_location_label: ' School ',
          },
        })
      )
    ).toBe('school');
  });
});
