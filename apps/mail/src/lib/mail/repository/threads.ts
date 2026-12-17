import type {
  BulkUpdateMailThreadsPayload,
  ListMailThreadsParams,
  UpdateMailMessageStatePayload,
} from '@tuturuuu/internal-api';
import { mailDisplayName } from '../address-names';
import { resolveMailThreadSubject } from '../thread-subject';
import type {
  MailRouteContext,
  MailThread,
  MailThreadDetail,
  MailThreadSummary,
} from '../types';
import { loadDamagedAddressHeaders } from './address-headers';
import { requireMailboxAccess } from './bootstrap';
import {
  getLabelsByMessageId,
  getStatesByMessageId,
  hydrateMailMessage,
} from './messages';
import { bulkUpdateMail } from './organization';
import { loadAllRows, queryMailMessageRows } from './search';
import { type AnyRecord, mailMessageTable, privateTable } from './shared';
import {
  countThreadReadState,
  getInboxReadCounts,
  loadThreadActionRows,
} from './thread-action-rows';
import {
  isThreadPreferenceAction,
  loadThreadPreferences,
  updateThreadPreferences,
} from './thread-preferences';

const THREAD_PARTICIPANT_COLUMNS =
  'direction,from_address,from_name,has_attachments,id,raw_message_id,thread_id,status';
const MAX_THREAD_PAGE = 25;

export function normalizeThreadPagination({
  page,
  pageSize,
}: Pick<ListMailThreadsParams, 'page' | 'pageSize'>) {
  const requestedPage =
    typeof page === 'number' && Number.isFinite(page) ? page : 1;
  const requestedPageSize =
    typeof pageSize === 'number' && Number.isFinite(pageSize) ? pageSize : 40;
  return {
    page: Math.min(MAX_THREAD_PAGE, Math.max(1, Math.floor(requestedPage))),
    pageSize: Math.min(100, Math.max(1, Math.floor(requestedPageSize))),
  };
}

function toThread(row: AnyRecord): MailThread {
  return {
    id: row.id,
    lastMessageAt: row.last_message_at ?? null,
    mailboxId: row.mailbox_id,
    messageCount: Number(row.message_count ?? 0),
    status: row.status,
    subject: row.subject || '(no subject)',
    unreadCount: Number(row.unread_count ?? 0),
  };
}

export function getThreadUnreadCounts(
  rows: AnyRecord[],
  states: Map<string, AnyRecord>
) {
  const counts = new Map<string, number>();
  for (const row of rows) {
    if (
      row.direction !== 'inbound' ||
      !row.thread_id ||
      states.get(row.id)?.read_at
    ) {
      continue;
    }
    counts.set(row.thread_id, (counts.get(row.thread_id) ?? 0) + 1);
  }
  return counts;
}

async function loadThread(
  admin: AnyRecord,
  mailboxId: string,
  threadId: string
) {
  const { data, error } = await privateTable(admin, 'mail_threads')
    .select('*')
    .eq('id', threadId)
    .eq('mailbox_id', mailboxId)
    .maybeSingle();
  if (error) throw new Error(`Failed to load mail thread: ${error.message}`);
  return data;
}

