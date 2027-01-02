import type {
  HabitTracker,
  HabitTrackerEntry,
  HabitTrackerExerciseBlock,
} from '@tuturuuu/types/primitives/HabitTracker';
import { z } from 'zod';

/** What kind of workout it was. Apps show their own word for each. */
export const workoutKinds = [
  'strength',
  'running',
  'walking',
  'cycling',
  'swimming',
  'yoga',
  'sport',
  'other',
] as const;

/** Two optional facts about a workout, beside its exercises. */
const workoutFactsSchema = z.object({
  workout_kind: z.enum(workoutKinds).nullish(),
  duration_minutes: z.number().int().min(1).max(1440).nullish(),
});

const workoutFactKeys = ['workout_kind', 'duration_minutes'] as const;

/** A field of the habit's own with the same key keeps its own rules. */
export function factKeysOf(tracker: Pick<HabitTracker, 'input_schema'>) {
  const own = new Set(tracker.input_schema.map(({ key }) => key));
  return workoutFactKeys.filter((key) => !own.has(key));
}

export function normalizeExerciseBlocks(
  input: unknown
): HabitTrackerExerciseBlock[] {
  if (!Array.isArray(input)) {
    return [];
  }

  return input
    .filter(
      (block): block is Record<string, unknown> =>
        typeof block === 'object' && block !== null && !Array.isArray(block)
    )
    .map((block) => ({
      exercise_name:
        typeof block.exercise_name === 'string'
          ? block.exercise_name.trim()
          : '',
      sets: Number(block.sets ?? 0),
      reps: Number(block.reps ?? 0),
      weight:
        typeof block.weight === 'number' && Number.isFinite(block.weight)
          ? block.weight
          : null,
      unit: typeof block.unit === 'string' ? block.unit : null,
      notes: typeof block.notes === 'string' ? block.notes : null,
    }))
    .filter(
      (block) =>
        block.exercise_name.length > 0 &&
        Number.isFinite(block.sets) &&
        block.sets > 0 &&
        Number.isFinite(block.reps) &&
        block.reps > 0
    );
}

/**
 * What to store for a workout: its totals, its exercises and the facts that
 * were given.
 */
export function workoutValues(
  tracker: Pick<HabitTracker, 'input_schema'>,
  given: Record<string, unknown>,
  blocks: HabitTrackerExerciseBlock[]
): { values: HabitTrackerEntry['values'] } | { problem: string } {
  const parsed = workoutFactsSchema.safeParse(
    Object.fromEntries(factKeysOf(tracker).map((key) => [key, given[key]]))
  );
  if (!parsed.success) {
    return { problem: 'Unknown kind of workout or duration' };
  }
  if (blocks.length === 0 && !given.duration_minutes) {
    return {
      problem:
        'Workout session entries require at least one exercise block or a duration',
    };
  }

  const sum = (of: (block: HabitTrackerExerciseBlock) => number) =>
    blocks.reduce((total, block) => total + of(block), 0);
  const facts = Object.entries(parsed.data).filter(([, fact]) => fact != null);
  return {
    values: {
      ...(blocks.length > 0 && { exercise_blocks: blocks }),
      ...Object.fromEntries(facts),
      session_count: 1,
      total_sets: sum(({ sets }) => sets),
      total_reps: sum(({ sets, reps }) => sets * reps),
      total_volume: sum(
        ({ sets, reps, weight }) => sets * reps * (weight ?? 0)
      ),
    },
  };
}

/**
 * Apps from before these facts leave them out when they save a workout again,
 * so what an edit doesn't mention stays. Null takes a fact away. A stored value
 * that makes no sense, from a field the habit once had, goes without a word.
 */
export function keepWorkoutFacts(
  tracker: Pick<HabitTracker, 'input_schema' | 'use_case'>,
  before: HabitTrackerEntry['values'],
  edited: HabitTrackerEntry['values'] | undefined
): HabitTrackerEntry['values'] {
  if (tracker.use_case !== 'workout_session') return edited ?? before;
  const values = { ...(edited ?? before) };
  for (const key of factKeysOf(tracker)) {
    if (edited?.[key] !== undefined) continue;
    const kept = workoutFactsSchema.shape[key].safeParse(before[key]);
    if (kept.success && kept.data != null) values[key] = kept.data;
    else delete values[key];
  }
  return values;
}
