import { formatMessage, type Messages } from '../../l10n';
import type {
  HabitEntryValue,
  HabitFieldSchema,
  HabitTemplateCategory,
  HabitTracker,
} from '../../logic/habits';
import type { IconName, SorbetHueName } from '../../ui';
import { getTodayIsoDate } from './habitNumbers';
import type { HabitTemplateDefinition } from './partsTypes';
import type { HabitFormInitialValues } from './types';

export const DEFAULT_NEW_HABIT_TEMPLATE_ID = 'body_weight';

function textField(key: string, label: string): HabitFieldSchema {
  return {
    key,
    label,
    type: 'text',
    unit: null,
    required: false,
    options: [],
  };
}

function booleanField(key: string, label: string): HabitFieldSchema {
  return {
    key,
    label,
    type: 'boolean',
    unit: null,
    required: true,
    options: [],
  };
}

function quickIncrementTemplate(input: {
  readonly id: string;
  readonly name: string;
  readonly description: string;
  readonly color: string;
  readonly icon: string;
  readonly targetValue: number;
  readonly key: string;
  readonly quickAddValues: readonly number[];
  readonly unit?: string | null;
  readonly targetPeriod?: 'daily' | 'weekly';
  readonly trackingMode?: 'event_log' | 'daily_summary';
}): HabitTemplateDefinition {
  const trackingMode = input.trackingMode ?? 'event_log';
  const unit = input.unit ?? null;
  return {
    id: input.id,
    name: input.name,
    description: input.description,
    color: input.color,
    icon: input.icon,
    trackingMode,
    targetPeriod: input.targetPeriod ?? 'daily',
    targetOperator: 'gte',
    targetValue: input.targetValue,
    primaryMetricKey: input.key,
    aggregationStrategy: trackingMode === 'daily_summary' ? 'max' : 'sum',
    quickAddValues: input.quickAddValues,
    inputSchema: [
      {
        key: input.key,
        label: input.name,
        type: 'number',
        unit,
        required: true,
        options: [],
      },
    ],
    freezeAllowance: 1,
    recoveryWindowPeriods: 1,
    useCase: 'counter',
    templateCategory: 'health',
    composerMode: 'quick_increment',
    composerConfig: {
      unit,
      supportedUnits: [],
      suggestedIncrements: input.quickAddValues,
      progressVariant: 'ring',
      suggestedExercises: [],
      defaultSets: null,
      defaultReps: null,
      defaultWeightUnit: null,
    },
  };
}

function wellnessCheckTemplate(input: {
  readonly id: string;
  readonly name: string;
  readonly description: string;
  readonly color: string;
  readonly icon: string;
  readonly targetPeriod?: 'daily' | 'weekly';
  readonly targetValue?: number;
  readonly aggregationStrategy?: 'boolean_any' | 'count_entries';
}): HabitTemplateDefinition {
  return {
    id: input.id,
    name: input.name,
    description: input.description,
    color: input.color,
    icon: input.icon,
    trackingMode: 'event_log',
    targetPeriod: input.targetPeriod ?? 'daily',
    targetOperator: 'gte',
    targetValue: input.targetValue ?? 1,
    primaryMetricKey: 'done',
    aggregationStrategy: input.aggregationStrategy ?? 'boolean_any',
    quickAddValues: [],
    inputSchema: [booleanField('done', 'Done')],
    freezeAllowance: 2,
    recoveryWindowPeriods: 1,
    useCase: 'wellness_check',
    templateCategory: 'recovery',
    composerMode: 'quick_check',
    composerConfig: {
      unit: null,
      supportedUnits: [],
      suggestedIncrements: [],
      progressVariant: 'check',
      suggestedExercises: [],
      defaultSets: null,
      defaultReps: null,
      defaultWeightUnit: null,
    },
  };
}

function measurementTemplate(input: {
  readonly id: string;
  readonly name: string;
  readonly description: string;
  readonly color: string;
  readonly icon: string;
  readonly targetValue: number;
  readonly key: string;
  readonly unit: string;
  readonly supportedUnits?: readonly string[];
  readonly category?: HabitTemplateCategory;
}): HabitTemplateDefinition {
  return {
    id: input.id,
    name: input.name,
    description: input.description,
    color: input.color,
    icon: input.icon,
    trackingMode: 'daily_summary',
    targetPeriod: 'daily',
    targetOperator: 'gte',
    targetValue: input.targetValue,
    primaryMetricKey: input.key,
    aggregationStrategy: 'max',
    quickAddValues: [],
    inputSchema: [
      {
        key: input.key,
        label: input.name,
        type: 'number',
        unit: input.unit,
        required: true,
        options: [],
      },
      textField('note', 'Note'),
    ],
    freezeAllowance: 1,
    recoveryWindowPeriods: 1,
    useCase: input.id === 'body_weight' ? 'body_weight' : 'measurement',
    templateCategory: input.category ?? 'health',
    composerMode: 'measurement',
    composerConfig: {
      unit: input.unit,
      supportedUnits: input.supportedUnits ?? [],
      suggestedIncrements: [],
      progressVariant: 'ring',
      suggestedExercises: [],
      defaultSets: null,
      defaultReps: null,
      defaultWeightUnit: null,
    },
  };
}