export async function listMailThreads({
  ctx,
  mailboxId,
  params,
}: {
  ctx: MailRouteContext;
  mailboxId: string;
  params: ListMailThreadsParams;
}) {
  const access = await requireMailboxAccess(ctx, mailboxId);
  if (!access) return null;
  const { page, pageSize } = normalizeThreadPagination(params);
  // Preferences only depend on the mailbox and user; load them alongside.
  const preferencesPromise = loadThreadPreferences(
    access.admin,
    mailboxId,
    ctx.user.id
  );
  // Settle the early read so an empty page cannot leave it unhandled.
  preferencesPromise.catch(() => undefined);
  const {
    hasMore = false,
    rows,
    total,
  } = await queryMailMessageRows({
    privateToUser: Boolean(access.mailbox.groupPolicy),
    admin: access.admin,
    mailboxId,
    params: { ...params, page, pageSize },
    threadScan: true,
    userId: ctx.user.id,
  });
  const latestByThread = new Map<string, AnyRecord>();
  for (const row of rows) {
    const threadId = row.thread_id as string | null;
    if (!threadId) continue;
    if (!latestByThread.has(threadId)) latestByThread.set(threadId, row);
  }
  const allThreadIds = [...latestByThread.keys()];
  const start = (page - 1) * pageSize;
  const threadIds = allThreadIds.slice(start, start + pageSize);
  const canLoadMore = hasMore && page < MAX_THREAD_PAGE;
  const truncated = hasMore && page >= MAX_THREAD_PAGE;
  if (threadIds.length === 0) {
    return {
      pagination: { hasMore: canLoadMore, page, pageSize, total, truncated },
      threads: [],
    };
  }
  const messageIds = threadIds
    .map((threadId) => latestByThread.get(threadId)?.id as string | undefined)
    .filter((id): id is string => Boolean(id));
  const [
    { data: threads, error },
    visibleMessageRows,
    labels,
    fallbackSnippets,
  ] = await Promise.all([
    privateTable(access.admin, 'mail_threads')
      .select('*')
      .eq('mailbox_id', mailboxId)
      .in('id', threadIds),
    loadAllRows(
      () =>
        mailMessageTable(access, ctx)
          .select(THREAD_PARTICIPANT_COLUMNS)
          .eq('mailbox_id', mailboxId)
          .in('thread_id', threadIds)
          .order('id'),
      'Failed to load visible thread messages'
    ),
    getLabelsByMessageId(access.admin, messageIds),
    loadMissingSnippets(
      access.admin,
      mailboxId,
      threadIds.map((id) => latestByThread.get(id)!)
    ),
  ]);
  if (error) throw new Error(`Failed to list mail threads: ${error.message}`);
  const outboundRowIds = visibleMessageRows.flatMap((row: AnyRecord) =>
    row.direction === 'outbound' ? [row.id as string] : []
  );
  const [states, recipientResult] = await Promise.all([
    getStatesByMessageId(
      access.admin,
      visibleMessageRows.map((row: AnyRecord) => row.id),
      ctx.user.id
    ),
    outboundRowIds.length
      ? privateTable(access.admin, 'mail_recipients')
          .select('address, display_name, kind, message_id')
          .in('message_id', outboundRowIds)
          .in('kind', ['to', 'cc'])
      : Promise.resolve({ data: [], error: null }),
  ]);
  if (recipientResult.error) {
    throw new Error(
      `Failed to load thread participants: ${recipientResult.error.message}`
    );
  }
  const recipientsByMessage = new Map<string, AnyRecord[]>();
  for (const recipient of recipientResult.data ?? []) {
    const current = recipientsByMessage.get(recipient.message_id) ?? [];
    current.push(recipient);
    recipientsByMessage.set(recipient.message_id, current);
  }
  const addressHeaders = await loadDamagedAddressHeaders(
    access.admin,
    visibleMessageRows,
    recipientsByMessage
  );
  const participantsByThread = new Map<
    string,
    Map<string, { address: string; displayName: string | null }>
  >();
  const attachmentThreads = new Set<string>();
  for (const row of visibleMessageRows) {
    const rowThreadId = row.thread_id as string | null;
    if (!rowThreadId) continue;
    if (row.has_attachments) attachmentThreads.add(rowThreadId);
    const participants =
      participantsByThread.get(rowThreadId) ??
      new Map<string, { address: string; displayName: string | null }>();
    const headers = addressHeaders.get(row.raw_message_id);
    const candidates =
      row.direction === 'outbound'
        ? (recipientsByMessage.get(row.id) ?? []).map((recipient) => ({
            address: String(recipient.address ?? '').toLowerCase(),
            displayName: mailDisplayName(
              recipient.display_name,
              recipient.address ?? '',
              headers?.[recipient.kind]
            ),
          }))
        : [
            {
              address: String(row.from_address ?? '').toLowerCase(),
              displayName: mailDisplayName(
                row.from_name,
                row.from_address ?? '',
                headers?.from
              ),
            },
          ];
    for (const candidate of candidates) {
      if (candidate.address && !participants.has(candidate.address)) {
        participants.set(candidate.address, candidate);
      }
    }
    participantsByThread.set(rowThreadId, participants);
  }
  const threadById = new Map<string, AnyRecord>(
    (threads ?? []).map((thread: AnyRecord) => [thread.id as string, thread])
  );
  const unreadByThread = getThreadUnreadCounts(visibleMessageRows, states);
  const preferences = await preferencesPromise;
  const summaries: MailThreadSummary[] = threadIds.flatMap((threadId) => {
    const thread = threadById.get(threadId);
    const message = latestByThread.get(threadId);
    if (!thread || !message) return [];
    const state = states.get(message.id);
    const threadRows = visibleMessageRows.filter(
      (row) => row.thread_id === threadId
    );
    return [
      {
        ...toThread(thread),
        snoozedUntil: preferences.get(threadId)?.snoozed_until ?? null,
        muted: Boolean(preferences.get(threadId)?.muted_at),
        deliveryRecipient:
          message.delivery_route === 'catch_all' &&
          message.direction === 'inbound'
            ? message.observed_recipient || message.envelope_to || null
            : null,
        hasAttachments: attachmentThreads.has(threadId),
        labels: labels.get(message.id) ?? [],
        latestMessageId: message.id,
        latestSnippet:
          message.snippet ?? fallbackSnippets.get(message.id) ?? null,
        participants: [...(participantsByThread.get(threadId)?.values() ?? [])],
        starred: Boolean(state?.starred_at),
        subject: resolveMailThreadSubject(thread.subject, message.subject),
        unreadCount: unreadByThread.get(threadId) ?? 0,
        inboundCount: threadRows.filter((row) => row.direction === 'inbound')
          .length,
        ...getInboxReadCounts(threadRows, states),
      },
    ];
  });
  return {
    pagination: { hasMore: canLoadMore, page, pageSize, total, truncated },
    threads: summaries,
  };
}

