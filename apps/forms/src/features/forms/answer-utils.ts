import { isOptionListQuestionType } from './block-utils';
import {
  normalizeMarkdownForComparison,
  normalizeMarkdownToText,
} from './content';
import {
  type AnswerLocale,
  isGeneratedOptionValue,
  removedOptionLabel,
} from './option-values';
import type {
  FormAnswerValue,
  FormDefinition,
  FormDefinitionQuestion,
  FormResponseAnswerRow,
} from './types';

/**
 * Finds the option a stored answer refers to, by its value. An answer stored as
 * a label matches that exact label, unless it looks like a value: that could be
 * an option that was removed.
 */
export function findMatchingOption(
  question: FormDefinitionQuestion | undefined,
  candidate: string
) {
  if (!question || !candidate.trim()) {
    return undefined;
  }

  const exactMatch = question.options.find(
    (option) => option.value === candidate
  );
  const looksLikeValue =
    candidate === candidate.toLowerCase() && !/\s/.test(candidate);
  if (exactMatch || looksLikeValue) {
    return exactMatch;
  }

  const labelMatches = question.options.filter(
    ({ label }) =>
      label === candidate || normalizeMarkdownToText(label) === candidate
  );
  return labelMatches.length === 1 ? labelMatches[0] : undefined;
}

function formatMatchedOptionLabel(
  question: FormDefinitionQuestion,
  option: { label: string; value: string }
) {
  const plainTextLabel = normalizeMarkdownToText(option.label);

  if (
    (question.type === 'linear_scale' || question.type === 'rating') &&
    plainTextLabel.trim() !== option.value.trim()
  ) {
    return `${plainTextLabel} (${option.value})`;
  }

  return plainTextLabel;
}

function stringifyFallback(value: string | number) {
  return typeof value === 'number' ? String(value) : value;
}

export function formatAnswerForQuestion(
  question: FormDefinitionQuestion | undefined,
  answer: FormAnswerValue,
  {
    locale = 'en',
    storedType = question?.type,
  }: {
    locale?: AnswerLocale;
    /** The type the question had when it was answered. */
    storedType?: string;
  } = {}
): {
  value: string;
  unresolvedValues: string[];
} {
  // Text given before the question became a choice names no option.
  const describeUnmatched = (value: string) =>
    isGeneratedOptionValue(value) ||
    (isOptionListQuestionType(question?.type) &&
      isOptionListQuestionType(storedType))
      ? removedOptionLabel(value, locale)
      : value;

  if (answer == null || answer === '') {
    return { value: '—', unresolvedValues: [] };
  }

  if (Array.isArray(answer)) {
    // In the order given, which is what a ranking means.
    const allValues: string[] = [];
    const unresolvedValues: string[] = [];

    for (const entry of answer) {
      const matched = findMatchingOption(question, entry);

      if (matched && question) {
        allValues.push(formatMatchedOptionLabel(question, matched));
      } else {
        const described = describeUnmatched(entry);
        allValues.push(described);
        unresolvedValues.push(described);
      }
    }

    if (allValues.length === 0) {
      return { value: '—', unresolvedValues };
    }

    // A ranking's whole meaning is the order, which a bare comma-separated
    // list hides — "B, A" and "A, B" read as the same answer in an export.
    // Numbering makes the position explicit wherever the answer is shown.
    if (question?.type === 'ranking') {
      return {
        value: allValues
          .map((entry, index) => `${index + 1}. ${entry}`)
          .join(', '),
        unresolvedValues,
      };
    }

    return {
      value: allValues.join(', '),
      unresolvedValues,
    };
  }

  if (typeof answer === 'number') {
    return {
      value: stringifyFallback(answer),
      unresolvedValues: [],
    };
  }

  const matched = findMatchingOption(question, answer);
  if (matched && question) {
    return {
      value: formatMatchedOptionLabel(question, matched),
      unresolvedValues: [],
    };
  }

  const described = describeUnmatched(answer);
  return {
    value: described,
    unresolvedValues:
      question &&
      [
        'single_choice',
        'multiple_choice',
        'dropdown',
        'linear_scale',
        'rating',
      ].includes(question.type)
        ? [described]
        : [],
  };
}

export function restoreAnswerForQuestion(
  question: FormDefinitionQuestion | undefined,
  answer: FormAnswerValue
): {
  value: FormAnswerValue | undefined;
  unresolvedValues: string[];
} {
  if (!question || answer == null || answer === '') {
    return { value: undefined, unresolvedValues: [] };
  }

  // Ranking restores exactly like multiple choice — resolve each entry to a
  // known option — except that the surviving order is the answer, which
  // filtering already preserves.
  if (question.type === 'multiple_choice' || question.type === 'ranking') {
    const rawValues = Array.isArray(answer)
      ? answer
      : typeof answer === 'string'
        ? [answer]
        : [];
    const resolvedValues = rawValues
      .map((entry) => findMatchingOption(question, entry)?.value)
      .filter((value): value is string => Boolean(value));
    const unresolvedValues = rawValues.filter(
      (entry) => !findMatchingOption(question, entry)
    );

    return {
      value: resolvedValues.length > 0 ? resolvedValues : undefined,
      unresolvedValues,
    };
  }

  if (
    question.type === 'single_choice' ||
    question.type === 'dropdown' ||
    question.type === 'linear_scale' ||
    question.type === 'rating'
  ) {
    const rawValue =
      typeof answer === 'number'
        ? String(answer)
        : typeof answer === 'string'
          ? answer
          : '';
    const matched = findMatchingOption(question, rawValue);

    return matched
      ? {
          value: matched.value,
          unresolvedValues: [],
        }
      : {
          value:
            question.type === 'linear_scale' || question.type === 'rating'
              ? rawValue
              : undefined,
          unresolvedValues: rawValue ? [rawValue] : [],
        };
  }

  return { value: answer, unresolvedValues: [] };
}

