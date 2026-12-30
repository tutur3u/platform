import {
  aggregateHabitPeriodEntries,
  buildHabitSummaryMetrics,
  canQuickLogHabit,
  getCurrentHabitPeriod,
  isEntryInCurrentPeriod,
  isHabitDueToday,
  isHabitTargetMet,
  normalizeQuickAddValues,
  slugifyHabitFieldKey,
} from '../evaluation';
import {
  applyOptimisticHabitEntry,
  computeHabitStreakAndPeriods,
} from '../streaks';
import type { HabitCardSummary, HabitEntry, HabitTracker } from '../types';

function makeTracker(
  overrides: Partial<HabitTracker> & { id: string }
): HabitTracker {
  return {
    wsId: 'ws1',
    name: 'Uống nước',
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
    startDate: '2026-12-20',
    createdBy: 'u1',
    isActive: true,
    archivedAt: null,
    createdAt: '2026-12-20T00:00:00.000Z',
    updatedAt: '2026-12-20T00:00:00.000Z',
    ...overrides,
  };
}

function makeEntry(
  overrides: Partial<HabitEntry> & { id: string; entryDate: string }
): HabitEntry {
  return {
    wsId: 'ws1',
    trackerId: 'h1',
    userId: 'u1',
    entryKind: 'event_log',
    occurredAt: null,
    values: { glasses: 4 },
    primaryValue: null,
    note: null,
    tags: [],
    createdBy: 'u1',
    createdAt: '2026-12-20T08:00:00.000Z',
    updatedAt: '2026-12-20T08:00:00.000Z',
    member: null,
    ...overrides,
  };
}

describe('habits/evaluation', () => {
  test('resolves daily & weekly periods in positive and negative timezones, leap day, and year change', () => {
    // 2026-12-31T20:00Z = 2027-01-01 03:00 in Asia/Ho_Chi_Minh (Friday), week Mon 2026-12-28..Sun 2027-01-03
    const hcmNewYear = getCurrentHabitPeriod(
      'weekly',
      new Date('2026-12-31T20:00:00.000Z'),
      'Asia/Ho_Chi_Minh'
    );
    expect(hcmNewYear.today).toEqual({ year: 2027, month: 1, day: 1 });
    expect(hcmNewYear.period.periodStart).toBe('2026-12-28');
    expect(hcmNewYear.period.periodEnd).toBe('2027-01-03');

    // Same instant in Pacific/Honolulu (UTC-10) = 2026-12-31 10:00 (Thursday)
    const hnl = getCurrentHabitPeriod(
      'daily',
      new Date('2026-12-31T20:00:00.000Z'),
      'Pacific/Honolulu'
    );
    expect(hnl.period.periodStart).toBe('2026-12-31');

    // Leap day 2024-02-29 in daily period
    const leapTracker = makeTracker({ id: 'h-leap', startDate: '2024-02-28' });
    expect(
      isEntryInCurrentPeriod(
        leapTracker,
        '2024-02-29',
        new Date('2024-02-29T23:00:00.000Z'),
        'UTC'
      )
    ).toBe(true);
  });

  test('checks due today against active, archived, future start date, and gte/eq targets', () => {
    const now = new Date('2026-12-25T10:00:00.000Z');
    const water = makeTracker({
      id: 'h1',
      targetValue: 8,
      targetOperator: 'gte',
    });
    expect(isHabitDueToday(water, 7, now, 'UTC')).toBe(true);
    expect(isHabitDueToday(water, 8, now, 'UTC')).toBe(false);
    expect(
      isHabitDueToday(makeTracker({ id: 'h2', isActive: false }), 0, now, 'UTC')
    ).toBe(false);
    expect(
      isHabitDueToday(
        makeTracker({ id: 'h3', archivedAt: '2026-12-24T00:00:00.000Z' }),
        0,
        now,
        'UTC'
      )
    ).toBe(false);
    expect(
      isHabitDueToday(
        makeTracker({ id: 'h4', startDate: '2026-12-26' }),
        0,
        now,
        'UTC'
      )
    ).toBe(false);

    // Exact target operator (`eq`): 2 is met, 3 is not met
    expect(isHabitTargetMet(2, 2, 'eq')).toBe(true);
    expect(isHabitTargetMet(3, 2, 'eq')).toBe(false);
  });

  test('distinguishes event_log vs daily_summary aggregation and enforces 4-part quick-log guard', () => {
    const dailySummaryTracker = makeTracker({
      id: 'steps',
      trackingMode: 'daily_summary',
      primaryMetricKey: 'steps',
      aggregationStrategy: 'sum',
    });
    const entries = [
      makeEntry({
        id: 'e1',
        entryDate: '2026-12-25',
        entryKind: 'daily_summary',
        values: { steps: 3000 },
        updatedAt: '2026-12-25T09:00:00.000Z',
      }),
      makeEntry({
        id: 'e2',
        entryDate: '2026-12-25',
        entryKind: 'daily_summary',
        values: { steps: 6500 },
        updatedAt: '2026-12-25T18:00:00.000Z',
      }),
    ];
    // daily_summary keeps only the latest entry for 2026-12-25 (6500, not 9500)
    const agg = aggregateHabitPeriodEntries(
      dailySummaryTracker,
      entries,
      { year: 2026, month: 12, day: 25 },
      { year: 2026, month: 12, day: 25 }
    );
    expect(agg).toEqual({ total: 6500, entryCount: 1 });

    // Quick-log 4-part guard
    const quickBool = makeTracker({
      id: 'med',
      composerMode: 'quick_check',
      primaryMetricKey: 'done',
      inputSchema: [
        {
          key: 'done',
          label: 'Done',
          type: 'boolean',
          unit: null,
          required: true,
          options: [],
        },
      ],
    });
    const withExtraRequired = makeTracker({
      id: 'med2',
      composerMode: 'quick_check',
      primaryMetricKey: 'done',
      inputSchema: [
        {
          key: 'done',
          label: 'Done',
          type: 'boolean',
          unit: null,
          required: true,
          options: [],
        },
        {
          key: 'note',
          label: 'Note',
          type: 'text',
          unit: null,
          required: true,
          options: [],
        },
      ],
    });
    expect(canQuickLogHabit(quickBool, 'self')).toBe(true);
    expect(canQuickLogHabit(quickBool, 'team')).toBe(false);
    expect(canQuickLogHabit(withExtraRequired, 'self')).toBe(false);
    expect(slugifyHabitFieldKey('  Số lần tập  ')).toBe('s_l_n_t_p');
    expect(slugifyHabitFieldKey('Đường')).toBe('d_ng');
    expect(slugifyHabitFieldKey(' ', 'field_2')).toBe('field_2');
    expect(normalizeQuickAddValues([10, -5, 0, 2.5, 10, 2.5])).toEqual([
      2.5, 10,
    ]);
  });
});