function workoutTemplate(input: {
  readonly id: string;
  readonly name: string;
  readonly description: string;
  readonly color: string;
  readonly targetValue: number;
  readonly suggestedExercises: readonly string[];
  readonly defaultSets?: number;
  readonly defaultReps?: number;
}): HabitTemplateDefinition {
  return {
    id: input.id,
    name: input.name,
    description: input.description,
    color: input.color,
    icon: 'Dumbbell',
    trackingMode: 'event_log',
    targetPeriod: 'weekly',
    targetOperator: 'gte',
    targetValue: input.targetValue,
    primaryMetricKey: 'session_count',
    aggregationStrategy: 'count_entries',
    quickAddValues: [],
    inputSchema: [
      {
        key: 'session_count',
        label: 'Session',
        type: 'number',
        unit: null,
        required: false,
        options: [],
      },
      {
        key: 'total_sets',
        label: 'Total sets',
        type: 'number',
        unit: null,
        required: false,
        options: [],
      },
      {
        key: 'total_reps',
        label: 'Total reps',
        type: 'number',
        unit: null,
        required: false,
        options: [],
      },
      {
        key: 'total_volume',
        label: 'Total volume',
        type: 'number',
        unit: 'kg',
        required: false,
        options: [],
      },
    ],
    freezeAllowance: 1,
    recoveryWindowPeriods: 1,
    useCase: 'workout_session',
    templateCategory: 'strength',
    composerMode: 'workout_session',
    composerConfig: {
      unit: null,
      supportedUnits: ['kg', 'lb'],
      suggestedIncrements: [],
      progressVariant: 'ring',
      suggestedExercises: input.suggestedExercises,
      defaultSets: input.defaultSets ?? 4,
      defaultReps: input.defaultReps ?? 8,
      defaultWeightUnit: 'kg',
    },
  };
}

