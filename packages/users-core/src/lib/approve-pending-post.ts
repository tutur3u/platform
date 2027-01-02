import type { TypedSupabaseClient } from '@tuturuuu/supabase/types';
import { CONTACTS_EDUCATION_EXTRAS } from './education-extras';

export type PendingPost = {
  post_approval_status: string;
  review_revision: number;
};

/**
 * Approves the class post whose result is being approved, because the approver
 * decides on the two together. Call it before approving the result, so that a
 * result is never approved while its post stays pending. This belongs to the
 * expanded education features: without them, approving a result leaves its post
 * as it is.
 *
 * Only a pending post changes: a rejected one needs its own decision. Returns
 * false when the post changed after it was read, and nothing may be approved.
 */
export async function approvePendingPost(
  sbAdmin: TypedSupabaseClient,
  postId: string,
  post: PendingPost,
  actorWorkspaceUserId: string
): Promise<boolean> {
  if (!CONTACTS_EDUCATION_EXTRAS || post.post_approval_status !== 'PENDING') {
    return true;
  }
  const posts = () => sbAdmin.schema('private').from('user_group_posts');
  const { data, error } = await posts()
    .update({
      approved_at: new Date().toISOString(),
      approved_by: actorWorkspaceUserId,
      post_approval_status: 'APPROVED',
      rejected_at: null,
      rejected_by: null,
      rejection_reason: null,
    })
    .eq('id', postId)
    .eq('post_approval_status', 'PENDING')
    .eq('review_revision', post.review_revision)
    .select('id');
  if (error) throw error;
  if (data.length > 0) return true;

  // Approving another student's result may have approved the same content. That
  // is exactly one revision later; an edit in between would make it more.
  const { data: current, error: readError } = await posts()
    .select('post_approval_status, review_revision')
    .eq('id', postId)
    .maybeSingle();
  if (readError) throw readError;
  return (
    current?.post_approval_status === 'APPROVED' &&
    current.review_revision === post.review_revision + 1
  );
}

/**
 * The same for many pending results: approves each post once and returns the
 * results that can be approved. One whose post changed stays pending.
 */
export async function approvePendingPosts<
  T extends { post_id: string; user_group_posts: PendingPost },
>(
  sbAdmin: TypedSupabaseClient,
  results: T[],
  actorWorkspaceUserId: string
): Promise<T[]> {
  const approved = new Map<string, boolean>();
  for (const { post_id, user_group_posts } of results) {
    if (approved.has(post_id)) continue;
    approved.set(
      post_id,
      await approvePendingPost(
        sbAdmin,
        post_id,
        user_group_posts,
        actorWorkspaceUserId
      )
    );
  }
  return results.filter(({ post_id }) => approved.get(post_id));
}
