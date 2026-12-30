import type { HabitEntry, HabitTracker } from '../../logic/habits';
import { resolveFirstDayOfWeek } from '../../logic/shared/firstDayOfWeek';
import {
  computeHabitPeriodSummary,
  filterSharedMemberSummaries,
  getCurrentHabitPeriodRange,
  getHabitPeriodRangeForDate,
  parseHabitNonNegativeDecimal,
  parseHabitPositiveInt,
} from './habitPeriodMetrics';

function makeTracker(
  overrides: Partial<HabitTracker> & { id: string }
): HabitTracker {
  return {
    wsId: 'ws-1',
    name: 'Hydration',
    description: null,
    color: 'CYAN',
    icon: 'Droplets',
    trackingMode: 'event_log',
    targetPeriod: 'daily',
    targetOperator: 'gte',
    targetValue: 8,
    primaryMetricKey: 'glasses',
    aggregationStrategy: 'sum',
    inputSchema: [
      {
        key: 'glasses',
        label: 'Glasses',
        type: 'number',
        unit: 'glass',
        required: true,
        options: [],
      },
    ],
    quickAddValues: [1, 2],
    freezeAllowance: 1,
    recoveryWindowPeriods: 1,
    useCase: 'counter',
    templateCategory: 'health',
    composerMode: 'quick_increment',
    composerConfig: {
      unit: 'glass',
      supportedUnits: [],
      suggestedIncrements: [1, 2],
      progressVariant: 'ring',
      suggestedExercises: [],
      defaultSets: null,
      defaultReps: null,
      defaultWeightUnit: null,
    },
    startDate: '2026-01-30',
    createdBy: 'user-1',
    isActive: true,
    archivedAt: null,
    createdAt: '2026-01-30T00:00:00.000Z',
    updatedAt: '2026-01-30T00:00:00.000Z',
    ...overrides,
  };
}

function makeEntry(
  overrides: Partial<HabitEntry> & { id: string; entryDate: string }
): HabitEntry {
  return {
    wsId: 'ws-1',
    trackerId: 'h-1',
    userId: 'user-1',
    entryKind: 'event_log',
    occurredAt: null,
    values: { glasses: 8 },
    primaryValue: null,
    note: null,
    tags: [],
    createdBy: 'user-1',
    createdAt: `${overrides.entryDate}T08:00:00.000Z`,
    updatedAt: `${overrides.entryDate}T08:00:00.000Z`,
    member: null,
    ...overrides,
  };
}

