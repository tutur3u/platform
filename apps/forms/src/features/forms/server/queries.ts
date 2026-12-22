import type { SupabaseClient } from '@tuturuuu/supabase';
import type { Database } from '@tuturuuu/types';
import {
  formatAnswerForQuestion,
  restoreAnswerForQuestion,
} from '../answer-utils';
import { normalizeMarkdownToText } from '../content';
import type { AnswerLocale } from '../option-values';
import {
  buildQuestionAnalytics,
  buildResponseSummary,
} from '../response-analytics';
import {
  buildResponseColumns,
  type FormResponseColumn,
  keyResponseAnswers,
} from '../response-columns';
import type {
  FormDefinition,
  FormListItem,
  FormReadOnlyAnswers,
  FormResponseAnswerRow,
  FormResponseRecord,
  FormResponseRow,
  FormResponseSummary,
  FormResponsesQuestionAnalytics,
  FormRow,
  FormSessionRow,
} from '../types';
import {
  extractStoredAnswerValue,
  fetchResponseAnswersByIds,
  fetchResponseMetadataByIds,
  loadStoredAnswerQuestionResolver,
} from './answers';
import { getPrivateFormsClient } from './client';
import { fetchMatchedResponseIds } from './pagination';

export async function listForms(
  supabase: SupabaseClient<Database>,
  wsId: string,
  workspaceSlug: string,
  query?: string
): Promise<FormListItem[]> {
  const formsClient = getPrivateFormsClient(supabase);
  let formsQuery = formsClient
    .from('forms')
    .select('*')
    .eq('ws_id', wsId)
    .order('updated_at', { ascending: false });

  if (query) {
    formsQuery = formsQuery.ilike('title', `%${query}%`);
  }

  const { data: forms } = await formsQuery;
  const formRows = (forms ?? []) as FormRow[];
  const formIds = formRows.map((form) => form.id);

  if (formIds.length === 0) {
    return [];
  }

  const [{ data: sessions }, { data: responses }] = await Promise.all([
    formsClient
      .from('form_sessions')
      .select('form_id, started_at, submitted_at')
      .in('form_id', formIds),
    formsClient.from('form_responses').select('form_id').in('form_id', formIds),
  ]);
  const sessionRows = (sessions ?? []) as Array<
    Pick<FormSessionRow, 'form_id' | 'started_at' | 'submitted_at'>
  >;
  const responseRows = (responses ?? []) as Array<
    Pick<FormResponseRow, 'form_id'>
  >;

  return formRows.map((form) => {
    const formSessions = sessionRows.filter((session) => {
      return session.form_id === form.id;
    });
    const formResponses = responseRows.filter(
      (response) => response.form_id === form.id
    );
    const views = formSessions.length;
    const completionRate =
      views === 0 ? 0 : Math.round((formResponses.length / views) * 100);

    return {
      id: form.id,
      title: form.title,
      description: form.description,
      status: form.status,
      accessMode: form.access_mode,
      responseCount: formResponses.length,
      viewCount: views,
      completionRate,
      publishedAt: form.published_at,
      updatedAt: form.updated_at,
      href: `/${workspaceSlug}/forms/${form.id}`,
    };
  });
}

