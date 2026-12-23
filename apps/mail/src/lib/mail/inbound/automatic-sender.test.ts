import { beforeEach, describe, expect, it, vi } from 'vitest';

type Row = Record<string, unknown>;

const world = vi.hoisted(() => ({
  managed: { managed: false } as Record<string, unknown>,
  failing: null as string | null,
  saved: [] as { row: Record<string, unknown>; table: string }[],
  tables: {} as Record<string, Record<string, unknown>[]>,
}));

/** The tables in memory. Every write is kept in `world.saved`. */
const admin = vi.hoisted(() => {
  const from = (table: string) => {
    const filters: [string, unknown][] = [];
    const save = (row: Row) => {
      world.saved.push({ row, table });
      return query;
    };
    const matching = () =>
      (world.tables[table] ?? []).filter((candidate) =>
        filters.every(([column, value]) =>
          Array.isArray(value)
            ? value.includes(candidate[column])
            : candidate[column] === value
        )
      );
    const query = {
      eq(column: string, value: unknown) {
        filters.push([column, value]);
        return query;
      },
      in(column: string, value: unknown[]) {
        filters.push([column, value]);
        return query;
      },
      ilike: (column: string, value: string) => query.eq(column, value),
      insert: save,
      limit(count: number) {
        const result =
          world.failing === table
            ? { data: null, error: { code: '57014' } }
            : { data: matching().slice(0, count), error: null };
        return Object.assign(Promise.resolve(result), {
          maybeSingle: query.maybeSingle,
        });
      },
      maybeSingle: async () => ({ data: matching()[0] ?? null, error: null }),
      order: () => query,
      select: () => query,
      single: async () => ({ data: { id: `${table}-1` }, error: null }),
      update: save,
      upsert: save,
    };
    return query;
  };
  const rpc = async (name: string, args: { p_mailbox_ids?: string[] }) => ({
    data:
      name === 'employee_inbound_mailbox'
        ? world.managed
        : name === 'mail_mailbox_readable_counts'
          ? (args.p_mailbox_ids ?? []).map((id) => ({
              mailbox_id: id,
              readable_member_count: 1,
              total_member_count: 1,
            }))
          : [],
    error: null,
  });
  return { from, schema: () => ({ from, rpc }) };
});

const deliver = vi.hoisted(() => vi.fn());
const rawEmail = vi.hoisted(() => ({ from: '', id: '' }));

vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: async () => admin,
}));
vi.mock('../groups/delivery', () => ({ deliverGroupMessage: deliver }));
vi.mock('../storage', () => ({
  createLegacyS3Client: () => ({
    send: async () => ({
      Body: {
        transformToString: async () =>
          `From: ${rawEmail.from}\r\nMessage-ID: ${rawEmail.id}\r\nTo: new@tuturuuu.com\r\nSubject: Hello\r\n\r\nText`,
      },
    }),
  }),
}));

import { handleCloudflareInboundEvent } from './cloudflare';
import {
  createInboundMessage,
  ingestSesNotification,
  resolveInboundMailbox,
} from './ingest';

const NEW = 'new@tuturuuu.com';
const mailbox = (address: string, status = 'active') => ({
  address,
  domain_id: 'own',
  id: `mailbox of ${address}`,
  status,
  type: 'personal',
});
const email = (
  sender: string | null,
  internetMessageId: string | null = null
) => ({
  from: sender ? { address: sender, displayName: null } : null,
  headers: (sender ? { from: sender } : {}) as Record<string, string>,
  internetMessageId,
});
const sesId = (id: string) => `<${id}@email.amazonses.com>`;
const resolve = (
  sender: string | null,
  canonicalRecipient = NEW,
  ingressDomainId = 'own',
  messageId: string | null = null
) =>
  resolveInboundMailbox({
    admin,
    canonicalDomainId: 'own',
    canonicalRecipient,
    ingressDomainId,
    email: email(sender, messageId),
    provisionInternalUser: false,
  });

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  deliver.mockResolvedValue({ imported: 1, status: 'imported' });
  world.managed = { managed: false };
  world.failing = null;
  world.saved.length = 0;
  world.tables = {
    email_audit: [],
    mail_domains: [
      {
        catch_all_enabled: true,
        catch_all_mailbox_id: 'mailbox of all@tuturuuu.com',
        domain: 'tuturuuu.com',
        id: 'own',
        inbound_provider: 'cloudflare',
        status: 'active',
      },
      {
        canonical_domain_id: 'own',
        catch_all_enabled: true,
        catch_all_mailbox_id: 'mailbox of all@tuturuuu.com',
        domain: 'ingest.example.com',
        id: 'other-way-in',
        inbound_provider: 'cloudflare',
        status: 'active',
      },
    ],
    mail_mailboxes: [
      mailbox('all@tuturuuu.com'),
      mailbox('colleague@tuturuuu.com'),
      mailbox('former@tuturuuu.com', 'archived'),
    ],
    workspace_email_credentials: [],
  };
});

