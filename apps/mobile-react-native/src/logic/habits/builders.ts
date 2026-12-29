// Matches apps/mobile/lib/data/models/habit_tracker.dart and data/repositories/habit_tracker_repository.dart

import type {
  HabitAggregationStrategy,
  HabitComposerConfig,
  HabitComposerMode,
  HabitEntryKind,
  HabitEntryValue,
  HabitExerciseBlock,
  HabitFieldSchema,
  HabitScope,
  HabitStreakActionType,
  HabitTargetOperator,
  HabitTargetPeriod,
  HabitTemplateCategory,
  HabitTrackingMode,
  HabitUseCase,
} from './types';

function serializeExerciseBlock(
  block: HabitExerciseBlock
): Record<string, unknown> {
  const out: Record<string, unknown> = {
    exercise_name: block.exerciseName.trim(),
    sets: block.sets,
    reps: block.reps,
  };
  if (block.weight !== null) out['weight'] = block.weight;
  if (block.unit !== null && block.unit.trim().length > 0)
    out['unit'] = block.unit.trim();
  if (block.notes !== null && block.notes.trim().length > 0)
    out['notes'] = block.notes.trim();
  return out;
}

function serializeFieldSchema(
  field: HabitFieldSchema
): Record<string, unknown> {
  const out: Record<string, unknown> = {
    key: field.key,
    label: field.label,
    type: field.type,
    required: field.required,
  };
  if (field.unit !== null && field.unit.trim().length > 0) {
    out['unit'] = field.unit;
  }
  if (field.options.length > 0) {
    out['options'] = field.options.map((o) => ({
      label: o.label,
      value: o.value,
    }));
  }
  return out;
}

function serializeComposerConfig(
  config: HabitComposerConfig
): Record<string, unknown> {
  const out: Record<string, unknown> = {
    progress_variant: config.progressVariant,
  };
  if (config.unit !== null && config.unit.trim().length > 0) {
    out['unit'] = config.unit.trim();
  }
  if (config.supportedUnits.length > 0) {
    out['supported_units'] = [...config.supportedUnits];
  }
  if (config.suggestedIncrements.length > 0) {
    out['suggested_increments'] = [...config.suggestedIncrements];
  }
  if (config.suggestedExercises.length > 0) {
    out['suggested_exercises'] = [...config.suggestedExercises];
  }
  if (config.defaultSets !== null) out['default_sets'] = config.defaultSets;
  if (config.defaultReps !== null) out['default_reps'] = config.defaultReps;
  if (
    config.defaultWeightUnit !== null &&
    config.defaultWeightUnit.trim().length > 0
  ) {
    out['default_weight_unit'] = config.defaultWeightUnit.trim();
  }
  return out;
}

export function buildHabitTrackerBody(input: {
  readonly name: string;
  readonly description?: string | null;
  readonly color: string;
  readonly icon: string;
  readonly trackingMode: HabitTrackingMode;
  readonly targetPeriod: HabitTargetPeriod;
  readonly targetOperator: HabitTargetOperator;
  readonly targetValue: number;
  readonly primaryMetricKey: string;
  readonly aggregationStrategy: HabitAggregationStrategy;
  readonly inputSchema: readonly HabitFieldSchema[];
  readonly quickAddValues?: readonly number[];
  readonly freezeAllowance?: number;
  readonly recoveryWindowPeriods?: number;
  readonly useCase?: HabitUseCase;
  readonly templateCategory?: HabitTemplateCategory;
  readonly composerMode?: HabitComposerMode;
  readonly composerConfig?: HabitComposerConfig;
  readonly startDate?: string | null;
  readonly isActive?: boolean;
}): Record<string, unknown> {
  const defaultConfig: HabitComposerConfig = {
    unit: null,
    supportedUnits: [],
    suggestedIncrements: [],
    progressVariant: 'ring',
    suggestedExercises: [],
    defaultSets: null,
    defaultReps: null,
    defaultWeightUnit: null,
  };
  const body: Record<string, unknown> = {
    name: input.name.trim(),
    color: input.color.toUpperCase(),
    icon: input.icon,
    tracking_mode: input.trackingMode,
    target_period: input.targetPeriod,
    target_operator: input.targetOperator,
    target_value: input.targetValue,
    primary_metric_key: input.primaryMetricKey.trim(),
    aggregation_strategy: input.aggregationStrategy,
    input_schema: input.inputSchema.map(serializeFieldSchema),
    freeze_allowance: input.freezeAllowance ?? 0,
    recovery_window_periods: input.recoveryWindowPeriods ?? 0,
    use_case: input.useCase ?? 'generic',
    template_category: input.templateCategory ?? 'custom',
    composer_mode: input.composerMode ?? 'advanced_custom',
    composer_config: serializeComposerConfig(
      input.composerConfig ?? defaultConfig
    ),
    is_active: input.isActive ?? true,
  };
  if (
    input.description !== undefined &&
    input.description !== null &&
    input.description.trim().length > 0
  ) {
    body['description'] = input.description.trim();
  }
  if (input.quickAddValues !== undefined && input.quickAddValues.length > 0) {
    body['quick_add_values'] = [...input.quickAddValues];
  }
  if (
    input.startDate !== undefined &&
    input.startDate !== null &&
    input.startDate.trim().length > 0
  ) {
    body['start_date'] = input.startDate;
  }
  return body;
}

