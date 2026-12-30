import type { HabitPart } from '../../data/habits-api';
import { buildHabitFormOptions } from '../../features/habits/habitFormModel';
import { getMessages, type Locale, type Messages } from '../../l10n';
import type { HabitTracker } from '../../logic/habits';
import { dayText, numberText, targetText } from './habitItems';

type PartText = readonly [label: string, value: string | null];

/** Says what each of `parts` is in `habit`, one a line. */
export function habitPartsText(
  habit: HabitTracker,
  parts: readonly HabitPart[],
  locale: Locale
): string {
  const m = getMessages(locale);
  const lines = parts.map((part) => {
    const [label, value] = partText(habit, part, m, locale);
    return value ? `${label}: ${value}` : label;
  });
  return [...new Set(lines)].join('\n');
}

function partText(
  habit: HabitTracker,
  part: HabitPart,
  m: Messages,
  locale: Locale
): PartText {
  const options = buildHabitFormOptions(m);
  const chosen = (
    items: readonly { readonly value: string; readonly label: string }[],
    value: string
  ) => items.find((item) => item.value === value)?.label ?? value;
  switch (part) {
    case 'name':
      return [m.habitsNameLabel, habit.name];
    case 'description':
      return [m.habitsDescriptionLabel, habit.description || '—'];
    case 'color':
      return [
        m.habitsAppearanceLabel,
        chosen(options.colorOptions, habit.color),
      ];
    case 'icon':
      return [m.habitsIconLabel, chosen(options.iconOptions, habit.icon)];
    case 'trackingMode':
      return [
        m.habitsTrackingModeLabel,
        chosen(options.trackingOptions, habit.trackingMode),
      ];
    case 'targetPeriod':
      return [
        m.habitsTargetPeriodLabel,
        chosen(options.periodOptions, habit.targetPeriod),
      ];
    case 'targetOperator':
      return [
        m.habitsTargetOperatorLabel,
        chosen(options.operatorOptions, habit.targetOperator),
      ];
    case 'targetValue':
      return [m.habitsTargetValueLabel, targetText(habit, locale)];
    case 'primaryMetricKey':
      return [
        m.habitsPrimaryMetricLabel,
        habit.inputSchema.find(({ key }) => key === habit.primaryMetricKey)
          ?.label ?? habit.primaryMetricKey,
      ];
    case 'aggregationStrategy':
      return [
        m.habitsAggregationLabel,
        chosen(options.aggregationOptions, habit.aggregationStrategy),
      ];
    case 'inputSchema':
      return [
        m.habitsFieldsTitle,
        habit.inputSchema
          .map(({ label, unit }) => (unit ? `${label} (${unit})` : label))
          .join(', '),
      ];
    case 'quickAddValues':
      return [
        m.habitsQuickAddValuesLabel,
        habit.quickAddValues
          .map((value) => numberText(value, locale))
          .join('; ') || '—',
      ];
    case 'freezeAllowance':
      return [m.habitsFreezeAllowanceLabel, String(habit.freezeAllowance)];
    case 'recoveryWindowPeriods':
      return [m.habitsRecoveryWindowLabel, String(habit.recoveryWindowPeriods)];
    case 'startDate':
      return [m.habitsStartDateLabel, dayText(habit.startDate, locale)];
    case 'isActive':
      return [
        m.habitsActiveLabel,
        habit.isActive ? m.habitsValueYes : m.habitsValueNo,
      ];
    case 'useCase':
    case 'templateCategory':
    case 'composerMode':
    case 'composerConfig':
      return [m.habitsLibraryComposerChip, null];
  }
}
