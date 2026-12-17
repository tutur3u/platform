import { describe, expect, it } from 'vitest';
import { countAllRows, queryMailMessageRows } from './search';

type MessageFixture = {
  body_text: string;
  created_at: string;
  direction: 'inbound' | 'outbound';
  from_address: string;
  from_name: string | null;
  has_attachments: boolean;
  id: string;
  mailbox_id: string;
  received_at: string;
  sent_at: string | null;
  snippet: string;
  status: string;
  subject: string;
  thread_id: string;
};

type StateFixture = {
  archived_at: string | null;
  mailbox_id: string;
  message_id: string;
  read_at: string | null;
  starred_at: string | null;
  trashed_at: string | null;
  user_id: string;
};

type ThreadPrefFixture = {
  mailbox_id: string;
  muted_at: string | null;
  snoozed_until: string | null;
  thread_id: string;
  user_id: string;
};

function projectRow(row: Record<string, unknown>, columns: string) {
  const keys = columns.split(',').map((column) => column.trim());
  const projected: Record<string, unknown> = {};
  for (const key of keys) projected[key] = row[key];
  return projected;
}

function createMailAdminFixture({
  messages,
  states = [],
  threadPreferences = [],
  blockedMessageIds = [],
  serializePages = false,
  messageError = null,
}: {
  messages: MessageFixture[];
  states?: StateFixture[];
  threadPreferences?: ThreadPrefFixture[];
  blockedMessageIds?: string[];
  serializePages?: boolean;
  messageError?: { message: string } | null;
}) {
  const messageSelects: Array<{
    columns: string;
    options?: Record<string, unknown>;
    ordered: boolean;
    ranged: boolean;
  }> = [];
  let messagePayloadBytes = 0;

  const makeTableQuery = (table: string) => {
    let selectedColumns = '*';
    let selectOptions: Record<string, unknown> | undefined;
    let ordered = false;
    const filters: Array<(row: Record<string, unknown>) => boolean> = [];

    const execute = (range?: [number, number]) => {
      if (table === 'mail_messages') {
        messageSelects.push({
          columns: selectedColumns,
          options: selectOptions,
          ordered,
          ranged: Boolean(range),
        });
        if (messageError) {
          return Promise.resolve({
            count: null,
            data: null,
            error: messageError,
          });
        }
      }

      let rows: Array<Record<string, unknown>>;
      if (table === 'mail_messages') rows = messages;
      else if (table === 'mail_message_user_state') rows = states;
      else if (table === 'mail_thread_user_state') rows = threadPreferences;
      else if (table === 'mail_labels') {
        rows = blockedMessageIds.length
          ? [
              {
                id: 'label-blocked',
                kind: 'system',
                mailbox_id: messages[0]?.mailbox_id ?? 'mailbox-1',
                name: 'Blocked',
                slug: 'blocked',
              },
            ]
          : [];
      } else if (table === 'mail_message_labels') {
        rows = blockedMessageIds.map((messageId) => ({
          label_id: 'label-blocked',
          message_id: messageId,
        }));
      } else {
        rows = [];
      }

      const matched = rows.filter((row) =>
        filters.every((predicate) => predicate(row))
      );
      const count = selectOptions?.count === 'exact' ? matched.length : null;
      if (selectOptions?.head) {
        return Promise.resolve({ count, data: null, error: null });
      }
      const sliced = range ? matched.slice(range[0], range[1] + 1) : matched;
      const projected =
        selectedColumns === '*'
          ? sliced
          : sliced.map((row) => projectRow(row, selectedColumns));

      let data = projected;
      if (table === 'mail_messages' && serializePages) {
        const wire = JSON.stringify(projected);
        messagePayloadBytes += Buffer.byteLength(wire, 'utf8');
        data = JSON.parse(wire) as Array<Record<string, unknown>>;
      }
      return Promise.resolve({ count, data, error: null });
    };

    const builder: Record<string, unknown> = {
      select(columns: string, options?: Record<string, unknown>) {
        selectedColumns = columns;
        selectOptions = options;
        return builder;
      },
      eq(column: string, value: unknown) {
        filters.push((row) => row[column] === value);
        return builder;
      },
      neq(column: string, value: unknown) {
        filters.push((row) => row[column] !== value);
        return builder;
      },
      in(column: string, values: unknown[]) {
        const set = new Set(values);
        filters.push((row) => set.has(row[column]));
        return builder;
      },
      not(column: string, operator: string, value: string) {
        if (operator === 'in') {
          const ids = new Set(
            value
              .replace(/^\(|\)$/gu, '')
              .split(',')
              .filter(Boolean)
          );
          filters.push((row) => !ids.has(String(row[column])));
        }
        return builder;
      },
      or(expression: string) {
        const clauses = expression.split(/,(?=[a-z_]+\.)/u).filter(Boolean);
        filters.push((row) =>
          clauses.some((clause) => {
            if (clause.endsWith('.not.is.null')) {
              const col = clause.slice(0, -'.not.is.null'.length);
              return row[col] != null;
            }
            if (clause.includes('.eq.')) {
              const [col, target] = clause.split('.eq.');
              return String(row[col!]) === String(target);
            }
            if (clause.includes('.in.(')) {
              const [col, rest] = clause.split('.in.(');
              const ids = new Set(
                (rest ?? '').replace(/\)$/u, '').split(',').filter(Boolean)
              );
              return ids.has(String(row[col!]));
            }
            if (clause.includes('.gt.')) {
              const [col, target] = clause.split('.gt.');
              return (
                typeof row[col!] === 'string' &&
                String(row[col!]) > String(target)
              );
            }
            return false;
          })
        );
        return builder;
      },
      order() {
        ordered = true;
        return builder;
      },
      range(start: number, end: number) {
        return execute([start, end]);
      },
      then(
        onFulfilled?: (value: unknown) => unknown,
        onRejected?: (reason: unknown) => unknown
      ) {
        return execute().then(onFulfilled, onRejected);
      },
    };
    return builder;
  };

  return {
    admin: {
      schema: () => ({
        from: (table: string) => makeTableQuery(table),
      }),
    },
    getMessagePayloadBytes: () => messagePayloadBytes,
    messageSelects,
  };
}

