import type { SupabaseClient } from '@tuturuuu/supabase';
import type { Database } from '@tuturuuu/types';
import {
  canOwnUnlinkedAnswers,
  createStoredAnswerQuestionResolver,
  formatAnswerForQuestion,
} from '../answer-utils';
import type { AnswerLocale } from '../option-values';
import type {
  FormAnswerValue,
  FormDefinition,
  FormResponseAnswerRow,
  FormResponseRow,
} from '../types';
import { getPrivateFormsClient } from './client';
import {
  fetchAllRows,
  fetchAllRowsByIds,
  fetchMatchedResponseIds,
} from './pagination';

export async function fetchResponseAnswersByIds(
  supabase: SupabaseClient<Database>,
  responseIds: string[]
): Promise<FormResponseAnswerRow[]> {
  const formsClient = getPrivateFormsClient(supabase);
  return fetchAllRowsByIds(responseIds, (chunk, from, to) =>
    formsClient
      .from('form_response_answers')
      .select('*', { count: 'exact' })
      .in('response_id', chunk)
      .order('id')
      .range(from, to)
  );
}

export async function fetchResponseMetadataByIds(
  supabase: SupabaseClient<Database>,
  responseIds: string[]
): Promise<FormResponseRow[]> {
  const formsClient = getPrivateFormsClient(supabase);
  return fetchAllRowsByIds(responseIds, (chunk, from, to) =>
    formsClient
      .from('form_responses')
      .select('*', { count: 'exact' })
      .in('id', chunk)
      .order('id')
      .range(from, to)
  );
}

/**
 * Resolves the question of each answer in `answers`. Unless these are all the
 * answers of the form, the others are read when an unlinked one may match a
 * question by title, so a page or a search never decides differently.
 */
export async function loadStoredAnswerQuestionResolver(
  supabase: SupabaseClient<Database>,
  form: FormDefinition,
  answers: FormResponseAnswerRow[],
  isWholeForm: boolean
) {
  const formsClient = getPrivateFormsClient(supabase);
  const questions = await fetchAllRows<{ id: string; created_at: string }>(
    (from, to) =>
      formsClient
        .from('form_questions')
        .select('id, created_at', { count: 'exact' })
        .eq('form_id', form.id)
        .order('id')
        .range(from, to)
  );

  const needsWholeForm =
    !isWholeForm &&
    answers.some((answer) => !answer.question_id) &&
    questions.some((question) => canOwnUnlinkedAnswers(question.created_at));

  return createStoredAnswerQuestionResolver(form, {
    answers: needsWholeForm
      ? await fetchResponseAnswersByIds(
          supabase,
          await fetchMatchedResponseIds(supabase, form.id, null)
        )
      : answers,
    questionCreatedAt: new Map(
      questions.map((question) => [question.id, question.created_at])
    ),
  });
}

export function serializeAnswerForStorage(answer: unknown) {
  if (typeof answer === 'string') {
    return {
      answer_text: answer,
      answer_json: null,
    };
  }

  if (typeof answer === 'number') {
    return {
      answer_text: String(answer),
      answer_json: answer,
    };
  }

  if (Array.isArray(answer)) {
    return {
      answer_text: null,
      answer_json: answer,
    };
  }

  return {
    answer_text: null,
    answer_json: null,
  };
}

/**
 * Answer rows as people read them: emails and task cards show the label of an
 * option, not the value stored for it.
 */
export function describeAnswerRows(
  form: FormDefinition,
  rows: Array<
    Pick<
      FormResponseAnswerRow,
      | 'question_id'
      | 'question_title'
      | 'question_type'
      | 'answer_text'
      | 'answer_json'
    >
  >,
  locale?: AnswerLocale
) {
  const questions = new Map(
    form.sections.flatMap((section) =>
      section.questions.map((question) => [question.id, question] as const)
    )
  );

  return rows.map((row) => ({
    question_title: row.question_title,
    answer_text: formatAnswerForQuestion(
      questions.get(row.question_id ?? ''),
      extractStoredAnswerValue(row),
      { locale, storedType: row.question_type }
    ).value,
    answer_json: null,
  }));
}

export function extractStoredAnswerValue(
  answer: Pick<FormResponseAnswerRow, 'answer_text' | 'answer_json'>
): FormAnswerValue | null {
  if (typeof answer.answer_text === 'string' && answer.answer_text.trim()) {
    return answer.answer_text;
  }

  if (Array.isArray(answer.answer_json)) {
    return answer.answer_json.filter(
      (entry): entry is string => typeof entry === 'string'
    );
  }

  if (typeof answer.answer_json === 'number') {
    return answer.answer_json;
  }

  return null;
}
