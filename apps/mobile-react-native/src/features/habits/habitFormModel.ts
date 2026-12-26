import type { Locale, Messages } from '../../l10n';
import { toAmountInputText } from '../../logic/finance/amountExpression';
import { validateHabitTrackerForm } from '../../logic/habits';
import type { SelectOption } from '../../ui';
import {
  DEFAULT_HABIT_COLOR,
  DEFAULT_HABIT_COMPOSER_CONFIG,
  DEFAULT_HABIT_ICON,
  DEFAULT_HABIT_INPUT_SCHEMA,
  DEFAULT_HABIT_PRIMARY_METRIC_KEY,
  DEFAULT_HABIT_TEMPLATE_CATEGORY,
  DEFAULT_HABIT_USE_CASE,
  HABIT_TRACKER_COLOR_OPTIONS,
  HABIT_TRACKER_ICON_OPTIONS,
  parseHabitOptionalNonNegativeInt,
  parseHabitPositiveDecimal,
  parseHabitQuickAddList,
} from './habitNumbers';
import type {
  HabitAggregation,
  HabitComposerConfig,
  HabitComposerMode,
  HabitFieldSchema,
  HabitFormInitialValues,
  HabitFormSavePayload,
  HabitTargetOperator,
  HabitTargetPeriod,
  HabitTemplateCategory,
  HabitTrackingMode,
  HabitUseCase,
} from './types';

export interface HabitFormDraft {
  name: string;
  description: string;
  color: string;
  icon: string;
  composerMode: HabitComposerMode;
  trackingMode: HabitTrackingMode;
  aggregation: HabitAggregation;
  targetPeriod: HabitTargetPeriod;
  targetOperator: HabitTargetOperator;
  targetValue: string;
  primaryMetricKey: string;
  inputSchema: readonly HabitFieldSchema[];
  composerConfig: HabitComposerConfig;
  useCase: HabitUseCase;
  templateCategory: HabitTemplateCategory;
  startDate: string | null;
  quickAddValues: string;
  freezeAllowance: string;
  recoveryWindow: string;
  isActive: boolean;
}

export const HABIT_FORM_DRAFT_KEYS: readonly (keyof HabitFormDraft)[] = [
  'name',
  'description',
  'color',
  'icon',
  'composerMode',
  'trackingMode',
  'aggregation',
  'targetPeriod',
  'targetOperator',
  'targetValue',
  'primaryMetricKey',
  'inputSchema',
  'composerConfig',
  'useCase',
  'templateCategory',
  'startDate',
  'quickAddValues',
  'freezeAllowance',
  'recoveryWindow',
  'isActive',
];

export function buildHabitFormSourceDraft(
  initialValues: HabitFormInitialValues | null,
  fallbackStartDate: string,
  locale: Locale = 'en'
): HabitFormDraft {
  const inputSchema =
    initialValues?.inputSchema !== undefined
      ? initialValues.inputSchema
      : DEFAULT_HABIT_INPUT_SCHEMA;
  const fallbackPrimaryKey =
    inputSchema[0]?.key ?? DEFAULT_HABIT_PRIMARY_METRIC_KEY;
  const rawStartDate = initialValues?.startDate?.trim() ?? '';
  const rawTarget = initialValues?.targetValue ?? '';
  const targetValue = /^[+-]?\d+\.\d+$/.test(rawTarget.trim())
    ? toAmountInputText(rawTarget.trim(), locale === 'vi' ? ',' : '.')
    : rawTarget;

  return {
    name: initialValues?.name ?? '',
    description: initialValues?.description ?? '',
    color: initialValues?.color?.trim().toUpperCase() || DEFAULT_HABIT_COLOR,
    icon: initialValues?.icon?.trim() || DEFAULT_HABIT_ICON,
    composerMode: initialValues?.composerMode ?? 'quick_increment',
    trackingMode: initialValues?.trackingMode ?? 'daily_summary',
    aggregation: initialValues?.aggregation ?? 'sum',
    targetPeriod: initialValues?.targetPeriod ?? 'daily',
    targetOperator: initialValues?.targetOperator ?? 'gte',
    targetValue,
    primaryMetricKey:
      initialValues?.primaryMetricKey !== undefined
        ? initialValues.primaryMetricKey
        : fallbackPrimaryKey,
    inputSchema,
    composerConfig:
      initialValues?.composerConfig ?? DEFAULT_HABIT_COMPOSER_CONFIG,
    useCase: initialValues?.useCase ?? DEFAULT_HABIT_USE_CASE,
    templateCategory:
      initialValues?.templateCategory ?? DEFAULT_HABIT_TEMPLATE_CATEGORY,
    startDate: rawStartDate.length > 0 ? rawStartDate : fallbackStartDate,
    quickAddValues: initialValues?.quickAddValues ?? '',
    freezeAllowance: initialValues?.freezeAllowance ?? '',
    recoveryWindow: initialValues?.recoveryWindow ?? '',
    isActive: initialValues?.isActive ?? true,
  };
}

