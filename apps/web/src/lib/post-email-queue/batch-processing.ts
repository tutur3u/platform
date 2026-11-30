import type { SendEmailResult } from '@tuturuuu/email-service';
import type { TypedSupabaseClient } from '@tuturuuu/supabase';
import type { Database } from '@tuturuuu/types/db';
import { resolveUserFullName } from '@tuturuuu/utils/name-helper';
import { createEmailUnsubscribeUrl } from '@/lib/email-unsubscribe';
import { prefetchBatchData } from './batch-prefetch';
import {
  buildPostEmailAgeSkipReason,
  getPostEmailMaxAgeCutoff,
  POST_EMAIL_MAX_ATTEMPTS,
  POST_EMAIL_RECONCILIATION_REQUIRED,
} from './constants';
import { formatPostEmailSubjectDate } from './date-formatting';
import { isWorkspaceUserInactiveForPostEmail } from './eligibility';
import { getQueueTable } from './queue-core';
import { renderPostEmail } from './render-post-email';
import type {
  BatchPrefetch,
  BatchPrefetchContext,
  BatchProcessResult,
  BatchSourceInfo,
  PostEmailQueueRow,
  PostSendContext,
  PrefetchedSentEmail,
  QueueClaimedRow,
  QueueClaimUpdate,
  QueuePatch,
} from './types';
import {
  isValidEmailAddress,
  prioritizePostEmailQueueBatch,
  processWithConcurrency,
} from './utils';

function getErrorName(error: unknown): string {
  return error instanceof Error ? error.name : typeof error;
}

export function buildPostEmailSubject(
  createdAt: string,
  username: string,
  workspaceTimezone?: string | null
): string {
  return `Easy Center | Báo cáo tiến độ ngày ${formatPostEmailSubjectDate(createdAt, workspaceTimezone)} của ${username}`;
}

function createPostUserKey(postId: string, userId: string): string {
  return `${postId}:${userId}`;
}

function createPostRecipientKey(postId: string, email: string): string {
  return `${postId}:${email.trim().toLowerCase()}`;
}

async function markQueueRow(
  sbAdmin: TypedSupabaseClient,
  queueId: PostEmailQueueRow['id'],
  patch: QueuePatch,
  expectedClaim?: Pick<PostEmailQueueRow, 'batch_id' | 'claimed_at'>
): Promise<boolean> {
  let query = getQueueTable(sbAdmin).update(patch).eq('id', queueId);

  if (expectedClaim) {
    query = query.eq('status', 'processing');
    query = expectedClaim.batch_id
      ? query.eq('batch_id', expectedClaim.batch_id)
      : query.is('batch_id', null);
    query = expectedClaim.claimed_at
      ? query.eq('claimed_at', expectedClaim.claimed_at)
      : query.is('claimed_at', null);
  }

  const { data, error } = await query.select('id');
  if (error) throw error;

  return (data?.length ?? 0) > 0;
}

async function markClaimedQueueRow(
  sbAdmin: TypedSupabaseClient,
  row: PostEmailQueueRow,
  patch: QueuePatch
): Promise<boolean> {
  return markQueueRow(sbAdmin, row.id, patch, {
    batch_id: row.batch_id,
    claimed_at: row.claimed_at,
  });
}

function queueUpdateResult(
  row: PostEmailQueueRow,
  status: BatchProcessResult['status'],
  updated: boolean
): BatchProcessResult {
  return {
    id: row.id,
    status: updated ? status : 'cancelled',
  };
}

async function isQueueRowStillClaimedForProcessing(
  sbAdmin: TypedSupabaseClient,
  row: PostEmailQueueRow
): Promise<boolean> {
  let query = getQueueTable(sbAdmin)
    .select('id')
    .eq('id', row.id)
    .eq('status', 'processing');

  query = row.batch_id
    ? query.eq('batch_id', row.batch_id)
    : query.is('batch_id', null);
  query = row.claimed_at
    ? query.eq('claimed_at', row.claimed_at)
    : query.is('claimed_at', null);

  const { data, error } = await query.maybeSingle();
  if (error) throw error;

  return Boolean(data?.id);
}

