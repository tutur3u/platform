import { formatMessage, type Locale, type Messages } from '../../l10n';
import {
  parseHabitNonNegativeDecimal,
  parseHabitPositiveInt,
} from './habitPeriodMetrics';
import type {
  HabitExerciseBlockDraft,
  HabitExerciseBlockWithExtras,
  HabitWorkoutBlocksSavePayload,
} from './partsTypes';

export const MAX_WORKOUT_SETS = 50;
export const MAX_WORKOUT_REPS = 500;
export const MAX_WORKOUT_WEIGHT = 100_000;
export const MAX_WORKOUT_EXERCISE_NAME_LENGTH = 120;
export const MAX_WORKOUT_NOTE_LENGTH = 500;
export const MAX_WORKOUT_TAGS = 8;
export const MAX_WORKOUT_TAG_LENGTH = 40;

const KNOWN_BLOCK_KEYS = new Set([
  'exerciseName',
  'sets',
  'reps',
  'weight',
  'unit',
  'notes',
]);

export interface WorkoutEditorDraft {
  readonly entryDate: string;
  readonly blocks: readonly HabitExerciseBlockDraft[];
  readonly note: string;
  readonly tagsText: string;
}

export interface WorkoutBlockFieldErrors {
  readonly exerciseName?: string;
  readonly sets?: string;
  readonly reps?: string;
  readonly weight?: string;
}

export function extractUnknownBlockProps(
  block: HabitExerciseBlockWithExtras
): Readonly<Record<string, unknown>> | undefined {
  const extras: Record<string, unknown> = {};
  let hasExtras = false;
  for (const [key, value] of Object.entries(block)) {
    if (!KNOWN_BLOCK_KEYS.has(key)) {
      extras[key] = value;
      hasExtras = true;
    }
  }
  return hasExtras ? extras : undefined;
}

export function buildDefaultWorkoutBlock(
  id: string,
  defaultSets: number,
  defaultReps: number,
  defaultUnit: string
): HabitExerciseBlockDraft {
  return {
    id,
    exerciseName: '',
    setsText: String(defaultSets),
    repsText: String(defaultReps),
    weightText: '',
    unit: defaultUnit,
    notes: null,
  };
}

export function workoutDraftEquals(
  a: WorkoutEditorDraft,
  b: WorkoutEditorDraft
): boolean {
  if (
    a.entryDate !== b.entryDate ||
    a.note !== b.note ||
    a.tagsText !== b.tagsText ||
    a.blocks.length !== b.blocks.length
  ) {
    return false;
  }
  for (let i = 0; i < a.blocks.length; i += 1) {
    const left = a.blocks[i];
    const right = b.blocks[i];
    if (!left || !right) return false;
    if (
      left.exerciseName !== right.exerciseName ||
      left.setsText !== right.setsText ||
      left.repsText !== right.repsText ||
      left.weightText !== right.weightText ||
      left.unit !== right.unit
    ) {
      return false;
    }
  }
  return true;
}

export function computeWorkoutBlockTotals(
  blocks: readonly HabitExerciseBlockDraft[],
  locale: Locale
): {
  readonly totalSets: number;
  readonly totalReps: number;
  readonly totalVolume: number;
} {
  let totalSets = 0;
  let totalReps = 0;
  let totalVolume = 0;
  for (const block of blocks) {
    const sets = parseHabitPositiveInt(block.setsText, MAX_WORKOUT_SETS);
    const reps = parseHabitPositiveInt(block.repsText, MAX_WORKOUT_REPS);
    if (sets !== null) {
      totalSets += sets;
    }
    if (sets !== null && reps !== null) {
      totalReps += sets * reps;
      const weight =
        block.weightText.trim().length === 0
          ? 0
          : parseHabitNonNegativeDecimal(block.weightText, locale);
      if (weight !== null && weight <= MAX_WORKOUT_WEIGHT) {
        totalVolume += sets * reps * weight;
      }
    }
  }
  return { totalSets, totalReps, totalVolume };
}

export type WorkoutBlocksValidationResult =
  | { readonly ok: true; readonly payload: HabitWorkoutBlocksSavePayload }
  | {
      readonly ok: false;
      readonly formError: string;
      readonly blockErrors: Readonly<Record<string, WorkoutBlockFieldErrors>>;
      readonly noteError?: string;
      readonly tagsError?: string;
    };