export async function listFormResponses(
  supabase: SupabaseClient<Database>,
  form: FormDefinition,
  options: {
    query?: string;
    page?: number;
    pageSize?: number;
    locale?: AnswerLocale;
  } = {}
): Promise<{
  total: number;
  records: FormResponseRecord[];
  columns: FormResponseColumn[];
  summary: FormResponseSummary;
  questionAnalytics: FormResponsesQuestionAnalytics[];
}> {
  const pageSize = Math.max(1, Math.trunc(options.pageSize ?? 10) || 10);
  const page = Math.max(1, Math.trunc(options.page ?? 1) || 1);
  const responseIds = await fetchMatchedResponseIds(supabase, form.id, null);
  const [allResponses, allAnswers] = await Promise.all([
    fetchResponseMetadataByIds(supabase, responseIds),
    fetchResponseAnswersByIds(supabase, responseIds),
  ]);
  const resolveStoredQuestion = await loadStoredAnswerQuestionResolver(
    supabase,
    form,
    allAnswers,
    true
  );
  const formatAnswer = (answer: FormResponseAnswerRow) =>
    formatAnswerForQuestion(
      resolveStoredQuestion(answer),
      extractStoredAnswerValue(answer),
      { locale: options.locale, storedType: answer.question_type }
    );

  // The database only knows option values, so the text people see is searched
  // here.
  const query = options.query?.trim().toLowerCase();
  const matches = (text: string | null) =>
    !query || (text ?? '').toLowerCase().includes(query);
  const matchedIds = new Set([
    ...allResponses
      .filter((response) => matches(response.respondent_email))
      .map((response) => response.id),
    ...allAnswers
      .filter(
        (answer) =>
          matches(answer.question_title) || matches(formatAnswer(answer).value)
      )
      .map((answer) => answer.response_id),
  ]);
  const matchedResponses = allResponses.filter(({ id }) => matchedIds.has(id));
  const answerRows = allAnswers.filter((answer) =>
    matchedIds.has(answer.response_id)
  );
  // Newest first. The ID settles equal timestamps, so pages never overlap.
  matchedResponses.sort(
    (left, right) =>
      Date.parse(right.submitted_at) - Date.parse(left.submitted_at) ||
      (left.id < right.id ? -1 : 1)
  );
  const pagedResponses = matchedResponses.slice(
    (page - 1) * pageSize,
    page * pageSize
  );

  const answerMap = new Map<string, FormResponseAnswerRow[]>();
  for (const answer of answerRows) {
    const current = answerMap.get(answer.response_id) ?? [];
    current.push(answer);
    answerMap.set(answer.response_id, current);
  }

  const records = pagedResponses.map((response) => ({
    id: response.id,
    sessionId: response.session_id,
    createdAt: response.created_at,
    submittedAt: response.submitted_at,
    respondentEmail: response.respondent_email,
    respondentUserId: response.respondent_user_id,
    answers: keyResponseAnswers(answerMap.get(response.id) ?? [], (answer) => ({
      question: resolveStoredQuestion(answer),
      answer: formatAnswer(answer),
    })),
  }));
  const total = matchedResponses.length;
  const columns = buildResponseColumns(form, records);
  const labels = new Map(columns.map(({ key, label }) => [key, label]));

  for (const record of records) {
    for (const [key, answer] of Object.entries(record.answers)) {
      answer.label = labels.get(key) ?? answer.label;
    }
  }

  return {
    total,
    records,
    columns,
    summary: buildResponseSummary(matchedResponses),
    questionAnalytics: buildQuestionAnalytics(
      form,
      answerRows,
      resolveStoredQuestion,
      options.locale
    ),
  };
}

export async function getReadOnlyAnswersForResponder(
  supabase: SupabaseClient<Database>,
  form: FormDefinition,
  options: {
    formId: string;
    respondentUserId: string;
    locale?: AnswerLocale;
  }
): Promise<FormReadOnlyAnswers> {
  const formsClient = getPrivateFormsClient(supabase);
  const { data: response } = await formsClient
    .from('form_responses')
    .select('id, session_id, submitted_at')
    .eq('form_id', options.formId)
    .eq('respondent_user_id', options.respondentUserId)
    .order('submitted_at', { ascending: false })
    .limit(1)
    .maybeSingle();

  if (!response) {
    return {
      answers: {},
      issues: [],
      submittedAt: null,
      responseId: null,
      sessionId: null,
    };
  }

  const responseAnswerRows = await fetchResponseAnswersByIds(supabase, [
    response.id,
  ]);
  const resolveStoredQuestion = await loadStoredAnswerQuestionResolver(
    supabase,
    form,
    responseAnswerRows,
    false
  );

  return responseAnswerRows.reduce<FormReadOnlyAnswers>(
    (accumulator, answer) => {
      const question = resolveStoredQuestion(answer);
      const rawValue = extractStoredAnswerValue(answer);

      if (!question) {
        accumulator.issues.push({
          questionId: answer.question_id,
          questionTitle:
            normalizeMarkdownToText(answer.question_title) ||
            'Untitled question',
          originalAnswer: formatAnswerForQuestion(undefined, rawValue, {
            locale: options.locale,
          }).value,
        });
        return accumulator;
      }

      const { unresolvedValues } = formatAnswerForQuestion(question, rawValue, {
        locale: options.locale,
        storedType: answer.question_type,
      });
      const restored = restoreAnswerForQuestion(question, rawValue);
      if (restored.value !== undefined) {
        accumulator.answers[question.id] = restored.value;
      }

      for (const unresolvedValue of unresolvedValues) {
        accumulator.issues.push({
          questionId: question.id,
          questionTitle: normalizeMarkdownToText(question.title),
          originalAnswer: unresolvedValue,
        });
      }

      return accumulator;
    },
    {
      answers: {},
      issues: [],
      submittedAt: response.submitted_at,
      responseId: response.id,
      sessionId: response.session_id,
    }
  );
}
