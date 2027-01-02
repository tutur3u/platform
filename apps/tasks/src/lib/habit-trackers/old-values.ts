import type {
  HabitTracker,
  HabitTrackerEntry,
  HabitTrackerFieldSchema,
} from '@tuturuuu/types/primitives/HabitTracker';
import { factKeysOf } from './workouts';

type Values = HabitTrackerEntry['values'];

function fits(field: HabitTrackerFieldSchema, value: unknown): boolean {
  switch (field.type) {
    case 'boolean':
      return typeof value === 'boolean';
    case 'number':
    case 'duration':
      return typeof value === 'number';
    case 'select':
      return field.options?.some((option) => option.value === value) ?? false;
    default:
      return typeof value === 'string';
  }
}

/**
 * Stored values that the habit's fields no longer describe: the field or the
 * chosen option was removed, or the field has another type now. An edit keeps
 * them. Apps leave them out because they cannot show them, so only another
 * value or null replaces one, and only while its field exists.
 */
export function oldValues(
  tracker: Pick<HabitTracker, 'input_schema' | 'use_case'>,
  before: Values,
  edited: Values = before
): Values {
  const fields = new Map(
    tracker.input_schema.map((field) => [field.key, field] as const)
  );
  // A workout has rules of its own for these in `workouts.ts`.
  const elsewhere = new Set<string>(
    tracker.use_case === 'workout_session'
      ? ['exercise_blocks', ...factKeysOf(tracker)]
      : []
  );
  return Object.fromEntries(
    Object.entries(before).filter(([key, value]) => {
      if (elsewhere.has(key) || value === null) return false;
      // Other habits take exercises without a field for them.
      if (key === 'exercise_blocks') return edited[key] === undefined;
      const field = fields.get(key);
      if (!field) return true;
      if (fits(field, value)) return false;
      return edited[key] === undefined || edited[key] === value;
    })
  );
}