export function validateAndBuildWorkoutBlocksPayload(input: {
  readonly submitted: WorkoutEditorDraft;
  readonly locale: Locale;
  readonly messages: Messages;
  readonly preservedValues?: Readonly<Record<string, unknown>>;
  readonly preservedFields?: Readonly<Record<string, unknown>>;
}): WorkoutBlocksValidationResult {
  const {
    submitted,
    locale,
    messages: m,
    preservedValues,
    preservedFields,
  } = input;
  const blockErrors: Record<string, WorkoutBlockFieldErrors> = {};
  const validBlocks: HabitExerciseBlockWithExtras[] = [];
  let hasInvalidNumber = false;
  let firstExerciseNameError: string | undefined;

  for (const block of submitted.blocks) {
    const trimmedName = block.exerciseName.trim();
    const exerciseNameError =
      trimmedName.length > MAX_WORKOUT_EXERCISE_NAME_LENGTH
        ? formatMessage(
            m.habitsWorkoutExerciseNameTooLong,
            { max: MAX_WORKOUT_EXERCISE_NAME_LENGTH },
            locale
          )
        : undefined;
    const sets = parseHabitPositiveInt(block.setsText, MAX_WORKOUT_SETS);
    const reps = parseHabitPositiveInt(block.repsText, MAX_WORKOUT_REPS);
    const weightTrimmed = block.weightText.trim();
    const parsedWeight =
      weightTrimmed.length === 0
        ? null
        : parseHabitNonNegativeDecimal(weightTrimmed, locale);
    const weightInvalid =
      weightTrimmed.length > 0 &&
      (parsedWeight === null || parsedWeight > MAX_WORKOUT_WEIGHT);

    const err: WorkoutBlockFieldErrors = {
      ...(exerciseNameError ? { exerciseName: exerciseNameError } : {}),
      ...(sets === null ? { sets: m.habitsFormInvalidNumber } : {}),
      ...(reps === null ? { reps: m.habitsFormInvalidNumber } : {}),
      ...(weightInvalid ? { weight: m.habitsFormInvalidNumber } : {}),
    };

    if (err.exerciseName || err.sets || err.reps || err.weight) {
      blockErrors[block.id] = err;
      if (err.exerciseName && !firstExerciseNameError) {
        firstExerciseNameError = err.exerciseName;
      }
      if (err.sets || err.reps || err.weight) {
        hasInvalidNumber = true;
      }
      continue;
    }

    if (trimmedName.length === 0) {
      continue;
    }

    validBlocks.push({
      ...(block.unknownFields ?? {}),
      exerciseName: trimmedName,
      sets: sets as number,
      reps: reps as number,
      weight: parsedWeight,
      unit: block.unit.trim() || null,
      notes: block.notes,
    });
  }

  const trimmedNote = submitted.note.trim();
  const noteError =
    trimmedNote.length > MAX_WORKOUT_NOTE_LENGTH
      ? formatMessage(
          m.habitsEntryNoteTooLong,
          { max: MAX_WORKOUT_NOTE_LENGTH },
          locale
        )
      : undefined;

  const tags = submitted.tagsText
    .split(',')
    .map((item) => item.trim())
    .filter((item) => item.length > 0);
  let tagsError: string | undefined;
  if (tags.length > MAX_WORKOUT_TAGS) {
    tagsError = formatMessage(
      m.habitsEntryTagsTooMany,
      { max: MAX_WORKOUT_TAGS },
      locale
    );
  } else if (tags.some((tag) => tag.length > MAX_WORKOUT_TAG_LENGTH)) {
    tagsError = formatMessage(
      m.habitsEntryTagTooLong,
      { max: MAX_WORKOUT_TAG_LENGTH },
      locale
    );
  }

  if (hasInvalidNumber || firstExerciseNameError || noteError || tagsError) {
    const formError =
      firstExerciseNameError ??
      (hasInvalidNumber ? m.habitsFormInvalidNumber : undefined) ??
      noteError ??
      tagsError ??
      m.habitsFormInvalidNumber;
    return {
      ok: false,
      formError,
      blockErrors,
      ...(noteError ? { noteError } : {}),
      ...(tagsError ? { tagsError } : {}),
    };
  }

  if (validBlocks.length === 0) {
    return {
      ok: false,
      formError: m.habitsWorkoutBlocksRequired,
      blockErrors: {},
    };
  }

  const note = trimmedNote.length > 0 ? trimmedNote : null;

  return {
    ok: true,
    payload: {
      entryDate: submitted.entryDate,
      exerciseBlocks: validBlocks,
      values: {
        ...(preservedValues ?? {}),
        exercise_blocks: validBlocks,
      },
      note,
      tags,
      ...(preservedFields ? { preservedFields } : {}),
    },
  };
}
