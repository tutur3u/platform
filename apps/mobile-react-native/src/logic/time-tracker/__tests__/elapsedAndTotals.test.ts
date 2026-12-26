import {
  computeBreakDurationMs,
  computeRunningSessionSnapshot,
  computeSessionElapsedMs,
  isSessionRunning,
} from '../elapsed';
import {
  clipSessionToBoundsMs,
  computePeriodTotals,
  getTimeTrackerPeriodBounds,
  groupHistorySessionsByDay,
  splitSessionByZonedDay,
} from '../totals';
import type { TimeTrackingBreak, TimeTrackingSession } from '../types';

function makeSession(
  overrides: Partial<TimeTrackingSession> & { id: string }
): TimeTrackingSession {
  return {
    title: 'Focus',
    description: null,
    categoryId: null,
    categoryName: null,
    categoryColor: null,
    startTime: '2026-12-25T09:00:00.000Z',
    endTime: '2026-12-25T10:00:00.000Z',
    wsId: 'ws-1',
    userId: 'u-1',
    taskId: null,
    parentSessionId: null,
    isRunningFlag: null,
    durationSeconds: null,
    wasResumed: false,
    pendingApproval: false,
    createdAt: null,
    ...overrides,
  };
}

function makeBreak(
  overrides: Partial<TimeTrackingBreak> & { id: string }
): TimeTrackingBreak {
  return {
    sessionId: 's1',
    breakTypeId: null,
    breakTypeName: null,
    breakStart: null,
    breakEnd: null,
    breakDurationSeconds: null,
    notes: null,
    createdBy: null,
    ...overrides,
  };
}

describe('time-tracker/elapsed', () => {
  test('subtracts overlapping and active pauses without double-counting', () => {
    const running = makeSession({
      id: 's1',
      startTime: '2026-12-25T09:00:00.000Z',
      endTime: null,
      isRunningFlag: true,
    });
    const now = new Date('2026-12-25T10:30:00.000Z'); // 90m wall time
    const activeBreak = makeBreak({
      id: 'b3',
      breakStart: '2026-12-25T10:15:00.000Z',
      breakEnd: null,
    });
    const breaks = [
      // Overlapping completed breaks: [09:15, 09:30] and [09:20, 09:40] -> merged 25m
      makeBreak({
        id: 'b1',
        breakStart: '2026-12-25T09:15:00.000Z',
        breakEnd: '2026-12-25T09:30:00.000Z',
      }),
      makeBreak({
        id: 'b2',
        breakStart: '2026-12-25T09:20:00.000Z',
        breakEnd: '2026-12-25T09:40:00.000Z',
      }),
      activeBreak,
    ];

    // 90m - 25m - 15m = 50m = 3,000,000 ms
    expect(computeSessionElapsedMs(running, now, breaks)).toBe(50 * 60_000);
    expect(isSessionRunning(running)).toBe(true);

    const snapshot = computeRunningSessionSnapshot(
      running,
      activeBreak,
      now,
      breaks
    );
    expect(snapshot).toEqual({
      isRunning: false,
      isPaused: true,
      elapsedMs: 50 * 60_000,
      activeBreakElapsedMs: 15 * 60_000,
    });
    expect(computeBreakDurationMs(activeBreak, now)).toBe(15 * 60_000);
  });

  test('computes real elapsed duration across spring-forward and fall-back DST', () => {
    // 2026-03-08 01:30 EST (06:30Z) to 03:30 EDT (07:30Z) = 1 real hour
    const springSession = makeSession({
      id: 'dst-spring',
      startTime: '2026-03-08T06:30:00.000Z',
      endTime: '2026-03-08T07:30:00.000Z',
    });
    expect(
      computeSessionElapsedMs(
        springSession,
        new Date('2026-03-08T08:00:00.000Z')
      )
    ).toBe(3_600_000);

    // 2026-11-01 01:30 EDT (05:30Z) to 01:30 EST (06:30Z) = 1 real hour
    const fallSession = makeSession({
      id: 'dst-fall',
      startTime: '2026-11-01T05:30:00.000Z',
      endTime: '2026-11-01T06:30:00.000Z',
    });
    expect(
      computeSessionElapsedMs(fallSession, new Date('2026-11-01T07:00:00.000Z'))
    ).toBe(3_600_000);
  });

  test('returns 0 for null startTime, inverted times, or empty running state', () => {
    const inverted = makeSession({
      id: 'inv',
      startTime: '2026-12-25T10:00:00.000Z',
      endTime: '2026-12-25T09:00:00.000Z',
    });
    expect(
      computeSessionElapsedMs(inverted, new Date('2026-12-25T11:00:00.000Z'))
    ).toBe(0);
    expect(
      computeRunningSessionSnapshot(
        null,
        null,
        new Date('2026-12-25T11:00:00.000Z')
      )
    ).toEqual({
      isRunning: false,
      isPaused: false,
      elapsedMs: 0,
      activeBreakElapsedMs: 0,
    });

    // Stopped session with endTime: null and server-supplied net durationSeconds must not double-subtract breaks.
    const stoppedNet = makeSession({
      id: 'net-only',
      startTime: '2026-12-25T09:00:00.000Z',
      endTime: null,
      isRunningFlag: false,
      durationSeconds: 1800,
    });
    const suppliedBreak = makeBreak({
      id: 'b-net',
      sessionId: 'net-only',
      breakStart: '2026-12-25T09:10:00.000Z',
      breakEnd: '2026-12-25T09:20:00.000Z',
    });
    expect(
      computeSessionElapsedMs(
        stoppedNet,
        new Date('2026-12-25T11:00:00.000Z'),
        [suppliedBreak]
      )
    ).toBe(1_800_000);
  });
});