async function getExistingSentEmailRecord(
  sbAdmin: TypedSupabaseClient,
  {
    postId,
    userId,
  }: {
    postId: PostEmailQueueRow['post_id'];
    userId: PostEmailQueueRow['user_id'];
  }
): Promise<PrefetchedSentEmail | null> {
  const { data, error } = await sbAdmin
    .from('sent_emails')
    .select('id, created_at')
    .eq('post_id', postId)
    .eq('receiver_id', userId)
    .order('created_at', { ascending: true })
    .limit(1);

  if (error) throw error;

  const existingRecord = data?.[0];
  if (!existingRecord) return null;

  return {
    id: existingRecord.id,
    created_at: existingRecord.created_at,
  };
}

async function persistSentEmailRecord(
  sbAdmin: TypedSupabaseClient,
  {
    htmlContent,
    postId,
    recipientEmail,
    senderPlatformUserId,
    sourceInfo,
    subject,
    userId,
    wsId,
  }: {
    htmlContent: string;
    postId: PostEmailQueueRow['post_id'];
    recipientEmail: string;
    senderPlatformUserId: string;
    sourceInfo: BatchSourceInfo;
    subject: string;
    userId: PostEmailQueueRow['user_id'];
    wsId: PostEmailQueueRow['ws_id'];
  }
): Promise<PrefetchedSentEmail> {
  const existingRecord = await getExistingSentEmailRecord(sbAdmin, {
    postId,
    userId,
  });
  if (existingRecord) return existingRecord;

  const sentEmailInsert: Database['public']['Tables']['sent_emails']['Insert'] =
    {
      post_id: postId,
      ws_id: wsId,
      sender_id: senderPlatformUserId,
      receiver_id: userId,
      email: recipientEmail,
      subject,
      content: htmlContent,
      source_name: sourceInfo.source_name,
      source_email: sourceInfo.source_email,
    };

  const { data: sentEmail, error: sentInsertError } = await sbAdmin
    .from('sent_emails')
    .insert(sentEmailInsert)
    .select('id, created_at')
    .single();

  if (sentInsertError) throw sentInsertError;

  return {
    id: sentEmail.id,
    created_at: sentEmail.created_at,
  };
}

async function linkSentEmailToCheck(
  sbAdmin: TypedSupabaseClient,
  {
    postId,
    sentEmailId,
    userId,
  }: {
    postId: PostEmailQueueRow['post_id'];
    sentEmailId: string;
    userId: PostEmailQueueRow['user_id'];
  }
): Promise<void> {
  const { error: checkUpdateError } = await sbAdmin
    .schema('private')
    .from('user_group_post_checks')
    .update({ email_id: sentEmailId })
    .eq('post_id', postId)
    .eq('user_id', userId);

  if (checkUpdateError) throw checkUpdateError;
}

function buildSentEmailPersistenceWarning(
  error: unknown,
  details?: {
    auditId?: string;
    messageId?: string;
  }
): string {
  const message =
    error instanceof Error
      ? error.message
      : 'Unknown sent email persistence error';
  const suffix = [details?.auditId, details?.messageId]
    .filter(Boolean)
    .join(', ');

  if (!suffix) {
    return `Delivery accepted by provider, but local sent email persistence failed: ${message}`;
  }

  return `Delivery accepted by provider, but local sent email persistence failed (${suffix}): ${message}`;
}

function buildPostSendContextFromPrefetch(
  queueRow: PostEmailQueueRow,
  prefetch: BatchPrefetch
): PostSendContext | null {
  const post = prefetch.posts.get(queueRow.post_id);
  if (
    !post ||
    post.ws_id !== queueRow.ws_id ||
    post.group_id !== queueRow.group_id
  )
    return null;

  const check = prefetch.checks.get(`${queueRow.post_id}:${queueRow.user_id}`);
  if (
    !check ||
    check.user?.ws_id !== queueRow.ws_id ||
    check.is_completed === null ||
    check.approval_status !== 'APPROVED'
  ) {
    return null;
  }

  if (!isValidEmailAddress(check.user?.email)) {
    return null;
  }

  if (isWorkspaceUserInactiveForPostEmail(check.user)) {
    return null;
  }

  return {
    post,
    recipient: {
      id: check.user_id,
      email: check.user.email,
      username: resolveUserFullName(check.user),
      notes: check.notes,
      is_completed: check.is_completed,
    },
  };
}

