import type { TypedSupabaseClient } from '@tuturuuu/supabase/types';
import type {
  HabitTracker,
  HabitTrackerEntry,
} from '@tuturuuu/types/primitives/HabitTracker';
import { describe, expect, it, vi } from 'vitest';
import { updateHabitTrackerEntry } from './edits';
import { sanitizeEntryValues } from './service';
import { keepWorkoutFacts } from './workouts';

const day = '2026-12-31';
const row = {
  id: 'tracker-1',
  ws_id: 'ws-1',
  name: 'Workouts',
  tracking_mode: 'event_log',
  target_period: 'weekly',
  target_operator: 'gte',
  target_value: 3,
  primary_metric_key: 'session_count',
  aggregation_strategy: 'count_entries',
  input_schema: [{ key: 'session_count', label: 'Session', type: 'number' }],
  use_case: 'workout_session',
  composer_mode: 'workout_session',
  start_date: '2026-12-01',
};
const tracker = row as unknown as HabitTracker;
const squats = [{ exercise_name: 'Squat', sets: 3, reps: 5, weight: 60 }];
const save = (values: Record<string, unknown>, of = tracker) =>
  sanitizeEntryValues(of, { entry_date: day, values } as never);

describe('workouts', () => {
  it('saves a run with only its minutes', () => {
    const saved = save({ workout_kind: 'running', duration_minutes: 30 });
    expect(saved.primaryValue).toBe(1);
    expect(saved.values).toEqual({
      workout_kind: 'running',
      duration_minutes: 30,
      session_count: 1,
      total_sets: 0,
      total_reps: 0,
      total_volume: 0,
    });
  });

  it('saves exercises as before, with or without the new facts', () => {
    expect(save({ exercise_blocks: squats }).values).toMatchObject({
      exercise_blocks: [{ exercise_name: 'Squat' }],
      total_sets: 3,
      total_reps: 15,
      total_volume: 900,
    });
    expect(
      save({ exercise_blocks: squats, workout_kind: 'strength' }).values
    ).toMatchObject({ workout_kind: 'strength', total_sets: 3 });
  });

  it.each([
    {},
    { workout_kind: 'running' },
    { exercise_blocks: [], duration_minutes: null },
    { duration_minutes: 0 },
    { duration_minutes: 1441 },
    { duration_minutes: 12.5 },
    { duration_minutes: '30' },
    { duration_minutes: 30, workout_kind: 'chess' },
  ])('refuses %j', (values) => {
    expect(() => save(values)).toThrow(
      expect.objectContaining({ name: 'HabitTrackerError', status: 400 })
    );
  });

  it('leaves a field of the habit itself with the same key alone', () => {
    const own = {
      ...tracker,
      input_schema: [
        ...tracker.input_schema,
        { key: 'duration_minutes', label: 'Minutes', type: 'number' },
      ],
    } as HabitTracker;
    const values = { exercise_blocks: squats, duration_minutes: 0 };
    expect(save(values, own).values.duration_minutes).toBe(0);
  });

  it('lets an edit clear a field of the habit itself with the same key', () => {
    const own = {
      ...tracker,
      input_schema: [{ key: 'duration_minutes', label: 'Min', type: 'number' }],
    } as HabitTracker;
    const before = { duration_minutes: 40, workout_kind: 'yoga' };
    expect(keepWorkoutFacts(own, before, { session_count: 1 })).toEqual({
      session_count: 1,
      workout_kind: 'yoga',
    });
  });

  it('drops a stored value that makes no sense, but refuses a new one', () => {
    const before = {
      exercise_blocks: [{ ...squats[0], unit: null, notes: null }],
      duration_minutes: 2000,
      workout_kind: 'chess',
    } as HabitTrackerEntry['values'];
    for (const edited of [undefined, { exercise_blocks: squats }]) {
      const { values } = save(keepWorkoutFacts(tracker, before, edited));
      expect(values.total_sets).toBe(3);
      expect(values).not.toHaveProperty('duration_minutes');
      expect(values).not.toHaveProperty('workout_kind');
    }
    expect(() =>
      save(keepWorkoutFacts(tracker, before, { duration_minutes: 2000 }))
    ).toThrow('Unknown kind of workout or duration');
  });

  it('adds the facts to no other kind of habit', () => {
    const other = { ...tracker, use_case: 'generic' } as HabitTracker;
    const values = { session_count: 1, duration_minutes: 30 };
    expect(save(values, other).values).toEqual({ session_count: 1 });
    expect(keepWorkoutFacts(other, values, { session_count: 2 })).toEqual({
      session_count: 2,
    });
  });

  it.each([
    [{ exercise_blocks: squats }, { workout_kind: 'yoga', minutes: 45 }],
    [{ exercise_blocks: squats, workout_kind: null }, { minutes: 45 }],
    [{ duration_minutes: 50 }, { workout_kind: 'yoga', minutes: 50 }],
    [undefined, { workout_kind: 'yoga', minutes: 45 }],
  ])('an edit to %j keeps what it leaves out', async (values, wanted) => {
    const entry = {
      id: 'entry-1',
      tracker_id: 'tracker-1',
      entry_kind: 'event_log',
      entry_date: day,
      occurred_at: '2026-12-31T00:00:00.000Z',
      values: { workout_kind: 'yoga', duration_minutes: 45, session_count: 1 },
      primary_value: 1,
      tags: [],
    };
    const update = vi.fn();
    const from = (table: string) => {
      const data = table === 'workspace_habit_trackers' ? row : entry;
      const chain: Record<string, unknown> = {
        maybeSingle: async () => ({ data, error: null }),
        single: async () => ({ data, error: null }),
      };
      for (const step of ['select', 'eq', 'is']) chain[step] = () => chain;
      chain.update = update.mockReturnValue(chain);
      return chain;
    };
    await updateHabitTrackerEntry(
      { from } as unknown as TypedSupabaseClient,
      ...(['ws-1', 'tracker-1', 'entry-1', 'user-1'] as const),
      { note: 'Felt good', ...(values && { values }) } as never
    );
    const saved = update.mock.calls[0]?.[0].values;
    expect(saved.workout_kind).toBe(
      'workout_kind' in wanted ? wanted.workout_kind : undefined
    );
    expect(saved.duration_minutes).toBe(wanted.minutes);
  });
});