export function habitFormDraftEquals(
  a: HabitFormDraft,
  b: HabitFormDraft
): boolean {
  for (const key of HABIT_FORM_DRAFT_KEYS) {
    if (!Object.is(a[key], b[key])) return false;
  }
  return true;
}

export interface HabitFormOptions {
  composerOptions: readonly SelectOption<HabitComposerMode>[];
  trackingOptions: readonly SelectOption<HabitTrackingMode>[];
  aggregationOptions: readonly SelectOption<HabitAggregation>[];
  periodOptions: readonly SelectOption<HabitTargetPeriod>[];
  operatorOptions: readonly SelectOption<HabitTargetOperator>[];
  colorOptions: readonly SelectOption<string>[];
  iconOptions: readonly SelectOption<string>[];
}

export function buildHabitFormOptions(m: Messages): HabitFormOptions {
  const colorLabels: Record<
    (typeof HABIT_TRACKER_COLOR_OPTIONS)[number],
    string
  > = {
    BLUE: m.taskBoardDetailColorBlue,
    CYAN: m.taskBoardDetailColorCyan,
    GRAY: m.taskBoardDetailColorGray,
    GREEN: m.taskBoardDetailColorGreen,
    INDIGO: m.taskBoardDetailColorIndigo,
    ORANGE: m.taskBoardDetailColorOrange,
    PINK: m.taskBoardDetailColorPink,
    PURPLE: m.taskBoardDetailColorPurple,
    RED: m.taskBoardDetailColorRed,
    YELLOW: m.taskBoardDetailColorYellow,
  };

  return {
    composerOptions: [
      { value: 'quick_check', label: m.habitsComposerQuickCheck },
      { value: 'quick_increment', label: m.habitsComposerQuickIncrement },
      { value: 'measurement', label: m.habitsComposerMeasurement },
      { value: 'workout_session', label: m.habitsComposerWorkoutSession },
      { value: 'advanced_custom', label: m.habitsComposerAdvancedCustom },
    ],
    trackingOptions: [
      { value: 'daily_summary', label: m.habitsModeDailySummary },
      { value: 'event_log', label: m.habitsModeEventLog },
    ],
    aggregationOptions: [
      { value: 'sum', label: m.habitsAggregationSum },
      { value: 'max', label: m.habitsAggregationMax },
      { value: 'count_entries', label: m.habitsAggregationCountEntries },
      { value: 'boolean_any', label: m.habitsAggregationBooleanAny },
    ],
    periodOptions: [
      { value: 'daily', label: m.habitsPeriodDaily },
      { value: 'weekly', label: m.habitsPeriodWeekly },
    ],
    operatorOptions: [
      { value: 'gte', label: m.habitsTargetOperatorGte },
      { value: 'eq', label: m.habitsTargetOperatorEq },
    ],
    colorOptions: HABIT_TRACKER_COLOR_OPTIONS.map((value) => ({
      value,
      label: colorLabels[value],
    })),
    iconOptions: HABIT_TRACKER_ICON_OPTIONS.map((value) => ({
      value,
      label: value,
    })),
  };
}