describe('habitPeriodMetrics', () => {
  it('handles month ends and year rollovers accurately for daily and weekly periods', () => {
    // Jan 30 -> Jan 31 -> Feb 1 -> Feb 2
    const tracker = makeTracker({ id: 'h-month', startDate: '2026-01-30' });
    const entries = [
      makeEntry({ id: 'e1', entryDate: '2026-01-30' }),
      makeEntry({ id: 'e2', entryDate: '2026-01-31' }),
      makeEntry({ id: 'e3', entryDate: '2026-02-01' }),
      makeEntry({ id: 'e4', entryDate: '2026-02-02' }),
    ];

    const summary = computeHabitPeriodSummary({
      tracker,
      entries,
      now: new Date('2026-02-02T12:00:00.000Z'),
      timeZone: 'UTC',
    });

    expect(summary.periods.map((p) => p.periodStart)).toEqual([
      '2026-01-30',
      '2026-01-31',
      '2026-02-01',
      '2026-02-02',
    ]);
    expect(summary.streak.currentStreak).toBe(4);
    expect(summary.streak.bestStreak).toBe(4);

    // Apr 30 -> May 1 (30-day month)
    const aprTracker = makeTracker({ id: 'h-apr', startDate: '2026-04-30' });
    const aprSummary = computeHabitPeriodSummary({
      tracker: aprTracker,
      entries: [
        makeEntry({ id: 'a1', entryDate: '2026-04-30' }),
        makeEntry({ id: 'a2', entryDate: '2026-05-01' }),
      ],
      now: new Date('2026-05-01T10:00:00.000Z'),
      timeZone: 'UTC',
    });
    expect(aprSummary.periods.map((p) => p.periodStart)).toEqual([
      '2026-04-30',
      '2026-05-01',
    ]);
    expect(aprSummary.streak.currentStreak).toBe(2);

    // Year rollover across timezone (UTC+7 already in 2027-01-01 while UTC-10 is 2026-12-31)
    const instant = new Date('2026-12-31T20:00:00.000Z');
    const hcm = getCurrentHabitPeriodRange(
      'weekly',
      instant,
      'Asia/Ho_Chi_Minh',
      1
    );
    expect(hcm.today).toEqual({ year: 2027, month: 1, day: 1 });
    expect(hcm.period.periodStart).toBe('2026-12-28');
    expect(hcm.period.periodEnd).toBe('2027-01-03');

    const hnl = getCurrentHabitPeriodRange(
      'daily',
      instant,
      'Pacific/Honolulu',
      1
    );
    expect(hnl.period.periodStart).toBe('2026-12-31');
  });

  it('handles leap year Feb 29 (2024) vs non-leap year (2025) without skipping days', () => {
    const leapTracker = makeTracker({ id: 'h-leap', startDate: '2024-02-28' });
    const leapSummary = computeHabitPeriodSummary({
      tracker: leapTracker,
      entries: [
        makeEntry({ id: 'l1', entryDate: '2024-02-28' }),
        makeEntry({ id: 'l2', entryDate: '2024-02-29' }),
        makeEntry({ id: 'l3', entryDate: '2024-03-01' }),
      ],
      now: new Date('2024-03-01T10:00:00.000Z'),
      timeZone: 'UTC',
    });
    expect(leapSummary.periods.map((p) => p.periodStart)).toEqual([
      '2024-02-28',
      '2024-02-29',
      '2024-03-01',
    ]);
    expect(leapSummary.streak.currentStreak).toBe(3);

    const leapWeek = getHabitPeriodRangeForDate(
      'weekly',
      { year: 2024, month: 2, day: 29 },
      1
    );
    expect(leapWeek.periodStart).toBe('2024-02-26');
    expect(leapWeek.periodEnd).toBe('2024-03-03');

    const nonLeapTracker = makeTracker({
      id: 'h-2025',
      startDate: '2025-02-28',
    });
    const nonLeapSummary = computeHabitPeriodSummary({
      tracker: nonLeapTracker,
      entries: [
        makeEntry({ id: 'n1', entryDate: '2025-02-28' }),
        makeEntry({ id: 'n2', entryDate: '2025-03-01' }),
      ],
      now: new Date('2025-03-01T10:00:00.000Z'),
      timeZone: 'UTC',
    });
    expect(nonLeapSummary.periods.map((p) => p.periodStart)).toEqual([
      '2025-02-28',
      '2025-03-01',
    ]);
    expect(nonLeapSummary.streak.currentStreak).toBe(2);
  });

  it('respects Monday, Sunday, and Saturday week starts via shared firstDayOfWeek', () => {
    // 2026-12-27 is a Sunday
    const sunday = { year: 2026, month: 12, day: 27 };

    const mondayStart = getHabitPeriodRangeForDate(
      'weekly',
      sunday,
      resolveFirstDayOfWeek('auto', 'auto', 'vi') // Monday = 1
    );
    expect(mondayStart.periodStart).toBe('2026-12-21');
    expect(mondayStart.periodEnd).toBe('2026-12-27');

    const sundayStart = getHabitPeriodRangeForDate(
      'weekly',
      sunday,
      resolveFirstDayOfWeek('auto', 'auto', 'en') // Sunday = 7
    );
    expect(sundayStart.periodStart).toBe('2026-12-27');
    expect(sundayStart.periodEnd).toBe('2027-01-02');

    const saturdayStart = getHabitPeriodRangeForDate(
      'weekly',
      sunday,
      resolveFirstDayOfWeek('saturday', 'auto', 'en') // Saturday = 6
    );
    expect(saturdayStart.periodStart).toBe('2026-12-26');
    expect(saturdayStart.periodEnd).toBe('2027-01-01');

    // Weekly habit periods in computeHabitPeriodSummary always follow server Monday week start
    const weeklyTracker = makeTracker({
      id: 'h-mon-week',
      targetPeriod: 'weekly',
      targetValue: 1,
      startDate: '2026-12-21',
    });
    const mondaySummary = computeHabitPeriodSummary({
      tracker: weeklyTracker,
      entries: [
        makeEntry({
          id: 'w1',
          entryDate: '2026-12-27',
          values: { glasses: 1 },
        }),
        makeEntry({
          id: 'w2',
          entryDate: '2026-12-28',
          values: { glasses: 1 },
        }),
      ],
      now: new Date('2026-12-28T12:00:00.000Z'),
      timeZone: 'UTC',
    });
    expect(mondaySummary.periods.map((p) => p.periodStart)).toEqual([
      '2026-12-21',
      '2026-12-28',
    ]);
    expect(mondaySummary.streak.currentStreak).toBe(2);
    expect(mondaySummary.streak.perfectWeekCount).toBe(1);
    expect(mondaySummary.streak.consistencyRate).toBe(100);
  });

  it('keeps daily and weekly streaks exact across DST spring-forward and fall-back clock changes', () => {
    // US spring-forward: 2026-03-08 (23-hour day in America/New_York)
    const springTracker = makeTracker({
      id: 'h-dst-spring',
      startDate: '2026-03-07',
    });
    const springSummary = computeHabitPeriodSummary({
      tracker: springTracker,
      entries: [
        makeEntry({ id: 's1', entryDate: '2026-03-07' }),
        makeEntry({ id: 's2', entryDate: '2026-03-08' }),
        makeEntry({ id: 's3', entryDate: '2026-03-09' }),
      ],
      now: new Date('2026-03-09T14:00:00.000Z'),
      timeZone: 'America/New_York',
    });
    expect(springSummary.periods.map((p) => p.periodStart)).toEqual([
      '2026-03-07',
      '2026-03-08',
      '2026-03-09',
    ]);
    expect(springSummary.streak.currentStreak).toBe(3);

    // US fall-back: 2026-11-01 (25-hour day in America/New_York)
    const fallTracker = makeTracker({
      id: 'h-dst-fall',
      startDate: '2026-10-31',
    });
    const fallSummary = computeHabitPeriodSummary({
      tracker: fallTracker,
      entries: [
        makeEntry({ id: 'f1', entryDate: '2026-10-31' }),
        makeEntry({ id: 'f2', entryDate: '2026-11-01' }),
        makeEntry({ id: 'f3', entryDate: '2026-11-02' }),
      ],
      now: new Date('2026-11-02T14:00:00.000Z'),
      timeZone: 'America/New_York',
    });
    expect(fallSummary.periods.map((p) => p.periodStart)).toEqual([
      '2026-10-31',
      '2026-11-01',
      '2026-11-02',
    ]);
    expect(fallSummary.streak.currentStreak).toBe(3);

    // Europe/Berlin spring-forward (2026-03-29) weekly period boundary
    const berlinPeriod = getCurrentHabitPeriodRange(
      'weekly',
      new Date('2026-03-29T01:30:00.000Z'), // 03:30 CEST right after 02:00->03:00 jump
      'Europe/Berlin',
      1
    );
    expect(berlinPeriod.today).toEqual({ year: 2026, month: 3, day: 29 });
    expect(berlinPeriod.period.periodStart).toBe('2026-03-23');
    expect(berlinPeriod.period.periodEnd).toBe('2026-03-29');
  });

  it('parses comma and dot numbers through the shared parser without guessing', () => {
    expect(parseHabitNonNegativeDecimal('100,50', 'en')).toBe(100.5);
    expect(parseHabitNonNegativeDecimal('100.50', 'vi')).toBe(100.5);
    expect(parseHabitNonNegativeDecimal('1,250.5', 'en')).toBe(1250.5);
    expect(parseHabitNonNegativeDecimal('1.250,5', 'vi')).toBe(1250.5);
    expect(parseHabitNonNegativeDecimal('1.250,50', 'en')).toBe(1250.5);
    expect(parseHabitNonNegativeDecimal('1,250.50', 'vi')).toBe(1250.5);
    expect(parseHabitNonNegativeDecimal('50,000', 'en')).toBe(50000);
    expect(parseHabitNonNegativeDecimal('50.000', 'vi')).toBe(50000);
    // Ambiguous 1-vs-1,000 quantities are refused instead of read as 1.25 or 50.
    expect(parseHabitNonNegativeDecimal('1.250', 'en')).toBeNull();
    expect(parseHabitNonNegativeDecimal('1,000', 'vi')).toBeNull();
    expect(parseHabitNonNegativeDecimal('50.000', 'en')).toBeNull();
    expect(parseHabitNonNegativeDecimal('50,000', 'vi')).toBeNull();
    expect(parseHabitNonNegativeDecimal('0', 'en')).toBe(0);
    expect(parseHabitNonNegativeDecimal('0,0', 'vi')).toBe(0);
    expect(parseHabitNonNegativeDecimal('0.0', 'en')).toBe(0);
    expect(parseHabitNonNegativeDecimal('-5', 'en')).toBeNull();
    expect(parseHabitNonNegativeDecimal('60kg', 'en')).toBeNull();
    expect(parseHabitNonNegativeDecimal('1,2,3', 'en')).toBeNull();
    expect(parseHabitNonNegativeDecimal('', 'en')).toBeNull();

    expect(parseHabitPositiveInt('4')).toBe(4);
    expect(parseHabitPositiveInt('0')).toBeNull();
    expect(parseHabitPositiveInt('-2')).toBeNull();
    expect(parseHabitPositiveInt('3.5')).toBeNull();
    expect(parseHabitPositiveInt('12reps')).toBeNull();
    expect(parseHabitPositiveInt('51', 50)).toBeNull();
  });

  it('excludes non-sharing members and hides all member summaries on personal workspaces', () => {
    const members = [
      {
        userId: 'u-1',
        memberLabel: 'An',
        currentPeriodTotal: 8,
        currentStreak: 5,
        sharesHabits: true,
      },
      {
        userId: 'u-2',
        memberLabel: 'Private Person',
        currentPeriodTotal: 10,
        currentStreak: 9,
        sharesHabits: false,
      },
    ];

    expect(filterSharedMemberSummaries(members, false)).toEqual([members[0]]);
    expect(filterSharedMemberSummaries(members, true)).toEqual([]);
  });

  it('matches server streak, consistency (0..100), freeze, repair, and period-success rules and prefers server values when present', () => {
    const tracker = makeTracker({
      id: 'h-server-rules',
      startDate: '2026-12-20',
      freezeAllowance: 2,
      recoveryWindowPeriods: 2,
    });
    // Dec 20 met, Dec 21 frozen, Dec 22 missed (repairable), Dec 23 current unfinished period
    const summary = computeHabitPeriodSummary({
      tracker,
      entries: [makeEntry({ id: 'e1', entryDate: '2026-12-20' })],
      streakActions: [
        {
          userId: 'user-1',
          actionType: 'freeze',
          periodStart: '2026-12-21',
          note: null,
        },
      ],
      now: new Date('2026-12-23T09:00:00.000Z'),
      timeZone: 'UTC',
    });

    // Frozen period keeps success: false while counting for streaks/consistency
    expect(summary.periods[1]?.usedFreeze).toBe(true);
    expect(summary.periods[1]?.success).toBe(false);
    // 3 closed periods (Dec 20 met, Dec 21 frozen, Dec 22 missed) => 2/3 = 66.7 (0..100 scale, excluding Dec 23)
    expect(summary.streak.consistencyRate).toBe(66.7);
    expect(summary.streak.freezeCount).toBe(2);
    expect(summary.streak.freezesUsed).toBe(1);
    expect(summary.streak.recoveryWindow).toEqual({
      eligible: true,
      periodStart: '2026-12-22',
      periodEnd: '2026-12-22',
      expiresOn: '2026-12-24',
      action: 'repair',
    });

    // Server numbers win whenever supplied
    const serverStreak = {
      ...summary.streak,
      currentStreak: 9,
      consistencyRate: 88.5,
    };
    const withServer = computeHabitPeriodSummary({
      tracker,
      entries: [],
      now: new Date('2026-12-23T09:00:00.000Z'),
      timeZone: 'UTC',
      serverPeriods: summary.periods,
      serverStreak,
    });
    expect(withServer.streak.currentStreak).toBe(9);
    expect(withServer.streak.consistencyRate).toBe(88.5);
  });
});
