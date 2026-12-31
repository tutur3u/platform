import type {
  CreateMailDraftPayload,
  UpdateMailDraftPayload,
} from '@tuturuuu/internal-api';
import { createSnippet, sanitizeMailHtml, textToHtml } from '../html';
import type { MailMailbox, MailRouteContext } from '../types';
import { requireMailboxAccess } from './bootstrap';
import { getMailMessage } from './messages';
import {
  type AnyRecord,
  mailMessageTable,
  normalizeAddress,
  privateTable,
} from './shared';

type RecipientKind = 'bcc' | 'cc' | 'to';
const RECIPIENT_KINDS: RecipientKind[] = ['to', 'cc', 'bcc'];

function getRecipientRows(messageId: string, payload: UpdateMailDraftPayload) {
  const displayNames = new Map(
    Object.entries(payload.recipientDisplayNames ?? {}).map(
      ([address, name]) => [normalizeAddress(address), name.trim()]
    )
  );
  const toRow = (address: string, kind: RecipientKind) => {
    const normalizedAddress = normalizeAddress(address);
    return {
      address: normalizedAddress,
      display_name: displayNames.get(normalizedAddress) || null,
      kind,
      message_id: messageId,
    };
  };
  return [
    ...(payload.to ?? []).map((address) => toRow(address, 'to')),
    ...(payload.cc ?? []).map((address) => toRow(address, 'cc')),
    ...(payload.bcc ?? []).map((address) => toRow(address, 'bcc')),
  ];
}

/** Replaces the recipients of the kinds `payload` names; the others stay. */
async function replaceRecipients(
  admin: AnyRecord,
  messageId: string,
  payload: UpdateMailDraftPayload
) {
  const kinds = RECIPIENT_KINDS.filter((kind) => payload[kind] !== undefined);
  if (kinds.length === 0) return;

  const { error: deleteError } = await privateTable(admin, 'mail_recipients')
    .delete()
    .eq('message_id', messageId)
    .in('kind', kinds);

  if (deleteError) {
    throw new Error(`Failed to clear recipients: ${deleteError.message}`);
  }

  const rows = getRecipientRows(messageId, payload);

  if (rows.length === 0) return;

  const { error } = await privateTable(admin, 'mail_recipients').insert(rows);

  if (error) {
    throw new Error(`Failed to persist recipients: ${error.message}`);
  }
}

async function ensureThread(
  admin: AnyRecord,
  mailboxId: string,
  payload: CreateMailDraftPayload,
  privateUserId?: string
) {
  const normalizedSubject = payload.subject
    .replace(/^(re|fw|fwd):\s*/giu, '')
    .trim()
    .toLowerCase();
  const authoritativeIds = [
    payload.inReplyTo,
    ...(payload.references ?? []).slice().reverse(),
  ].filter((value): value is string => Boolean(value));
  if (authoritativeIds.length > 0) {
    let parentQuery = privateTable(admin, 'mail_messages').select('thread_id');
    if (privateUserId)
      parentQuery = parentQuery.eq('created_by', privateUserId);
    const { data: parent, error: parentError } = await parentQuery
      .eq('mailbox_id', mailboxId)
      .in('internet_message_id', authoritativeIds)
      .not('thread_id', 'is', null)
      .limit(1)
      .maybeSingle();
    if (parentError) {
      throw new Error(`Failed to load reply thread: ${parentError.message}`);
    }
    if (parent?.thread_id) {
      const { data: thread, error: threadError } = await privateTable(
        admin,
        'mail_threads'
      )
        .select('*')
        .eq('id', parent.thread_id)
        .eq('mailbox_id', mailboxId)
        .single();
      if (threadError) {
        throw new Error(`Failed to load reply thread: ${threadError.message}`);
      }
      return thread;
    }
  }

  const { data, error } = await privateTable(admin, 'mail_threads')
    .insert({
      mailbox_id: mailboxId,
      normalized_subject: normalizedSubject,
      subject: payload.subject,
    })
    .select('*')
    .single();

  if (error) {
    throw new Error(`Failed to create mail thread: ${error.message}`);
  }

  return data;
}

/** A concurrent request already inserted this client-supplied message id. */
class ClientMessageIdConflictError extends Error {
  constructor() {
    super('Mail message id is already in use');
  }
}

async function persistMessage(
  admin: AnyRecord,
  ctx: MailRouteContext,
  mailbox: MailMailbox,
  payload: CreateMailDraftPayload,
  status: 'draft' | 'queued'
) {
  const bodyHtml =
    payload.bodyHtml?.trim() || textToHtml(payload.bodyText ?? '');
  const sanitizedHtml = sanitizeMailHtml(bodyHtml);
  const bodyText =
    payload.bodyText?.trim() || createSnippet({ html: sanitizedHtml });
  const thread = await ensureThread(
    admin,
    mailbox.id,
    payload,
    mailbox.groupPolicy ? ctx.user.id : undefined
  );
  const { data: message, error } = await privateTable(admin, 'mail_messages')
    .insert({
      ...(payload.clientMessageId && { id: payload.clientMessageId }),
      body_html: bodyHtml,
      body_text: bodyText,
      created_by: ctx.user.id,
      direction: 'outbound',
      from_address: mailbox.address,
      from_name: mailbox.displayName,
      in_reply_to: payload.inReplyTo ?? null,
      mailbox_id: mailbox.id,
      references_headers: payload.references ?? [],
      sanitized_html: sanitizedHtml,
      snippet: createSnippet({ html: sanitizedHtml, text: bodyText }),
      status,
      subject: payload.subject.trim() || '(no subject)',
      thread_id: thread.id,
    })
    .select('*')
    .single();

  if (error) {
    if (error.code === '23505' && payload.clientMessageId)
      throw new ClientMessageIdConflictError();
    throw new Error(`Failed to persist mail message: ${error.message}`);
  }

  await replaceRecipients(admin, message.id, payload);

  return message;
}

