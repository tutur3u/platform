import type { FormQuestionInput } from './schema';

export const CONTENT_BLOCK_TYPES = [
  'rich_text',
  'image',
  'youtube',
  'divider',
] as const satisfies readonly FormQuestionInput['type'][];

export const NON_ANSWERABLE_BLOCK_TYPES = [
  'section_break',
  ...CONTENT_BLOCK_TYPES,
] as const satisfies readonly FormQuestionInput['type'][];

export const ANSWERABLE_BLOCK_TYPES = [
  'short_text',
  'long_text',
  'email',
  'phone',
  'number',
  'url',
  'single_choice',
  'multiple_choice',
  'dropdown',
  'ranking',
  'linear_scale',
  'rating',
  'nps',
  'date',
  'time',
] as const satisfies readonly FormQuestionInput['type'][];

/**
 * Types rendered as a single line of text, differing only in keyboard,
 * autofill and validation. Grouped so callers do not have to re-list them
 * every time a new one is added.
 */
export const TEXT_INPUT_BLOCK_TYPES = [
  'short_text',
  'email',
  'phone',
  'number',
  'url',
] as const satisfies readonly FormQuestionInput['type'][];

/** Types whose answer is an ordered or unordered list rather than a scalar. */
export const LIST_ANSWER_BLOCK_TYPES = [
  'multiple_choice',
  'ranking',
] as const satisfies readonly FormQuestionInput['type'][];

/** Types whose answer names one or more given choices, never free text. */
export const FIXED_CHOICE_BLOCK_TYPES = [
  'single_choice',
  'multiple_choice',
  'dropdown',
  'ranking',
  'linear_scale',
  'rating',
  'nps',
] as const satisfies readonly FormQuestionInput['type'][];

export function isFixedChoiceQuestionType(type: string): boolean {
  return (FIXED_CHOICE_BLOCK_TYPES as readonly string[]).includes(type);
}

/** Types whose choices are an authored list of options. */
export const OPTION_LIST_BLOCK_TYPES = [
  'single_choice',
  'multiple_choice',
  'dropdown',
  'ranking',
] as const satisfies readonly FormQuestionInput['type'][];

export function isOptionListQuestionType(type: string | undefined): boolean {
  return (OPTION_LIST_BLOCK_TYPES as readonly string[]).includes(type ?? '');
}

export function isTextInputQuestionType(
  type: FormQuestionInput['type']
): boolean {
  return (TEXT_INPUT_BLOCK_TYPES as readonly string[]).includes(type);
}

export function isListAnswerQuestionType(
  type: FormQuestionInput['type']
): boolean {
  return (LIST_ANSWER_BLOCK_TYPES as readonly string[]).includes(type);
}

export function isAnswerableQuestionType(
  type: FormQuestionInput['type']
): boolean {
  return (ANSWERABLE_BLOCK_TYPES as readonly string[]).includes(type);
}

export function isContentBlockType(type: FormQuestionInput['type']): boolean {
  return (CONTENT_BLOCK_TYPES as readonly string[]).includes(type);
}

export function isNonAnswerableQuestionType(
  type: FormQuestionInput['type']
): boolean {
  return (NON_ANSWERABLE_BLOCK_TYPES as readonly string[]).includes(type);
}

/**
 * Whether an answer given while its question had the type `stored` still means
 * the same in the statistics of its type `current`. A 5 on a 1-5 rating is not
 * a 5 on NPS, and choices are stored as values rather than as text. One choice
 * is a valid answer to a question that now takes several, but not the reverse.
 * An answer without a stored type is counted: nothing shows it had another.
 */
export function canSummarizeAnswerAs(
  stored: string,
  current: FormQuestionInput['type']
): boolean {
  if (!stored || stored === current) return true;

  const isText = (type: string) =>
    type === 'long_text' ||
    (TEXT_INPUT_BLOCK_TYPES as readonly string[]).includes(type);
  // Averaging a phone number or other text as a number means nothing.
  if (isText(stored)) return isText(current) && current !== 'number';

  return (
    (stored === 'single_choice' || stored === 'dropdown') &&
    ['single_choice', 'dropdown', 'multiple_choice'].includes(current)
  );
}