describe('habits/streaks & optimistic updates', () => {
  test('computes daily streak with freeze, incomplete today grace, and recovery window', () => {
    const tracker = makeTracker({
      id: 'h1',
      startDate: '2026-12-21',
      targetValue: 8,
      freezeAllowance: 2,
      recoveryWindowPeriods: 1,
    });
    const entries = [
      makeEntry({ id: 'e1', entryDate: '2026-12-21', values: { glasses: 8 } }),
      // 2026-12-22 frozen
      makeEntry({ id: 'e3', entryDate: '2026-12-23', values: { glasses: 10 } }),
      makeEntry({ id: 'e4', entryDate: '2026-12-24', values: { glasses: 8 } }),
      // 2026-12-25 incomplete (today)
    ];

    const result = computeHabitStreakAndPeriods({
      tracker,
      entries,
      streakActions: [
        {
          actionType: 'freeze',
          periodStart: '2026-12-22',
          note: null,
          userId: 'u1',
        },
      ],
      now: new Date('2026-12-25T10:00:00.000Z'),
      timeZone: 'UTC',
    });

    // Dec 21, 22 (freeze), 23, 24 all succeeded -> currentStreak = 4 even though Dec 25 is still open
    expect(result.streak.currentStreak).toBe(4);
    expect(result.streak.bestStreak).toBe(4);
    expect(result.streak.lastSuccessDate).toBe('2026-12-24');
    expect(result.streak.freezesUsed).toBe(1);
    expect(result.streak.freezeCount).toBe(1);
    expect(result.streak.recoveryWindow.eligible).toBe(false);

    // If Dec 24 was missed instead, recovery window becomes eligible for Dec 24 with action 'freeze'
    const missedYesterday = computeHabitStreakAndPeriods({
      tracker,
      entries: entries.filter((e) => e.entryDate !== '2026-12-24'),
      streakActions: [
        {
          actionType: 'freeze',
          periodStart: '2026-12-22',
          note: null,
          userId: 'u1',
        },
      ],
      now: new Date('2026-12-25T10:00:00.000Z'),
      timeZone: 'UTC',
    });
    expect(missedYesterday.streak.currentStreak).toBe(0);
    expect(missedYesterday.streak.bestStreak).toBe(3);
    expect(missedYesterday.streak.recoveryWindow).toEqual({
      eligible: true,
      periodStart: '2026-12-24',
      periodEnd: '2026-12-24',
      expiresOn: '2026-12-25',
      action: 'freeze',
    });
  });

  test('applies optimistic entry updates for current vs past period and computes summary metrics', () => {
    const tracker = makeTracker({ id: 'h1', targetValue: 8 });
    const card: HabitCardSummary = {
      tracker,
      currentMember: null,
      team: {
        activeMembers: 1,
        totalEntries: 0,
        totalValue: 0,
        averageConsistencyRate: 0,
        topStreak: 2,
      },
      leaderboard: [],
    };
    const member = {
      userId: 'u1',
      workspaceUserId: null,
      displayName: 'Minh',
      email: null,
      avatarUrl: null,
    };
    const now = new Date('2026-12-25T10:00:00.000Z');
    const updated = applyOptimisticHabitEntry(
      card,
      makeEntry({
        id: 'e-today',
        entryDate: '2026-12-25',
        values: { glasses: 8 },
      }),
      member,
      now,
      'UTC'
    );
    expect(updated.currentMember?.currentPeriodTotal).toBe(8);
    expect(updated.team?.totalValue).toBe(8);

    const summary = buildHabitSummaryMetrics([updated], 'self');
    expect(summary).toEqual({
      currentVolume: 8,
      metTarget: 1,
      topStreak: 0,
      totalTrackers: 1,
    });

    // Team scope with eq targetValue=1 counts as met when multiple members complete (totalValue=2).
    const teamEqCard: HabitCardSummary = {
      tracker: makeTracker({
        id: 'h-eq',
        targetOperator: 'eq',
        targetValue: 1,
      }),
      currentMember: null,
      team: {
        activeMembers: 2,
        totalEntries: 2,
        totalValue: 2,
        averageConsistencyRate: 1,
        topStreak: 3,
      },
      leaderboard: [],
    };
    expect(buildHabitSummaryMetrics([teamEqCard], 'team')).toEqual({
      currentVolume: 2,
      metTarget: 1,
      topStreak: 3,
      totalTrackers: 1,
    });
  });
});
