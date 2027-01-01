import type {
  HabitTracker,
  HabitTrackerEntry,
  HabitTrackerMember,
  HabitTrackerStreakAction,
} from '@tuturuuu/types/primitives/HabitTracker';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  buildHabitTrackerLeaderboard,
  buildHabitTrackerMemberSummary,
  computeHabitTrackerStreakSummary,
} from './streaks';

function createTracker(overrides: Partial<HabitTracker> = {}): HabitTracker {
  return {
    id: 'tracker-1',
    ws_id: 'ws-1',
    name: 'Hydration',
    description: null,
    color: 'BLUE',
    icon: 'Droplets',
    tracking_mode: 'event_log',
    target_period: 'daily',
    target_operator: 'gte',
    target_value: 1,
    primary_metric_key: 'value',
    aggregation_strategy: 'sum',
    input_schema: [
      {
        key: 'value',
        label: 'Value',
        type: 'number',
        required: true,
      },
    ],
    quick_add_values: [1, 2],
    freeze_allowance: 2,
    recovery_window_periods: 2,
    start_date: '2026-03-20',
    created_by: 'user-1',
    is_active: true,
    archived_at: null,
    created_at: '2026-03-20T00:00:00.000Z',
    updated_at: '2026-03-20T00:00:00.000Z',
    ...overrides,
  };
}

function createEntry(
  entryDate: string,
  userId = 'user-1',
  value = 1
): HabitTrackerEntry {
  return {
    id: `${userId}-${entryDate}`,
    ws_id: 'ws-1',
    tracker_id: 'tracker-1',
    user_id: userId,
    entry_kind: 'event_log',
    entry_date: entryDate,
    occurred_at: `${entryDate}T09:00:00.000Z`,
    values: { value },
    primary_value: value,
    note: null,
    tags: [],
    created_by: userId,
    created_at: `${entryDate}T09:00:00.000Z`,
    updated_at: `${entryDate}T09:00:00.000Z`,
  };
}

function createAction(
  periodStart: string,
  actionType: HabitTrackerStreakAction['action_type']
): HabitTrackerStreakAction {
  return {
    id: `${actionType}-${periodStart}`,
    ws_id: 'ws-1',
    tracker_id: 'tracker-1',
    user_id: 'user-1',
    action_type: actionType,
    period_start: periodStart,
    period_end: periodStart,
    note: null,
    created_by: 'user-1',
    created_at: `${periodStart}T12:00:00.000Z`,
    updated_at: `${periodStart}T12:00:00.000Z`,
  };
}