/** Matches `habitTrackerTemplates` in `apps/mobile/lib/features/habits/habit_tracker_presentation.dart`. */
export const HABIT_TRACKER_TEMPLATES: readonly HabitTemplateDefinition[] = [
  {
    id: 'body_weight',
    name: 'Body Weight',
    description:
      'Log body weight with per-tracker units and a clean daily check-in.',
    color: 'INDIGO',
    icon: 'SlidersHorizontal',
    trackingMode: 'daily_summary',
    targetPeriod: 'daily',
    targetOperator: 'gte',
    targetValue: 70,
    primaryMetricKey: 'weight',
    aggregationStrategy: 'max',
    quickAddValues: [],
    inputSchema: [
      {
        key: 'weight',
        label: 'Weight',
        type: 'number',
        unit: 'kg',
        required: true,
        options: [],
      },
      textField('note', 'Note'),
    ],
    freezeAllowance: 1,
    recoveryWindowPeriods: 1,
    useCase: 'body_weight',
    templateCategory: 'health',
    composerMode: 'measurement',
    composerConfig: {
      unit: 'kg',
      supportedUnits: ['kg', 'lb'],
      suggestedIncrements: [],
      progressVariant: 'ring',
      suggestedExercises: [],
      defaultSets: null,
      defaultReps: null,
      defaultWeightUnit: null,
    },
  },
  workoutTemplate({
    id: 'workout_session',
    name: 'Workout Session',
    description:
      'Capture a full workout with multiple exercise blocks, sets, reps, and weight.',
    color: 'RED',
    targetValue: 3,
    suggestedExercises: ['Bench Press', 'Squat', 'Deadlift', 'Row'],
  }),
  workoutTemplate({
    id: 'strength_lift',
    name: 'Strength Lift',
    description:
      'Track a focused strength session with structured blocks for your main lifts.',
    color: 'ORANGE',
    targetValue: 4,
    suggestedExercises: [
      'Back Squat',
      'Bench Press',
      'Deadlift',
      'Overhead Press',
    ],
    defaultSets: 5,
    defaultReps: 5,
  }),
  quickIncrementTemplate({
    id: 'push_ups',
    name: 'Push-Ups',
    description: 'Add reps fast and keep a visible daily target in reach.',
    color: 'GREEN',
    icon: 'Flame',
    targetValue: 100,
    key: 'count',
    quickAddValues: [10, 25, 50],
  }),
  quickIncrementTemplate({
    id: 'pull_ups',
    name: 'Pull-Ups',
    description: 'Log small rep bursts quickly without leaving the Today list.',
    color: 'CYAN',
    icon: 'ShieldPlus',
    targetValue: 20,
    key: 'count',
    quickAddValues: [3, 5, 10],
  }),
  quickIncrementTemplate({
    id: 'steps',
    name: 'Steps',
    description: 'Track movement volume as a clean rolling daily total.',
    color: 'GREEN',
    icon: 'Footprints',
    targetValue: 6000,
    key: 'steps',
    quickAddValues: [1000, 2000, 3000],
    trackingMode: 'daily_summary',
  }),
  quickIncrementTemplate({
    id: 'water',
    name: 'Water',
    description:
      'Track hydration with quick chips that feel instant on the Today surface.',
    color: 'CYAN',
    icon: 'Droplets',
    targetValue: 8,
    key: 'glasses',
    unit: 'glass',
    quickAddValues: [1, 2, 3],
  }),
  measurementTemplate({
    id: 'sleep',
    name: 'Sleep',
    description:
      'Record hours slept with a large numeric composer and gentle daily review.',
    color: 'PURPLE',
    icon: 'Snowflake',
    targetValue: 8,
    key: 'hours',
    unit: 'hours',
    category: 'recovery',
  }),
  wellnessCheckTemplate({
    id: 'stretching',
    name: 'Stretching',
    description: 'Mark daily mobility work complete in one tap.',
    color: 'YELLOW',
    icon: 'Footprints',
  }),
  wellnessCheckTemplate({
    id: 'meditation',
    name: 'Meditation',
    description: 'Keep a calm daily ritual visible with a one-tap check-in.',
    color: 'INDIGO',
    icon: 'ShieldPlus',
  }),
  wellnessCheckTemplate({
    id: 'sauna',
    name: 'Sauna',
    description: 'Track recovery sessions against a weekly target.',
    color: 'ORANGE',
    icon: 'Flame',
    targetPeriod: 'weekly',
    targetValue: 3,
    aggregationStrategy: 'count_entries',
  }),
  wellnessCheckTemplate({
    id: 'medication',
    name: 'Medication',
    description: 'Confirm medication adherence in a fast daily flow.',
    color: 'BLUE',
    icon: 'ShieldPlus',
  }),
  wellnessCheckTemplate({
    id: 'no_social_media',
    name: 'No Social Media',
    description: 'Use a simple daily check when you held the line.',
    color: 'GRAY',
    icon: 'Repeat',
  }),
  {
    id: 'custom',
    name: 'Custom',
    description: 'Build a tracker for any repeated metric or ritual.',
    color: 'BLUE',
    icon: 'SlidersHorizontal',
    trackingMode: 'event_log',
    targetPeriod: 'daily',
    targetOperator: 'gte',
    targetValue: 1,
    primaryMetricKey: 'value',
    aggregationStrategy: 'sum',
    quickAddValues: [1],
    inputSchema: [
      {
        key: 'value',
        label: 'Value',
        type: 'number',
        unit: null,
        required: true,
        options: [],
      },
      textField('note', 'Note'),
    ],
    freezeAllowance: 2,
    recoveryWindowPeriods: 1,
    useCase: 'generic',
    templateCategory: 'custom',
    composerMode: 'advanced_custom',
    composerConfig: {
      unit: null,
      supportedUnits: [],
      suggestedIncrements: [],
      progressVariant: 'bar',
      suggestedExercises: [],
      defaultSets: null,
      defaultReps: null,
      defaultWeightUnit: null,
    },
  },
];

export function getHabitTemplateById(
  id: string
): HabitTemplateDefinition | null {
  return HABIT_TRACKER_TEMPLATES.find((template) => template.id === id) ?? null;
}

export function getHabitTemplatesByCategory(
  category: HabitTemplateCategory
): readonly HabitTemplateDefinition[] {
  return HABIT_TRACKER_TEMPLATES.filter(
    (template) => template.templateCategory === category
  );
}