export async function processEmailWithContext(
  sbAdmin: TypedSupabaseClient,
  row: PostEmailQueueRow,
  prefetch: BatchPrefetchContext,
  onProviderStarted?: () => void
): Promise<BatchProcessResult> {
  const context = buildPostSendContextFromPrefetch(row, prefetch);

  if (!context) {
    const post = prefetch.posts.get(row.post_id);
    const isOld = Boolean(post && post.created_at < getPostEmailMaxAgeCutoff());

    const nextStatus = isOld ? 'skipped' : 'cancelled';
    const updated = await markClaimedQueueRow(sbAdmin, row, {
      status: isOld ? 'skipped' : 'cancelled',
      batch_id: row.batch_id,
      cancelled_at: new Date().toISOString(),
      last_error: isOld
        ? buildPostEmailAgeSkipReason()
        : 'Post is no longer approved or recipient is no longer eligible.',
    });

    return queueUpdateResult(row, nextStatus, updated);
  }

  const existingSentEmail = prefetch.existingSentEmails.get(
    createPostUserKey(row.post_id, row.user_id)
  );

  if (existingSentEmail) {
    const updated = await markClaimedQueueRow(sbAdmin, row, {
      status: 'sent',
      batch_id: row.batch_id,
      sent_at: existingSentEmail.created_at,
      sent_email_id: existingSentEmail.id,
      last_error: null,
      blocked_reason: null,
    });

    return queueUpdateResult(row, 'sent', updated);
  }

  const existingSentAudit = prefetch.existingSentEmailAudits.get(
    createPostRecipientKey(row.post_id, context.recipient.email)
  );

  if (existingSentAudit) {
    let recoveredSentEmail: PrefetchedSentEmail | null = null;
    let recoveryWarning: string | null = null;

    if (existingSentAudit.html_content) {
      try {
        recoveredSentEmail = await persistSentEmailRecord(sbAdmin, {
          htmlContent: existingSentAudit.html_content,
          postId: row.post_id,
          recipientEmail: context.recipient.email,
          senderPlatformUserId:
            existingSentAudit.sender_platform_user_id ??
            row.sender_platform_user_id,
          sourceInfo: {
            source_email: existingSentAudit.source_email,
            source_name: existingSentAudit.source_name,
          },
          subject: existingSentAudit.subject,
          userId: row.user_id,
          wsId: row.ws_id,
        });

        await linkSentEmailToCheck(sbAdmin, {
          postId: row.post_id,
          sentEmailId: recoveredSentEmail.id,
          userId: row.user_id,
        });
      } catch (error) {
        recoveryWarning = buildSentEmailPersistenceWarning(error, {
          auditId: existingSentAudit.id,
        });
      }
    } else {
      recoveryWarning =
        'Delivery was recovered from email audit, but the sent email history row could not be rebuilt automatically.';
    }

    const updated = await markClaimedQueueRow(sbAdmin, row, {
      status: 'sent',
      batch_id: row.batch_id,
      sent_at: existingSentAudit.sent_at ?? existingSentAudit.created_at,
      sent_email_id: recoveredSentEmail?.id ?? null,
      last_error: recoveryWarning,
      blocked_reason: null,
    });

    return queueUpdateResult(row, 'sent', updated);
  }

  if (
    prefetch.blockedRecipientEmails.has(context.recipient.email.toLowerCase())
  ) {
    const updated = await markClaimedQueueRow(sbAdmin, row, {
      status: 'skipped',
      batch_id: row.batch_id,
      blocked_reason: 'blacklist',
      last_error: 'Blocked: blacklist',
    });
    return queueUpdateResult(row, 'skipped', updated);
  }

  const emailService = prefetch.emailServices.get(row.ws_id);
  if (!emailService) {
    const updated = await markClaimedQueueRow(sbAdmin, row, {
      status: 'failed',
      batch_id: row.batch_id,
      blocked_reason: null,
      last_error: `Email service unavailable for workspace ${row.ws_id}`,
    });
    return queueUpdateResult(row, 'failed', updated);
  }

  const sourceInfo = prefetch.sourceInfos.get(row.ws_id);
  if (!sourceInfo) {
    const updated = await markClaimedQueueRow(sbAdmin, row, {
      status: 'failed',
      batch_id: row.batch_id,
      blocked_reason: null,
      last_error: `Email source unavailable for workspace ${row.ws_id}`,
    });
    return queueUpdateResult(row, 'failed', updated);
  }

  const workspaceTimezone = prefetch.workspaceTimezones.get(row.ws_id) ?? null;
  const subject = buildPostEmailSubject(
    context.post.created_at,
    context.recipient.username,
    workspaceTimezone
  );
  const unsubscribeUrl = createEmailUnsubscribeUrl(context.recipient.email);

  const htmlContent = await renderPostEmail({
    post: context.post,
    groupName: context.post.group_name ?? undefined,
    username: context.recipient.username,
    isHomeworkDone: context.recipient.is_completed ?? undefined,
    notes: context.recipient.notes ?? undefined,
    timezone: workspaceTimezone,
    unsubscribeUrl,
  });

  if (!(await isQueueRowStillClaimedForProcessing(sbAdmin, row))) {
    return { id: row.id, status: 'cancelled' };
  }

  let providerStarted = false;
  const sendResult: SendEmailResult = await emailService
    .send(
      {
        recipients: { to: [context.recipient.email] },
        content: {
          subject,
          html: htmlContent,
          headers: {
            'List-Unsubscribe': `<${unsubscribeUrl}>`,
            'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
          },
        },
        metadata: {
          wsId: row.ws_id,
          userId: row.sender_platform_user_id,
          templateType: 'user-group-post',
          entityType: 'post',
          entityId: row.post_id,
          priority: 'normal',
        },
      },
      {
        beforeProviderSend: async () => {
          providerStarted = await markClaimedQueueRow(sbAdmin, row, {
            attempt_count: row.attempt_count + 1,
            last_attempt_at: new Date().toISOString(),
          });
          if (providerStarted) onProviderStarted?.();
          return providerStarted;
        },
      }
    )
    .catch((error: unknown): SendEmailResult => {
      console.error('[PostEmailQueueBatch] Delivery outcome unavailable', {
        errorName: getErrorName(error),
      });
      return providerStarted
        ? { success: false, deliveryOutcome: 'unknown' }
        : { success: false, error: 'Could not prepare lesson email delivery' };
    });

  if (
    sendResult.deliveryOutcome === 'unknown' ||
    (!sendResult.success &&
      (sendResult.deliveryOutcome === 'accepted' ||
        (providerStarted && sendResult.deliveryOutcome !== 'rejected')))
  ) {
    return holdPostEmailForReconciliation(sbAdmin, row);
  }

  if (!sendResult.success) {
    const blockedRecipient = sendResult.blockedRecipients?.[0];
    const rateLimit = sendResult.rateLimitInfo;

    if (blockedRecipient) {
      const updated = await markClaimedQueueRow(sbAdmin, row, {
        status: 'skipped',
        batch_id: row.batch_id,
        blocked_reason: blockedRecipient.reason ?? null,
        last_error: `Blocked: ${blockedRecipient.reason ?? 'recipient blocked'}`,
      });
      return queueUpdateResult(row, 'skipped', updated);
    }

    const deferred =
      rateLimit?.limit !== 0 &&
      (rateLimit?.limitType === 'workspace_minute' ||
        rateLimit?.limitType === 'user_minute');
    const status = deferred ? 'queued' : 'failed';
    const updated = await markClaimedQueueRow(sbAdmin, row, {
      status,
      batch_id: row.batch_id,
      blocked_reason: null,
      last_error: deferred
        ? null
        : (rateLimit?.reason ?? sendResult.error ?? 'Unknown send failure'),
    }).catch((error: unknown) => {
      if (!providerStarted) throw error;
      console.error('[PostEmailQueueBatch] Could not record delivery failure', {
        errorName: getErrorName(error),
      });
      return null;
    });
    if (updated === null) return holdPostEmailForReconciliation(sbAdmin, row);
    return {
      ...queueUpdateResult(row, status, updated),
      ...(updated &&
        deferred && {
          rateWindow: rateLimit.limitType,
          retryAfter: rateLimit.retryAfter ?? 60,
        }),
    };
  }

  try {
    const sentEmail = await persistSentEmailRecord(sbAdmin, {
      htmlContent,
      postId: row.post_id,
      recipientEmail: context.recipient.email,
      senderPlatformUserId: row.sender_platform_user_id,
      sourceInfo,
      subject,
      userId: row.user_id,
      wsId: row.ws_id,
    });

    await linkSentEmailToCheck(sbAdmin, {
      postId: row.post_id,
      sentEmailId: sentEmail.id,
      userId: row.user_id,
    });

    const updated = await markClaimedQueueRow(sbAdmin, row, {
      status: 'sent',
      batch_id: row.batch_id,
      sent_at: new Date().toISOString(),
      sent_email_id: sentEmail.id,
      last_error: null,
      blocked_reason: null,
    });
    return updated
      ? queueUpdateResult(row, 'sent', true)
      : holdPostEmailForReconciliation(sbAdmin, row);
  } catch (error) {
    console.error('[PostEmailQueueBatch] Could not record accepted delivery', {
      errorName: getErrorName(error),
    });
    return holdPostEmailForReconciliation(sbAdmin, row);
  }
}

