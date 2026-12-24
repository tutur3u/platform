import type { TypedSupabaseClient } from '@tuturuuu/supabase/types';
import type { Database } from '@tuturuuu/types';
import { CHECK_APPROVAL_RESET } from './post-approval-reset';
import {
  type HomeworkResults,
  isHomeworkCompleted,
  matchHomeworkResults,
  readHomeworkItems,
} from './post-homework';

type CheckRow =
  Database['private']['Tables']['user_group_post_checks']['Insert'];
type CheckWrite = Pick<CheckRow, 'post_id' | 'user_id' | 'is_completed'> &
  Partial<Pick<CheckRow, 'notes' | 'homework_results'>> & {
    /** Puts the saved check back to pending in the same write. */
    reset_approval?: boolean;
  };

/**
 * Homework results decide the check's single tick: it is complete when every
 * item of the post is. Checks without results pass through unchanged. `null`
 * means a result does not fit the post's items.
 */
export async function resolveHomeworkChecks<
  T extends {
    homework_results?: HomeworkResults | undefined;
    is_completed: boolean;
  },
>(client: TypedSupabaseClient, postId: string, checks: T[]) {
  if (checks.every((check) => check.homework_results === undefined)) {
    return { checks, error: null };
  }
  const { data, error } = await client
    .schema('private')
    .from('user_group_posts')
    .select('homework_content')
    .eq('id', postId)
    .single();
  if (error) return { checks: null, error };
  const items = readHomeworkItems(data.homework_content);
  const resolved: T[] = [];
  for (const check of checks) {
    if (check.homework_results === undefined || items.length === 0) {
      const { homework_results: _unused, ...rest } = check;
      resolved.push(rest as T);
      continue;
    }
    const results = matchHomeworkResults(items, check.homework_results);
    if (!results) return { checks: null, error: null };
    resolved.push({
      ...check,
      homework_results: results,
      is_completed: isHomeworkCompleted(items, results),
    });
  }
  return { checks: resolved, error: null };
}

export async function upsertPostChecks(
  client: TypedSupabaseClient,
  checks: CheckWrite[]
) {
  // PostgREST uses the union of batch columns. Keep omitted columns out of that
  // union so a completion-only write never blanks an existing note or result,
  // and an approval is only reset for the checks that ask for it.
  const batches = new Map<string, object[]>();
  for (const check of checks) {
    const { post_id, user_id, is_completed, notes, homework_results } = check;
    const row = {
      post_id,
      user_id,
      is_completed,
      ...(notes === undefined ? {} : { notes }),
      ...(homework_results === undefined ? {} : { homework_results }),
      ...(check.reset_approval ? CHECK_APPROVAL_RESET : {}),
    };
    const columns = Object.keys(row).join();
    batches.set(columns, [...(batches.get(columns) ?? []), row]);
  }

  for (const batch of batches.values()) {
    const { error } = await client
      .schema('private')
      .from('user_group_post_checks')
      .upsert(batch as CheckRow[], { onConflict: 'post_id,user_id' });
    if (error) return { error };
  }
  return { error: null };
}