describe('the catch-all mailbox', () => {
  it.each([
    'noreply@tuturuuu.com',
    'Tuturuuu <NoReply@Tuturuuu.com>',
    'notifications@tuturuuu.com',
    'noreply@mail.app.supabase.io',
    'account-verification-noreply@google.com',
    'no-reply@google.com',
    'Google <noreply@google.com>',
    'no-reply@accounts.google.com',
    'noreply@github.com',
    'appleid@id.apple.com',
    'noreply@email.apple.com',
    'account-security-noreply@accountprotection.microsoft.com',
    'hello@mail.tuturuuu.com',
    'hello@tutur3u.com',
    'former@tuturuuu.com',
    'Cloudflare <noreply@notify.cloudflare.com>',
    '"Tuturuuu, Accounts" <noreply@tuturuuu.com>',
  ])('gets no sign-in email: %s', async (sender) => {
    await expect(resolve(sender)).resolves.toBeNull();
    // Nor when another domain takes in the mail for ours.
    await expect(resolve(sender, NEW, 'other-way-in')).resolves.toBeNull();
  });

  it.each(['noreply@tuturuuu.com', 'notifications@tuturuuu.com'])(
    'gets none from %s, even if a mailbox has that address',
    async (sender) => {
      world.tables.mail_mailboxes?.push(mailbox(sender));
      await expect(resolve(sender)).resolves.toBeNull();
    }
  );

  it.each([
    'person@example.com',
    'colleague@tuturuuu.com',
    'Colleague <Colleague@Tuturuuu.com>',
    'hello@nottuturuuu.com',
    'hello@tuturuuu.com.example.com',
    'notifications@github.com',
    'drive-shares-dm-noreply@google.com',
    'noreply@github.com.example.com',
    'no-reply@accounts.google.com.example.com',
    'noreply@tuturuuu.com@example.com',
    null,
  ])('still gets other emails: %s', async (sender) => {
    await expect(resolve(sender)).resolves.toMatchObject({
      mailbox: { id: 'mailbox of all@tuturuuu.com' },
      route: 'catch_all',
    });
    await expect(resolve(sender, NEW, 'other-way-in')).resolves.toMatchObject({
      route: 'catch_all',
    });
  });

  it('gets no sign-in email for a former employee either', async () => {
    world.managed = { mailbox: null, managed: true, reason: 'offboarded' };
    await expect(resolve('notifications@tuturuuu.com')).resolves.toBeNull();
    await expect(resolve('person@example.com')).resolves.toMatchObject({
      catchAllLabel: { name: 'former: new' },
      route: 'catch_all',
    });
  });

  it.each([
    ['email_audit', 'hello@tuturuuu.com', sesId('1')],
    ['mail_mailboxes', 'hello@tuturuuu.com', null],
    ['workspace_email_credentials', 'person@example.com', sesId('1')],
  ])('gets nothing while %s cannot be read', async (table, sender, id) => {
    world.failing = table;
    await expect(resolve(sender, NEW, 'own', id)).rejects.toEqual({
      code: '57014',
    });
  });
});

describe('emails our apps send', () => {
  const log = (template_type: string | null) => {
    world.tables.email_audit = [{ message_id: 'sent-1', template_type }];
  };
  const send = (sender: string, id = 'sent-1') =>
    resolve(sender, NEW, 'own', sesId(id));
  const SENDERS = [
    'notifications@tuturuuu.com',
    'hello@tuturuuu.com',
    // A mailbox has this address, and the last one isn't at our domains.
    'colleague@tuturuuu.com',
    'school@example.com',
  ];

  it.each([
    'auth-recovery',
    'admin-access-invite',
    'workspace-invite',
    'tulearn-parent-invite',
    'topic-announcement-contact-verification',
    'external-project:some-app',
    'a-kind-of-tomorrow',
    null,
  ])('stay out of the catch-all if they are %s', async (kind) => {
    log(kind);
    for (const sender of SENDERS) {
      await expect(send(sender)).resolves.toBeNull();
    }
  });

  it.each([
    'calendar-event-invitation',
    'form-response-copy',
    'form-submission-notification',
    'infrastructure-docker-recovery-alert',
    'mail',
    'notification-digest',
  ])('reach it if they are %s', async (kind) => {
    log(kind);
    for (const sender of SENDERS) {
      await expect(send(sender)).resolves.toMatchObject({
        route: 'catch_all',
      });
    }
  });

  it('stay out if the send log has no entry', async () => {
    world.tables.workspace_email_credentials = [
      { id: 'credentials', source_email: 'school@example.com' },
    ];
    for (const sender of SENDERS) {
      await expect(send(sender, 'unknown')).resolves.toBeNull();
    }
  });

  it("don't include what others send through Amazon", async () => {
    log('auth-recovery');
    await expect(send('shop@example.com', 'theirs')).resolves.toMatchObject({
      route: 'catch_all',
    });
  });

  it("don't include what a person writes from the same address", async () => {
    world.tables.workspace_email_credentials = [
      { id: 'credentials', source_email: 'school@example.com' },
    ];
    await expect(
      resolve('school@example.com', NEW, 'own', '<1@mail.example.com>')
    ).resolves.toMatchObject({ route: 'catch_all' });
  });
});

