import { createHash, randomUUID } from 'node:crypto';
import type { AnyRecord } from '../inbound/types';

export const ACTOR = '11111111-1111-4111-8111-111111111111';
export const DOMAIN = '22222222-2222-4222-8222-222222222222';
export const TARGET = '33333333-3333-4333-8333-333333333333';
export const CATCH_ALL = '44444444-4444-4444-8444-444444444444';
export const ADDRESS = 'an@tuturuuu.com';
export const LOOKALIKE = 'dan@tuturuuu.com';

type Filter = (row: AnyRecord) => boolean;

function likeToRegExp(pattern: string) {
  const escaped = pattern.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
  return new RegExp(`^${escaped.replaceAll('%', '.*')}$`, 'iu');
}

/**
 * A small PostgREST stand-in that honors filters, so a looser filter really
 * returns more rows. The two SQL functions are modelled on their migration;
 * their own rules are proven by the database test.
 */
export function createMailStore() {
  const tables: Record<string, AnyRecord[]> = {
    mail_attachments: [],
    mail_domains: [
      {
        id: DOMAIN,
        domain: 'tuturuuu.com',
        status: 'active',
        catch_all_enabled: true,
        catch_all_mailbox_id: CATCH_ALL,
      },
    ],
    mail_labels: [],
    mail_mailboxes: [
      {
        id: TARGET,
        address: ADDRESS,
        domain_id: DOMAIN,
        status: 'active',
        type: 'personal',
        metadata: {},
      },
      {
        id: CATCH_ALL,
        address: 'inbox-catch-all@tuturuuu.com',
        domain_id: DOMAIN,
        status: 'active',
        type: 'personal',
        metadata: {},
      },
    ],
    mail_message_labels: [],
    mail_messages: [],
    mail_raw_messages: [],
    mail_recipients: [],
    mail_redelivery_audit: [],
    mail_sender_blocks: [],
    mail_stored_objects: [],
    mail_threads: [],
  };
  const objects = new Map<string, Uint8Array>();
  const archived: string[] = [];
  const writes: string[] = [];
  const calls: string[] = [];
  const state = {
    /** What the database gate answers; null derives it from the mailbox. */
    gate: null as AnyRecord | null,
    employee: { managed: false } as AnyRecord,
    recordError: null as string | null,
  };

  function builder(table: string) {
    const filters: Filter[] = [];
    let window: [number, number] | null = null;
    let inserted: AnyRecord[] | null = null;
    let patch: AnyRecord | null = null;
    const rows = () => {
      if (inserted) return inserted;
      const matched = (tables[table] ?? []).filter((row) =>
        filters.every((filter) => filter(row))
      );
      if (patch) {
        for (const row of matched) Object.assign(row, patch);
        patch = null;
      }
      return window ? matched.slice(window[0], window[1] + 1) : matched;
    };
    const add = (value: AnyRecord | AnyRecord[], conflict?: string) => {
      writes.push(table);
      const store = (tables[table] ??= []);
      const keys = conflict?.split(',');
      inserted = (Array.isArray(value) ? value : [value]).map((row) => {
        const found =
          keys &&
          store.find((entry) => keys.every((key) => entry[key] === row[key]));
        if (found) return Object.assign(found, row);
        const created = { id: randomUUID(), ...row };
        store.push(created);
        return created;
      });
      return api;
    };
    const where = (filter: Filter) => {
      filters.push(filter);
      return api;
    };
    const api: AnyRecord = {
      select: () => api,
      order: () => api,
      eq: (column: string, value: unknown) =>
        where((row) => row[column] === value),
      neq: (column: string, value: unknown) =>
        where((row) => row[column] !== value),
      is: (column: string, value: unknown) =>
        where((row) => (row[column] ?? null) === value),
      in: (column: string, values: unknown[]) =>
        where((row) => values.includes(row[column])),
      like: (column: string, pattern: string) =>
        where((row) => likeToRegExp(pattern).test(String(row[column] ?? ''))),
      ilike: (column: string, pattern: string) =>
        where((row) => likeToRegExp(pattern).test(String(row[column] ?? ''))),
      not: () => api,
      gte: () => api,
      limit: (count: number) => {
        window = [0, count - 1];
        return api;
      },
      range: (from: number, to: number) => {
        window = [from, to];
        return api;
      },
      insert: (value: AnyRecord | AnyRecord[]) => add(value),
      upsert: (
        value: AnyRecord | AnyRecord[],
        options?: { onConflict: string }
      ) => add(value, options?.onConflict),
      update: (value: AnyRecord) => {
        writes.push(table);
        patch = value;
        return api;
      },
      maybeSingle: async () => ({ data: rows()[0] ?? null, error: null }),
      single: async () => ({ data: rows()[0] ?? null, error: null }),
      // biome-ignore lint/suspicious/noThenProperty: PostgREST builders are thenables.
      then: (resolve: (value: AnyRecord) => unknown) =>
        resolve({ data: rows(), error: null }),
    };
    return api;
  }

  function targetGate(address: string) {
    if (state.gate) return state.gate;
    const mailbox = tables.mail_mailboxes!.find(
      (row) => row.address === address
    );
    if (!mailbox) return { error: 'mailbox_not_found' };
    return mailbox.status === 'active'
      ? { mailboxId: mailbox.id, domainId: DOMAIN }
      : { error: 'mailbox_ineligible' };
  }

  async function rpc(name: string, args: AnyRecord) {
    calls.push(name);
    if (name === 'employee_inbound_mailbox')
      return { data: state.employee, error: null };
    if (name === 'mail_mailbox_readable_counts') {
      const ids = (args.p_mailbox_ids as string[]) ?? [];
      return {
        data: ids.map((id) => ({
          mailbox_id: id,
          readable_manager_count: 1,
          readable_member_count: 1,
          readable_owner_count: 1,
        })),
        error: null,
      };
    }
    if (name === 'find_confirmed_readable_user_by_email') {
      return { data: [], error: null };
    }
    if (name === 'mail_redelivery_target') {
      return {
        data:
          args.p_actor === ACTOR
            ? targetGate(args.p_address)
            : { error: 'forbidden' },
        error: null,
      };
    }
    if (name === 'record_mail_redelivery') {
      if (state.recordError)
        return { data: { error: state.recordError }, error: null };
      const digestOf = (id: string) => {
        const message = tables.mail_messages!.find((row) => row.id === id);
        return tables.mail_raw_messages!.find(
          (row) => row.id === message?.raw_message_id
        )?.sha256;
      };
      const delivered = digestOf(args.p_target_message);
      if (!delivered || delivered !== digestOf(args.p_source_message))
        return { data: { error: 'delivery_unverified' }, error: null };
      writes.push('mail_redelivery_audit');
      tables.mail_redelivery_audit!.push({
        actor_id: args.p_actor,
        operation_id: args.p_operation_id,
        source_message_id: args.p_source_message,
        target_message_id: args.p_target_message,
        target_mailbox_id: targetGate(args.p_address).mailboxId,
      });
      archived.push(args.p_source_message);
      return {
        data: { outcome: 'recorded', archivedMembers: 1 },
        error: null,
      };
    }
    throw new Error(`unexpected rpc ${name}`);
  }

  const admin: AnyRecord = {
    schema: () => ({ from: builder, rpc }),
    from: builder,
    rpc,
  };

  /** Stores one catch-all delivery the way inbound ingestion leaves it. */
  function addCatchAll({
    recipient = ADDRESS,
    subject = 'SECRET-SUBJECT',
    messageId = `<${randomUUID()}@sender.test>`,
    raw,
    route = 'catch_all',
    status = 'received',
  }: {
    recipient?: string;
    subject?: string;
    messageId?: string;
    raw?: string;
    route?: string;
    status?: string;
  } = {}) {
    const mime =
      raw ??
      [
        'From: SECRET-SENDER <secret.sender@sender.test>',
        `To: ${recipient}`,
        `Subject: ${subject}`,
        `Message-ID: ${messageId}`,
        'Content-Type: text/plain; charset=utf-8',
        '',
        'SECRET-BODY',
      ].join('\r\n');
    const bytes = new TextEncoder().encode(mime);
    const sha256 = createHash('sha256').update(bytes).digest('hex');
    const key = randomUUID();
    objects.set(key, bytes);
    const stored = {
      id: randomUUID(),
      provider: 'r2',
      bucket_name: 'mail',
      object_key: key,
      object_kind: 'raw_mime',
    };
    tables.mail_stored_objects!.push(stored);
    const rawRow = {
      id: randomUUID(),
      stored_object_id: stored.id,
      sha256,
      status: 'imported',
    };
    tables.mail_raw_messages!.push(rawRow);
    const message = {
      id: randomUUID(),
      mailbox_id: CATCH_ALL,
      direction: 'inbound',
      delivery_route: route,
      envelope_to: recipient,
      envelope_from: 'secret.sender@sender.test',
      observed_recipient: recipient,
      ingress_domain_id: DOMAIN,
      provider: 'cloudflare',
      provider_message_id: createHash('sha256')
        .update(`${recipient}:${sha256}`)
        .digest('hex'),
      internet_message_id: messageId,
      raw_message_id: rawRow.id,
      from_address: 'secret.sender@sender.test',
      subject,
      status,
      has_attachments: false,
      received_at: '2026-12-01T03:00:00.000Z',
    };
    tables.mail_messages!.push(message);
    return { message, objectKey: key, raw: mime };
  }

  const read = async ({ objectKey }: { objectKey: string }) => {
    const bytes = objects.get(objectKey);
    if (!bytes) throw new Error('missing object');
    return bytes;
  };
  const inbox = (mailboxId = TARGET) =>
    tables.mail_messages!.filter((row) => row.mailbox_id === mailboxId);

  return {
    addCatchAll,
    admin,
    archived,
    calls,
    inbox,
    objects,
    read,
    state,
    tables,
    writes,
  };
}
