import { createHash, randomUUID } from 'node:crypto';
import type {
  MailRedeliverReport,
  MailRedeliverRequest,
  MailRedeliverSkipReason,
} from '@tuturuuu/internal-api/mail-admin';
import { createInboundMessage, resolveInboundMailbox } from '../inbound/ingest';
import type { AnyRecord, ParsedEmail } from '../inbound/types';
import { safeErrorFields, safeLogUuid } from '../log-safety';
import { readMailStoredObject } from '../storage';
import { loadStoredMessage, type ReadStoredMail } from './stored-message';

const PAGE_SIZE = 200;
const MAX_MATCHES = 2000;

export type MailRedeliveryRefusal = {
  error:
    | 'count_mismatch'
    | 'domain_unavailable'
    | 'forbidden'
    | 'identity_unverified'
    | 'invalid_input'
    | 'mailbox_ineligible'
    | 'mailbox_not_found'
    | 'operation_unavailable'
    | 'resolver_mismatch';
  actionable?: number;
};

export type MailRedeliveryDependencies = {
  admin: AnyRecord;
  read?: ReadStoredMail;
  resolve?: typeof resolveInboundMailbox;
  write?: typeof createInboundMessage;
};

type Target = { domainId: string; mailboxId: string };

type Inspection =
  | { ok: false; reason: MailRedeliverSkipReason }
  | {
      ok: true;
      deliveryId: string;
      existingId: string | null;
      mailbox: AnyRecord;
      parsed: ParsedEmail;
    };

function privateTable(client: AnyRecord, table: string) {
  return client.schema('private').from(table);
}

async function privateRpc(
  admin: AnyRecord,
  name: string,
  args: Record<string, unknown>
) {
  const { data, error } = await admin.schema('private').rpc(name, args);
  if (error) {
    // Mail can deploy before the migration; fail closed until it applies.
    if (error.code === 'PGRST202' || error.code === '42883')
      return { error: 'operation_unavailable' } as const;
    throw new Error('Mail redelivery unavailable');
  }
  return data as AnyRecord;
}

/**
 * The normal inbound resolver, without provisioning. Only the target's own
 * exact route counts; catch-all or any other mailbox returns null.
 */
async function resolveTargetMailbox(
  deps: Required<MailRedeliveryDependencies>,
  target: Target,
  address: string,
  ingressDomainId: string
) {
  const resolved = await deps.resolve({
    admin: deps.admin,
    canonicalDomainId: target.domainId,
    canonicalRecipient: address,
    ingressDomainId,
    provisionInternalUser: false,
  });
  return resolved?.route === 'exact' && resolved.mailbox.id === target.mailboxId
    ? (resolved.mailbox as AnyRecord)
    : null;
}

/** Catch-all messages addressed to exactly this recipient, not yet recorded. */
async function findPending(admin: AnyRecord, target: Target, address: string) {
  const pending: AnyRecord[] = [];
  let matched = 0;
  let alreadyRecorded = 0;
  for (let offset = 0; offset < MAX_MATCHES; offset += PAGE_SIZE) {
    const { data, error } = await privateTable(admin, 'mail_messages')
      .select(
        'id,mailbox_id,provider,raw_message_id,envelope_from,observed_recipient,ingress_domain_id,received_at,status,has_attachments'
      )
      .eq('direction', 'inbound')
      .eq('delivery_route', 'catch_all')
      // Whole-address equality; recipients are stored lowercased at ingest.
      .eq('envelope_to', address)
      .neq('mailbox_id', target.mailboxId)
      .order('received_at')
      .order('id')
      .range(offset, offset + PAGE_SIZE - 1);
    if (error) throw error;
    const rows = (data ?? []) as AnyRecord[];
    if (rows.length === 0) break;
    const { data: audits, error: auditError } = await privateTable(
      admin,
      'mail_redelivery_audit'
    )
      .select('source_message_id')
      .eq('target_mailbox_id', target.mailboxId)
      .in(
        'source_message_id',
        rows.map((row) => row.id)
      );
    if (auditError) throw auditError;
    const recorded = new Set(
      (audits ?? []).map((audit: AnyRecord) => audit.source_message_id)
    );
    matched += rows.length;
    for (const row of rows) {
      if (recorded.has(row.id)) alreadyRecorded += 1;
      else pending.push(row);
    }
    if (rows.length < PAGE_SIZE) break;
  }
  return { alreadyRecorded, matched, pending };
}

