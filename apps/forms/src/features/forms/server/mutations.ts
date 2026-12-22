import type { SupabaseClient } from '@tuturuuu/supabase';
import type { Database } from '@tuturuuu/types';
import type { FormStudioInput } from '../schema';
import type { FormRow } from '../types';
import { getPrivateFormsClient } from './client';
import { FormNotFoundError } from './errors';
import { fetchStoredFormRowIds, syncFormRows } from './form-rows';
import {
  type DEFAULT_FORM_MEDIA,
  hasFormMedia,
  sanitizeFormMediaForStorage,
} from './media';
import { createClientUuid, parseFormSettings } from './parsers';
import { assertTaskAutomationSave } from './task-automation';

function buildFormTimestamps(existing: FormRow | null, input: FormStudioInput) {
  const now = new Date().toISOString();
  const publishedAt =
    input.status === 'published'
      ? (existing?.published_at ?? now)
      : (existing?.published_at ?? null);
  const closedAt = input.status === 'closed' ? now : null;

  return { publishedAt, closedAt };
}

/**
 * Postgres error for a column the schema does not have. Supabase surfaces it
 * as-is through PostgREST.
 */
const UNDEFINED_COLUMN = '42703';

/**
 * The slice of the forms client this needs. Narrowed so the retry can be
 * tested without standing up a Supabase client.
 */
type UpsertCapableClient = {
  from: (table: 'forms') => {
    upsert: (payload: Record<string, unknown>) => PromiseLike<{
      error: { code?: string; message: string } | null;
    }>;
  };
};

/**
 * Upserts the form row, retrying once without `seo` if the column is not there
 * yet.
 *
 * Production migrations are applied AFTER the deployment, not before it, so
 * there is a window on every release where this code is live against the old
 * schema. Reads already survive it — the row is fetched with `select('*')` and
 * `parseFormSeo` falls back to defaults — but the write named the column
 * explicitly, so saving any form during that window failed outright.
 *
 * Dropping `seo` from the retry loses only the SEO overrides for that one save,
 * and only until the migration lands. Failing the whole save instead loses the
 * author's entire edit.
 */
export async function upsertFormRow(
  formsClient: UpsertCapableClient,
  payload: Record<string, unknown>
) {
  const first = await formsClient.from('forms').upsert(payload);

  if (first.error?.code !== UNDEFINED_COLUMN) {
    return first;
  }

  if (!('seo' in payload)) {
    return first;
  }

  // Only retry when `seo` is the column being complained about; any other
  // missing column is a real bug and must surface.
  if (!first.error.message.includes('seo')) {
    return first;
  }

  const { seo: _omitted, ...withoutSeo } = payload;
  console.warn(
    'forms: private.forms.seo is missing; saving without SEO overrides until the migration is applied.'
  );

  return formsClient.from('forms').upsert(withoutSeo);
}

