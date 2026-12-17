import { describe, expect, it, vi } from 'vitest';
import type { ParsedEmail } from '../inbound/types';
import { evaluateInboundSpam } from './ingest';
import { decideSpam } from './policy';
import { recordSpamDecision, resolveSenderRule } from './store';

type Rows = Record<string, { data?: unknown; error?: unknown }>;

function fakeAdmin(rows: Rows) {
  const calls: string[] = [];
  const filters: Array<[table: string, column: string, value: unknown]> = [];
  const upserts: Array<{ table: string; row: unknown }> = [];
  const admin = {
    schema: () => ({
      from: (table: string) => {
        calls.push(table);
        const result = rows[table] ?? { data: [], error: null };
        const builder: Record<string, unknown> = {
          then: (resolve: (value: unknown) => unknown) =>
            resolve({ data: result.data ?? [], error: result.error ?? null }),
          upsert: (row: unknown) => {
            upserts.push({ row, table });
            return Promise.resolve({ error: result.error ?? null });
          },
        };
        for (const method of ['select', 'order', 'limit'])
          builder[method] = () => builder;
        for (const method of ['eq', 'in'])
          builder[method] = (column: string, value: unknown) => {
            filters.push([table, column, value]);
            return builder;
          };
        return builder;
      },
    }),
  };
  return { admin, calls, filters, upserts };
}

const parsed = {
  from: { address: 'person@example.com', displayName: null },
} as ParsedEmail;
const mailbox = { address: 'me@tuturuuu.com', id: 'mailbox' };
const aligned = {
  dkim: 'pass',
  dmarc: 'pass',
  fromAligned: true,
  spf: 'pass',
} as const;
const forged = { ...aligned, dmarc: 'fail', fromAligned: false } as const;

describe('resolveSenderRule', () => {
  it('prefers the address rule over a domain rule', () => {
    const rules = [
      { kind: 'domain', value: 'example.com', verdict: 'not_spam' },
      { kind: 'address', value: 'person@example.com', verdict: 'spam' },
    ];
    expect(resolveSenderRule('person@example.com', rules)).toBe('spam');
    expect(resolveSenderRule('other@mail.example.com', rules)).toBe('not_spam');
    expect(resolveSenderRule('x@else.test', rules)).toBeNull();
  });
});

