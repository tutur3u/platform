import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  autoLabel: vi.fn(),
  blocked: vi.fn(),
  evaluate: vi.fn(),
  forwarding: vi.fn(),
}));
vi.mock('../automation/forwarding', () => ({
  resolveForwardingMailbox: mocks.forwarding,
}));
vi.mock('../automation/labels', () => ({ autoLabelMessage: mocks.autoLabel }));
vi.mock('../sender-blocks/store', () => ({ isSenderBlocked: mocks.blocked }));
vi.mock('../spam/ingest', () => ({ evaluateInboundSpam: mocks.evaluate }));

import { decideSpam } from '../spam/policy';
import { createInboundMessage } from './ingest';
import type { ParsedEmail } from './types';

type Row = Record<string, unknown>;

function fakeAdmin({
  decisionError = null,
  existing = null,
  parents = [],
  storedDecision = null,
}: {
  decisionError?: unknown;
  existing?: Row | null;
  parents?: Row[];
  storedDecision?: Row | null;
} = {}) {
  const labels: string[] = [];
  const decisions: Row[] = [];
  const statuses: unknown[] = [];
  const isStored = (filters: Row) =>
    !filters.mode || filters.mode === (storedDecision?.mode ?? 'enforce');
  const from = (table: string) => {
    let row: Row | null = null;
    let columns = '';
    const filters: Row = {};
    const builder: Record<string, unknown> = {
      eq: (column: string, value: unknown) => {
        filters[column] = value;
        return builder;
      },
      insert: (value: Row) => {
        if (table === 'mail_messages') statuses.push(value.status);
        row = { id: `${table}-id`, ...value };
        return builder;
      },
      maybeSingle: async () => ({
        data:
          table === 'mail_messages'
            ? existing
            : table === 'mail_spam_decisions'
              ? isStored(filters)
                ? storedDecision
                : null
              : null,
        error: null,
      }),
      select: (value: string) => {
        columns = value;
        return builder;
      },
      single: async () => ({ data: row ?? { id: 'thread' }, error: null }),
      then: (resolve: (value: unknown) => unknown) =>
        resolve({
          data: columns.includes('direction')
            ? parents.filter((row) => row.mailbox_id === filters.mailbox_id)
            : [],
          error: table === 'mail_spam_decisions' ? decisionError : null,
        }),
      upsert: (value: Row) => {
        row = { id: `${table}-id`, ...value };
        if (table === 'mail_labels') labels.push(String(value.slug));
        if (table === 'mail_spam_decisions') decisions.push(value);
        return builder;
      },
    };
    for (const method of ['gte', 'in', 'limit', 'not', 'order', 'update'])
      builder[method] = () => builder;
    return builder;
  };
  return { admin: { schema: () => ({ from }) }, decisions, labels, statuses };
}

const parsed: ParsedEmail = {
  attachments: [],
  bodyHtml: null,
  bodyText: 'body',
  cc: [],
  from: { address: 'sender@example.com', displayName: null },
  headers: {},
  inReplyTo: null,
  internetMessageId: null,
  references: [],
  subject: 'Subject',
  to: [],
};
const deliver = (admin: Row, overrides: Partial<ParsedEmail> = {}) =>
  createInboundMessage({
    admin,
    mailbox: { address: 'me@tuturuuu.com', id: 'mailbox' },
    parsed: { ...parsed, ...overrides },
    provider: 'cloudflare',
    providerMessageId: 'delivery',
    rawMessageId: 'raw',
  });
const decision = (mode: 'enforce' | 'shadow') =>
  decideSpam({
    internalSender: false,
    knownCorrespondent: false,
    mode,
    senderAligned: false,
    senderRule: 'spam',
    threadReply: false,
  });

beforeEach(() => {
  vi.clearAllMocks();
  mocks.blocked.mockResolvedValue(false);
  mocks.forwarding.mockResolvedValue(null);
});

