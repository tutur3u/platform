import { sendWorkspaceEmail } from '@tuturuuu/email-service';
import type { TypedSupabaseClient } from '@tuturuuu/supabase/types';
import { extractIPFromHeaders } from '@tuturuuu/utils/abuse-protection';
import type { NextRequest } from 'next/server';
import { normalizeMarkdownToText } from '../content';
import type { FormDefinition } from '../types';

export const SUBMISSION_NOTIFICATION_TEMPLATE_TYPE =
  'form-submission-notification';
export const SUBMISSION_NOTIFICATION_ENTITY_TYPE = 'form_response';

export interface WorkspaceTaskListOption {
  id: string;
  name: string;
  boardId: string;
  boardName: string;
}

export interface SubmissionAnswerSummary {
  question_title: string;
  answer_text: string | null;
  answer_json: unknown;
}

function escapeHtml(value: string) {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

export function formatSubmissionAnswer(answer: {
  answer_text: string | null;
  answer_json: unknown;
}): string {
  if (typeof answer.answer_text === 'string' && answer.answer_text.trim()) {
    return answer.answer_text.trim();
  }
  if (Array.isArray(answer.answer_json)) {
    const joined = answer.answer_json
      .filter((entry): entry is string => typeof entry === 'string')
      .map((entry) => entry.trim())
      .filter(Boolean)
      .join(', ');
    if (joined) return joined;
  }
  if (typeof answer.answer_json === 'number') {
    return String(answer.answer_json);
  }
  return '—';
}

/**
 * Removes internal team notification addresses and task board wiring before
 * returning a form definition to public respondents.
 */
export function stripInternalFormSettings(
  definition: FormDefinition
): FormDefinition {
  return {
    ...definition,
    settings: {
      ...definition.settings,
      notificationEmails: [],
      autoCreateTask: {
        enabled: false,
        listId: null,
        titlePrefix: '',
      },
    },
  };
}

/**
 * Board and list names are Tasks data, so actors without `manage_projects` get
 * none of them.
 */
export async function listWorkspaceTaskLists(
  adminClient: TypedSupabaseClient,
  wsId: string,
  { canManageProjects }: { canManageProjects: boolean }
): Promise<WorkspaceTaskListOption[]> {
  if (!canManageProjects) return [];

  const { data, error } = await adminClient
    .from('task_lists')
    .select(
      'id, name, position, board_id, workspace_boards!inner(id, name, ws_id, deleted_at, archived_at)'
    )
    .eq('deleted', false)
    .eq('workspace_boards.ws_id', wsId)
    .is('workspace_boards.deleted_at', null)
    .is('workspace_boards.archived_at', null)
    .order('position', { ascending: true })
    .limit(200);

  if (error || !data) {
    return [];
  }

  return data
    .map((row) => {
      const board = Array.isArray(row.workspace_boards)
        ? row.workspace_boards[0]
        : row.workspace_boards;
      if (!board?.id) return null;
      return {
        id: row.id,
        name: row.name?.trim() || 'Untitled list',
        boardId: board.id,
        boardName: board.name?.trim() || 'Untitled board',
      };
    })
    .filter((entry): entry is WorkspaceTaskListOption => entry !== null)
    .sort(
      (a, b) =>
        a.boardName.localeCompare(b.boardName) || a.name.localeCompare(b.name)
    );
}

export async function assertWorkspaceTaskListOwned(
  supabase: TypedSupabaseClient,
  wsId: string,
  listId: string
): Promise<boolean> {
  const { data, error } = await supabase
    .from('task_lists')
    .select('id, workspace_boards!inner(ws_id, deleted_at, archived_at)')
    .eq('id', listId)
    .eq('deleted', false)
    .eq('workspace_boards.ws_id', wsId)
    .is('workspace_boards.deleted_at', null)
    .is('workspace_boards.archived_at', null)
    .maybeSingle();

  return !error && Boolean(data?.id);
}

export function buildSubmissionTaskContent({
  formTitle,
  titlePrefix,
  submittedAt,
  respondentEmail,
  answerRows,
}: {
  formTitle: string;
  titlePrefix: string;
  submittedAt: string;
  respondentEmail: string | null;
  answerRows: SubmissionAnswerSummary[];
}) {
  const cleanFormTitle = normalizeMarkdownToText(formTitle) || 'Form response';
  const firstAnswer = answerRows
    .map((row) => formatSubmissionAnswer(row))
    .find((value) => value !== '—');
  const headline = firstAnswer
    ? `${cleanFormTitle}: ${firstAnswer}`
    : cleanFormTitle;
  const prefixed = titlePrefix.trim()
    ? `${titlePrefix.trim()} ${headline}`
    : headline;
  const name = prefixed.slice(0, 180);

  const lines: string[] = [
    `Form: ${cleanFormTitle}`,
    `Submitted: ${submittedAt}`,
  ];
  if (respondentEmail) {
    lines.push(`Respondent email: ${respondentEmail}`);
  }
  lines.push('', 'Responses:');
  for (const row of answerRows) {
    lines.push(`- ${row.question_title}: ${formatSubmissionAnswer(row)}`);
  }

  return {
    name,
    description: lines.join('\n').slice(0, 12000),
  };
}

export function buildSubmissionNotificationEmail({
  formTitle,
  submittedAt,
  respondentEmail,
  answerRows,
}: {
  formTitle: string;
  submittedAt: string;
  respondentEmail: string | null;
  answerRows: SubmissionAnswerSummary[];
}) {
  const cleanTitle = normalizeMarkdownToText(formTitle) || 'Untitled form';
  const rowsHtml = answerRows
    .map(
      (row) =>
        `<tr><td style="padding:10px 12px;border-bottom:1px solid #e5e7eb;font-weight:600;vertical-align:top;width:36%">${escapeHtml(row.question_title)}</td><td style="padding:10px 12px;border-bottom:1px solid #e5e7eb;white-space:pre-wrap">${escapeHtml(formatSubmissionAnswer(row))}</td></tr>`
    )
    .join('');

  const html = `<!doctype html><html><body style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;color:#1f2937;line-height:1.5;max-width:640px;margin:0 auto;padding:24px">
<h2 style="margin:0 0 8px;font-size:20px">New form submission: ${escapeHtml(cleanTitle)}</h2>
<p style="margin:0 0 16px;color:#6b7280;font-size:14px">Submitted at ${escapeHtml(submittedAt)}${respondentEmail ? ` · ${escapeHtml(respondentEmail)}` : ''}</p>
<table style="width:100%;border-collapse:collapse;border:1px solid #e5e7eb;border-radius:8px">${rowsHtml}</table>
</body></html>`;

  const textLines = [
    `New form submission: ${cleanTitle}`,
    `Submitted: ${submittedAt}`,
    ...(respondentEmail ? [`Respondent email: ${respondentEmail}`] : []),
    '',
    ...answerRows.map(
      (row) => `${row.question_title}: ${formatSubmissionAnswer(row)}`
    ),
  ];

  return {
    subject: `[Tuturuuu Forms] New response: ${cleanTitle}`.slice(0, 160),
    html,
    text: textLines.join('\n'),
  };
}

export async function runFormSubmissionActions({
  adminClient,
  request,
  form,
  definition,
  responseId,
  answerRows,
  submittedAt,
  respondentEmail,
}: {
  adminClient: TypedSupabaseClient;
  request: NextRequest;
  form: {
    id: string;
    ws_id: string;
    creator_id: string | null;
    title: string | null;
  };
  definition: FormDefinition;
  responseId: string;
  answerRows: SubmissionAnswerSummary[];
  submittedAt: string;
  respondentEmail: string | null;
}): Promise<{
  notifiedRecipients: string[];
  createdTaskId: string | null;
}> {
  const recipients = Array.from(
    new Set(
      (definition.settings.notificationEmails ?? [])
        .map((email) => email.trim().toLowerCase())
        .filter(Boolean)
    )
  ).slice(0, 5);
  const autoTask = definition.settings.autoCreateTask;
  const shouldCreateTask = Boolean(autoTask?.enabled && autoTask.listId);

  if (recipients.length === 0 && !shouldCreateTask) {
    return { notifiedRecipients: [], createdTaskId: null };
  }

  let notifiedRecipients: string[] = [];
  let createdTaskId: string | null = null;

  if (recipients.length > 0) {
    try {
      const { data: existing } = await adminClient
        .from('email_audit')
        .select('id')
        .eq('ws_id', form.ws_id)
        .eq('template_type', SUBMISSION_NOTIFICATION_TEMPLATE_TYPE)
        .eq('entity_type', SUBMISSION_NOTIFICATION_ENTITY_TYPE)
        .eq('entity_id', responseId)
        .in('status', ['pending', 'sent'])
        .limit(1)
        .maybeSingle();

      if (!existing) {
        const emailContent = buildSubmissionNotificationEmail({
          formTitle: form.title ?? definition.title,
          submittedAt,
          respondentEmail,
          answerRows,
        });
        const sendResult = await sendWorkspaceEmail(form.ws_id, {
          recipients: { to: recipients },
          content: emailContent,
          metadata: {
            userId: form.creator_id ?? undefined,
            templateType: SUBMISSION_NOTIFICATION_TEMPLATE_TYPE,
            entityType: SUBMISSION_NOTIFICATION_ENTITY_TYPE,
            entityId: responseId,
            ipAddress: extractIPFromHeaders(request.headers),
            userAgent:
              request.headers.get('user-agent')?.slice(0, 500) || undefined,
            priority: 'normal',
          },
        });
        if (sendResult.success) {
          notifiedRecipients = recipients;
        } else {
          console.error('[forms] Submission notification email failed', {
            formId: form.id,
            responseId,
            error: sendResult.error,
          });
        }
      }
    } catch (error) {
      console.error('[forms] Submission notification email threw', {
        formId: form.id,
        responseId,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }

  if (shouldCreateTask && autoTask.listId) {
    try {
      const owned = await assertWorkspaceTaskListOwned(
        adminClient,
        form.ws_id,
        autoTask.listId
      );
      if (owned) {
        const taskContent = buildSubmissionTaskContent({
          formTitle: form.title ?? definition.title,
          titlePrefix: autoTask.titlePrefix ?? '',
          submittedAt,
          respondentEmail,
          answerRows,
        });
        const { data: created, error } = await adminClient
          .from('tasks')
          .insert({
            name: taskContent.name,
            description: taskContent.description,
            creator_id: form.creator_id ?? undefined,
            list_id: autoTask.listId,
            priority: 'normal',
            sort_key: Date.now(),
            created_at: submittedAt,
          })
          .select('id')
          .single();

        if (error) {
          console.error('[forms] Auto-create task failed', {
            formId: form.id,
            responseId,
            listId: autoTask.listId,
            error: error.message,
          });
        } else if (created?.id) {
          createdTaskId = created.id;
        }
      } else {
        console.warn('[forms] Skipped auto-create task for unowned list', {
          formId: form.id,
          wsId: form.ws_id,
          listId: autoTask.listId,
        });
      }
    } catch (error) {
      console.error('[forms] Auto-create task threw', {
        formId: form.id,
        responseId,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }

  return { notifiedRecipients, createdTaskId };
}
