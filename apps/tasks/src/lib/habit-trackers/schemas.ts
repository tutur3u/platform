import {
  HabitTrackerAggregationStrategies,
  HabitTrackerEntryKinds,
  HabitTrackerFieldTypes,
  HabitTrackerStreakActionTypes,
  HabitTrackerTargetOperators,
  HabitTrackerTargetPeriods,
  HabitTrackerTrackingModes,
} from '@tuturuuu/types/primitives/HabitTracker';
import { SUPPORTED_COLORS } from '@tuturuuu/types/primitives/SupportedColors';
import { z } from 'zod';

const habitTrackerUseCases = [
  'generic',
  'body_weight',
  'counter',
  'measurement',
  'workout_session',
  'wellness_check',
] as const;

const habitTrackerTemplateCategories = [
  'strength',
  'health',
  'recovery',
  'discipline',
  'custom',
] as const;

const habitTrackerComposerModes = [
  'quick_check',
  'quick_increment',
  'measurement',
  'workout_session',
  'advanced_custom',
] as const;

const habitTrackerProgressVariants = ['ring', 'bar', 'check'] as const;

/** Client-chosen operation key, as enforced by the database check. */
export const habitTrackerOperationKeySchema = z
  .string()
  .regex(/^[A-Za-z0-9:_-]{8,128}$/);

export const habitTrackerFieldSchema = z.object({
  key: z
    .string()
    .trim()
    .min(1)
    .regex(/^[a-z0-9_]+$/),
  label: z.string().trim().min(1),
  type: z.enum(HabitTrackerFieldTypes),
  unit: z.string().trim().nullish(),
  required: z.boolean().optional(),
  options: z
    .array(
      z.object({
        label: z.string().trim().min(1),
        value: z.string().trim().min(1),
      })
    )
    .optional(),
});

export const habitTrackerComposerConfigSchema = z.object({
  unit: z.string().trim().nullish(),
  supported_units: z.array(z.string().trim().min(1)).max(6).optional(),
  suggested_increments: z.array(z.number()).max(8).optional(),
  progress_variant: z.enum(habitTrackerProgressVariants).optional(),
  suggested_exercises: z.array(z.string().trim().min(1)).max(12).optional(),
  default_sets: z.number().int().min(1).max(20).nullish(),
  default_reps: z.number().int().min(1).max(200).nullish(),
  default_weight_unit: z.string().trim().nullish(),
});

/** Days since 1 January 2020. Short numbers keep a long history small. */
const planDay = z.number().int().min(0).max(36_525);

/** Earlier plans and pauses in numbers only. Never a name or a note. */
export const habitTrackerPlanHistorySchema = z.union([
  z.strictObject({
    v: z.literal(1),
    /** Last day, goal, days off as bits (Sunday is 1), days in a week or 0. */
    was: z
      .array(
        z.tuple([
          planDay,
          z.number().positive(),
          z.number().int().min(0).max(126),
          z.number().int().min(0).max(7),
        ])
      )
      .max(200),
    /** First day without the habit, and the day it came back or 0. */
    pauses: z.array(z.tuple([planDay, planDay])).max(200),
  }),
  z.strictObject({}),
]);

export const habitTrackerInputSchema = z.object({
  name: z.string().trim().min(1),
  description: z.string().trim().max(400).nullish(),
  color: z.enum(SUPPORTED_COLORS),
  icon: z.string().trim().min(1),
  tracking_mode: z.enum(HabitTrackerTrackingModes),
  target_period: z.enum(HabitTrackerTargetPeriods),
  target_operator: z.enum(HabitTrackerTargetOperators),
  target_value: z.number().positive(),
  primary_metric_key: z.string().trim().min(1),
  aggregation_strategy: z.enum(HabitTrackerAggregationStrategies),
  input_schema: z.array(habitTrackerFieldSchema).min(1).max(4),
  quick_add_values: z.array(z.number()).max(6).optional(),
  freeze_allowance: z.number().int().min(0).max(10).optional(),
  recovery_window_periods: z.number().int().min(0).max(6).optional(),
  use_case: z.enum(habitTrackerUseCases).default('generic'),
  template_category: z.enum(habitTrackerTemplateCategories).default('custom'),
  composer_mode: z.enum(habitTrackerComposerModes).default('advanced_custom'),
  composer_config: habitTrackerComposerConfigSchema.default({}),
  start_date: z.string().date().optional(),
  is_active: z.boolean().optional(),
  is_private: z.boolean().optional(),
  rest_days: z.array(z.number().int().min(0).max(6)).max(6).optional(),
  weekly_days: z.number().int().min(1).max(7).nullish(),
  plan_history: habitTrackerPlanHistorySchema.optional(),
  creation_key: habitTrackerOperationKeySchema.optional(),
});