describe('habit tracker streaks', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-03-25T12:00:00.000Z'));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('keeps streak continuity when a missed day is repaired', () => {
    const tracker = createTracker({ start_date: '2026-03-20' });
    const entries = [
      createEntry('2026-03-20'),
      createEntry('2026-03-21'),
      createEntry('2026-03-23'),
      createEntry('2026-03-24'),
    ];
    const actions = [createAction('2026-03-22', 'repair')];

    const summary = computeHabitTrackerStreakSummary(tracker, entries, actions);

    expect(summary.streak.best_streak).toBeGreaterThanOrEqual(4);
    expect(summary.streak.freezes_used).toBe(0);
  });

  it('exposes a recovery window and freeze usage', () => {
    const tracker = createTracker({ start_date: '2026-03-21' });
    const entries = [createEntry('2026-03-21'), createEntry('2026-03-24')];
    const actions = [createAction('2026-03-22', 'freeze')];

    const summary = computeHabitTrackerStreakSummary(tracker, entries, actions);

    expect(summary.streak.freezes_used).toBe(1);
    expect(summary.streak.recovery_window.eligible).toBe(true);
    expect(summary.streak.recovery_window.period_start).toBe('2026-03-23');
  });

  it('counts across days off and days without the habit', () => {
    // 20 March 2026 is a Friday and day 2270. Today is Wednesday the 25th.
    const entries = ['20', '23', '24'].map((day) =>
      createEntry(`2026-03-${day}`)
    );
    const streak = (plan: Partial<HabitTracker>) =>
      computeHabitTrackerStreakSummary(createTracker(plan), entries, []).streak;
    expect(streak({}).current_streak).toBe(2);
    expect(streak({ rest_days: [0] }).current_streak).toBe(2);
    expect(streak({ rest_days: [0, 6] })).toMatchObject({
      current_streak: 3,
      best_streak: 3,
      consistency_rate: 100,
      recovery_window: { eligible: false },
    });
    expect(
      streak({ plan_history: { v: 1, was: [], pauses: [[2271, 2273]] } })
        .current_streak
    ).toBe(3);
  });

  it('judges a past day by the goal it had', () => {
    const entries = ['20', '21', '22'].map((day) =>
      createEntry(`2026-03-${day}`)
    );
    const summary = computeHabitTrackerStreakSummary(
      createTracker({
        target_value: 5,
        rest_days: [1, 2],
        plan_history: { v: 1, was: [[2272, 1, 0, 0]], pauses: [] },
      }),
      entries,
      []
    );
    expect(summary.metrics.map((metric) => metric.success)).toEqual([
      true,
      true,
      true,
      false,
      false,
      false,
    ]);
    expect(summary.streak.current_streak).toBe(3);
  });

  it('counts a week by the days it needed at its end', () => {
    // Monday 2 March 2026 is day 2252. Three days are reached in both weeks.
    const entries = ['02', '04', '06', '09', '11', '13'].map((day) =>
      createEntry(`2026-03-${day}`)
    );
    const perfect = (plan: Partial<HabitTracker>) =>
      computeHabitTrackerStreakSummary(
        createTracker({ start_date: '2026-03-02', ...plan }),
        entries,
        []
      ).streak.perfect_week_count;
    expect(perfect({})).toBe(0);
    expect(perfect({ weekly_days: 3 })).toBe(2);
    expect(perfect({ weekly_days: 4 })).toBe(0);
    expect(
      perfect({
        weekly_days: 4,
        plan_history: { v: 1, was: [[2258, 1, 0, 3]], pauses: [] },
      })
    ).toBe(1);
  });

  it('counts a first week that began late only by its weekly target', () => {
    // 20 March 2026 is a Friday.
    const perfect = (plan: Partial<HabitTracker>) =>
      computeHabitTrackerStreakSummary(
        createTracker(plan),
        ['20', '21', '22'].map((day) => createEntry(`2026-03-${day}`)),
        []
      ).streak.perfect_week_count;
    expect(perfect({})).toBe(0);
    expect(perfect({ weekly_days: 2 })).toBe(1);
    expect(perfect({ weekly_days: 4 })).toBe(0);
  });

  it('sorts leaderboard by current streak then best streak then consistency', () => {
    const tracker = createTracker();
    const alice: HabitTrackerMember = {
      user_id: 'user-1',
      display_name: 'Alice',
      avatar_url: null,
      email: 'alice@example.com',
      workspace_user_id: 'wu-1',
    };
    const bob: HabitTrackerMember = {
      user_id: 'user-2',
      display_name: 'Bob',
      avatar_url: null,
      email: 'bob@example.com',
      workspace_user_id: 'wu-2',
    };

    const aliceSummary = buildHabitTrackerMemberSummary(
      tracker,
      alice,
      [
        createEntry('2026-03-20'),
        createEntry('2026-03-21'),
        createEntry('2026-03-22'),
      ],
      []
    );
    const bobSummary = buildHabitTrackerMemberSummary(
      tracker,
      bob,
      [createEntry('2026-03-20', 'user-2')],
      []
    );

    const leaderboard = buildHabitTrackerLeaderboard([
      bobSummary,
      aliceSummary,
    ]);

    expect(leaderboard[0]?.member.display_name).toBe('Alice');
    expect(leaderboard[1]?.member.display_name).toBe('Bob');
  });
});
