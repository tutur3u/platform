import { requireMailboxAccess } from '../repository/bootstrap';
import { bulkUpdateMail } from '../repository/organization';
import {
  type AnyRecord,
  mailMessageTable,
  privateTable,
} from '../repository/shared';
import { normalizeSenderBlock } from '../sender-blocks/match';
import type { MailMailboxRole, MailRouteContext } from '../types';
import type { SenderSpamVerdict } from './policy';
import {
  recordSpamUserVerdict,
  upsertSenderSpamRule,
  wasSenderAuthenticated,
} from './store';

/**
 * The verdict moves the conversation for every member and can set the mailbox's
 * rule for that sender, so it needs the same roles as sender blocks.
 */
export const SPAM_FEEDBACK_ROLES: readonly MailMailboxRole[] = [
  'owner',
  'admin',
];
/** Messages read or relabelled per request; the bulk update accepts 100. */
export const THREAD_BATCH = 100;
/** Longest thread moved in one action; a longer one is refused unchanged. */
export const MAX_THREAD_MESSAGES = 5_000;

export type SpamFeedbackResult =
  | { status: 'forbidden' }
  | { status: 'not_found' }
  | { status: 'not_inbound' }
  | { status: 'thread_too_long' }
  | { moved: number; ruleSaved: boolean; status: 'applied' };

async function systemLabelId(
  admin: AnyRecord,
  mailboxId: string,
  slug: string
) {
  const { data, error } = await privateTable(admin, 'mail_labels')
    .select('id')
    .eq('mailbox_id', mailboxId)
    .eq('slug', slug)
    .eq('kind', 'system')
    .maybeSingle();
  if (error || !data?.id) throw new Error('Missing system label');
  return data.id as string;
}

type ThreadRow = { direction: string; id: string };

/** Every message of the thread in ID order, or null past the limit. */
async function loadThreadMessages(
  access: NonNullable<Awaited<ReturnType<typeof requireMailboxAccess>>>,
  ctx: MailRouteContext,
  mailboxId: string,
  threadId: string
): Promise<ThreadRow[] | null> {
  const rows: ThreadRow[] = [];
  while (rows.length <= MAX_THREAD_MESSAGES) {
    let query = mailMessageTable(access, ctx)
      .select('id, direction')
      .eq('mailbox_id', mailboxId)
      .eq('thread_id', threadId);
    const last = rows.at(-1);
    if (last) query = query.gt('id', last.id);
    const { data, error } = await query
      .order('id', { ascending: true })
      .limit(THREAD_BATCH);
    if (error) throw new Error('Failed to load thread messages');
    const page = (data ?? []) as ThreadRow[];
    rows.push(...page);
    if (page.length < THREAD_BATCH) break;
  }
  return rows.length > MAX_THREAD_MESSAGES ? null : rows;
}

async function relabel(
  ctx: MailRouteContext,
  mailboxId: string,
  action: 'add_label' | 'remove_label',
  labelId: string,
  messageIds: string[]
) {
  for (let start = 0; start < messageIds.length; start += THREAD_BATCH) {
    const updated = await bulkUpdateMail({
      ctx,
      mailboxId,
      payload: {
        action,
        labelId,
        messageIds: messageIds.slice(start, start + THREAD_BATCH),
      },
    });
    if (!updated) throw new Error('Failed to move thread');
  }
}

/**
 * Sets the status that decides between Inbox and Spam. Inbox, its counts and
 * the Spam folder all read `quarantined`, as they do for imported spam, so a
 * Spam label that a person added to older mail moves nothing.
 */
async function setSpamStatus(
  admin: AnyRecord,
  mailboxId: string,
  verdict: SenderSpamVerdict,
  messageIds: string[]
) {
  const [from, to] =
    verdict === 'spam'
      ? ['received', 'quarantined']
      : ['quarantined', 'received'];
  for (let start = 0; start < messageIds.length; start += THREAD_BATCH) {
    const { error } = await privateTable(admin, 'mail_messages')
      .update({ status: to })
      .eq('mailbox_id', mailboxId)
      .eq('direction', 'inbound')
      .eq('status', from)
      .in('id', messageIds.slice(start, start + THREAD_BATCH));
    if (error) throw new Error('Failed to move thread');
  }
}

/**
 * "Mark as spam" / "Not spam" for one received message. Moves the whole thread
 * between Inbox and Spam, and records a sender-address rule for future mail when
 * the sender was authenticated. An event names the person before anything
 * changes. The status keeps each message in exactly one of the two folders at every step. The destination
 * label is added first and the source label removed last, so a retry completes
 * an interrupted move.
 */
export async function applySpamFeedback({
  ctx,
  mailboxId,
  messageId,
  verdict,
}: {
  ctx: MailRouteContext;
  mailboxId: string;
  messageId: string;
  verdict: SenderSpamVerdict;
}): Promise<SpamFeedbackResult> {
  const access = await requireMailboxAccess(
    ctx,
    mailboxId,
    SPAM_FEEDBACK_ROLES
  );
  if (!access) return { status: 'forbidden' };

  const { data: message, error } = await mailMessageTable(access, ctx)
    .select('id, thread_id, direction, from_address')
    .eq('mailbox_id', mailboxId)
    .eq('id', messageId)
    .maybeSingle();
  if (error) throw new Error('Failed to load mail message');
  if (!message) return { status: 'not_found' };
  if (message.direction !== 'inbound') return { status: 'not_inbound' };

  const threadMessages = message.thread_id
    ? await loadThreadMessages(access, ctx, mailboxId, message.thread_id)
    : [message as ThreadRow];
  if (!threadMessages) return { status: 'thread_too_long' };

  const { error: eventError } = await privateTable(
    access.admin,
    'mail_events'
  ).insert({
    actor_user_id: ctx.user.id,
    event_type: 'spam_feedback',
    mailbox_id: mailboxId,
    message_id: messageId,
    payload: { verdict },
  });
  if (eventError) throw new Error('Failed to record spam feedback');

  const rule = (await wasSenderAuthenticated(access.admin, messageId))
    ? normalizeSenderBlock('address', String(message.from_address ?? ''))
    : null;
  const ruleSaved = rule
    ? (
        await upsertSenderSpamRule(access.admin, {
          actorId: ctx.user.id,
          address: rule.value,
          mailboxId,
          verdict,
        })
      ).saved
    : false;

  await recordSpamUserVerdict(access.admin, { mailboxId, messageId, verdict });

  const allIds = threadMessages.map((row) => row.id);
  const inboundIds = threadMessages
    .filter((row) => row.direction === 'inbound')
    .map((row) => row.id);

  const [inboxId, spamId] = await Promise.all([
    systemLabelId(access.admin, mailboxId, 'inbox'),
    systemLabelId(access.admin, mailboxId, 'spam'),
  ]);
  const [removeFrom, addTo] =
    verdict === 'spam' ? [inboxId, spamId] : [spamId, inboxId];
  await relabel(ctx, mailboxId, 'add_label', addTo, inboundIds);
  await setSpamStatus(access.admin, mailboxId, verdict, inboundIds);
  await relabel(ctx, mailboxId, 'remove_label', removeFrom, allIds);
  return { moved: allIds.length, ruleSaved, status: 'applied' };
}
