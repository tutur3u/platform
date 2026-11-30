import type { TypedSupabaseClient } from '@tuturuuu/supabase';
import { prefetchBatchData } from './batch-prefetch';
import {
  processEmailWithContext,
  releaseClaimForRetry,
} from './batch-processing';
import {
  needsPostEmailReconciliation,
  POST_EMAIL_MAX_ATTEMPTS,
  POST_EMAIL_MAX_BACKLOG,
  POST_EMAIL_RECONCILIATION_REQUIRED,
} from './constants';
import { getQueueTable } from './queue-core';
import type { BatchPrefetchContext, BatchProcessResult } from './types';

export async function sendPostEmailImmediately(
  sbAdmin: TypedSupabaseClient,
  {
    wsId,
    groupId,
    postId,
    userId,
    senderPlatformUserId,
    beforeClaim,
  }: {
    wsId: string;
    groupId: string;
    postId: string;
    userId: string;
    senderPlatformUserId: string;
    beforeClaim?: () => Promise<void>;
  }
): Promise<BatchProcessResult> {
  const now = new Date().toISOString();

  const queue = getQueueTable(sbAdmin);
  const findQueueRow = () =>
    queue.select('*').eq('post_id', postId).eq('user_id', userId).maybeSingle();
  const { data: existingRow, error: existingRowError } = await findQueueRow();
  if (existingRowError) throw existingRowError;

  if (existingRow && needsPostEmailReconciliation(existingRow)) {
    return { id: existingRow.id, status: 'reconciliation_required' };
  }
  if (
    existingRow &&
    (existingRow.status === 'processing' ||
      existingRow.attempt_count >= POST_EMAIL_MAX_ATTEMPTS)
  ) {
    return { id: existingRow.id, status: existingRow.status };
  }

  if (existingRow?.status !== 'queued') {
    const { count, error: countError } = await queue
      .select('id', { count: 'exact', head: true })
      .eq('ws_id', wsId)
      .in('status', ['queued', 'processing']);
    if (countError) throw countError;
    if ((count ?? 0) >= POST_EMAIL_MAX_BACKLOG) {
      throw new Error('post_email_backlog_full');
    }
  }

  await beforeClaim?.();

  const claim = {
    ws_id: wsId,
    group_id: groupId,
    post_id: postId,
    user_id: userId,
    sender_platform_user_id: senderPlatformUserId,
    status: 'processing',
    batch_id: crypto.randomUUID(),
    attempt_count: existingRow?.attempt_count ?? 0,
    last_error: null,
    blocked_reason: null,
    claimed_at: now,
    last_attempt_at: now,
    sent_at: null,
    cancelled_at: null,
    sent_email_id: null,
  };
  const { data, error } = await (
    existingRow
      ? queue
          .update(claim)
          .eq('id', existingRow.id)
          .eq('status', existingRow.status)
          .eq('attempt_count', existingRow.attempt_count)
          .lt('attempt_count', POST_EMAIL_MAX_ATTEMPTS)
          .or(
            `last_error.is.null,last_error.neq.${POST_EMAIL_RECONCILIATION_REQUIRED}`
          )
      : queue.upsert(claim, {
          onConflict: 'post_id,user_id',
          ignoreDuplicates: true,
        })
  ).select('*');
  if (error) throw error;

  const queueRow = data?.[0];
  if (!queueRow) {
    const { data: current, error: currentError } = await findQueueRow();
    if (currentError) throw currentError;
    if (!current) throw new Error('Could not claim lesson email');
    return {
      id: current.id,
      status: needsPostEmailReconciliation(current)
        ? 'reconciliation_required'
        : current.status,
    };
  }

  let prefetch: BatchPrefetchContext;
  try {
    prefetch = await prefetchBatchData(sbAdmin, [queueRow]);
  } catch (error) {
    return releaseClaimForRetry(sbAdmin, queueRow, error);
  }
  return processEmailWithContext(sbAdmin, queueRow, prefetch);
}