function normalizeStoredQuestionTitle(title: string | null | undefined) {
  return normalizeMarkdownForComparison(title);
}

function storedQuestionKey(
  type: string | null | undefined,
  title: string | null | undefined
) {
  const normalized = normalizeStoredQuestionTitle(title);
  return type && normalized ? `${type}::${normalized}` : null;
}

/**
 * Saves made before this time replaced every question row, which cleared the
 * question ID of all answers a form had. Later saves only clear the answers of
 * a question that was deleted. Must not be later than the release that stopped
 * replacing the rows.
 */
const QUESTION_ROWS_REPLACED_UNTIL = Date.parse('2026-12-23T03:00:00Z');

/** Whether a question can own answers that no longer reference a question. */
export function canOwnUnlinkedAnswers(questionCreatedAt: string | undefined) {
  return Date.parse(questionCreatedAt ?? '') < QUESTION_ROWS_REPLACED_UNTIL;
}

/**
 * Finds the current question a stored answer belongs to.
 *
 * An answer that lost its question ID can only be matched by title and type.
 * With `evidence`, which must cover every answer of the form, that match is
 * made only for answers unlinked by a save that replaced all question rows,
 * and is refused whenever the stored data shows that another question had the
 * same title:
 * - the question was added after rows stopped being replaced, or is not newer
 *   than the answer: its own answers would still be linked;
 * - an answer at least as old is still linked: no save replaced the rows after
 *   this answer, so its question was deleted;
 * - some response holds two answers with that title;
 * - an answer with that title is linked to another question, or lost its
 *   question after the current one was stored.
 */
export function createStoredAnswerQuestionResolver(
  form: FormDefinition,
  evidence?: {
    answers: readonly FormResponseAnswerRow[];
    questionCreatedAt: ReadonlyMap<string, string>;
  }
) {
  const questions = form.sections.flatMap((section) => section.questions);
  const questionById = new Map(
    questions.map((question) => [question.id, question])
  );
  const questionsByTitleAndType = new Map<string, FormDefinitionQuestion[]>();

  for (const question of questions) {
    const key = storedQuestionKey(question.type, question.title);
    if (!key) continue;
    const current = questionsByTitleAndType.get(key) ?? [];
    current.push(question);
    questionsByTitleAndType.set(key, current);
  }

  let oldestLinked = Number.POSITIVE_INFINITY;
  const newestUnlinked = new Map<string, number>();
  const linkedQuestionIds = new Map<string, Set<string>>();
  const seenInResponse = new Set<string>();
  const repeatedKeys = new Set<string>();
  for (const answer of evidence?.answers ?? []) {
    const answeredAt = Date.parse(answer.created_at);
    if (answer.question_id) oldestLinked = Math.min(oldestLinked, answeredAt);

    const key = storedQuestionKey(answer.question_type, answer.question_title);
    if (!key) continue;
    if (answer.question_id) {
      const ids = linkedQuestionIds.get(key) ?? new Set();
      linkedQuestionIds.set(key, ids.add(answer.question_id));
    } else {
      newestUnlinked.set(
        key,
        Math.max(newestUnlinked.get(key) ?? answeredAt, answeredAt)
      );
    }
    const responseKey = `${answer.response_id}::${key}`;
    if (seenInResponse.has(responseKey)) repeatedKeys.add(key);
    seenInResponse.add(responseKey);
  }

  return (
    answer: Pick<
      FormResponseAnswerRow,
      'question_id' | 'question_title' | 'question_type'
    > &
      Partial<Pick<FormResponseAnswerRow, 'created_at'>>
  ): FormDefinitionQuestion | undefined => {
    if (answer.question_id) {
      const matchedById = questionById.get(answer.question_id);

      if (matchedById || evidence) {
        return matchedById;
      }
    }

    const key = storedQuestionKey(answer.question_type, answer.question_title);
    if (!key || repeatedKeys.has(key)) return undefined;

    const matched = questionsByTitleAndType.get(key);
    const question = matched?.length === 1 ? matched[0] : undefined;
    if (!question || !evidence) return question;

    const createdAt = evidence.questionCreatedAt.get(question.id);
    const questionCreatedAt = Date.parse(createdAt ?? '');
    const answeredAt = Date.parse(answer.created_at ?? '');
    const usedByAnother = [...(linkedQuestionIds.get(key) ?? [])].some(
      (id) => id !== question.id
    );
    // An unreadable timestamp compares false and leaves the answer unmatched.
    return !usedByAnother &&
      canOwnUnlinkedAnswers(createdAt) &&
      answeredAt < questionCreatedAt &&
      answeredAt < oldestLinked &&
      (newestUnlinked.get(key) ?? answeredAt) < questionCreatedAt
      ? question
      : undefined;
  };
}
