import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  access: vi.fn(),
  auth: vi.fn(),
  bulk: vi.fn(),
  decision: vi.fn(),
  event: vi.fn(),
  status: vi.fn(),
  upsert: vi.fn(),
}));
vi.mock('@/lib/mail/auth', () => ({ resolveMailRouteContext: mocks.auth }));
vi.mock('@/lib/mail/repository/bootstrap', () => ({
  requireMailboxAccess: mocks.access,
}));
vi.mock('@/lib/mail/repository/organization', () => ({
  bulkUpdateMail: mocks.bulk,
}));

import { MAX_THREAD_MESSAGES } from '@/lib/mail/spam/feedback';
import { POST } from './route';

const params = {
  params: Promise.resolve({
    mailboxId: 'mailbox',
    messageId: 'message',
    wsId: 'personal',
  }),
};

type Row = Record<string, unknown>;

function admin(
  message: Row | null,
  thread: Row[],
  decision: Row | null = { sender_aligned: true }
) {
  return {
    schema: () => ({
      from: (table: string) => {
        const filters: Record<string, unknown> = {};
        const builder: Record<string, unknown> = {
          eq: (column: string, value: unknown) => {
            filters[column] = value;
            return builder;
          },
          gt: (column: string, value: unknown) => {
            filters[`${column}>`] = value;
            return builder;
          },
          in: (column: string, value: unknown) => {
            filters[column] = value;
            return builder;
          },
          then: (resolve: (value: unknown) => unknown) => {
            let error: unknown = null;
            if (filters.update) {
              if (table === 'mail_messages')
                error = mocks.status(table, filters) ?? null;
              else mocks.decision(table, filters);
            }
            return resolve({ data: null, error });
          },
          update: (row: Row) => {
            filters.update = row;
            return builder;
          },
          insert: (row: Row) => mocks.event(table, row),
          limit: (count: number) =>
            Promise.resolve({
              data: thread
                .filter(
                  (row) =>
                    filters.mailbox_id === 'mailbox' &&
                    filters.thread_id === (row.thread_id ?? 'thread')
                )
                .filter((row) => String(row.id) > String(filters['id>'] ?? ''))
                .slice(0, count),
              error: null,
            }),
          maybeSingle: () =>
            Promise.resolve(
              table === 'mail_labels'
                ? { data: { id: `${filters.slug}-label` }, error: null }
                : {
                    data:
                      table === 'mail_spam_decisions'
                        ? filters.message_id === 'message'
                          ? decision
                          : { sender_aligned: true }
                        : filters.mailbox_id ===
                            (message?.mailbox_id ?? 'mailbox')
                          ? message
                          : null,
                    error: null,
                  }
            ),
          order: () => builder,
          select: () => builder,
          upsert: (row: Row, options: Row) => {
            mocks.upsert(table, row, options);
            return Promise.resolve({ error: null });
          },
        };
        return builder;
      },
    }),
  };
}

function request(body: unknown) {
  return new NextRequest('https://mail.example.com/spam', {
    body: JSON.stringify(body),
    method: 'POST',
  });
}

const inbound = {
  direction: 'inbound',
  from_address: 'Spammer@Example.com',
  id: 'message',
  thread_id: 'thread',
};

beforeEach(() => {
  vi.clearAllMocks();
  mocks.auth.mockResolvedValue({
    context: { user: { id: 'actor' } },
    ok: true,
  });
  mocks.bulk.mockResolvedValue({ updated: 1 });
  mocks.event.mockResolvedValue({ error: null });
  mocks.access.mockResolvedValue({
    admin: admin(inbound, [
      { direction: 'inbound', id: 'message' },
      { direction: 'outbound', id: 'reply' },
    ]),
    mailbox: {},
    role: 'owner',
  });
});

