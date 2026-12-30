import {
  buildCreateCalendarEventBody,
  buildCreateCalendarSeriesBody,
  buildMutateCalendarSeriesBody,
  buildRecurrenceRuleBody,
  buildRecurrenceRuleFromPattern,
  buildUpdateCalendarEventBody,
  createInitialRecurrencePattern,
  deduplicateCalendarEvents,
  followRecurrenceStart,
  formatRecurrenceLocalString,
  isRecurrencePatternValidFor,
  makeWallDateTime,
  parseCalendarEvent,
  parseCalendarRecurrenceRule,
  parseCalendarSeriesOccurrence,
  parseNativeCalendarSeries,
  parseRecurrenceLocalWall,
  projectCalendarEvent,
  recurrencePatternFromRule,
  searchCalendarEvents,
  type CalendarEvent,
} from '../index';

describe('calendar recurrence pattern and rule rules', () => {
  test('builds initial weekly pattern, follows start changes, and serializes canonical weekday order', () => {
    // 2026-12-25 is Friday.
    const fri = makeWallDateTime(2026, 12, 25, 9, 0, 0);
    const initial = createInitialRecurrencePattern(fri);
    expect(initial.frequency).toBe('weekly');
    expect(initial.weekdays).toEqual(['FR']);
    expect(initial.weekIndex).toBe(4);
    expect(isRecurrencePatternValidFor(initial, fri)).toBe(true);

    // Moving start to 2026-12-29 (Tuesday, 5th week -> -1) updates derived selectors.
    const tue = makeWallDateTime(2026, 12, 29, 9, 0, 0);
    const followed = followRecurrenceStart(initial, fri, tue);
    expect(followed.weekdays).toEqual(['TU']);
    expect(followed.monthDay).toBe(29);
    expect(followed.weekIndex).toBe(-1);

    // Reordered weekdays normalize to canonical MO..SU order in rule wire format.
    const rule = buildRecurrenceRuleFromPattern(
      { ...initial, weekdays: ['SU', 'MO', 'FR'], endType: 'count', count: 5 },
      'Asia/Ho_Chi_Minh'
    );
    expect(rule.weekdays).toEqual(['MO', 'FR', 'SU']);
    expect(buildRecurrenceRuleBody(rule)).toEqual({
      version: 1,
      frequency: 'weekly',
      interval: 1,
      timeZone: 'Asia/Ho_Chi_Minh',
      weekdays: ['MO', 'FR', 'SU'],
      end: { type: 'count', count: 5 },
    });

    const roundTripped = recurrencePatternFromRule(rule, fri);
    expect(roundTripped.weekdays).toEqual(['MO', 'FR', 'SU']);
    expect(roundTripped.count).toBe(5);
  });

  test('enforces interval/count/until bounds, start matching, leap-day overflow, and ordinal weekdays', () => {
    const fri = makeWallDateTime(2026, 12, 25, 9, 0, 0);
    const base = createInitialRecurrencePattern(fri);

    // Interval out of bounds (0 and 1001).
    expect(isRecurrencePatternValidFor({ ...base, interval: 0 }, fri)).toBe(
      false
    );
    expect(isRecurrencePatternValidFor({ ...base, interval: 1001 }, fri)).toBe(
      false
    );

    // Weekly must include start weekday.
    expect(
      isRecurrencePatternValidFor({ ...base, weekdays: ['MO'] }, fri)
    ).toBe(false);

    // Count bounds 1..10000.
    expect(
      isRecurrencePatternValidFor({ ...base, endType: 'count', count: 0 }, fri)
    ).toBe(false);
    expect(
      isRecurrencePatternValidFor(
        { ...base, endType: 'count', count: 10_001 },
        fri
      )
    ).toBe(false);

    // Until must be >= start day.
    expect(
      isRecurrencePatternValidFor(
        {
          ...base,
          endType: 'until',
          until: makeWallDateTime(2026, 12, 24),
        },
        fri
      )
    ).toBe(false);
    expect(
      isRecurrencePatternValidFor(
        {
          ...base,
          endType: 'until',
          until: makeWallDateTime(2026, 12, 25),
        },
        fri
      )
    ).toBe(true);

    // Monthly day 31 on leap day Feb 29, 2024: valid with 'last-day', invalid with 'skip'.
    const leapDay = makeWallDateTime(2024, 2, 29, 8, 0, 0);
    expect(
      isRecurrencePatternValidFor(
        {
          ...base,
          frequency: 'monthly',
          byWeekday: false,
          monthDay: 31,
          monthDayOverflow: 'last-day',
        },
        leapDay
      )
    ).toBe(true);
    expect(
      isRecurrencePatternValidFor(
        {
          ...base,
          frequency: 'monthly',
          byWeekday: false,
          monthDay: 31,
          monthDayOverflow: 'skip',
        },
        leapDay
      )
    ).toBe(false);

    // Multi-weekday ordinal rule picks earliest matching weekday in that week.
    // June 2026 starts on Monday (June 1 = MO, June 3 = WE). 2nd week: MO=8, WE=10 -> earliest is 8.
    const jun8 = makeWallDateTime(2026, 6, 8, 9, 0, 0);
    const jun10 = makeWallDateTime(2026, 6, 10, 9, 0, 0);
    const ordinalPattern = {
      ...base,
      frequency: 'monthly' as const,
      byWeekday: true,
      weekIndex: 2,
      weekdays: ['WE', 'MO'] as const,
    };
    expect(isRecurrencePatternValidFor(ordinalPattern, jun8)).toBe(true);
    expect(isRecurrencePatternValidFor(ordinalPattern, jun10)).toBe(false);

    expect(
      formatRecurrenceLocalString(
        parseRecurrenceLocalWall('2026-06-08T09:15:00')
      )
    ).toBe('2026-06-08T09:15:00');
  });
});