export async function bulkUpdateMailThreads({
  ctx,
  mailboxId,
  payload,
}: {
  ctx: MailRouteContext;
  mailboxId: string;
  payload: BulkUpdateMailThreadsPayload;
}) {
  const access = await requireMailboxAccess(ctx, mailboxId);
  if (!access) return null;
  const messages = await loadThreadActionRows(
    access,
    ctx,
    mailboxId,
    payload.threadIds
  );
  if (isThreadPreferenceAction(payload.action)) {
    await updateThreadPreferences({
      admin: access.admin,
      mailboxId,
      userId: ctx.user.id,
      threadIds: [
        ...new Set(messages.map((row: AnyRecord) => row.thread_id as string)),
      ],
      payload: { action: payload.action, snoozedUntil: payload.snoozedUntil },
    });
    return { updated: messages.length };
  }
  let updated = 0;
  for (let start = 0; start < messages.length; start += 250) {
    const result = await bulkUpdateMail({
      ctx,
      mailboxId,
      payload: {
        action: payload.action,
        labelId: payload.labelId,
        messageIds: messages
          .slice(start, start + 250)
          .map((row: AnyRecord) => row.id),
      },
    });
    if (!result) return null;
    updated += result.updated;
  }
  return { updated };
}

export async function getMailThread({
  ctx,
  mailboxId,
  threadId,
}: {
  ctx: MailRouteContext;
  mailboxId: string;
  threadId: string;
}): Promise<MailThreadDetail | null> {
  const access = await requireMailboxAccess(ctx, mailboxId);
  if (!access) return null;
  const thread = await loadThread(access.admin, mailboxId, threadId);
  if (!thread) return null;

  const { data: rows, error } = await mailMessageTable(access, ctx)
    .select('*')
    .eq('mailbox_id', mailboxId)
    .eq('thread_id', threadId)
    .order('created_at', { ascending: true })
    .limit(200);
  if (error)
    throw new Error(`Failed to load thread messages: ${error.message}`);

  if (access.mailbox.groupPolicy && !rows?.length) return null;
  const hydratedMessages = await Promise.all(
    (rows ?? []).map((row: AnyRecord) =>
      hydrateMailMessage({ admin: access.admin, ctx, row })
    )
  );
  const newestSubject = hydratedMessages.at(-1)?.subject;
  const threadPreferences = (
    await loadThreadPreferences(access.admin, mailboxId, ctx.user.id)
  ).get(threadId);
  const hydratedThread = {
    ...toThread(thread),
    snoozedUntil: threadPreferences?.snoozed_until ?? null,
    muted: Boolean(threadPreferences?.muted_at),
  };
  const readState = await countThreadReadState(
    access.admin,
    ctx.user.id,
    await loadThreadActionRows(access, ctx, mailboxId, [threadId])
  );

  return {
    messages: hydratedMessages,
    thread: {
      ...hydratedThread,
      ...readState,
      subject: resolveMailThreadSubject(hydratedThread.subject, newestSubject),
    },
  };
}