async function findDelivered(
  admin: AnyRecord,
  mailboxId: string,
  column: 'internet_message_id' | 'provider_message_id',
  value: string
) {
  const { data, error } = await privateTable(admin, 'mail_messages')
    .select('id,raw_message_id')
    .eq('mailbox_id', mailboxId)
    .eq(column, value)
    .limit(1)
    .maybeSingle();
  if (error) throw error;
  return data as AnyRecord | null;
}

async function hasRawDigest(
  admin: AnyRecord,
  rawMessageId: string | null,
  sha256: string
) {
  if (!rawMessageId) return false;
  const { data, error } = await privateTable(admin, 'mail_raw_messages')
    .select('sha256')
    .eq('id', rawMessageId)
    .maybeSingle();
  if (error) throw error;
  return data?.sha256 === sha256;
}

/** Read-only evaluation of one catch-all message; also repeated before writes. */
async function inspectSource(
  deps: Required<MailRedeliveryDependencies>,
  target: Target,
  address: string,
  source: AnyRecord
): Promise<Inspection> {
  if (source.status === 'quarantined')
    return { ok: false, reason: 'quarantined' };
  if (source.provider !== 'cloudflare' && source.provider !== 'ses')
    return { ok: false, reason: 'unsupported_provider' };
  const mailbox = await resolveTargetMailbox(
    deps,
    target,
    address,
    source.ingress_domain_id ?? target.domainId
  );
  if (!mailbox) return { ok: false, reason: 'resolver_mismatch' };
  const stored = await loadStoredMessage(deps.admin, source, deps.read);
  if (!stored.ok) return stored;

  // The email worker's delivery id: recipient plus raw digest. A second run, or
  // a second copy of the same MIME, finds the delivered message by it.
  const deliveryId = createHash('sha256')
    .update(`${address}:${stored.sha256}`)
    .digest('hex');
  // The writer reuses a row with the same delivery id or Message-ID.
  const existing =
    (await findDelivered(
      deps.admin,
      mailbox.id,
      'provider_message_id',
      deliveryId
    )) ??
    (stored.parsed.internetMessageId
      ? await findDelivered(
          deps.admin,
          mailbox.id,
          'internet_message_id',
          stored.parsed.internetMessageId
        )
      : null);
  // Only the same MIME bytes prove a delivery. Message-ID, sender and subject
  // are sender-controlled, so any other row leaves the catch-all copy in place.
  if (
    existing &&
    !(await hasRawDigest(deps.admin, existing.raw_message_id, stored.sha256))
  )
    return { ok: false, reason: 'message_id_conflict' };
  return {
    ok: true,
    deliveryId,
    existingId: existing?.id ?? null,
    mailbox,
    parsed: stored.parsed,
  };
}

function bump<K extends string>(counts: Partial<Record<K, number>>, key: K) {
  counts[key] = (counts[key] ?? 0) + 1;
}

/** Counts and shapes only: never an address, subject, sender or body. */
function shapesOf(rows: AnyRecord[]) {
  const providers: Record<string, number> = {};
  for (const row of rows) bump(providers, String(row.provider));
  const days = rows
    .map((row) => String(row.received_at ?? '').slice(0, 10))
    .filter(Boolean)
    .sort();
  return {
    providers,
    sourceMailboxes: new Set(rows.map((row) => row.mailbox_id)).size,
    withAttachments: rows.filter((row) => row.has_attachments).length,
    firstReceivedOn: days[0] ?? null,
    lastReceivedOn: days.at(-1) ?? null,
  };
}

