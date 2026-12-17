import { safeErrorFields } from '../log-safety';
import { isMissingSchemaError } from '../schema-compat';
import { senderBlockCandidates } from '../sender-blocks/match';
import type { SenderSpamVerdict, SpamDecision } from './policy';

/**
 * Persistence for spam rules and decisions. Both tables can be missing while
 * the app deploys ahead of its migration; writes are then skipped, so ingest
 * keeps delivering. The lookups that protect a sender throw on every fault,
 * including a missing table: an unknown answer must not reach the policy as
 * "no rule" or "new sender".
 */
type AnyRecord = Record<string, any>;

/** Outbound messages scanned when checking for a known correspondent. */
export const CORRESPONDENT_SCAN_LIMIT = 200;

function privateTable(client: AnyRecord, table: string) {
  return client.schema('private').from(table);
}

/** The verdict that applies to a sender; an address rule wins over a domain rule. */
export function resolveSenderRule(
  address: string | null | undefined,
  rules: ReadonlyArray<{ kind: string; value: string; verdict: string }>
): SenderSpamVerdict | null {
  const candidates = senderBlockCandidates(address);
  for (const candidate of candidates) {
    const rule = rules.find(
      (entry) =>
        entry.kind === candidate.kind && entry.value === candidate.value
    );
    if (rule?.verdict === 'spam' || rule?.verdict === 'not_spam') {
      return rule.verdict;
    }
  }
  return null;
}

export async function loadSenderSpamRule(
  admin: AnyRecord,
  mailboxId: string,
  address: string | null | undefined
): Promise<SenderSpamVerdict | null> {
  const candidates = senderBlockCandidates(address);
  if (!candidates.length) return null;
  const { data, error } = await privateTable(admin, 'mail_sender_spam_rules')
    .select('kind, value, verdict')
    .eq('mailbox_id', mailboxId)
    .in(
      'value',
      candidates.map((candidate) => candidate.value)
    );
  if (error) throw error;
  return resolveSenderRule(address, data ?? []);
}

/** True when at least one of these messages was addressed to the sender. */
export async function wasAddressedTo(
  admin: AnyRecord,
  messageIds: readonly string[],
  address: string | null | undefined
) {
  const sender = address?.trim().toLowerCase();
  if (!sender || !messageIds.length) return false;
  const { data, error } = await privateTable(admin, 'mail_recipients')
    .select('id')
    .in('message_id', messageIds)
    .in('kind', ['to', 'cc', 'bcc'])
    .eq('address', sender)
    .limit(1);
  if (error) throw error;
  return (data ?? []).length > 0;
}

/**
 * True when one of the mailbox's recent sent messages was addressed to this
 * sender. Bounded to the newest sent messages so the check stays a pair of
 * indexed reads. Drafts and failed sends do not count.
 */
export async function isKnownCorrespondent(
  admin: AnyRecord,
  mailboxId: string,
  address: string | null | undefined
) {
  if (!address?.trim()) return false;
  const { data: sent, error } = await privateTable(admin, 'mail_messages')
    .select('id')
    .eq('mailbox_id', mailboxId)
    .eq('direction', 'outbound')
    .eq('status', 'sent')
    .order('created_at', { ascending: false })
    .limit(CORRESPONDENT_SCAN_LIMIT);
  if (error) throw error;
  return wasAddressedTo(
    admin,
    (sent ?? []).map((row: AnyRecord) => row.id as string),
    address
  );
}

export async function recordSpamDecision(
  admin: AnyRecord,
  { mailboxId, messageId }: { mailboxId: string; messageId: string },
  decision: SpamDecision
) {
  try {
    const { error } = await privateTable(admin, 'mail_spam_decisions').upsert(
      {
        applied: decision.applied,
        mailbox_id: mailboxId,
        message_id: messageId,
        mode: decision.mode,
        outcome: decision.outcome,
        policy_version: decision.policyVersion,
        rule: decision.rule,
        sender_aligned: decision.senderAligned,
      },
      { ignoreDuplicates: true, onConflict: 'message_id' }
    );
    if (error) throw error;
  } catch (error) {
    if (!isMissingSchemaError(error)) {
      console.warn('[mail] spam decision not recorded', {
        error: safeErrorFields(error),
      });
    }
  }
}

/**
 * True when ingest already moved this message to Spam. A redelivered event
 * reuses it, so a retry never forwards or auto-drafts diverted mail.
 */
export async function wasDivertedToSpam(admin: AnyRecord, messageId: string) {
  try {
    const { data, error } = await privateTable(admin, 'mail_spam_decisions')
      .select('outcome, user_verdict')
      .eq('message_id', messageId)
      .eq('mode', 'enforce')
      .maybeSingle();
    if (error) throw error;
    return data?.outcome === 'spam' && data.user_verdict !== 'not_spam';
  } catch (error) {
    if (!isMissingSchemaError(error)) {
      console.warn('[mail] stored spam decision unavailable', {
        error: safeErrorFields(error),
      });
    }
    return false;
  }
}

/** Stores the reader's answer next to the decision. Best effort. */
export async function recordSpamUserVerdict(
  admin: AnyRecord,
  {
    mailboxId,
    messageId,
    verdict,
  }: { mailboxId: string; messageId: string; verdict: SenderSpamVerdict }
) {
  const { error } = await privateTable(admin, 'mail_spam_decisions')
    .update({ user_verdict: verdict })
    .eq('mailbox_id', mailboxId)
    .eq('message_id', messageId);
  if (error && !isMissingSchemaError(error)) {
    console.warn('[mail] spam feedback not recorded on the decision', {
      error: safeErrorFields(error),
    });
  }
}

/**
 * True when ingest authenticated this message's From domain. Only then may its
 * address become a mailbox rule; a forged From would otherwise let a reader's
 * click trust or block somebody who never wrote.
 */
export async function wasSenderAuthenticated(
  admin: AnyRecord,
  messageId: string
) {
  const { data, error } = await privateTable(admin, 'mail_spam_decisions')
    .select('sender_aligned')
    .eq('message_id', messageId)
    .maybeSingle();
  if (error && isMissingSchemaError(error)) return false;
  if (error) throw new Error('Failed to load spam decision');
  return data?.sender_aligned === true;
}

/** Saves the sender-address rule; a new verdict replaces the previous one. */
export async function upsertSenderSpamRule(
  admin: AnyRecord,
  {
    actorId,
    address,
    mailboxId,
    verdict,
  }: {
    actorId: string;
    address: string;
    mailboxId: string;
    verdict: SenderSpamVerdict;
  }
) {
  const { error } = await privateTable(admin, 'mail_sender_spam_rules').upsert(
    {
      created_by: actorId,
      kind: 'address',
      mailbox_id: mailboxId,
      updated_at: new Date().toISOString(),
      value: address,
      verdict,
    },
    { ignoreDuplicates: false, onConflict: 'mailbox_id,kind,value' }
  );
  if (error && isMissingSchemaError(error)) return { saved: false as const };
  if (error) throw new Error('Failed to save spam rule');
  return { saved: true as const };
}