/** The `updated_at` the app last read, exactly as it was sent. */
const expectedUpdatedAt = z.string().datetime({ offset: true });

/** No defaults here: what an edit leaves out stays as it is. */
export const habitTrackerUpdateSchema = habitTrackerInputSchema
  .omit({ creation_key: true })
  .extend({
    use_case: z.enum(habitTrackerUseCases),
    template_category: z.enum(habitTrackerTemplateCategories),
    composer_mode: z.enum(habitTrackerComposerModes),
    composer_config: habitTrackerComposerConfigSchema,
    expected_updated_at: expectedUpdatedAt,
  })
  .partial();

export const habitTrackerExerciseBlockSchema = z.object({
  exercise_name: z.string().trim().min(1).max(120),
  sets: z.number().int().min(1).max(50),
  reps: z.number().int().min(1).max(500),
  weight: z.number().min(0).max(100000).nullish(),
  unit: z.string().trim().max(20).nullish(),
  notes: z.string().trim().max(200).nullish(),
});

const habitTrackerEntryValueSchema: z.ZodTypeAny = z.union([
  z.boolean(),
  z.number(),
  z.string(),
  z.null(),
  z.array(habitTrackerExerciseBlockSchema),
]);

export const habitTrackerEntryInputSchema = z.object({
  entry_kind: z.enum(HabitTrackerEntryKinds).optional(),
  entry_date: z.string().date(),
  occurred_at: z.string().datetime().optional(),
  values: z.record(z.string(), habitTrackerEntryValueSchema),
  primary_value: z.number().nullable().optional(),
  note: z.string().trim().max(500).nullish(),
  tags: z.array(z.string().trim().min(1).max(40)).max(8).optional(),
  idempotency_key: habitTrackerOperationKeySchema.optional(),
});

export const habitTrackerEntryUpdateSchema = habitTrackerEntryInputSchema
  .omit({ idempotency_key: true })
  .extend({
    expected_updated_at: expectedUpdatedAt,
    expected_revision: z.number().int().positive(),
  })
  .partial();

export const habitTrackerEntryIfAbsentSchema =
  habitTrackerEntryInputSchema.required({ idempotency_key: true });

export const habitTrackerEntrySettleSchema = z.strictObject({
  idempotency_key: habitTrackerOperationKeySchema,
});

export const habitTrackerStreakActionInputSchema = z.object({
  action_type: z.enum(HabitTrackerStreakActionTypes),
  period_start: z.string().date(),
  note: z.string().trim().max(300).nullish(),
});

/** Nobody's own day is more than one away from the day in UTC. */
const ownDay = z
  .string()
  .date()
  .refine(
    (day) =>
      Math.abs(Date.parse(`${day}T12:00:00Z`) - Date.now()) <= 1.5 * 864e5
  );

export const habitTrackerListQuerySchema = z.object({
  scope: z.enum(['self', 'team', 'member']).optional(),
  userId: z.string().uuid().optional(),
  archived: z.literal('include').optional(),
  private: z.literal('include').optional(),
  today: ownDay.optional(),
});

/** What an app last read, for a request without a body. */
export const habitTrackerExpectedQuerySchema = z.object({
  expected_updated_at: expectedUpdatedAt.optional(),
});

export const habitTrackerEntryExpectedQuerySchema =
  habitTrackerExpectedQuerySchema.extend({
    expected_revision: z
      .string()
      .regex(/^[1-9]\d*$/)
      .pipe(z.coerce.number().int().positive())
      .optional(),
  });

/** With `limit`, the member's own entries come in pages, oldest day first. */
export const habitTrackerEntryPageSchema = z.object({
  limit: z.coerce.number().int().min(1).max(1000),
  after: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}_[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/)
    .optional(),
  from: z.string().date().optional(),
  to: z.string().date().optional(),
});
