import 'server-only';

import { createAdminClient } from '@tuturuuu/supabase/next/server';
import type { UserGroupPost } from '@tuturuuu/types/db';
import type {
  GroupPostRecipientRow,
  GroupPostStatusSummaryRow,
} from '@tuturuuu/users-core/lib/group-post-recipient-types';
import {
  type HomeworkReview,
  HomeworkReviewSchema,
} from '@tuturuuu/users-core/lib/homework-hand-in';
import {
  type HomeworkResults,
  readHomeworkResults,
} from '@tuturuuu/users-core/lib/post-homework';
import { normalizeAvatarImageSrc } from '@tuturuuu/utils/avatar-url';
import { notFound } from 'next/navigation';

export interface SearchParams {
  q?: string;
  page?: string;
  pageSize?: string;
  excludedGroups?: string | string[];
}

type PostStatusRpcArgs = {
  p_group_id: string;
  p_post_id: string;
  p_ws_id: string;
};

type RecipientRowsRpcArgs = PostStatusRpcArgs & {
  p_q?: string;
};

type PrivateUserGroupPostRpc = {
  (
    fn: 'get_user_group_post_status_summary',
    args: PostStatusRpcArgs
  ): Promise<{ data: GroupPostStatusSummaryRow[] | null; error: unknown }>;
  (
    fn: 'get_user_group_post_recipient_rows',
    args: RecipientRowsRpcArgs
  ): Promise<{ data: GroupPostRecipientRow[] | null; error: unknown }>;
};

type PrivateUserGroupPostClient = {
  rpc: PrivateUserGroupPostRpc;
};

export async function getPostData(
  wsId: string,
  groupId: string,
  postId: string
): Promise<UserGroupPost> {
  const sbAdmin = await createAdminClient();
  const { data, error } = await sbAdmin
    .schema('private')
    .from('user_group_posts')
    .select(`
      *,
      workspace_user_groups!inner(ws_id)
    `)
    .eq('id', postId)
    .eq('workspace_user_groups.ws_id', wsId)
    .eq('group_id', groupId)
    .maybeSingle();
  if (error) throw error;
  if (!data) notFound();
  return data as UserGroupPost;
}

export type HandedIn = {
  /** When each student's work was handed in, by student. */
  times: Record<string, string>;
  /** The questions that hold work, which stay in the homework. */
  items: string[];
  /** The marks last returned, by student. */
  returns: Record<string, { at: string; review: HomeworkReview }>;
  timeZone: string;
};

/** What families handed in for a post. */
export async function getHandedIn(
  wsId: string,
  postId: string
): Promise<HandedIn> {
  const sbAdmin = await createAdminClient();
  const [work, workspace] = await Promise.all([
    sbAdmin
      .schema('private')
      .from('homework_submissions')
      .select(
        'contact_id, submitted_at, answers_content, returned_at, review_content'
      )
      .eq('ws_id', wsId)
      .eq('post_id', postId)
      .not('submitted_at', 'is', null),
    sbAdmin.from('workspaces').select('timezone').eq('id', wsId).maybeSingle(),
  ]);
  if (workspace.error) throw workspace.error;
  // The table follows the app in a release; until then nothing is handed in.
  if (work.error && !['PGRST205', '42P01', '42703'].includes(work.error.code)) {
    throw work.error;
  }
  const rows = work.data ?? [];
  const zone = workspace.data?.timezone;
  return {
    times: Object.fromEntries(
      rows.flatMap((row) =>
        row.submitted_at ? [[row.contact_id, row.submitted_at]] : []
      )
    ),
    returns: Object.fromEntries(
      rows.flatMap(({ contact_id, returned_at, review_content }) => {
        const review = HomeworkReviewSchema.safeParse(review_content).data;
        return returned_at && review
          ? [[contact_id, { at: returned_at, review }]]
          : [];
      })
    ),
    items: [
      ...new Set(rows.flatMap((row) => Object.keys(row.answers_content ?? {}))),
    ],
    timeZone: zone && zone !== 'auto' ? zone : 'Asia/Ho_Chi_Minh',
  };
}

export async function getGroupData(wsId: string, groupId: string) {
  const sbAdmin = await createAdminClient();
  const { data, error } = await sbAdmin
    .from('workspace_user_groups')
    .select('*')
    .eq('ws_id', wsId)
    .eq('id', groupId)
    .maybeSingle();
  if (error) throw error;
  if (!data) notFound();
  return data;
}

export async function getPostStatus(
  wsId: string,
  groupId: string,
  postId: string
) {
  const sbAdmin = await createAdminClient();
  const privateDb = sbAdmin.schema(
    'private'
  ) as unknown as PrivateUserGroupPostClient;
  const { data, error } = await privateDb.rpc(
    'get_user_group_post_status_summary',
    {
      p_group_id: groupId,
      p_post_id: postId,
      p_ws_id: wsId,
    }
  );

  if (error) {
    throw error;
  }

  const summary = data?.[0] as GroupPostStatusSummaryRow | undefined;

  return {
    approvals: {
      approved: Number(summary?.approved_count ?? 0),
      pending: Number(summary?.pending_approval_count ?? 0),
      rejected: Number(summary?.rejected_count ?? 0),
    },
    completed: Number(summary?.completed_count ?? 0),
    count: Number(summary?.total_count ?? 0),
    delivery_failed: Number(summary?.delivery_failed_count ?? 0),
    incomplete: Number(summary?.incomplete_count ?? 0),
    missing_check: Number(summary?.missing_check_count ?? 0),
    processing: Number(summary?.processing_stage_count ?? 0),
    queued: Number(summary?.queued_stage_count ?? 0),
    sent: Number(summary?.sent_stage_count ?? 0),
    undeliverable: Number(summary?.undeliverable_count ?? 0),
  };
}

export async function getRecipientRows(
  wsId: string,
  groupId: string,
  postId: string,
  { q }: SearchParams = {},
  withHomework = false
) {
  const sbAdmin = await createAdminClient();
  const privateDb = sbAdmin.schema(
    'private'
  ) as unknown as PrivateUserGroupPostClient;
  const { data, error } = await privateDb.rpc(
    'get_user_group_post_recipient_rows',
    {
      p_group_id: groupId,
      p_post_id: postId,
      p_q: q ?? undefined,
      p_ws_id: wsId,
    }
  );

  if (error) {
    throw error;
  }

  const results = new Map<string, HomeworkResults>();
  if (withHomework) {
    const checks = await sbAdmin
      .schema('private')
      .from('user_group_post_checks')
      .select('user_id, homework_results')
      .eq('post_id', postId);
    if (checks.error) throw checks.error;
    for (const check of checks.data) {
      results.set(check.user_id, readHomeworkResults(check.homework_results));
    }
  }

  return (data ?? []).map((recipient) => ({
    ...recipient,
    ...(withHomework
      ? { homework_results: results.get(recipient.user_id) ?? {} }
      : {}),
    user_avatar_url: normalizeAvatarImageSrc(recipient.user_avatar_url) ?? null,
  })) as GroupPostRecipientRow[];
}