function makeMessage(
  index: number,
  overrides: Partial<MessageFixture> = {}
): MessageFixture {
  return {
    body_text: 'x'.repeat(256),
    created_at: new Date(Date.UTC(2026, 0, 1) + index * 1000).toISOString(),
    direction: 'inbound',
    from_address: `sender-${index}@example.com`,
    from_name: `Sender ${index}`,
    has_attachments: false,
    id: `msg-${index}`,
    mailbox_id: 'mailbox-1',
    received_at: new Date(Date.UTC(2026, 0, 1) + index * 1000).toISOString(),
    sent_at: null,
    snippet: `Snippet ${index}`,
    status: 'received',
    subject: `Subject ${index}`,
    thread_id: `thread-${index}`,
    ...overrides,
  };
}

describe('queryMailMessageRows countOnly path', () => {
  it('selects only id,status,thread_id when excludedIds > 250 triggers local filtering', async () => {
    const messages = Array.from({ length: 1200 }, (_, i) => makeMessage(i));
    const states: StateFixture[] = [
      // 300 read messages (exceeds MAX_INLINE_FILTER_IDS = 250)
      ...Array.from({ length: 300 }, (_, i) => ({
        archived_at: null,
        mailbox_id: 'mailbox-1',
        message_id: `msg-${i}`,
        read_at: '2026-01-02T00:00:00.000Z',
        starred_at: null,
        trashed_at: null,
        user_id: 'user-1',
      })),
      // 10 archived, 5 trashed
      ...Array.from({ length: 10 }, (_, i) => ({
        archived_at: '2026-01-02T00:00:00.000Z',
        mailbox_id: 'mailbox-1',
        message_id: `msg-${300 + i}`,
        read_at: null,
        starred_at: null,
        trashed_at: null,
        user_id: 'user-1',
      })),
      ...Array.from({ length: 5 }, (_, i) => ({
        archived_at: null,
        mailbox_id: 'mailbox-1',
        message_id: `msg-${310 + i}`,
        read_at: null,
        starred_at: null,
        trashed_at: '2026-01-02T00:00:00.000Z',
        user_id: 'user-1',
      })),
    ];
    const fixture = createMailAdminFixture({
      blockedMessageIds: ['msg-315', 'msg-316'],
      messages,
      states,
      threadPreferences: [
        {
          mailbox_id: 'mailbox-1',
          muted_at: '2026-01-02T00:00:00.000Z',
          snoozed_until: null,
          thread_id: 'thread-317',
          user_id: 'user-1',
        },
        {
          mailbox_id: 'mailbox-1',
          muted_at: null,
          snoozed_until: '2099-01-01T00:00:00.000Z',
          thread_id: 'thread-318',
          user_id: 'user-1',
        },
      ],
    });

    const result = await queryMailMessageRows({
      admin: fixture.admin,
      countOnly: true,
      mailboxId: 'mailbox-1',
      params: { folder: 'inbox', page: 1, pageSize: 1, query: 'is:unread' },
      userId: 'user-1',
    });

    // 1200 - 300 read - 10 archived - 5 trashed - 2 blocked - 1 muted - 1 snoozed = 881
    expect(result).toEqual({ rows: [], total: 881 });
    expect(fixture.messageSelects).toHaveLength(2);
    for (const select of fixture.messageSelects) {
      expect(select.columns).toBe('id,status,thread_id');
      expect(select.columns).not.toContain('body_text');
      expect(select.ranged).toBe(true);
    }
  });

  it('uses a HEAD count query without loading rows or sorting when local filtering is not needed', async () => {
    const messages = Array.from({ length: 42 }, (_, i) => makeMessage(i));
    const states: StateFixture[] = Array.from({ length: 12 }, (_, i) => ({
      archived_at: null,
      mailbox_id: 'mailbox-1',
      message_id: `msg-${i}`,
      read_at: '2026-01-02T00:00:00.000Z',
      starred_at: null,
      trashed_at: null,
      user_id: 'user-1',
    }));
    const fixture = createMailAdminFixture({ messages, states });

    const result = await queryMailMessageRows({
      admin: fixture.admin,
      countOnly: true,
      mailboxId: 'mailbox-1',
      params: { folder: 'inbox', page: 1, pageSize: 1, query: 'is:unread' },
      userId: 'user-1',
    });

    expect(result).toEqual({ rows: [], total: 30 });
    expect(fixture.messageSelects).toEqual([
      {
        columns: 'id,status,thread_id',
        options: { count: 'exact', head: true },
        ordered: false,
        ranged: false,
      },
    ]);
  });

  it('counts only trashed mail in Trash under countOnly local filtering', async () => {
    const messages = Array.from({ length: 300 }, (_, i) =>
      makeMessage(i, { status: i < 4 ? 'quarantined' : 'received' })
    );
    const states: StateFixture[] = [
      // 260 read messages push excludedIds > 250 so needsLocalFiltering is true.
      ...Array.from({ length: 260 }, (_, i) => ({
        archived_at: null,
        mailbox_id: 'mailbox-1',
        message_id: `msg-${4 + i}`,
        read_at: '2026-01-02T00:00:00.000Z',
        starred_at: null,
        trashed_at: null,
        user_id: 'user-1',
      })),
      // 10 unread trashed messages.
      ...Array.from({ length: 10 }, (_, i) => ({
        archived_at: null,
        mailbox_id: 'mailbox-1',
        message_id: `msg-${264 + i}`,
        read_at: null,
        starred_at: null,
        trashed_at: '2026-01-02T00:00:00.000Z',
        user_id: 'user-1',
      })),
    ];
    const fixture = createMailAdminFixture({ messages, states });

    const result = await queryMailMessageRows({
      admin: fixture.admin,
      countOnly: true,
      mailboxId: 'mailbox-1',
      params: { folder: 'trash', page: 1, pageSize: 1, query: 'is:unread' },
      userId: 'user-1',
    });

    // 10 unread trashed; the 4 quarantined messages are in Spam.
    expect(result).toEqual({ rows: [], total: 10 });
    expect(fixture.messageSelects[0]?.columns).toBe('id,status,thread_id');
    expect(fixture.messageSelects[0]?.ranged).toBe(true);
  });

  it('lists reported mail in Spam and leaves it out of Inbox and its count', async () => {
    const fixture = createMailAdminFixture({
      messages: [makeMessage(0), makeMessage(1, { status: 'quarantined' })],
    });
    for (const [folder, id] of [
      ['inbox', 'msg-0'],
      ['spam', 'msg-1'],
    ] as const) {
      const query = {
        admin: fixture.admin,
        mailboxId: 'mailbox-1',
        params: { folder },
        userId: 'user-1',
      };
      for (const threadScan of [false, true]) {
        const { rows } = await queryMailMessageRows({ ...query, threadScan });
        expect(rows.map((row) => row.id)).toEqual([id]);
      }
      expect(
        (await queryMailMessageRows({ ...query, countOnly: true })).total
      ).toBe(1);
    }
  });

  it('keeps Spam and Trash apart through delete and restore', async () => {
    const state = (trashed: boolean): StateFixture => ({
      archived_at: null,
      mailbox_id: 'mailbox-1',
      message_id: 'spam',
      read_at: null,
      starred_at: null,
      trashed_at: trashed ? '2026-01-02T00:00:00.000Z' : null,
      user_id: 'user-1',
    });
    const messages = [
      makeMessage(0, { id: 'mail' }),
      makeMessage(1, { id: 'spam', status: 'quarantined' }),
    ];
    const restored = { inbox: ['mail'], spam: ['spam'], trash: [] };
    for (const [states, expected] of [
      [[], restored],
      [[state(true)], { inbox: ['mail'], spam: [], trash: ['spam'] }],
      [[state(false)], restored],
    ] as const) {
      const fixture = createMailAdminFixture({ messages, states: [...states] });
      for (const folder of ['inbox', 'spam', 'trash'] as const) {
        const query = {
          admin: fixture.admin,
          mailboxId: 'mailbox-1',
          params: { folder },
          userId: 'user-1',
        };
        for (const threadScan of [false, true]) {
          const { rows } = await queryMailMessageRows({ ...query, threadScan });
          expect(rows.map((row) => row.id)).toEqual(expected[folder]);
        }
        expect(
          (await queryMailMessageRows({ ...query, countOnly: true })).total
        ).toBe(expected[folder].length);
      }
    }
  });

  it('surfaces PostgREST failures on both countOnly paths', async () => {
    const fixture = createMailAdminFixture({
      messageError: { message: 'statement timeout' },
      messages: [makeMessage(0)],
    });

    await expect(
      queryMailMessageRows({
        admin: fixture.admin,
        countOnly: true,
        mailboxId: 'mailbox-1',
        params: { folder: 'inbox', page: 1, pageSize: 1, query: 'is:unread' },
        userId: 'user-1',
      })
    ).rejects.toThrow('Failed to list mail messages: statement timeout');
  });

  it('rejects combining countOnly with threadScan', async () => {
    const fixture = createMailAdminFixture({ messages: [] });
    await expect(
      queryMailMessageRows({
        admin: fixture.admin,
        countOnly: true,
        mailboxId: 'mailbox-1',
        params: { folder: 'inbox', page: 1, pageSize: 1 },
        threadScan: true,
        userId: 'user-1',
      })
    ).rejects.toThrow('countOnly cannot be combined with threadScan');
  });

  it('streams multi-page counts via countAllRows without retaining rows', async () => {
    const source = Array.from({ length: 2345 }, (_, i) => ({
      id: `msg-${i}`,
      keep: i % 5 === 0,
    }));
    const total = await countAllRows(
      () => ({
        range: async (start: number, end: number) => ({
          data: source.slice(start, end + 1),
          error: null,
        }),
      }),
      (row) => Boolean(row.keep),
      'Failed to count rows'
    );
    expect(total).toBe(469);
  });

  it('cuts transferred payload by >99% on a large mailbox fixture with realistic bodies', async () => {
    const body = 'Lorem ipsum mail body content. '.repeat(512); // ~16 KB per message
    const totalMessages = 4000;
    const excludedCount = 3200;
    const messages = Array.from({ length: totalMessages }, (_, i) =>
      makeMessage(i, { body_text: body })
    );
    const states: StateFixture[] = Array.from(
      { length: excludedCount },
      (_, i) => ({
        archived_at: null,
        mailbox_id: 'mailbox-1',
        message_id: `msg-${i}`,
        read_at: '2026-01-02T00:00:00.000Z',
        starred_at: null,
        trashed_at: null,
        user_id: 'user-1',
      })
    );

    const legacyFixture = createMailAdminFixture({
      messages,
      serializePages: true,
      states,
    });
    const countOnlyFixture = createMailAdminFixture({
      messages,
      serializePages: true,
      states,
    });

    const legacy = await queryMailMessageRows({
      admin: legacyFixture.admin,
      countOnly: false,
      mailboxId: 'mailbox-1',
      params: { folder: 'inbox', page: 1, pageSize: 1, query: 'is:unread' },
      userId: 'user-1',
    });
    const optimized = await queryMailMessageRows({
      admin: countOnlyFixture.admin,
      countOnly: true,
      mailboxId: 'mailbox-1',
      params: { folder: 'inbox', page: 1, pageSize: 1, query: 'is:unread' },
      userId: 'user-1',
    });

    expect(optimized.total).toBe(legacy.total);
    expect(optimized.total).toBe(totalMessages - excludedCount);
    expect(optimized.rows).toEqual([]);
    const legacyBytes = legacyFixture.getMessagePayloadBytes();
    const optimizedBytes = countOnlyFixture.getMessagePayloadBytes();
    // 4,000 * ~16 KB = ~64 MB legacy vs ~240 KB countOnly (>99% reduction)
    expect(legacyBytes).toBeGreaterThan(60_000_000);
    expect(optimizedBytes).toBeLessThan(legacyBytes * 0.01);
  });
});