async function holdPostEmailForReconciliation(
  sbAdmin: TypedSupabaseClient,
  row: PostEmailQueueRow
): Promise<BatchProcessResult> {
  try {
    await markClaimedQueueRow(sbAdmin, row, {
      status: 'skipped',
      last_error: POST_EMAIL_RECONCILIATION_REQUIRED,
    });
  } catch (error) {
    console.error('[PostEmailQueueBatch] Could not record delivery hold', {
      errorName: getErrorName(error),
    });
  }
  return { id: row.id, status: 'reconciliation_required' };
}

export async function releaseClaimForRetry(
  sbAdmin: TypedSupabaseClient,
  row: PostEmailQueueRow,
  error: unknown
): Promise<BatchProcessResult> {
  console.error('[PostEmailQueueBatch] Row processing failed', {
    attemptCount: row.attempt_count,
    errorName: getErrorName(error),
    rowStatus: row.status,
  });

  try {
    const updated = await markClaimedQueueRow(sbAdmin, row, {
      status: 'failed',
      batch_id: null,
      claimed_at: null,
      blocked_reason: null,
      last_error: 'Could not prepare lesson email delivery',
    });
    return queueUpdateResult(row, 'failed', updated);
  } catch (markError) {
    console.error('[PostEmailQueueBatch] Failed to persist row failure', {
      attemptCount: row.attempt_count,
      errorName: getErrorName(markError),
      rowStatus: row.status,
    });
  }

  return {
    id: row.id,
    status: 'failed',
  };
}

