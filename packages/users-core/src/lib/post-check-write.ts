import type { TypedSupabaseClient } from '@tuturuuu/supabase/types';
import type { Database } from '@tuturuuu/types';
import {
  type HomeworkResults,
  isHomeworkCompleted,
  matchHomeworkResults,
  readHomeworkItems,
} from './post-homework';

type CheckWrite = Pick<
  Database['private']['Tables']['user_group_post_checks']['Insert'],
  'post_id' | 'user_id' | 'is_completed'
> &
  Partial<
    Pick<
      Database['private']['Tables']['user_group_post_checks']['Insert'],
      'notes' | 'homework_results'
    >
  >;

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
  // union so a completion-only write never blanks an existing note or result.
  const batches = [
    [false, false],
    [true, false],
    [false, true],
    [true, true],
  ].map(([notes, results]) =>
    checks
      .filter(
        (check) =>
          (check.notes !== undefined) === notes &&
          (check.homework_results !== undefined) === results
      )
      .map(({ post_id, user_id, is_completed, ...rest }) => ({
        post_id,
        user_id,
        is_completed,
        ...(notes ? { notes: rest.notes } : {}),
        ...(results ? { homework_results: rest.homework_results } : {}),
      }))
  );

  for (const batch of batches) {
    if (batch.length === 0) continue;
    const { error } = await client
      .schema('private')
      .from('user_group_post_checks')
      .upsert(batch, { onConflict: 'post_id,user_id' });
    if (error) return { error };
  }
  return { error: null };
}
