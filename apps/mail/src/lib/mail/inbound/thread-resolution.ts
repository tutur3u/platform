import type { AnyRecord, ParsedEmail } from './types';

/**
 * How an inbound message joined its thread. Only `reference` (In-Reply-To or
 * References naming a stored message) links a reply; the subject fallback
 * can be matched by anyone who guesses a subject. `repliedMessageIds` names the
 * referenced messages this mailbox sent; a stranger cannot add to it by
 * referencing their own earlier mail, and drafts never count.
 */
export type InboundThreadMatch = 'created' | 'reference' | 'subject';

function privateTable(client: AnyRecord, table: string) {
  return client.schema('private').from(table);
}

export function normalizedSubject(subject: string) {
  return subject
    .replace(/^(re|fw|fwd):\s*/giu, '')
    .trim()
    .toLowerCase();
}

export async function resolveInboundThread(
  admin: AnyRecord,
  mailboxId: string,
  parsed: ParsedEmail
): Promise<{
  matchedBy: InboundThreadMatch;
  repliedMessageIds: string[];
  thread: AnyRecord;
}> {
  const authoritativeIds = [
    parsed.inReplyTo,
    ...parsed.references.slice().reverse(),
  ].filter((value): value is string => Boolean(value));

  if (authoritativeIds.length > 0) {
    const { data: parents, error } = await privateTable(admin, 'mail_messages')
      .select('id, thread_id, direction, status')
      .eq('mailbox_id', mailboxId)
      .in('internet_message_id', authoritativeIds)
      .not('thread_id', 'is', null)
      .limit(5);
    if (error) throw error;
    const parent = (parents ?? [])[0] as AnyRecord | undefined;
    if (parent?.thread_id) {
      const { data: thread, error: threadError } = await privateTable(
        admin,
        'mail_threads'
      )
        .select('*')
        .eq('id', parent.thread_id)
        .eq('mailbox_id', mailboxId)
        .single();
      if (threadError) throw threadError;
      return {
        matchedBy: 'reference',
        repliedMessageIds: (parents ?? [])
          .filter(
            (row: AnyRecord) =>
              row.direction === 'outbound' && row.status === 'sent'
          )
          .map((row: AnyRecord) => row.id as string),
        thread,
      };
    }
  }

  const isReplySubject = /^(re|fw|fwd):\s*/iu.test(parsed.subject);
  if (authoritativeIds.length === 0 && isReplySubject) {
    const cutoff = new Date(
      Date.now() - 30 * 24 * 60 * 60 * 1000
    ).toISOString();
    const { data: fallback, error } = await privateTable(admin, 'mail_threads')
      .select('*')
      .eq('mailbox_id', mailboxId)
      .eq('normalized_subject', normalizedSubject(parsed.subject))
      .gte('last_message_at', cutoff)
      .order('last_message_at', { ascending: false })
      .limit(1)
      .maybeSingle();
    if (error) throw error;
    if (fallback) {
      return {
        matchedBy: 'subject',
        repliedMessageIds: [],
        thread: fallback,
      };
    }
  }

  const { data: created, error } = await privateTable(admin, 'mail_threads')
    .insert({
      last_message_at: new Date().toISOString(),
      mailbox_id: mailboxId,
      normalized_subject: normalizedSubject(parsed.subject),
      subject: parsed.subject,
    })
    .select('*')
    .single();
  if (error) throw error;
  return { matchedBy: 'created', repliedMessageIds: [], thread: created };
}