describe('inbound spam delivery', () => {
  it('delivers shadow spam to Inbox and records it as not applied', async () => {
    mocks.evaluate.mockResolvedValue(decision('shadow'));
    const { admin, decisions, labels, statuses } = fakeAdmin();
    // Callers read spamDiverted to skip notifications and drafted replies.
    expect(await deliver(admin)).not.toHaveProperty('spamDiverted');
    expect(labels).toEqual(['inbox']);
    expect(statuses).toEqual(['received']);
    expect(mocks.forwarding).toHaveBeenCalledTimes(1);
    expect(decisions).toMatchObject([{ applied: false, outcome: 'spam' }]);
    expect(mocks.autoLabel).toHaveBeenCalledTimes(1);
  });

  it('diverts enforced spam without forwarding or auto-labels', async () => {
    mocks.evaluate.mockResolvedValue(decision('enforce'));
    const { admin, labels, statuses } = fakeAdmin();
    expect(await deliver(admin)).toMatchObject({ spamDiverted: true });
    expect(labels).toEqual(['spam']);
    expect(statuses).toEqual(['quarantined']);
    expect(mocks.forwarding).not.toHaveBeenCalled();
    expect(mocks.autoLabel).not.toHaveBeenCalled();
  });

  it('keeps a redelivered spam message diverted', async () => {
    const { admin, labels } = fakeAdmin({
      existing: { direction: 'inbound', id: 'message' },
      storedDecision: {
        outcome: 'spam',
        user_verdict: null,
      },
    });
    expect(await deliver(admin)).toMatchObject({ spamDiverted: true });
    expect(labels).toEqual([]);
    expect(mocks.evaluate).not.toHaveBeenCalled();
    expect(mocks.forwarding).not.toHaveBeenCalled();
    expect(mocks.autoLabel).not.toHaveBeenCalled();
  });

  it('treats a redelivered shadow decision as ordinary Inbox mail', async () => {
    const { admin } = fakeAdmin({
      existing: { direction: 'inbound', id: 'message' },
      storedDecision: {
        mode: 'shadow',
        outcome: 'spam',
        user_verdict: null,
      },
    });
    expect(await deliver(admin)).not.toHaveProperty('spamDiverted');
    expect(mocks.autoLabel).toHaveBeenCalledTimes(1);
  });

  it('keeps blocked senders out of the spam policy', async () => {
    mocks.blocked.mockResolvedValue(true);
    const { admin, decisions, labels } = fakeAdmin();
    await deliver(admin);
    expect(labels).toEqual(['blocked']);
    expect(mocks.evaluate).not.toHaveBeenCalled();
    expect(decisions).toEqual([]);
  });

  it('still delivers when the decision cannot be written', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    mocks.evaluate.mockResolvedValue(decision('shadow'));
    const { admin, labels } = fakeAdmin({ decisionError: { code: '23514' } });
    await deliver(admin);
    expect(labels).toEqual(['inbox']);
    expect(JSON.stringify(warn.mock.calls)).not.toContain('sender@example.com');
    warn.mockRestore();
  });

  it('passes on only sent mail of this mailbox as replied messages', async () => {
    mocks.evaluate.mockResolvedValue(decision('shadow'));
    const parent = {
      mailbox_id: 'mailbox',
      status: 'sent',
      thread_id: 'thread',
    };
    const { admin } = fakeAdmin({
      parents: [
        {
          ...parent,
          direction: 'outbound',
          id: 'elsewhere',
          mailbox_id: 'other-mailbox',
        },
        { ...parent, direction: 'outbound', id: 'sent' },
        { ...parent, direction: 'outbound', id: 'draft', status: 'draft' },
        { ...parent, direction: 'inbound', id: 'theirs', status: 'received' },
      ],
    });
    await deliver(admin, { inReplyTo: '<parent@example.com>' });
    expect(mocks.evaluate).toHaveBeenCalledWith(
      expect.objectContaining({ repliedMessageIds: ['sent'] })
    );
  });
});