export async function processPostEmailQueueBatch(
  sbAdmin: TypedSupabaseClient,
  {
    limit = 200,
    sendLimit = 50,
    concurrency = 10,
    maxDurationMs = 150_000,
  }: {
    limit?: number;
    sendLimit?: number;
    concurrency?: number;
    maxDurationMs?: number;
  } = {}
) {
  const safeLimit = Math.max(1, limit);
  const safeSendLimit = Math.max(1, sendLimit);
  const safeConcurrency = Math.max(1, Math.min(concurrency, 20));
  const startTime = Date.now();

  const { data: queuedData, error: queuedError } = await getQueueTable(sbAdmin)
    .select('*')
    .eq('status', 'queued')
    .lt('attempt_count', POST_EMAIL_MAX_ATTEMPTS)
    .order('last_attempt_at', { ascending: true, nullsFirst: true })
    .order('created_at', { ascending: true })
    .limit(safeLimit);

  if (queuedError) throw queuedError;

  console.info('[PostEmailQueueBatch] Fetched queued rows', {
    queuedCount: (queuedData ?? []).length,
    safeLimit,
    elapsedMs: Date.now() - startTime,
  });

  let rows = prioritizePostEmailQueueBatch(queuedData ?? [], [], safeLimit);

  if (rows.length < safeLimit) {
    const remaining = safeLimit - rows.length;
    const { data: failedData, error: failedError } = await getQueueTable(
      sbAdmin
    )
      .select('*')
      .eq('status', 'failed')
      .lt('attempt_count', POST_EMAIL_MAX_ATTEMPTS)
      .order('last_attempt_at', { ascending: true, nullsFirst: true })
      .order('created_at', { ascending: true })
      .limit(remaining);

    if (failedError) throw failedError;

    console.info('[PostEmailQueueBatch] Fetched failed rows for fill', {
      failedCount: (failedData ?? []).length,
      remaining,
      elapsedMs: Date.now() - startTime,
    });

    rows = prioritizePostEmailQueueBatch(
      queuedData ?? [],
      failedData ?? [],
      safeLimit
    );
  }

  console.info('[PostEmailQueueBatch] Total rows to process', {
    totalRows: rows.length,
    elapsedMs: Date.now() - startTime,
  });

  if (rows.length === 0) {
    return {
      claimed: 0,
      processed: 0,
      failed: 0,
      timedOut: false,
      results: [] as BatchProcessResult[],
    };
  }

  const batchId = crypto.randomUUID();
  const results: BatchProcessResult[] = [];
  let claimedCount = 0;
  let providerAttempts = 0;
  let failed = 0;
  let timedOut = false;
  let rowIndex = 0;

  while (providerAttempts < safeSendLimit && rowIndex < rows.length) {
    if (Date.now() - startTime > maxDurationMs) {
      timedOut = true;
      break;
    }

    const now = new Date().toISOString();
    const slotsRemaining = Math.min(
      safeConcurrency,
      safeSendLimit - providerAttempts
    );
    const claimWindow = rows.slice(rowIndex, rowIndex + slotsRemaining);
    rowIndex += claimWindow.length;
    if (claimWindow.length === 0) break;

    const rowsByClaimGroup = new Map<
      string,
      {
        rowIds: string[];
        rowStatus: PostEmailQueueRow['status'];
        attemptCount: number;
      }
    >();
    for (const row of claimWindow) {
      const attemptCount = row.attempt_count;
      const groupKey = `${row.status}:${attemptCount}`;
      const existing = rowsByClaimGroup.get(groupKey);
      if (existing) {
        existing.rowIds.push(row.id);
        continue;
      }

      rowsByClaimGroup.set(groupKey, {
        rowIds: [row.id],
        rowStatus: row.status,
        attemptCount,
      });
    }

    const claimedIdSet = new Set<string>();
    for (const group of rowsByClaimGroup.values()) {
      const claimPatch: QueueClaimUpdate = {
        status: 'processing',
        batch_id: batchId,
        claimed_at: now,
        last_attempt_at: now,
        cancelled_at: null,
      };

      const { data: claimData, error: claimError } = await getQueueTable(
        sbAdmin
      )
        .update(claimPatch)
        .in('id', group.rowIds)
        .eq('status', group.rowStatus)
        .eq('attempt_count', group.attemptCount)
        .lt('attempt_count', POST_EMAIL_MAX_ATTEMPTS)
        .select('id');

      if (claimError) continue;
      for (const claimed of claimData ?? []) {
        if (claimed.id) {
          claimedIdSet.add(claimed.id);
        }
      }
    }

    const claimedRows: QueueClaimedRow[] = [];
    for (const row of claimWindow) {
      if (!claimedIdSet.has(row.id)) continue;
      claimedRows.push({
        ...row,
        status: 'processing',
        batch_id: batchId,
        claimed_at: now,
        last_attempt_at: now,
      });
      if (claimedRows.length >= slotsRemaining) break;
    }

    if (claimedRows.length === 0) {
      continue;
    }

    claimedCount += claimedRows.length;

    let prefetch: BatchPrefetchContext;
    try {
      prefetch = await prefetchBatchData(sbAdmin, claimedRows);
    } catch (error) {
      const released = await Promise.all(
        claimedRows.map((row) => releaseClaimForRetry(sbAdmin, row, error))
      );
      results.push(...released);
      failed += released.filter((row) => row.status === 'failed').length;
      continue;
    }

    const batchResult = await processWithConcurrency(
      claimedRows,
      (row) =>
        processEmailWithContext(sbAdmin, row, prefetch, () => {
          providerAttempts++;
        }),
      (row, error) => releaseClaimForRetry(sbAdmin, row, error),
      safeConcurrency,
      maxDurationMs,
      startTime
    );

    results.push(...batchResult.results);
    failed += batchResult.results.filter(
      (result) => result.status === 'failed'
    ).length;

    if (batchResult.timedOut) {
      timedOut = true;
      break;
    }
  }

  return {
    claimed: claimedCount,
    processed: results.length,
    failed,
    timedOut,
    results,
  };
}