export async function createMailDraft({
  ctx,
  mailboxId,
  payload,
}: {
  ctx: MailRouteContext;
  mailboxId: string;
  payload: CreateMailDraftPayload;
}) {
  const access = await requireMailboxAccess(ctx, mailboxId, [
    'admin',
    'owner',
    'sender',
  ]);
  if (!access) return null;

  // A repeated clientMessageId is an idempotent retry: return the caller's
  // existing message instead of creating a second draft.
  const findExisting = async (clientMessageId: string) => {
    const { data: existing, error } = await mailMessageTable(access, ctx)
      .select('id')
      .eq('id', clientMessageId)
      .eq('mailbox_id', mailboxId)
      .eq('created_by', ctx.user.id)
      .maybeSingle();
    if (error) throw new Error(`Failed to find draft: ${error.message}`);
    return existing
      ? getMailMessage({ ctx, mailboxId, messageId: existing.id })
      : null;
  };

  if (payload.clientMessageId) {
    const existing = await findExisting(payload.clientMessageId);
    if (existing) return existing;
  }

  try {
    const message = await persistMessage(
      access.admin,
      ctx,
      access.mailbox,
      payload,
      'draft'
    );
    return getMailMessage({ ctx, mailboxId, messageId: message.id });
  } catch (error) {
    if (!(error instanceof ClientMessageIdConflictError)) throw error;
    // Lost a concurrent race for the same key; never create a second draft.
    const existing = payload.clientMessageId
      ? await findExisting(payload.clientMessageId)
      : null;
    if (existing) return existing;
    throw new Error('Mail message id is already in use');
  }
}

export async function updateMailDraft({
  ctx,
  draftId,
  mailboxId,
  payload,
}: {
  ctx: MailRouteContext;
  draftId: string;
  mailboxId: string;
  payload: UpdateMailDraftPayload;
}) {
  const access = await requireMailboxAccess(ctx, mailboxId, [
    'admin',
    'owner',
    'sender',
  ]);
  if (!access) return null;

  const { data: current, error: currentError } = await mailMessageTable(
    access,
    ctx
  )
    .select('*')
    .eq('id', draftId)
    .eq('mailbox_id', mailboxId)
    .eq('status', 'draft')
    .maybeSingle();

  if (currentError) {
    throw new Error(`Failed to load draft: ${currentError.message}`);
  }

  if (!current) return null;

  const nextPayload = {
    bodyHtml: payload.bodyHtml ?? current.body_html,
    bodyText: payload.bodyText ?? current.body_text,
    subject: payload.subject ?? current.subject,
  };
  const bodyHtml =
    nextPayload.bodyHtml?.trim() || textToHtml(nextPayload.bodyText ?? '');
  const sanitizedHtml = sanitizeMailHtml(bodyHtml);

  const { error } = await mailMessageTable(access, ctx)
    .update({
      body_html: bodyHtml,
      body_text: nextPayload.bodyText ?? createSnippet({ html: sanitizedHtml }),
      sanitized_html: sanitizedHtml,
      snippet: createSnippet({
        html: sanitizedHtml,
        text: nextPayload.bodyText,
      }),
      subject: nextPayload.subject.trim() || '(no subject)',
    })
    .eq('id', draftId);

  if (error) {
    throw new Error(`Failed to update draft: ${error.message}`);
  }

  const isNewConversation =
    !current.in_reply_to &&
    (!Array.isArray(current.references_headers) ||
      current.references_headers.length === 0);
  if (isNewConversation && current.thread_id) {
    const subject = nextPayload.subject.trim();
    const { error: threadError } = await privateTable(
      access.admin,
      'mail_threads'
    )
      .update({
        normalized_subject: subject
          .replace(/^(re|fw|fwd):\s*/giu, '')
          .trim()
          .toLowerCase(),
        subject,
      })
      .eq('id', current.thread_id)
      .eq('mailbox_id', mailboxId);
    if (threadError) {
      throw new Error(`Failed to update draft thread: ${threadError.message}`);
    }
  }

  await replaceRecipients(access.admin, draftId, payload);

  return getMailMessage({ ctx, mailboxId, messageId: draftId });
}

export async function deleteMailDraft({
  ctx,
  draftId,
  mailboxId,
}: {
  ctx: MailRouteContext;
  draftId: string;
  mailboxId: string;
}) {
  const access = await requireMailboxAccess(ctx, mailboxId, [
    'admin',
    'owner',
    'sender',
  ]);
  if (!access) return false;

  const { data, error } = await mailMessageTable(access, ctx)
    .delete()
    .eq('id', draftId)
    .eq('mailbox_id', mailboxId)
    .eq('status', 'draft')
    .select('id');

  if (error) {
    throw new Error(`Failed to delete draft: ${error.message}`);
  }

  return Boolean(data?.length);
}