export async function saveFormDefinition({
  supabase,
  wsId,
  creatorId,
  canManageProjects,
  formId,
  input,
}: {
  supabase: SupabaseClient<Database>;
  wsId: string;
  creatorId: string;
  /** Whether the actor may change where submissions create task cards. */
  canManageProjects: boolean;
  formId?: string;
  input: FormStudioInput;
}): Promise<string> {
  const formsClient = getPrivateFormsClient(supabase);
  const existing = formId
    ? await formsClient
        .from('forms')
        .select('*')
        .eq('id', formId)
        .eq('ws_id', wsId)
        .maybeSingle()
    : { data: null, error: null };
  if (existing.error) throw new Error(existing.error.message);
  if (formId && (!existing.data || existing.data.ws_id !== wsId)) {
    throw new FormNotFoundError();
  }
  await assertTaskAutomationSave({
    supabase,
    wsId,
    canManageProjects,
    current: parseFormSettings(existing.data?.settings ?? null).autoCreateTask,
    next: input.settings.autoCreateTask,
  });
  const resolvedFormId = formId ?? createClientUuid();
  const timestamps = buildFormTimestamps(existing.data, input);

  const upsertPayload = {
    id: resolvedFormId,
    ws_id: wsId,
    creator_id: existing.data?.creator_id ?? creatorId,
    title: input.title,
    description: input.description,
    status: input.status,
    access_mode: input.accessMode,
    open_at: input.openAt ?? null,
    close_at: input.closeAt ?? null,
    max_responses: input.maxResponses ?? null,
    theme: {
      ...input.theme,
      coverImage: sanitizeFormMediaForStorage(input.theme.coverImage, wsId),
      sectionImages: input.sections.reduce<
        Record<string, typeof DEFAULT_FORM_MEDIA>
      >((accumulator, section, index) => {
        const key = section.id ?? `section:${index}`;
        const media = sanitizeFormMediaForStorage(section.image, wsId);

        if (hasFormMedia(media)) {
          accumulator[key] = media;
        }

        return accumulator;
      }, {}),
    },
    settings: {
      ...input.settings,
      requireTurnstile: true,
    },
    seo: {
      ...input.seo,
      // The signed URL on an uploaded card expires; only the storage path is
      // durable, so it is re-signed on read the same way cover art is.
      image: sanitizeFormMediaForStorage(input.seo.image, wsId),
    },
    published_at: timestamps.publishedAt,
    closed_at: timestamps.closedAt,
  };

  // Read before the first write, so a failed read changes nothing.
  const storedRowIds = await fetchStoredFormRowIds(supabase, resolvedFormId);
  const { error: formError } = await upsertFormRow(formsClient, upsertPayload);

  if (formError) {
    throw new Error(formError.message);
  }

  const sectionIdMap = new Map<string, string>();
  const questionIdMap = new Map<string, string>();

  const sections = input.sections.map((section, index) => {
    const id = section.id ?? createClientUuid();
    sectionIdMap.set(section.id ?? `section:${index}`, id);

    return {
      id,
      form_id: resolvedFormId,
      title: section.title,
      description: section.description,
      position: index,
    };
  });

  const questions = input.sections.flatMap((section, sectionIndex) =>
    section.questions.map((question, questionIndex) => {
      const id = question.id ?? createClientUuid();
      const sectionKey = section.id ?? `section:${sectionIndex}`;
      questionIdMap.set(
        question.id ?? `question:${sectionIndex}:${questionIndex}`,
        id
      );

      const sectionId = sectionIdMap.get(sectionKey);

      if (!sectionId) {
        throw new Error(`Missing section ID mapping for ${sectionKey}`);
      }

      return {
        id,
        form_id: resolvedFormId,
        section_id: sectionId,
        type: question.type,
        title: question.title,
        description: question.description,
        required: question.required,
        position: questionIndex,
        image: sanitizeFormMediaForStorage(question.image, wsId),
        settings: question.settings,
      };
    })
  );

  const options = input.sections.flatMap((section, sectionIndex) =>
    section.questions.flatMap((question, questionIndex) => {
      const questionId =
        questionIdMap.get(
          question.id ?? `question:${sectionIndex}:${questionIndex}`
        ) ?? null;

      return questionId
        ? question.options.map((option, optionIndex) => ({
            id: option.id ?? createClientUuid(),
            question_id: questionId,
            label: option.label,
            value: option.value,
            image: sanitizeFormMediaForStorage(option.image, wsId),
            position: optionIndex,
          }))
        : [];
    })
  );

  const logicRules = input.logicRules.map((rule, index) => {
    const triggerType = rule.triggerType ?? 'question';
    const sourceQuestionId = rule.sourceQuestionId?.trim()
      ? (questionIdMap.get(rule.sourceQuestionId) ?? rule.sourceQuestionId)
      : null;
    const sourceSectionId = rule.sourceSectionId?.trim()
      ? (sectionIdMap.get(rule.sourceSectionId) ?? rule.sourceSectionId)
      : null;

    let resolvedSourceSectionId = sourceSectionId;
    if (triggerType === 'question' && rule.sourceQuestionId?.trim()) {
      const sectionForQuestion = input.sections.find((s) =>
        s.questions.some(
          (q) => (q.id ?? '').trim() === (rule.sourceQuestionId ?? '').trim()
        )
      );
      if (sectionForQuestion?.id) {
        resolvedSourceSectionId =
          sectionIdMap.get(sectionForQuestion.id) ?? sectionForQuestion.id;
      }
    }

    return {
      id: rule.id ?? createClientUuid(),
      form_id: resolvedFormId,
      trigger_type: triggerType,
      source_question_id: sourceQuestionId,
      source_section_id: resolvedSourceSectionId ?? sourceSectionId,
      operator: rule.operator,
      comparison_value: rule.comparisonValue ?? '',
      action_type: rule.actionType,
      target_section_id:
        rule.targetSectionId == null
          ? null
          : (sectionIdMap.get(rule.targetSectionId) ?? rule.targetSectionId),
      priority: index,
    };
  });

  await syncFormRows(supabase, storedRowIds, {
    sections,
    questions,
    options,
    logicRules,
  });

  return resolvedFormId;
}