/** Converts a Flutter template into `HabitFormInitialValues` for `HabitFormScreen`. */
export function templateToFormInitialValues(
  template: HabitTemplateDefinition,
  startDate: string = getTodayIsoDate()
): HabitFormInitialValues {
  return {
    name: template.name,
    description: template.description,
    color: template.color,
    icon: template.icon,
    composerMode: template.composerMode,
    trackingMode: template.trackingMode,
    aggregation: template.aggregationStrategy,
    targetPeriod: template.targetPeriod,
    targetOperator: template.targetOperator,
    targetValue: String(template.targetValue),
    primaryMetricKey: template.primaryMetricKey,
    inputSchema: template.inputSchema,
    composerConfig: template.composerConfig,
    useCase: template.useCase,
    templateCategory: template.templateCategory,
    startDate,
    quickAddValues: template.quickAddValues.map(String).join(', '),
    freezeAllowance: String(template.freezeAllowance),
    recoveryWindow: String(template.recoveryWindowPeriods),
    isActive: true,
  };
}

/** Maps a habit tracker color name to one of the valid Sorbet UI hues. */
export function habitColorToSorbetHue(
  color: string | null | undefined
): SorbetHueName {
  switch ((color ?? '').trim().toUpperCase()) {
    case 'CYAN':
      return 'teal';
    case 'GRAY':
      return 'gray';
    case 'GREEN':
      return 'green';
    case 'INDIGO':
      return 'purple';
    case 'ORANGE':
      return 'orange';
    case 'PINK':
      return 'pink';
    case 'PURPLE':
      return 'purple';
    case 'RED':
      return 'red';
    case 'YELLOW':
      return 'yellow';
    default:
      return 'blue';
  }
}

export function habitIconToIonicon(icon: string | null | undefined): IconName {
  switch ((icon ?? '').trim()) {
    case 'BookOpen':
      return 'book-outline';
    case 'Code2':
      return 'code-slash-outline';
    case 'Droplets':
      return 'water-outline';
    case 'Dumbbell':
      return 'barbell-outline';
    case 'Flame':
      return 'flame-outline';
    case 'Footprints':
      return 'footsteps-outline';
    case 'ShieldPlus':
      return 'shield-checkmark-outline';
    case 'SlidersHorizontal':
      return 'options-outline';
    case 'Snowflake':
      return 'snow-outline';
    default:
      return 'repeat-outline';
  }
}

/** Matches `formatCompactNumber` in `habit_tracker_presentation.dart`. */
export function formatHabitCompactNumber(value: number): string {
  if (!Number.isFinite(value)) return '0';
  const absolute = Math.abs(value);
  if (absolute >= 1_000_000) {
    return `${(value / 1_000_000).toFixed(1).replace(/\.0$/, '')}M`;
  }
  if (absolute >= 1_000) {
    return `${(value / 1_000).toFixed(1).replace(/\.0$/, '')}K`;
  }
  if (Number.isInteger(value)) {
    return String(value);
  }
  return value.toFixed(1).replace(/\.0$/, '');
}

/** Matches `formatFieldValue` in `habit_tracker_presentation.dart` with localized labels. */
export function formatHabitFieldValue(
  field: HabitFieldSchema | null,
  value: HabitEntryValue | undefined,
  m: Messages
): string {
  if (value === null || value === undefined) {
    return '-';
  }
  if (field?.type === 'boolean') {
    return value === true ? m.habitsValueYes : m.habitsValueNo;
  }
  if (typeof value === 'number') {
    const formatted = formatHabitCompactNumber(value);
    const unit = field?.unit?.trim();
    return unit ? `${formatted} ${unit}` : formatted;
  }
  if (Array.isArray(value)) {
    return formatMessage(m.habitsExercisesCountLabel, { count: value.length });
  }
  if (field?.type === 'select' && typeof value === 'string') {
    const option = field.options.find((opt) => opt.value === value);
    return option ? option.label : value;
  }
  return String(value);
}

export function resolvePrimaryFieldUnit(
  inputSchema: readonly HabitFieldSchema[],
  primaryMetricKey: string,
  fallbackUnit?: string | null
): string | null {
  const field = inputSchema.find((item) => item.key === primaryMetricKey);
  const unit = field?.unit?.trim() || fallbackUnit?.trim() || '';
  return unit.length > 0 ? unit : null;
}

export function resolvePrimaryMetricForPreview(
  tracker: Pick<HabitTracker, 'inputSchema' | 'primaryMetricKey'>
): HabitFieldSchema | null {
  return (
    tracker.inputSchema.find((f) => f.key === tracker.primaryMetricKey) ??
    tracker.inputSchema[0] ??
    null
  );
}