export interface HabitFormFieldErrors {
  name: string | null;
  target: string | null;
  quickAdd: string | null;
  freeze: string | null;
  recovery: string | null;
  primaryMetric: string | null;
  form: string | null;
}

export const EMPTY_HABIT_FORM_ERRORS: HabitFormFieldErrors = {
  name: null,
  target: null,
  quickAdd: null,
  freeze: null,
  recovery: null,
  primaryMetric: null,
  form: null,
};

export type HabitFormBuildResult =
  | { readonly ok: true; readonly payload: HabitFormSavePayload }
  | { readonly ok: false; readonly errors: HabitFormFieldErrors };

export function validateAndBuildHabitFormPayload(
  submitted: HabitFormDraft,
  id: string | undefined,
  locale: Locale,
  m: Messages
): HabitFormBuildResult {
  const trimmedName = submitted.name.trim();
  const target = parseHabitPositiveDecimal(submitted.targetValue, locale);
  const quickAddResult = parseHabitQuickAddList(
    submitted.quickAddValues,
    locale
  );
  const freezeResult = parseHabitOptionalNonNegativeInt(
    submitted.freezeAllowance
  );
  const recoveryResult = parseHabitOptionalNonNegativeInt(
    submitted.recoveryWindow
  );

  const errors: HabitFormFieldErrors = {
    name: trimmedName.length === 0 ? m.habitsNameRequired : null,
    target: target === null ? m.habitsTargetValueRequired : null,
    quickAdd: quickAddResult.ok ? null : m.habitsFormInvalidNumber,
    freeze: freezeResult.ok ? null : m.habitsFormInvalidNumber,
    recovery: recoveryResult.ok ? null : m.habitsFormInvalidNumber,
    primaryMetric: null,
    form: null,
  };

  if (
    errors.name ||
    errors.target ||
    !quickAddResult.ok ||
    !freezeResult.ok ||
    !recoveryResult.ok ||
    target === null
  ) {
    return { ok: false, errors };
  }

  const schemaValidation = validateHabitTrackerForm({
    name: trimmedName,
    targetValueText: String(target),
    fields: submitted.inputSchema.map((field) => ({
      key: field.key,
      label: field.label,
      type: field.type,
      optionsText: field.options.map((opt) => opt.value).join(', '),
    })),
    primaryMetricKey: submitted.primaryMetricKey,
  });

  if (!schemaValidation.ok) {
    const message = m[schemaValidation.errorKey];
    return {
      ok: false,
      errors: {
        ...errors,
        primaryMetric:
          schemaValidation.errorKey === 'habitsPrimaryMetricRequired'
            ? message
            : null,
        form:
          schemaValidation.errorKey === 'habitsPrimaryMetricRequired'
            ? null
            : message,
      },
    };
  }

  return {
    ok: true,
    payload: {
      id,
      name: trimmedName,
      description: submitted.description.trim() || null,
      color: submitted.color,
      icon: submitted.icon,
      composerMode: submitted.composerMode,
      trackingMode: submitted.trackingMode,
      aggregation: submitted.aggregation,
      targetPeriod: submitted.targetPeriod,
      targetOperator: submitted.targetOperator,
      targetValue: schemaValidation.targetValue,
      primaryMetricKey: submitted.primaryMetricKey.trim(),
      inputSchema: submitted.inputSchema,
      composerConfig: submitted.composerConfig,
      useCase: submitted.useCase,
      templateCategory: submitted.templateCategory,
      startDate: submitted.startDate,
      quickAddValues: quickAddResult.values,
      freezeAllowance: freezeResult.value,
      recoveryWindow: recoveryResult.value,
      isActive: submitted.isActive,
    },
  };
}