describe('evaluateInboundSpam', () => {
  it('treats an authenticated sender on the mailbox domain as internal without lookups', async () => {
    const { admin, calls } = fakeAdmin({});
    const decision = await evaluateInboundSpam({
      admin,
      mailbox,
      parsed: {
        ...parsed,
        from: { address: 'ops@tuturuuu.com', displayName: null },
      },
      repliedMessageIds: [],
      senderAuth: aligned,
    });
    expect(decision.rule).toBe('internal_sender');
    expect(calls).toEqual([]);
  });

  it('does not trust an internal From domain without aligned authentication', async () => {
    const { admin } = fakeAdmin({});
    const decision = await evaluateInboundSpam({
      admin,
      mailbox,
      parsed: {
        ...parsed,
        from: { address: 'ceo@tuturuuu.com', displayName: null },
      },
      repliedMessageIds: [],
      senderAuth: forged,
    });
    expect(decision.rule).toBe('model_unavailable');
  });

  it('uses a stored spam rule and skips the correspondent lookup', async () => {
    const { admin, calls } = fakeAdmin({
      mail_sender_spam_rules: {
        data: [
          { kind: 'address', value: 'person@example.com', verdict: 'spam' },
        ],
      },
    });
    const decision = await evaluateInboundSpam({
      admin,
      mailbox,
      parsed,
      repliedMessageIds: [],
      senderAuth: null,
    });
    expect(decision).toMatchObject({ outcome: 'spam', rule: 'spam_rule' });
    expect(calls).toEqual(['mail_sender_spam_rules']);
  });

  it('recognizes a known correspondent from recent outbound mail', async () => {
    const { admin, calls, filters } = fakeAdmin({
      mail_messages: { data: [{ id: 'sent-1' }] },
      mail_recipients: { data: [{ id: 'recipient-1' }] },
    });
    const decision = await evaluateInboundSpam({
      admin,
      mailbox,
      parsed,
      repliedMessageIds: [],
      senderAuth: aligned,
    });
    expect(decision).toMatchObject({
      rule: 'known_correspondent',
      senderAligned: true,
    });
    // Drafts and failed sends are not correspondence.
    expect(filters).toContainEqual(['mail_messages', 'status', 'sent']);
    expect(calls).toEqual([
      'mail_sender_spam_rules',
      'mail_messages',
      'mail_recipients',
    ]);
  });

  it('accepts a reply only from somebody the referenced mail was sent to', async () => {
    const evaluate = (recipients: unknown[]) => {
      const fake = fakeAdmin({ mail_recipients: { data: recipients } });
      return evaluateInboundSpam({
        admin: fake.admin,
        mailbox,
        parsed,
        repliedMessageIds: ['sent-1'],
        senderAuth: aligned,
      }).then((decision) => ({ ...fake, decision }));
    };
    const reply = await evaluate([{ id: 'recipient-1' }]);
    expect(reply.decision).toMatchObject({
      outcome: 'inbox',
      rule: 'thread_reply',
    });
    expect(reply.filters).toEqual(
      expect.arrayContaining([
        ['mail_recipients', 'message_id', ['sent-1']],
        ['mail_recipients', 'address', 'person@example.com'],
      ])
    );
    expect((await evaluate([])).decision.rule).toBe('model_unavailable');
  });

  it('gives a forged From no benefit from a rule, a reply or past mail', async () => {
    const { admin, calls } = fakeAdmin({
      mail_messages: { data: [{ id: 'sent-1' }] },
      mail_recipients: { data: [{ id: 'recipient-1' }] },
      mail_sender_spam_rules: {
        data: [
          { kind: 'address', value: 'person@example.com', verdict: 'not_spam' },
        ],
      },
    });
    const decision = await evaluateInboundSpam({
      admin,
      mailbox,
      parsed,
      repliedMessageIds: ['sent-1'],
      senderAuth: forged,
    });
    expect(decision).toMatchObject({
      outcome: 'inbox',
      rule: 'model_unavailable',
      senderAligned: false,
    });
    expect(calls).toEqual(['mail_sender_spam_rules']);
  });

  it.each([
    ['sender rule', 'mail_sender_spam_rules'],
    ['sent mail', 'mail_messages'],
    ['recipient', 'mail_recipients'],
  ])('delivers to Inbox when the %s lookup fails', async (_label, table) => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { admin } = fakeAdmin({
      mail_messages: { data: [{ id: 'sent-1' }] },
      [table]: { error: { code: '57014', message: 'near person@example.com' } },
    });
    expect(
      await evaluateInboundSpam({
        admin,
        mailbox,
        parsed,
        repliedMessageIds: [],
        senderAuth: aligned,
      })
    ).toMatchObject({
      outcome: 'inbox',
      rule: 'model_unavailable',
      senderAligned: true,
    });
    expect(warn).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(warn.mock.calls)).not.toContain('person@');
    warn.mockRestore();
  });

  it('fails open when the spam tables do not exist yet', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const missing = { error: { code: 'PGRST205' } };
    const { admin } = fakeAdmin({
      mail_sender_spam_rules: missing,
      mail_spam_decisions: missing,
    });
    const decision = await evaluateInboundSpam({
      admin,
      mailbox,
      parsed,
      repliedMessageIds: ['sent-1'],
      senderAuth: aligned,
    });
    expect(decision).toMatchObject({
      outcome: 'inbox',
      rule: 'model_unavailable',
      senderAligned: true,
    });
    await recordSpamDecision(
      admin,
      { mailboxId: 'mailbox', messageId: 'm' },
      decision
    );
    expect(warn).not.toHaveBeenCalled();
    warn.mockRestore();
  });

  it('records decisions without message content', async () => {
    const { admin, upserts } = fakeAdmin({});
    await recordSpamDecision(
      admin,
      { mailboxId: 'mailbox', messageId: 'message' },
      decideSpam({
        internalSender: false,
        knownCorrespondent: false,
        senderAligned: false,
        senderRule: null,
        threadReply: false,
      })
    );
    expect(Object.keys(upserts[0]?.row as object).sort()).toEqual([
      'applied',
      'mailbox_id',
      'message_id',
      'mode',
      'outcome',
      'policy_version',
      'rule',
      'sender_aligned',
    ]);
  });
});
