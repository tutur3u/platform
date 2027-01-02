import type { TypedSupabaseClient } from '@tuturuuu/supabase/types';
import type { Database } from '@tuturuuu/types';

import { CONTACTS_EDUCATION_EXTRAS } from './education-extras';

type Tables = Database['private']['Tables'];
type PostPatch = Pick<
  Tables['user_group_posts']['Update'],
  | 'title'
  | 'content'
  | 'notes'
  | 'homework_content'
  | 'formatted_content'
  | 'homework_details_content'
>;
type CheckEdit = {
  user_id: string;
  is_completed: boolean;
  notes?: string | null;
  homework_results?: unknown;
};

const POST_FIELDS = [
  'title',
  'content',
  'notes',
  'homework_content',
  'formatted_content',
  'homework_details_content',
] as const;
const CHECK_FIELDS = ['is_completed', 'notes', 'homework_results'] as const;

/** Written with the edit itself, so new text is never saved as approved. */
const NO_DECISION = {
  approved_at: null,
  approved_by: null,
  rejected_at: null,
  rejected_by: null,
  rejection_reason: null,
};
export const CHECK_APPROVAL_RESET = {
  approval_status: 'PENDING' as const,
  ...NO_DECISION,
};

/** Equal JSON whatever the key order; Postgres reorders `jsonb` keys. */
function stable(value: unknown): string {
  return JSON.stringify(value, (_key, item) =>
    item && typeof item === 'object' && !Array.isArray(item)
      ? Object.fromEntries(
          Object.entries(item).sort(([a], [b]) => (a < b ? -1 : 1))
        )
      : item
  );
}

function hasChanged(
  fields: readonly string[],
  saved: object,
  next: object
): boolean {
  return fields.some((field) => {
    const value: unknown = Reflect.get(next, field);
    if (value === undefined) return false;
    // An empty text and no text read the same.
    return stable(value || null) !== stable(Reflect.get(saved, field) || null);
  });
}

export async function cancelQueuedPostEmails(
  sbAdmin: TypedSupabaseClient,
  postId: string,
  userIds: string[]
) {
  const { error } = await sbAdmin
    .from('post_email_queue')
    .update({
      batch_id: null,
      cancelled_at: new Date().toISOString(),
      claimed_at: null,
      status: 'cancelled',
    })
    .eq('post_id', postId)
    .in('status', ['queued', 'failed', 'blocked'])
    .in('user_id', userIds);

  if (error) throw error;
}

interface EditScope {
  /** Applies the reset wherever Contacts' education extras are off too. */
  always?: boolean;
  canApprove: boolean;
  postId: string;
  wsId: string;
}

/** Approval is on unless the workspace turned it off. */
async function needsApproval(
  sbAdmin: TypedSupabaseClient,
  { always = CONTACTS_EDUCATION_EXTRAS, canApprove, wsId }: EditScope
) {
  if (!always || canApprove) return false;
  const { data, error } = await sbAdmin
    .from('workspace_configs')
    .select('value')
    .eq('ws_id', wsId)
    .eq('id', 'ENABLE_POST_APPROVAL')
    .maybeSingle();
  if (error) throw error;
  return (data?.value ?? 'true') === 'true';
}

/**
 * The columns to save with a post edit. When the editor cannot approve posts, a
 * change to the content puts the post and every student's result for it back to
 * pending, because approvers decide on the content and the result together.
 */
export async function withPostApprovalReset(
  sbAdmin: TypedSupabaseClient,
  scope: EditScope,
  patch: PostPatch
): Promise<Tables['user_group_posts']['Update']> {
  if (!(await needsApproval(sbAdmin, scope))) {
    return patch;
  }
  const privateDb = sbAdmin.schema('private');
  const { data: saved, error } = await privateDb
    .from('user_group_posts')
    .select('*')
    .eq('id', scope.postId)
    .maybeSingle();
  if (error) throw error;
  if (!saved || !hasChanged(POST_FIELDS, saved, patch)) return patch;

  const { data: reset, error: resetError } = await privateDb
    .from('user_group_post_checks')
    .update(CHECK_APPROVAL_RESET)
    .eq('post_id', scope.postId)
    .in('approval_status', ['APPROVED', 'REJECTED'])
    .select('user_id');
  if (resetError) throw resetError;
  if (reset.length > 0) {
    await cancelQueuedPostEmails(
      sbAdmin,
      scope.postId,
      reset.map((check) => check.user_id)
    );
  }
  return { ...patch, post_approval_status: 'PENDING', ...NO_DECISION };
}

/**
 * Marks the results whose approval ends with this write: those that change
 * while the editor cannot approve posts. Results saved for the first time are
 * pending already.
 */
export async function withCheckApprovalReset<T extends CheckEdit>(
  sbAdmin: TypedSupabaseClient,
  scope: EditScope,
  checks: T[]
): Promise<Array<T & { reset_approval?: true }>> {
  if (!(await needsApproval(sbAdmin, scope))) {
    return checks;
  }
  const { data, error } = await sbAdmin
    .schema('private')
    .from('user_group_post_checks')
    .select('user_id, is_completed, notes, homework_results, approval_status')
    .eq('post_id', scope.postId)
    .in(
      'user_id',
      checks.map((check) => check.user_id)
    );
  if (error) throw error;

  const saved = new Map(data.map((check) => [check.user_id, check]));
  const marked = checks.map((check) => {
    const before = saved.get(check.user_id);
    return before &&
      before.approval_status !== 'SKIPPED' &&
      hasChanged(CHECK_FIELDS, before, check)
      ? { ...check, reset_approval: true as const }
      : check;
  });
  const changed = marked.flatMap((check) =>
    'reset_approval' in check ? [check.user_id] : []
  );
  if (changed.length > 0) {
    await cancelQueuedPostEmails(sbAdmin, scope.postId, changed);
  }
  return marked;
}
