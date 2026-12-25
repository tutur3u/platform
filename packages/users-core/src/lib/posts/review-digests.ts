import type { TypedSupabaseClient } from '@tuturuuu/supabase/types';
import { postReviewDigest } from '../post-review-digest';

type Row = {
  has_check: boolean;
  is_completed: boolean | null;
  notes: string | null;
  post_content: string | null;
  post_id: string | null;
  post_title: string | null;
  user_id: string;
};

/**
 * What identifies the content of each listed row when it is approved. The parts
 * the list shows come from the row itself; the rest is read after it.
 */
export async function loadReviewDigests(
  sbAdmin: TypedSupabaseClient,
  rows: Row[]
): Promise<(row: Row) => string | undefined> {
  const checked = rows.filter((row) => row.has_check && row.post_id);
  if (checked.length === 0) return () => undefined;
  const postIds = [...new Set(checked.map((row) => row.post_id as string))];
  const privateDb = sbAdmin.schema('private');
  const [posts, checks] = await Promise.all([
    privateDb
      .from('user_group_posts')
      .select('id, notes, homework_content')
      .in('id', postIds),
    privateDb
      .from('user_group_post_checks')
      .select('post_id, user_id, homework_results')
      .in('post_id', postIds)
      .in('user_id', [...new Set(checked.map((row) => row.user_id))]),
  ]);
  if (posts.error) throw posts.error;
  if (checks.error) throw checks.error;
  const postById = new Map(posts.data.map((post) => [post.id, post]));
  const resultsByRow = new Map(
    checks.data.map((check) => [
      `${check.post_id}:${check.user_id}`,
      check.homework_results,
    ])
  );
  return (row) => {
    const post = row.has_check && postById.get(row.post_id ?? '');
    if (!post) return undefined;
    return postReviewDigest(
      { ...post, content: row.post_content, title: row.post_title },
      {
        homework_results: resultsByRow.get(`${row.post_id}:${row.user_id}`),
        is_completed: row.is_completed,
        notes: row.notes,
      }
    );
  };
}