describe('POST spam feedback', () => {
  it('rejects an unknown verdict before touching the mailbox', async () => {
    expect((await POST(request({ verdict: 'maybe' }), params)).status).toBe(
      400
    );
    expect(mocks.access).not.toHaveBeenCalled();
  });

  it('requires an owner or admin; senders and viewers change nothing', async () => {
    mocks.access.mockResolvedValue(null);
    const response = await POST(request({ verdict: 'spam' }), params);
    expect(response.status).toBe(403);
    expect(mocks.access).toHaveBeenCalledWith(expect.anything(), 'mailbox', [
      'owner',
      'admin',
    ]);
    expect(mocks.event).not.toHaveBeenCalled();
    expect(mocks.upsert).not.toHaveBeenCalled();
    expect(mocks.bulk).not.toHaveBeenCalled();
  });

  it('upserts the sender-address rule and moves the thread to Spam', async () => {
    const response = await POST(request({ verdict: 'spam' }), params);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      moved: 2,
      ruleSaved: true,
      verdict: 'spam',
    });
    expect(mocks.upsert).toHaveBeenCalledWith(
      'mail_sender_spam_rules',
      expect.objectContaining({
        created_by: 'actor',
        kind: 'address',
        mailbox_id: 'mailbox',
        value: 'spammer@example.com',
        verdict: 'spam',
      }),
      { ignoreDuplicates: false, onConflict: 'mailbox_id,kind,value' }
    );
    expect(mocks.bulk.mock.calls.map(([call]) => call.payload)).toEqual([
      { action: 'add_label', labelId: 'spam-label', messageIds: ['message'] },
      {
        action: 'remove_label',
        labelId: 'inbox-label',
        messageIds: ['message', 'reply'],
      },
    ]);
  });

  it('names the person before changing anything, and changes nothing without that record', async () => {
    await POST(request({ verdict: 'spam' }), params);
    expect(mocks.event).toHaveBeenCalledExactlyOnceWith('mail_events', {
      actor_user_id: 'actor',
      event_type: 'spam_feedback',
      mailbox_id: 'mailbox',
      message_id: 'message',
      payload: { verdict: 'spam' },
    });
    for (const change of [mocks.upsert, mocks.bulk, mocks.status]) {
      expect(change.mock.invocationCallOrder[0]).toBeGreaterThan(
        mocks.event.mock.invocationCallOrder[0] ?? 0
      );
      change.mockClear();
    }
    mocks.event.mockResolvedValue({ error: { message: 'unavailable' } });
    const response = await POST(request({ verdict: 'spam' }), params).catch(
      () => null
    );
    expect(response?.ok ?? false).toBe(false);
    for (const change of [mocks.upsert, mocks.bulk, mocks.status])
      expect(change).not.toHaveBeenCalled();
  });

  it('changes only the reported conversation and its own decision', async () => {
    mocks.access.mockResolvedValue({
      admin: admin(
        inbound,
        [
          { direction: 'inbound', id: 'message' },
          { direction: 'inbound', id: 'unrelated', thread_id: 'other' },
        ],
        { sender_aligned: false }
      ),
      mailbox: {},
      role: 'owner',
    });
    const response = await POST(request({ verdict: 'spam' }), params);
    expect(await response.json()).toMatchObject({ moved: 1, ruleSaved: false });
    expect(
      mocks.bulk.mock.calls.flatMap(([call]) => call.payload.messageIds)
    ).toEqual(['message', 'message']);
    expect(mocks.decision).toHaveBeenCalledExactlyOnceWith(
      'mail_spam_decisions',
      {
        mailbox_id: 'mailbox',
        message_id: 'message',
        update: { user_verdict: 'spam' },
      }
    );
  });

  it('does not find a message that belongs to another mailbox', async () => {
    mocks.access.mockResolvedValue({
      admin: admin({ ...inbound, mailbox_id: 'other-mailbox' }, [
        { direction: 'inbound', id: 'message' },
      ]),
      mailbox: {},
      role: 'owner',
    });
    const response = await POST(request({ verdict: 'spam' }), params);
    expect(response.status).toBe(404);
    for (const change of [mocks.event, mocks.upsert, mocks.bulk, mocks.status])
      expect(change).not.toHaveBeenCalled();
  });

  it.each([
    ['From was not authenticated', { sender_aligned: false }],
    ['authentication is unknown', { sender_aligned: null }],
    ['no decision was recorded', null],
  ])('moves the thread without a rule when %s', async (_label, decision) => {
    for (const verdict of ['spam', 'not_spam']) {
      mocks.access.mockResolvedValue({
        admin: admin(
          inbound,
          [{ direction: 'inbound', id: 'message' }],
          decision
        ),
        mailbox: {},
        role: 'owner',
      });
      const response = await POST(request({ verdict }), params);
      expect(await response.json()).toMatchObject({
        moved: 1,
        ruleSaved: false,
      });
    }
    expect(mocks.upsert).not.toHaveBeenCalled();
    expect(mocks.bulk).toHaveBeenCalledTimes(4);
  });

  it.each([
    ['spam', 'received', 'quarantined'],
    ['not_spam', 'quarantined', 'received'],
  ])(
    'changes folder for %s by status, between the two label steps',
    async (verdict, from, to) => {
      await POST(request({ verdict }), params);
      expect(mocks.status).toHaveBeenCalledExactlyOnceWith('mail_messages', {
        direction: 'inbound',
        id: ['message'],
        mailbox_id: 'mailbox',
        status: from,
        update: { status: to },
      });
      const [changed] = mocks.status.mock.invocationCallOrder;
      const [add, remove] = mocks.bulk.mock.invocationCallOrder;
      expect(add).toBeLessThan(changed ?? 0);
      expect(changed).toBeLessThan(remove ?? 0);
    }
  );

  it('reports a failure when a batch is not moved', async () => {
    mocks.bulk.mockResolvedValue(null);
    const response = await POST(request({ verdict: 'spam' }), params).catch(
      () => null
    );
    expect(response?.ok ?? false).toBe(false);
    expect(mocks.bulk).toHaveBeenCalledTimes(1);
  });

  it('keeps the old folder label when the status does not change', async () => {
    mocks.status.mockReturnValueOnce({ message: 'unavailable' });
    const response = await POST(request({ verdict: 'spam' }), params).catch(
      () => null
    );
    expect(response?.ok ?? false).toBe(false);
    expect(mocks.bulk.mock.calls.map(([call]) => call.payload.action)).toEqual([
      'add_label',
    ]);
  });

  it('moves the thread back to Inbox for Not spam', async () => {
    await POST(request({ verdict: 'not_spam' }), params);
    expect(mocks.upsert).toHaveBeenCalledWith(
      'mail_sender_spam_rules',
      expect.objectContaining({ verdict: 'not_spam' }),
      expect.anything()
    );
    expect(mocks.bulk.mock.calls.map(([call]) => call.payload.labelId)).toEqual(
      ['inbox-label', 'spam-label']
    );
  });

  describe('when a move is interrupted', () => {
    /** Applies label changes to a map and fails the given call. */
    function labelStore(source: string, failingCall: number) {
      const labels = new Map<string, Set<string>>([
        ['message', new Set([source])],
        ['reply', new Set([source])],
      ]);
      let calls = 0;
      mocks.bulk.mockImplementation(async ({ payload }) => {
        calls += 1;
        if (calls === failingCall) throw new Error('database unavailable');
        for (const id of payload.messageIds) {
          if (payload.action === 'add_label')
            labels.get(id)?.add(payload.labelId);
          else labels.get(id)?.delete(payload.labelId);
        }
        return { updated: payload.messageIds.length };
      });
      return labels;
    }

    it.each([
      ['spam', 'inbox-label', 'spam-label'],
      ['not_spam', 'spam-label', 'inbox-label'],
    ])(
      'keeps a %s message visible and completes on retry',
      async (verdict, source, destination) => {
        for (const failingCall of [1, 2]) {
          const labels = labelStore(source, failingCall);
          await POST(request({ verdict }), params).catch(() => undefined);
          expect(labels.get('message')).toContain(source);
          if (failingCall === 2)
            expect(labels.get('message')).toContain(destination);
          await POST(request({ verdict }), params);
          expect([...(labels.get('message') ?? [])]).toEqual([destination]);
        }
      }
    );
  });

  it('moves a long thread in bounded batches, adding everywhere before removing', async () => {
    const thread = Array.from({ length: 250 }, (_, index) => ({
      direction: 'inbound',
      id: `message-${String(index).padStart(4, '0')}`,
    }));
    mocks.access.mockResolvedValue({
      admin: admin(inbound, thread),
      mailbox: {},
      role: 'owner',
    });
    const response = await POST(request({ verdict: 'spam' }), params);
    expect(await response.json()).toMatchObject({ moved: 250 });
    const payloads = mocks.bulk.mock.calls.map(([call]) => call.payload);
    expect(
      payloads.map(({ action, messageIds }) => [action, messageIds.length])
    ).toEqual([
      ['add_label', 100],
      ['add_label', 100],
      ['add_label', 50],
      ['remove_label', 100],
      ['remove_label', 100],
      ['remove_label', 50],
    ]);
    expect(
      new Set(payloads.slice(0, 3).flatMap(({ messageIds }) => messageIds)).size
    ).toBe(250);
  });

  it('refuses a thread past the limit without changing anything', async () => {
    const thread = Array.from({ length: MAX_THREAD_MESSAGES + 1 }, (_, i) => ({
      direction: 'inbound',
      id: String(i).padStart(6, '0'),
    }));
    mocks.access.mockResolvedValue({
      admin: admin(inbound, thread),
      mailbox: {},
      role: 'owner',
    });
    const response = await POST(request({ verdict: 'spam' }), params);
    expect(response.status).toBe(409);
    expect(mocks.upsert).not.toHaveBeenCalled();
    expect(mocks.bulk).not.toHaveBeenCalled();
  });

  it('refuses sent mail and unknown messages', async () => {
    mocks.access.mockResolvedValue({
      admin: admin({ ...inbound, direction: 'outbound' }, []),
      mailbox: {},
      role: 'owner',
    });
    expect((await POST(request({ verdict: 'spam' }), params)).status).toBe(400);
    mocks.access.mockResolvedValue({
      admin: admin(null, []),
      mailbox: {},
      role: 'owner',
    });
    expect((await POST(request({ verdict: 'spam' }), params)).status).toBe(404);
    expect(mocks.upsert).not.toHaveBeenCalled();
  });
});