export async function updateMailThreadState({
  ctx,
  mailboxId,
  payload,
  threadId,
}: {
  ctx: MailRouteContext;
  mailboxId: string;
  payload: UpdateMailMessageStatePayload;
  threadId: string;
}) {
  const access = await requireMailboxAccess(ctx, mailboxId);
  if (!access) return null;
  const thread = await loadThread(access.admin, mailboxId, threadId);
  if (!thread) return null;

  const messages = await loadThreadActionRows(
    access,
    ctx,
    mailboxId,
    [threadId],
    payload.heldForMs
  );

  if (isThreadPreferenceAction(payload.action)) {
    if (!messages.length) return null;
    await updateThreadPreferences({
      admin: access.admin,
      mailboxId,
      userId: ctx.user.id,
      threadIds: [threadId],
      payload: { action: payload.action, snoozedUntil: payload.snoozedUntil },
    });
    return getMailThread({ ctx, mailboxId, threadId });
  }

  const now = new Date().toISOString();
  const statePatch: AnyRecord = {};
  if (payload.action === 'mark_read') statePatch.read_at = now;
  if (payload.action === 'mark_unread') statePatch.read_at = null;
  if (payload.action === 'star') statePatch.starred_at = now;
  if (payload.action === 'unstar') statePatch.starred_at = null;
  if (payload.action === 'archive') {
    statePatch.archived_at = now;
    statePatch.read_at = now;
  }
  if (payload.action === 'trash') statePatch.trashed_at = now;
  if (payload.action === 'restore') {
    statePatch.archived_at = null;
    statePatch.trashed_at = null;
  }

  const rows = (messages ?? []).map((message: AnyRecord) => ({
    ...statePatch,
    mailbox_id: mailboxId,
    message_id: message.id,
    user_id: ctx.user.id,
  }));
  for (let start = 0; start < rows.length; start += 250) {
    const { error: updateError } = await privateTable(
      access.admin,
      'mail_message_user_state'
    ).upsert(rows.slice(start, start + 250), {
      onConflict: 'message_id,user_id',
    });
    if (updateError) {
      throw new Error(`Failed to update thread state: ${updateError.message}`);
    }
  }

  return getMailThread({ ctx, mailboxId, threadId });
}

async function loadMissingSnippets(
  admin: AnyRecord,
  mailboxId: string,
  messages: AnyRecord[]
) {
  const ids = messages
    .filter((message) => message.snippet == null)
    .map((message) => message.id);
  if (!ids.length) return new Map<string, string | null>();
  const { data, error } = await privateTable(admin, 'mail_messages')
    .select('id,body_text')
    .eq('mailbox_id', mailboxId)
    .in('id', ids);
  if (error)
    throw new Error(`Failed to load thread previews: ${error.message}`);
  return new Map<string, string | null>(
    (data ?? []).map((row: AnyRecord) => [
      row.id,
      row.body_text?.slice(0, 500) ?? null,
    ])
  );
}
