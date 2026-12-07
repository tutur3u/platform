import { createHash } from 'node:crypto';
import { mailRedeliverReport } from '@tuturuuu/internal-api/mail-admin';
import { describe, expect, it } from 'vitest';
import { redeliverFromCatchAll } from './redeliver';
import {
  ACTOR,
  ADDRESS,
  CATCH_ALL,
  createMailStore,
  DOMAIN,
  LOOKALIKE,
  TARGET,
} from './redeliver.fixture';

type Store = ReturnType<typeof createMailStore>;

function run(
  store: Store,
  options: { apply?: boolean; expected?: number; actorId?: string } = {}
) {
  return redeliverFromCatchAll(
    {
      actorId: options.actorId ?? ACTOR,
      address: ADDRESS,
      apply: options.apply ?? false,
      expected: options.expected,
      limit: 50,
    },
    { admin: store.admin, read: store.read }
  );
}

const apply = (store: Store, expected: number) =>
  run(store, { apply: true, expected });

function expectNoWrites(store: Store) {
  expect(store.writes).toEqual([]);
  expect(store.archived).toEqual([]);
  expect(store.inbox()).toEqual([]);
}

describe('redeliver from catch-all', () => {
  it('moves only mail whose envelope recipient is exactly the address', async () => {
    const store = createMailStore();
    const own = store.addCatchAll();
    // an@tuturuuu.com is a substring of dan@tuturuuu.com.
    const other = store.addCatchAll({ recipient: LOOKALIKE });
    store.addCatchAll({ route: 'exact' });

    const result = await apply(store, 1);

    expect(result).toMatchObject({
      matched: 1,
      actionable: 1,
      applied: { redelivered: 1, alreadyPresent: 0, failed: {} },
    });
    expect(store.archived).toEqual([own.message.id]);
    expect(store.archived).not.toContain(other.message.id);
    expect(store.inbox()).toHaveLength(1);
  });

  it('delivers through the inbound pipeline with the recipient and digest id', async () => {
    const store = createMailStore();
    const own = store.addCatchAll();
    const sha = createHash('sha256').update(own.raw).digest('hex');

    await apply(store, 1);

    const [delivered] = store.inbox();
    expect(delivered).toMatchObject({
      delivery_route: 'exact',
      envelope_to: ADDRESS,
      provider_message_id: createHash('sha256')
        .update(`${ADDRESS}:${sha}`)
        .digest('hex'),
      raw_message_id: own.message.raw_message_id,
      received_at: own.message.received_at,
      subject: 'SECRET-SUBJECT',
    });
    expect(delivered?.body_text).toContain('SECRET-BODY');
    expect(store.tables.mail_message_labels).toHaveLength(1);
  });

  it('adds nothing when run again, or for a second copy of the same MIME', async () => {
    const store = createMailStore();
    const first = store.addCatchAll();
    store.addCatchAll({
      raw: first.raw,
      messageId: first.message.internet_message_id,
    });

    expect(await apply(store, 2)).toMatchObject({
      applied: { redelivered: 1, alreadyPresent: 1 },
    });
    expect(await apply(store, 0)).toMatchObject({
      matched: 2,
      alreadyRecorded: 2,
      actionable: 0,
      applied: { redelivered: 0, alreadyPresent: 0 },
    });
    expect(store.inbox()).toHaveLength(1);
    expect(store.tables.mail_redelivery_audit).toHaveLength(2);
  });

  it('finds an earlier delivery by its id when the audit row is missing', async () => {
    const store = createMailStore();
    store.addCatchAll({ messageId: '' });
    store.state.recordError = 'delivery_unverified';
    expect(await apply(store, 1)).toMatchObject({
      applied: { redelivered: 0, failed: { delivery_unverified: 1 } },
    });
    expect(store.archived).toEqual([]);

    store.state.recordError = null;
    expect(await apply(store, 1)).toMatchObject({
      applied: { redelivered: 0, alreadyPresent: 1 },
    });
    expect(store.inbox()).toHaveLength(1);
  });

  it('skips a message the resolver routes elsewhere, without archive or copy', async () => {
    const store = createMailStore();
    const own = store.addCatchAll();
    // Routing changes after the run is admitted: the per-message resolve must
    // still decide.
    let calls = 0;
    const result = await redeliverFromCatchAll(
      {
        actorId: ACTOR,
        address: ADDRESS,
        apply: true,
        expected: 0,
        limit: 50,
      },
      {
        admin: store.admin,
        read: store.read,
        resolve: async () =>
          calls++ === 0
            ? { mailbox: { id: TARGET }, route: 'exact' }
            : { mailbox: { id: CATCH_ALL }, route: 'exact' },
      }
    );

    expect(result).toMatchObject({
      actionable: 0,
      skipped: { resolver_mismatch: 1 },
      applied: { redelivered: 0 },
    });
    expect(store.archived).not.toContain(own.message.id);
    expectNoWrites(store);
  });

  it.each([
    ['another mailbox', { mailbox: { id: CATCH_ALL }, route: 'exact' }],
    ['catch-all', { mailbox: { id: TARGET }, route: 'catch_all' }],
    ['nothing', null],
  ] as const)(
    'refuses the run before any write when routing returns %s',
    async (_label, resolved) => {
      const store = createMailStore();
      store.addCatchAll();
      const result = await redeliverFromCatchAll(
        {
          actorId: ACTOR,
          address: ADDRESS,
          apply: true,
          expected: 1,
          limit: 50,
        },
        {
          admin: store.admin,
          read: store.read,
          resolve: async () => resolved,
        }
      );
      expect(result).toEqual({ error: 'resolver_mismatch' });
      expectNoWrites(store);
    }
  );

  it('refuses an inactive mailbox even if the database gate let it through', async () => {
    const store = createMailStore();
    store.addCatchAll();
    store.tables.mail_mailboxes![0]!.status = 'disabled';
    store.state.gate = { mailboxId: TARGET, domainId: DOMAIN };

    expect(await apply(store, 1)).toEqual({ error: 'resolver_mismatch' });
    expectNoWrites(store);
  });

  it('refuses an employee address whose mailbox is not yet active', async () => {
    const store = createMailStore();
    store.addCatchAll();
    store.state.employee = { managed: true, mailbox: null };
    store.state.gate = { mailboxId: TARGET, domainId: DOMAIN };

    expect(await apply(store, 1)).toEqual({ error: 'resolver_mismatch' });
    expectNoWrites(store);
  });

  it('refuses a disabled mailbox at the database gate', async () => {
    const store = createMailStore();
    store.addCatchAll();
    store.tables.mail_mailboxes![0]!.status = 'disabled';

    expect(await apply(store, 1)).toEqual({ error: 'mailbox_ineligible' });
    expectNoWrites(store);
  });

  it.each([
    ['a non-staff actor', '99999999-9999-4999-8999-999999999999'],
    ['a missing actor', ''],
  ])('refuses %s', async (_label, actorId) => {
    const store = createMailStore();
    store.addCatchAll();

    expect(await run(store, { actorId, apply: true, expected: 1 })).toEqual({
      error: 'forbidden',
    });
    expectNoWrites(store);
  });

  it('dry run writes nothing and reports counts and shapes only', async () => {
    const store = createMailStore();
    store.addCatchAll();
    store.addCatchAll({ status: 'quarantined' });

    const result = await run(store);

    expect(mailRedeliverReport.parse(result)).toMatchObject({
      dryRun: true,
      matched: 2,
      actionable: 1,
      wouldRedeliver: 1,
      skipped: { quarantined: 1 },
      applied: null,
    });
    const output = JSON.stringify(result);
    for (const secret of [
      'SECRET',
      'secret.sender',
      'sender.test',
      ADDRESS,
      'inbox-catch-all',
    ]) {
      expect(output.toLowerCase()).not.toContain(secret.toLowerCase());
    }
    expectNoWrites(store);
  });

  it('writes nothing when the expected count differs from the dry run', async () => {
    const store = createMailStore();
    store.addCatchAll();

    expect(await apply(store, 2)).toEqual({
      error: 'count_mismatch',
      actionable: 1,
    });
    expectNoWrites(store);
  });

  it('never ingests stored bytes that differ from the recorded digest', async () => {
    const store = createMailStore();
    const own = store.addCatchAll();
    store.objects.set(own.objectKey, new TextEncoder().encode('Subject: x'));

    expect(await apply(store, 0)).toMatchObject({
      skipped: { raw_mismatch: 1 },
    });
    expectNoWrites(store);
  });

  it.each([
    ['different bytes', 'raw-other'],
    ['no stored MIME', null],
  ])(
    'keeps the catch-all copy when a look-alike has %s',
    async (_label, rawId) => {
      const store = createMailStore();
      const own = store.addCatchAll();
      store.tables.mail_raw_messages!.push({
        id: 'raw-other',
        sha256: 'f'.repeat(64),
      });
      // Everything a sender controls matches: Message-ID, From and Subject.
      store.tables.mail_messages!.push({
        id: 'look-alike',
        mailbox_id: TARGET,
        raw_message_id: rawId,
        internet_message_id: own.message.internet_message_id,
        from_address: own.message.from_address,
        subject: own.message.subject,
      });

      expect(await run(store)).toMatchObject({
        actionable: 0,
        alreadyPresent: 0,
        skipped: { message_id_conflict: 1 },
      });
      expect(await apply(store, 0)).toMatchObject({
        skipped: { message_id_conflict: 1 },
        applied: { redelivered: 0, alreadyPresent: 0 },
      });
      expect(store.calls).not.toContain('record_mail_redelivery');
      expect(store.writes).toEqual([]);
      expect(store.archived).toEqual([]);
    }
  );

  it('stops the run when the database gate is lost between messages', async () => {
    const store = createMailStore();
    store.addCatchAll();
    store.addCatchAll();
    store.state.recordError = 'forbidden';

    expect(await apply(store, 2)).toMatchObject({
      applied: { redelivered: 0, failed: { forbidden: 1 } },
    });
    expect(store.inbox()).toHaveLength(1);
    expect(store.archived).toEqual([]);
  });
});