describe('time-tracker/totals & history grouping', () => {
  test('splits a session crossing midnight, year boundary, and negative timezone accurately', () => {
    // In Asia/Ho_Chi_Minh (UTC+7):
    // 2026-12-31 16:00Z = 2026-12-31 23:00+07
    // 2026-12-31 19:00Z = 2027-01-01 02:00+07
    // Pause: 2026-12-31 16:30Z..17:30Z (30m before midnight, 30m after midnight)
    const crossYear = makeSession({
      id: 'cross-year',
      startTime: '2026-12-31T16:00:00.000Z',
      endTime: '2026-12-31T19:00:00.000Z',
    });
    const pause = makeBreak({
      id: 'mid-pause',
      sessionId: 'cross-year',
      breakStart: '2026-12-31T16:30:00.000Z',
      breakEnd: '2026-12-31T17:30:00.000Z',
    });
    const slices = splitSessionByZonedDay(
      crossYear,
      new Date('2027-01-01T00:00:00.000Z'),
      'Asia/Ho_Chi_Minh',
      [pause]
    );
    expect(slices).toEqual([
      {
        dateKey: '2026-12-31',
        date: { year: 2026, month: 12, day: 31 },
        durationMs: 30 * 60_000, // 23:00..23:30
      },
      {
        dateKey: '2027-01-01',
        date: { year: 2027, month: 1, day: 1 },
        durationMs: 90 * 60_000, // 00:30..02:00
      },
    ]);
  });

  test('computes day, week, and month totals across DST and leap February', () => {
    // Anchor: 2026-03-08 18:00 EDT (22:00Z) in America/New_York (spring-forward Sunday)
    const now = new Date('2026-03-08T22:00:00.000Z');
    const dayBounds = getTimeTrackerPeriodBounds(
      'day',
      now,
      'America/New_York',
      1
    );
    expect((dayBounds.endMs - dayBounds.startMs) / 3_600_000).toBe(23);

    // Session crossing from Saturday Mar 7 23:00 EST (Mar 8 04:00Z) to Sunday Mar 8 04:00 EDT (08:00Z)
    // Total real time = 4h (04:00Z..08:00Z): 1h on Saturday (04:00Z..05:00Z), 3h on Sunday (05:00Z..08:00Z)
    const overnight = makeSession({
      id: 'overnight-dst',
      startTime: '2026-03-08T04:00:00.000Z',
      endTime: '2026-03-08T08:00:00.000Z',
    });
    // Session earlier in month (Mar 1 12:00 EST = 17:00Z..19:00Z, 2h) — outside Mon-Sun week (Mar 2..Mar 8)
    const earlyMonth = makeSession({
      id: 'mar-1',
      startTime: '2026-03-01T17:00:00.000Z',
      endTime: '2026-03-01T19:00:00.000Z',
    });

    const totals = computePeriodTotals(
      [overnight, earlyMonth],
      now,
      'America/New_York',
      { firstDayOfWeek: 1 }
    );
    expect(totals.todayMs).toBe(3 * 3_600_000);
    expect(totals.weekMs).toBe(4 * 3_600_000);
    expect(totals.monthMs).toBe(6 * 3_600_000);

    // Leap Feb 2024 month bounds span 29 days
    const leapMonth = getTimeTrackerPeriodBounds(
      'month',
      new Date('2024-02-29T12:00:00.000Z'),
      'UTC'
    );
    expect(leapMonth.startDate).toEqual({ year: 2024, month: 2, day: 1 });
    expect(leapMonth.endDateExclusive).toEqual({
      year: 2024,
      month: 3,
      day: 1,
    });
    expect(
      clipSessionToBoundsMs(
        makeSession({
          id: 'leap',
          startTime: '2024-02-29T23:00:00.000Z',
          endTime: '2024-03-01T01:00:00.000Z',
        }),
        leapMonth,
        new Date('2024-03-01T02:00:00.000Z')
      )
    ).toBe(3_600_000);
  });

  test('groups history sessions by zoned start day and isolates unknown dates', () => {
    const now = new Date('2026-12-25T15:00:00.000Z');
    const groups = groupHistorySessionsByDay(
      [
        // 2026-12-25T03:00Z = 2026-12-24 22:00 EST in New York
        makeSession({
          id: 's1',
          title: 'Học tiếng Việt',
          startTime: '2026-12-25T03:00:00.000Z',
          endTime: '2026-12-25T04:00:00.000Z',
        }),
        makeSession({
          id: 's2',
          startTime: '2026-12-25T14:00:00.000Z',
          endTime: '2026-12-25T14:30:00.000Z',
        }),
        makeSession({
          id: 's3',
          startTime: null,
          endTime: null,
          durationSeconds: 300,
        }),
      ],
      now,
      'America/New_York'
    );

    expect(groups.map((g) => g.dateKey)).toEqual([
      '2026-12-24',
      '2026-12-25',
      'unknown',
    ]);
    expect(groups[0]?.totalDurationMs).toBe(3_600_000);
    expect(groups[1]?.totalDurationMs).toBe(1_800_000);
    expect(groups[2]?.totalDurationMs).toBe(300_000);
  });
});