export async function redeliverFromCatchAll(
  input: MailRedeliverRequest & { actorId: string },
  dependencies: MailRedeliveryDependencies
): Promise<MailRedeliveryRefusal | MailRedeliverReport> {
  const deps: Required<MailRedeliveryDependencies> = {
    read: readMailStoredObject,
    resolve: resolveInboundMailbox,
    write: createInboundMessage,
    ...dependencies,
  };
  const { admin } = deps;
  if (!input.actorId) return { error: 'forbidden' };
  const address = input.address.toLowerCase();

  const gate = await privateRpc(admin, 'mail_redelivery_target', {
    p_actor: input.actorId,
    p_address: address,
  });
  if (gate?.error) return { error: gate.error };
  if (!gate?.mailboxId || !gate.domainId)
    throw new Error('Mail redelivery unavailable');
  const target: Target = {
    domainId: gate.domainId,
    mailboxId: gate.mailboxId,
  };
  // Refuse the whole run, before any write, unless normal routing already
  // delivers this address to the target mailbox.
  if (!(await resolveTargetMailbox(deps, target, address, target.domainId)))
    return { error: 'resolver_mismatch' };

  const { alreadyRecorded, matched, pending } = await findPending(
    admin,
    target,
    address
  );
  const batch = pending.slice(0, input.limit);
  const skipped: Partial<Record<MailRedeliverSkipReason, number>> = {};
  const actionable: AnyRecord[] = [];
  let alreadyPresent = 0;
  for (const source of batch) {
    const inspection = await inspectSource(deps, target, address, source);
    if (!inspection.ok) {
      bump(skipped, inspection.reason);
      continue;
    }
    actionable.push(source);
    if (inspection.existingId) alreadyPresent += 1;
  }

  const report: MailRedeliverReport = {
    operationId: randomUUID(),
    dryRun: !input.apply,
    targetMailboxId: target.mailboxId,
    matched,
    alreadyRecorded,
    scanned: batch.length,
    actionable: actionable.length,
    wouldRedeliver: actionable.length - alreadyPresent,
    alreadyPresent,
    skipped,
    shapes: shapesOf(batch),
    applied: null,
  };
  if (!input.apply) return report;
  // The operator applies exactly the count the dry run reported.
  if (input.expected !== actionable.length)
    return { error: 'count_mismatch', actionable: actionable.length };

  const applied = {
    redelivered: 0,
    alreadyPresent: 0,
    archivedViews: 0,
    failed: {} as Record<string, number>,
  };
  report.applied = applied;
  for (const source of actionable) {
    try {
      const inspection = await inspectSource(deps, target, address, source);
      if (!inspection.ok) {
        bump(applied.failed, inspection.reason);
        continue;
      }
      let messageId = inspection.existingId;
      if (!messageId) {
        const message = await deps.write({
          admin,
          delivery: {
            envelopeFrom: source.envelope_from,
            envelopeTo: address,
            ingressDomainId: source.ingress_domain_id ?? target.domainId,
            observedRecipient: source.observed_recipient ?? address,
            route: 'exact',
          },
          mailbox: inspection.mailbox,
          parsed: inspection.parsed,
          provider: source.provider,
          providerMessageId: inspection.deliveryId,
          rawMessageId: source.raw_message_id,
        });
        messageId = message.id as string;
        // Keep the time the mail first arrived, not the time it was moved.
        const { error } = await privateTable(admin, 'mail_messages')
          .update({ received_at: source.received_at })
          .eq('id', messageId)
          .eq('mailbox_id', target.mailboxId);
        if (error) throw error;
      }
      // Verifies the delivered copy, writes the audit row and archives the
      // catch-all copy in one transaction.
      const recorded = await privateRpc(admin, 'record_mail_redelivery', {
        p_actor: input.actorId,
        p_operation_id: report.operationId,
        p_address: address,
        p_source_message: source.id,
        p_target_message: messageId,
      });
      if (!recorded?.outcome) {
        bump(applied.failed, String(recorded?.error ?? 'unrecorded'));
        // A lost gate or mailbox change ends the run; later writes would fail.
        if (
          recorded?.error !== 'delivery_unverified' &&
          recorded?.error !== 'source_ineligible'
        )
          break;
        continue;
      }
      if (inspection.existingId) applied.alreadyPresent += 1;
      else applied.redelivered += 1;
      applied.archivedViews += Number(recorded.archivedMembers ?? 0);
    } catch (error) {
      bump(applied.failed, 'delivery_failed');
      console.error('[mail] catch-all redelivery failed', {
        error: safeErrorFields(error),
        messageId: safeLogUuid(source.id),
        operationId: safeLogUuid(report.operationId),
      });
    }
  }
  return report;
}
