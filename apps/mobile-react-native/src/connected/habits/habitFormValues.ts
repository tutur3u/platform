import type { HabitContent } from '../../data/habits-api';
import { HABIT_TRACKER_TEMPLATES } from '../../features/habits/habitTemplates';
import type { HabitTemplateDefinition } from '../../features/habits/partsTypes';
import type {
  HabitFormInitialValues,
  HabitFormSavePayload,
} from '../../features/habits/types';
import type { Locale } from '../../l10n';
import { habitTemplateTexts } from '../../l10n/habit-templates';
import { toAmountInputText } from '../../logic/finance/amountExpression';
import type { HabitTracker } from '../../logic/habits';

/** The templates in the person's language. */
export function habitTemplates(
  locale: Locale
): readonly HabitTemplateDefinition[] {
  const { templates, fields, units } = habitTemplateTexts[locale];
  const unitText = (unit: string | null) =>
    unit === null ? null : (units[unit] ?? unit);
  return HABIT_TRACKER_TEMPLATES.map((template) => {
    const text = templates[template.id] ?? template;
    return {
      ...template,
      name: text.name,
      description: text.description,
      inputSchema: template.inputSchema.map((field) => ({
        ...field,
        // A field with the name of its template keeps that.
        label:
          field.label === template.name
            ? text.name
            : (fields[field.label] ?? field.label),
        unit: unitText(field.unit),
      })),
      composerConfig: {
        ...template.composerConfig,
        unit: unitText(template.composerConfig.unit),
      },
    };
  });
}

/** The description is the person's own, and so is the name of a custom habit. */
export const templateToFormValues = (
  template: HabitTemplateDefinition,
  today: string,
  locale: Locale
): HabitFormInitialValues =>
  toFormValues(
    {
      ...template,
      name: template.id === 'custom' ? '' : template.name,
      description: null,
      startDate: today,
      isActive: true,
    },
    locale
  );

export const habitToFormValues = (
  habit: HabitTracker,
  locale: Locale
): HabitFormInitialValues => ({
  ...toFormValues(habit, locale),
  id: habit.id,
});

function toFormValues(
  content: HabitContent,
  locale: Locale
): HabitFormInitialValues {
  const { aggregationStrategy, recoveryWindowPeriods } = content;
  const number = (value: number) =>
    toAmountInputText(String(value), locale === 'vi' ? ',' : '.');
  return {
    name: content.name,
    description: content.description ?? '',
    color: content.color,
    icon: content.icon,
    composerMode: content.composerMode,
    trackingMode: content.trackingMode,
    aggregation: aggregationStrategy,
    targetPeriod: content.targetPeriod,
    targetOperator: content.targetOperator,
    targetValue: number(content.targetValue),
    primaryMetricKey: content.primaryMetricKey,
    inputSchema: content.inputSchema,
    composerConfig: content.composerConfig,
    useCase: content.useCase,
    templateCategory: content.templateCategory,
    startDate: content.startDate,
    quickAddValues: content.quickAddValues.map(number).join('; '),
    freezeAllowance: String(content.freezeAllowance),
    recoveryWindow: String(recoveryWindowPeriods),
    isActive: content.isActive,
  };
}

export function toHabitContent(
  values: HabitFormSavePayload,
  today: string
): HabitContent {
  const { aggregation, freezeAllowance, recoveryWindow, startDate } = values;
  return {
    name: values.name,
    description: values.description,
    color: values.color,
    icon: values.icon,
    trackingMode: values.trackingMode,
    targetPeriod: values.targetPeriod,
    targetOperator: values.targetOperator,
    targetValue: values.targetValue,
    primaryMetricKey: values.primaryMetricKey,
    aggregationStrategy: aggregation,
    inputSchema: values.inputSchema,
    quickAddValues: values.quickAddValues,
    freezeAllowance: freezeAllowance ?? 0,
    recoveryWindowPeriods: recoveryWindow ?? 0,
    useCase: values.useCase,
    templateCategory: values.templateCategory,
    composerMode: values.composerMode,
    composerConfig: values.composerConfig,
    startDate: startDate ?? today,
    isActive: values.isActive,
  };
}