describe('a mailbox that forwards', () => {
  /** The mailboxes that got the email. */
  const deliverTo = async (address: string, sender: string) => {
    world.saved.length = 0;
    const source = {
      ...mailbox('colleague@tuturuuu.com'),
      metadata: {
        mail_automation: { forwarding: { address, mode: 'mailbox' } },
      },
    };
    await createInboundMessage({
      admin,
      mailbox: source,
      parsed: {
        ...email(sender),
        attachments: [],
        bodyHtml: null,
        bodyText: 'Text',
        cc: [],
        inReplyTo: null,
        references: [],
        subject: 'Hello',
        to: [],
      },
      provider: 'cloudflare',
      providerMessageId: 'message-1',
      rawMessageId: 'raw-1',
    });
    return world.saved
      .filter(({ table }) => table === 'mail_messages')
      .map(({ row }) => row.mailbox_id);
  };
  const own = 'mailbox of colleague@tuturuuu.com';

  it('keeps sign-in emails from the catch-all', async () => {
    await expect(
      deliverTo('all@tuturuuu.com', 'noreply@tuturuuu.com')
    ).resolves.toEqual([own]);
    await expect(
      deliverTo('all@tuturuuu.com', 'person@example.com')
    ).resolves.toEqual([own, 'mailbox of all@tuturuuu.com']);
  });

  it('passes them on to any other mailbox', async () => {
    world.tables.mail_mailboxes?.push(mailbox('second@tuturuuu.com'));
    await expect(
      deliverTo('second@tuturuuu.com', 'noreply@tuturuuu.com')
    ).resolves.toEqual([own, 'mailbox of second@tuturuuu.com']);
  });
});

it('delivers a sign-in email to the mailbox of its recipient', async () => {
  await expect(
    resolve('noreply@tuturuuu.com', 'colleague@tuturuuu.com')
  ).resolves.toMatchObject({
    mailbox: { id: 'mailbox of colleague@tuturuuu.com' },
    route: 'exact',
  });
});

describe('both ways an email comes in', () => {
  const stored = {
    bucketName: 'mail',
    contentType: 'message/rfc822',
    objectKey: 'raw.eml',
    objectKind: 'raw_mime' as const,
    sha256: 'a'.repeat(64),
    sizeBytes: 1,
  };
  const ways = {
    Cloudflare: (from: string) =>
      handleCloudflareInboundEvent({
        bodyObjects: [],
        deliveryId: 'b'.repeat(64),
        domain: 'tuturuuu.com',
        envelope: { from: 'bounce@example.com', to: NEW },
        parsed: {
          attachments: [],
          bodyHtml: null,
          bodyText: 'Text',
          cc: [],
          from: { address: from, displayName: null },
          headers: {},
          inReplyTo: null,
          internetMessageId: null,
          references: [],
          subject: 'Hello',
          to: [{ address: NEW, displayName: null }],
        },
        rawObject: stored,
        type: 'ingest',
      }),
    'Amazon SES': (from: string) => {
      rawEmail.from = from;
      for (const domain of world.tables.mail_domains ?? []) {
        domain.inbound_provider = 'ses';
      }
      return ingestSesNotification({
        mail: { messageId: 'message-1', source: 'bounce@example.com' },
        receipt: {
          action: { bucketName: 'mail', objectKey: 'raw' },
          recipients: [NEW],
        },
      });
    },
  };

  it.each(Object.entries(ways))('%s follows the rule', async (_name, send) => {
    for (const sender of ['noreply@tuturuuu.com', 'noreply@github.com']) {
      await expect(send(sender)).resolves.toEqual({
        imported: 0,
        status: 'quarantined',
      });
    }
    expect(deliver).not.toHaveBeenCalled();
    expect(world.saved).toContainEqual({
      row: expect.objectContaining({ status: 'quarantined' }),
      table: 'mail_inbound_jobs',
    });

    await expect(send('person@example.com')).resolves.toMatchObject({
      status: 'imported',
    });
    expect(deliver.mock.calls[0]?.[0]).toMatchObject({
      delivery: { route: 'catch_all' },
    });
  });
});