export function buildHabitEntryBody(input: {
  readonly entryDate: string;
  readonly values: Readonly<Record<string, HabitEntryValue>>;
  readonly entryKind?: HabitEntryKind | null;
  readonly occurredAt?: Date | null;
  readonly primaryValue?: number | null;
  readonly note?: string | null;
  readonly tags?: readonly string[];
  readonly userId?: string | null;
}): Record<string, unknown> {
  const serializedValues: Record<string, unknown> = {};
  for (const [key, val] of Object.entries(input.values)) {
    if (Array.isArray(val)) {
      serializedValues[key] = val.map(serializeExerciseBlock);
    } else {
      serializedValues[key] = val;
    }
  }
  const body: Record<string, unknown> = {
    entry_date: input.entryDate,
    values: serializedValues,
  };
  if (input.entryKind !== undefined && input.entryKind !== null) {
    body['entry_kind'] = input.entryKind;
  }
  if (input.occurredAt !== undefined && input.occurredAt !== null) {
    body['occurred_at'] = input.occurredAt.toISOString();
  }
  if (input.primaryValue !== undefined && input.primaryValue !== null) {
    body['primary_value'] = input.primaryValue;
  }
  if (
    input.note !== undefined &&
    input.note !== null &&
    input.note.trim().length > 0
  ) {
    body['note'] = input.note.trim();
  }
  if (input.tags !== undefined && input.tags.length > 0) {
    body['tags'] = [...input.tags];
  }
  if (
    input.userId !== undefined &&
    input.userId !== null &&
    input.userId.trim().length > 0
  ) {
    body['user_id'] = input.userId.trim();
  }
  return body;
}

export function buildStreakActionBody(input: {
  readonly actionType: HabitStreakActionType;
  readonly periodStart: string;
  readonly note?: string | null;
  readonly userId?: string | null;
}): Record<string, unknown> {
  const body: Record<string, unknown> = {
    action_type: input.actionType,
    period_start: input.periodStart,
  };
  if (
    input.note !== undefined &&
    input.note !== null &&
    input.note.trim().length > 0
  ) {
    body['note'] = input.note.trim();
  }
  if (
    input.userId !== undefined &&
    input.userId !== null &&
    input.userId.trim().length > 0
  ) {
    body['user_id'] = input.userId.trim();
  }
  return body;
}

export function buildHabitListQueryParams(input: {
  readonly scope: HabitScope;
  readonly userId?: string | null;
}): Record<string, string> {
  const params: Record<string, string> = { scope: input.scope };
  if (
    input.scope === 'member' &&
    input.userId !== undefined &&
    input.userId !== null &&
    input.userId.length > 0
  ) {
    params['userId'] = input.userId;
  }
  return params;
}