describe('calendar search, deduplication, and wire parse/build', () => {
  test('searches loaded events by title, place, and description with Vietnamese accents and allDay filter', () => {
    const events = [
      projectCalendarEvent(
        parseCalendarEvent({
          id: 'e-2',
          title: 'Họp tổng kết',
          location: '  Phòng A1  ',
          start_at: '2026-06-10T10:00:00.000Z',
          end_at: '2026-06-10T11:00:00.000Z',
        }),
        'UTC'
      ),
      projectCalendarEvent(
        parseCalendarEvent({
          id: 'e-1',
          title: 'Nghỉ lễ',
          description: 'Kỳ nghỉ tổng công ty',
          start_at: '2026-06-09T00:00:00.000Z',
          end_at: '2026-06-10T00:00:00.000Z',
        }),
        'UTC'
      ),
      projectCalendarEvent(
        parseCalendarEvent({
          id: 'e-nostart',
          title: 'Tổng quan',
        }),
        'UTC'
      ),
    ];

    expect(
      searchCalendarEvents(events, '  TỔNG ').map((p) => p.event.id)
    ).toEqual(['e-1', 'e-2']);
    expect(searchCalendarEvents(events, 'tong').map((p) => p.event.id)).toEqual(
      ['e-1', 'e-2']
    );
    expect(
      searchCalendarEvents(events, 'tổng', 'allDay').map((p) => p.event.id)
    ).toEqual(['e-1']);
    expect(
      searchCalendarEvents(events, 'phong a1', 'timed').map((p) => p.event.id)
    ).toEqual(['e-2']);
  });

  test('deduplicates by id and normalized semantic fingerprint while preserving order', () => {
    const a: CalendarEvent = parseCalendarEvent({
      id: 'id-1',
      title: '  Weekly   Sync ',
      location: 'Room 1',
      start_at: '2026-06-01T09:00:00.000Z',
      end_at: '2026-06-01T10:00:00.000Z',
      color: 'BLUE',
    });
    const dupByFingerprint: CalendarEvent = parseCalendarEvent({
      id: 'id-2',
      title: 'weekly sync',
      location: ' room 1 ',
      start_at: '2026-06-01T09:00:00.000Z',
      end_at: '2026-06-01T10:00:00.000Z',
      color: 'blue',
    });
    const differentTime: CalendarEvent = parseCalendarEvent({
      id: 'id-3',
      title: 'Weekly Sync',
      location: 'Room 1',
      start_at: '2026-06-08T09:00:00.000Z',
      end_at: '2026-06-08T10:00:00.000Z',
      color: 'BLUE',
    });

    expect(
      deduplicateCalendarEvents([a, a, dupByFingerprint, differentTime]).map(
        (e) => e.id
      )
    ).toEqual(['id-1', 'id-3']);
  });

  test('parses and builds calendar events, native series, and occurrences accurately', () => {
    const parsedEvent = parseCalendarEvent({
      id: 'ev-9',
      title: 'Standup',
      location: '   ',
      start_at: '2026-06-01 09:00:00.123456+00',
      end_at: '2026-06-01 09:30:00+00',
      created_at: '2026-05-31 23:00:00+0700',
      _calendarColor: '#22c55e',
      unknownExtra: 123,
    });
    expect(parsedEvent.location).toBeNull();
    expect(parsedEvent.sourceColor).toBe('#22c55e');
    expect(parsedEvent.startAt?.toISOString()).toBe('2026-06-01T09:00:00.123Z');
    expect(parsedEvent.endAt?.toISOString()).toBe('2026-06-01T09:30:00.000Z');
    expect(parsedEvent.createdAt?.toISOString()).toBe(
      '2026-05-31T16:00:00.000Z'
    );

    const stringIntRule = parseCalendarRecurrenceRule({
      frequency: 'weekly',
      interval: '2',
      timeZone: 'UTC',
      end: { type: 'count', count: '10' },
    });
    expect(stringIntRule.interval).toBe(2);
    expect(stringIntRule.count).toBe(10);

    const series = parseNativeCalendarSeries({
      id: 'ser-1',
      revision: 3,
      rule: {
        frequency: 'weekly',
        interval: 2,
        timeZone: 'UTC',
        weekdays: ['MO', 'INVALID'],
        end: { type: 'until', date: '2026-12-31' },
      },
      anchor: {
        startLocal: '2026-06-01T09:00:00',
        endLocal: '2026-06-01T10:00:00',
        allDay: false,
      },
      payload: { title: 'Biweekly' },
      providerSource: { provider: 'google' },
    });
    expect(series.isProviderSeries).toBe(true);
    expect(series.rule.weekdays).toEqual(['MO']);
    expect(series.rule.until).toBe('2026-12-31');

    const occ = parseCalendarSeriesOccurrence({
      id: 'occ-1',
      title: 'Biweekly',
      start_at: '2026-06-01T09:00:00Z',
      end_at: '2026-06-01T10:00:00Z',
      is_all_day: false,
      seriesId: 'ser-1',
      seriesRevision: 3,
      originalStartLocal: '2026-06-01T09:00:00',
      recurrence: { frequency: 'daily', timeZone: 'UTC' },
      isException: true,
    });
    expect(occ.isException).toBe(true);
    expect(occ.event.isAllDayOverride).toBe(false);

    const createEvBody = buildCreateCalendarEventBody({
      title: 'Launch',
      startAt: new Date('2026-07-01T09:00:00.000Z'),
      endAt: new Date('2026-07-01T10:00:00.000Z'),
      requestId: 'req-1',
    });
    expect(createEvBody).toEqual({
      title: 'Launch',
      description: null,
      start_at: '2026-07-01T09:00:00.000Z',
      end_at: '2026-07-01T10:00:00.000Z',
      color: null,
      requestId: 'req-1',
    });

    expect(buildUpdateCalendarEventBody({ title: 'Updated' })).toEqual({
      title: 'Updated',
    });

    const rule = parseCalendarRecurrenceRule({
      frequency: 'daily',
      interval: 1,
      timeZone: 'UTC',
    });
    expect(
      buildCreateCalendarSeriesBody({
        requestId: 'req-2',
        rule,
        anchor: series.anchor,
        event: { title: 'Daily' },
      })
    ).toEqual({
      requestId: 'req-2',
      rule: {
        version: 1,
        frequency: 'daily',
        interval: 1,
        timeZone: 'UTC',
        end: { type: 'never' },
      },
      anchor: series.anchor,
      event: { title: 'Daily' },
    });

    // Mutating scope 'this' omits rule; delete omits event, rule, and anchor.
    expect(
      buildMutateCalendarSeriesBody({
        delete: false,
        requestId: 'req-3',
        expectedRevision: 3,
        scope: 'this',
        originalStartLocal: '2026-06-01T09:00:00',
        event: { title: 'One-off' },
        rule,
        anchor: series.anchor,
      })
    ).toEqual({
      requestId: 'req-3',
      expectedRevision: 3,
      scope: 'this',
      originalStartLocal: '2026-06-01T09:00:00',
      event: { title: 'One-off' },
      anchor: series.anchor,
    });
    expect(
      buildMutateCalendarSeriesBody({
        delete: true,
        requestId: 'req-4',
        expectedRevision: 3,
        scope: 'future',
        originalStartLocal: '2026-06-01T09:00:00',
        event: { title: 'Ignored' },
        rule,
        anchor: series.anchor,
      })
    ).toEqual({
      requestId: 'req-4',
      expectedRevision: 3,
      scope: 'future',
      originalStartLocal: '2026-06-01T09:00:00',
    });
  });
});
