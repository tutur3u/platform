import { formatMessage, type Locale, type Messages } from '../../l10n';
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

/** What the server accepts at most. */
export const HABIT_FORM_LIMITS = {
  description: 400,
  quickAddValues: 6,
  freezeAllowance: 10,
  recoveryWindow: 6,
} as const;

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

  const iconLabels: Record<
    (typeof HABIT_TRACKER_ICON_OPTIONS)[number],
    string
  > = {
    BookOpen: m.habitsIconBook,
    Code2: m.habitsIconCode,
    Droplets: m.habitsIconWater,
    Dumbbell: m.habitsIconDumbbell,
    Flame: m.habitsIconFlame,
    Footprints: m.habitsIconSteps,
    Repeat: m.habitsIconRepeat,
    ShieldPlus: m.habitsIconHealth,
    SlidersHorizontal: m.habitsIconSliders,
    Snowflake: m.habitsIconSnowflake,
  };

  return {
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
      label: iconLabels[value],
    })),
  };
}

export interface HabitFormFieldErrors {
  name: string | null;
  description: string | null;
  target: string | null;
  quickAdd: string | null;
  freeze: string | null;
  recovery: string | null;
  primaryMetric: string | null;
  form: string | null;
}

export const EMPTY_HABIT_FORM_ERRORS: HabitFormFieldErrors = {
  name: null,
  description: null,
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

/** `source` is what the form started from. */
export function validateAndBuildHabitFormPayload(
  submitted: HabitFormDraft,
  id: string | undefined,
  locale: Locale,
  m: Messages,
  source: HabitFormDraft = submitted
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

  const description = submitted.description.trim();
  const upTo = (value: number | null, count: number) =>
    (value ?? 0) > count ? formatMessage(m.habitsUpTo, { count }) : null;

  const errors: HabitFormFieldErrors = {
    name: trimmedName.length === 0 ? m.habitsNameRequired : null,
    description:
      description.length > HABIT_FORM_LIMITS.description
        ? formatMessage(m.habitsUpToCharacters, {
            count: HABIT_FORM_LIMITS.description,
          })
        : null,
    target: target === null ? m.habitsTargetValueRequired : null,
    quickAdd: !quickAddResult.ok
      ? m.habitsFormInvalidNumber
      : quickAddResult.values.length > HABIT_FORM_LIMITS.quickAddValues
        ? formatMessage(m.habitsUpToValues, {
            count: HABIT_FORM_LIMITS.quickAddValues,
          })
        : null,
    freeze: freezeResult.ok
      ? upTo(freezeResult.value, HABIT_FORM_LIMITS.freezeAllowance)
      : m.habitsFormInvalidNumber,
    recovery: recoveryResult.ok
      ? upTo(recoveryResult.value, HABIT_FORM_LIMITS.recoveryWindow)
      : m.habitsFormInvalidNumber,
    primaryMetric: null,
    form: null,
  };

  if (
    errors.name ||
    errors.description ||
    errors.target ||
    errors.quickAdd ||
    errors.freeze ||
    errors.recovery ||
    !quickAddResult.ok ||
    !freezeResult.ok ||
    !recoveryResult.ok ||
    target === null
  ) {
    return { ok: false, errors };
  }

  const schemaValidation = validateHabitTrackerForm({
    name: trimmedName,
    targetValueText: toAmountInputText(String(target), '.'),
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
      description: description || null,
      color: submitted.color,
      icon: submitted.icon,
      composerMode: composerModeFor(submitted, source),
      trackingMode: submitted.trackingMode,
      aggregation: submitted.aggregation,
      targetPeriod: submitted.targetPeriod,
      targetOperator: submitted.targetOperator,
      targetValue: schemaValidation.targetValue,
      primaryMetricKey: submitted.primaryMetricKey.trim(),
      inputSchema: submitted.inputSchema,
      composerConfig: composerConfigFor(
        submitted,
        quickAddResult.values,
        source
      ),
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

const mainFieldIn = ({ inputSchema, primaryMetricKey }: HabitFormDraft) =>
  inputSchema.find(({ key }) => key === primaryMetricKey);

/**
 * The template decides how the habit is logged. Its form fits the kind of
 * metric it came with; for another kind only the one with all fields does.
 */
function composerModeFor(
  submitted: HabitFormDraft,
  source: HabitFormDraft
): HabitComposerMode {
  const { composerMode } = submitted;
  const sameKind = mainFieldIn(submitted)?.type === mainFieldIn(source)?.type;
  return sameKind || composerMode === 'workout_session'
    ? composerMode
    : 'advanced_custom';
}

/**
 * Logging reads the unit and the quick amounts from the composer settings, so
 * these follow what the person changed in the form.
 */
function composerConfigFor(
  submitted: HabitFormDraft,
  quickAddValues: readonly number[],
  source: HabitFormDraft
): HabitComposerConfig {
  const config = submitted.composerConfig;
  const unitOf = (draft: HabitFormDraft) => mainFieldIn(draft)?.unit ?? null;
  const unit = unitOf(submitted);
  const unitChanged = unit !== unitOf(source);
  const amountsChanged = submitted.quickAddValues !== source.quickAddValues;
  if (!unitChanged && !amountsChanged) return config;
  return {
    ...config,
    ...(unitChanged && { unit }),
    ...(amountsChanged &&
      config.suggestedIncrements.length > 0 && {
        suggestedIncrements: quickAddValues,
      }),
  };
}
