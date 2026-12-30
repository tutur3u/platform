// Matches apps/mobile/lib/features/habits/widgets/habit_tracker_form_sheet.dart and habit_tracker_entry_sheet.dart

import {
  isAmbiguousAmount,
  normalizeAmountInput,
} from '../finance/amountExpression';
import type {
  HabitComposerMode,
  HabitExerciseBlock,
  HabitFieldType,
} from './types';

function parseHabitGoalOrQuantity(
  raw: string,
  decimalSeparator = '.',
  groupingSeparator = decimalSeparator === ',' ? '.' : ','
): number | null {
  const trimmed = raw.trim();
  if (trimmed.length === 0) return null;
  const unsigned =
    trimmed.startsWith('+') || trimmed.startsWith('-')
      ? trimmed.slice(1)
      : trimmed;
  if (unsigned.length === 0 || /[+\-*/]/.test(unsigned)) return null;
  const normalized = normalizeAmountInput(
    trimmed,
    decimalSeparator,
    groupingSeparator
  );
  if (!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/.test(normalized)) return null;
  if (isAmbiguousAmount(normalized, 2)) return null;
  const canonical = normalized.startsWith('.')
    ? `0${normalized}`
    : normalized.startsWith('+.')
      ? `+0${normalized.slice(1)}`
      : normalized.startsWith('-.')
        ? `-0.${normalized.slice(2)}`
        : normalized.endsWith('.')
          ? normalized.slice(0, -1)
          : normalized;
  const value = Number(canonical);
  return Number.isFinite(value) ? value : null;
}

/** Translation keys verified in apps/mobile/lib/l10n/arb/app_en.arb. */
export type HabitValidationKey =
  | 'habitsNameRequired'
  | 'habitsTargetValueRequired'
  | 'habitsFieldsRequired'
  | 'habitsFieldKeysUnique'
  | 'habitsSelectOptionsRequired'
  | 'habitsPrimaryMetricRequired'
  | 'habitsFormInvalidNumber'
  | 'habitsWorkoutBlocksRequired';

export interface HabitFieldDraftInput {
  readonly key: string;
  readonly label: string;
  readonly type: HabitFieldType;
  readonly optionsText: string;
}

export interface HabitFormValidationInput {
  readonly name: string;
  readonly targetValueText: string;
  readonly fields: readonly HabitFieldDraftInput[];
  readonly primaryMetricKey: string;
  readonly decimalSeparator?: string;
  readonly groupingSeparator?: string;
}

export type HabitFormValidationResult =
  | { readonly ok: true; readonly targetValue: number }
  | { readonly ok: false; readonly errorKey: HabitValidationKey };

/** Validates habit tracker create/edit form inputs. */
export function validateHabitTrackerForm(
  input: HabitFormValidationInput
): HabitFormValidationResult {
  if (input.name.trim().length === 0) {
    return { ok: false, errorKey: 'habitsNameRequired' };
  }

  const targetValue = parseHabitGoalOrQuantity(
    input.targetValueText,
    input.decimalSeparator,
    input.groupingSeparator
  );
  if (targetValue === null || targetValue <= 0) {
    return { ok: false, errorKey: 'habitsTargetValueRequired' };
  }

  if (input.fields.length === 0) {
    return { ok: false, errorKey: 'habitsFieldsRequired' };
  }

  const seenKeys = new Set<string>();
  for (const field of input.fields) {
    const key = field.key.trim();
    const label = field.label.trim();
    if (key.length === 0 || label.length === 0) {
      return { ok: false, errorKey: 'habitsFieldsRequired' };
    }
    if (seenKeys.has(key)) {
      return { ok: false, errorKey: 'habitsFieldKeysUnique' };
    }
    if (field.type === 'select') {
      const options = field.optionsText
        .split(',')
        .map((v) => v.trim())
        .filter((v) => v.length > 0);
      if (options.length === 0) {
        return { ok: false, errorKey: 'habitsSelectOptionsRequired' };
      }
    }
    seenKeys.add(key);
  }

  if (!seenKeys.has(input.primaryMetricKey.trim())) {
    return { ok: false, errorKey: 'habitsPrimaryMetricRequired' };
  }

  return { ok: true, targetValue };
}

export type HabitEntryValidationResult =
  | {
      readonly ok: true;
      readonly values: Readonly<
        Record<string, boolean | number | readonly HabitExerciseBlock[]>
      >;
      readonly tags: readonly string[];
      readonly note: string | null;
    }
  | {
      readonly ok: false;
      readonly errorKey: HabitValidationKey;
    };

/** Validates habit entry submission by composer mode, matching `habit_tracker_entry_sheet.dart`. */
export function validateHabitEntryForm(input: {
  readonly composerMode: HabitComposerMode;
  readonly primaryMetricKey: string;
  readonly checkValue: boolean;
  readonly primaryValueText: string;
  readonly workoutBlocks: readonly HabitExerciseBlock[];
  readonly noteText: string;
  readonly tagsText: string;
  readonly decimalSeparator?: string;
  readonly groupingSeparator?: string;
}): HabitEntryValidationResult {
  const note =
    input.noteText.trim().length === 0 ? null : input.noteText.trim();
  const tags = input.tagsText
    .split(',')
    .map((v) => v.trim())
    .filter((v) => v.length > 0);

  switch (input.composerMode) {
    case 'quick_check':
      return {
        ok: true,
        values: { [input.primaryMetricKey]: input.checkValue },
        tags,
        note,
      };
    case 'quick_increment':
    case 'measurement':
    case 'advanced_custom': {
      const parsed = parseHabitGoalOrQuantity(
        input.primaryValueText,
        input.decimalSeparator,
        input.groupingSeparator
      );
      if (parsed === null) {
        return { ok: false, errorKey: 'habitsFormInvalidNumber' };
      }
      return {
        ok: true,
        values: { [input.primaryMetricKey]: parsed },
        tags,
        note,
      };
    }
    case 'workout_session': {
      const validBlocks = input.workoutBlocks.filter(
        (b) => b.exerciseName.trim().length > 0 && b.sets > 0 && b.reps > 0
      );
      if (validBlocks.length === 0) {
        return { ok: false, errorKey: 'habitsWorkoutBlocksRequired' };
      }
      return {
        ok: true,
        values: { exercise_blocks: validBlocks },
        tags,
        note,
      };
    }
    default: {
      const exhaustive: never = input.composerMode;
      return exhaustive;
    }
  }
}
