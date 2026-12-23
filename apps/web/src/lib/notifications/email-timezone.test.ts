import { ROOT_WORKSPACE_ID } from '@tuturuuu/utils/constants';
import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

type Row = Record<string, unknown>;

const mocks = vi.hoisted(() => ({
  rows: {} as Record<string, Array<Record<string, unknown>>>,
  selects: [] as Array<[string, string]>,
  send: vi.fn(),
}));

interface Query extends Promise<{ data: Row[]; error: null }> {
  eq: () => Query;
  in: () => Query;
  limit: () => Query;
  lte: () => Query;
  or: () => Query;
  order: () => Query;
  range: () => Query;
  select: (columns: string) => Query;
  single: () => Promise<{ data: Row | null; error: null }>;
  update: () => Query;
}

interface Database {
  from: (table: string) => Query;
  rpc: (name: string) => Promise<{ data: Row[]; error: null }>;
  schema: () => Database;
}

function createQuery(table: string): Query {
  const result = { data: mocks.rows[table] ?? [], error: null };
  const query: Query = Object.assign(Promise.resolve(result), {
    eq: () => query,
    in: () => query,
    limit: () => query,
    lte: () => query,
    or: () => query,
    order: () => query,
    range: () => query,
    select: (columns: string) => {
      mocks.selects.push([table, columns]);
      return query;
    },
    single: async () => ({ data: result.data[0] ?? null, error: null }),
    update: () => query,
  });
  return query;
}

const db: Database = {
  from: createQuery,
  rpc: async (name: string) => ({
    data:
      name === 'list_immediate_notification_email_configs'
        ? [
            {
              email_subject_template: null,
              email_template: 'deadline-reminder',
              notification_type: 'deadline_reminder',
            },
          ]
        : [],
    error: null,
  }),
  schema: () => db,
};

vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: async () => db,
}));
vi.mock('@tuturuuu/email-service', () => ({ sendSystemEmail: mocks.send }));
vi.mock('@/lib/email-blacklist', () => ({
  isEmailBlacklisted: async () => false,
  preloadBlockedEmailCache: async () => {},
}));
vi.mock('@/lib/infrastructure/log-drain', () => ({
  withCronLogDrain: (_: unknown, callback: () => unknown) => callback(),
}));
vi.mock('@/lib/notifications/batch-reconciliation', () => ({
  beginBatchDeliveryAttempt: async () => {},
  fetchNotificationBatchReconciliation: async () => [],
  markBatchReconciliationRequired: async () => {},
}));
vi.mock('@/lib/notifications/delivery-attempt', () => ({
  beginDeliveryAttempt: async () => {},
}));
vi.mock('@/lib/notifications/cron-helpers', async (original) => ({
  ...(await original<typeof import('./cron-helpers')>()),
  getNotificationSkipReason: async () => null,
}));
vi.mock('@/lib/notifications/mail-push', async (original) => ({
  ...(await original<typeof import('./mail-push')>()),
  getMailPushSkipReason: async () => null,
}));
vi.mock('@/lib/notifications/push-delivery', () => ({
  sendPushNotificationBatch: vi.fn(),
}));

import { GET } from '@/app/api/cron/process-notification-batches/route';
import { POST } from '@/app/api/notifications/send-immediate/route';
import { fetchUsersByIds as fetchBatchedUsers } from './batched-helpers';
import { readSavedTimezone, resolveEmailTimezone } from './email-timezone';
import { fetchUsersByIds as fetchImmediateUsers } from './immediate-helpers';

const SENT_AT = '2026-12-22T10:00:00Z';

function user(details: unknown): Row {
  return { display_name: 'Reader', email: details, id: 'user-1' };
}

function savedZone(timezone: string | null) {
  return user([{ email: 'reader@example.com', timezone }]);
}

describe('resolveEmailTimezone', () => {
  it('prefers the first saved zone', () => {
    expect(resolveEmailTimezone('Asia/Ho_Chi_Minh', 'Asia/Tokyo')).toBe(
      'Asia/Ho_Chi_Minh'
    );
  });

  it.each([null, undefined, '', 'auto', 'Not/AZone'])(
    'treats %j as not saved',
    (value) => {
      expect(resolveEmailTimezone(value, 'Asia/Tokyo')).toBe('Asia/Tokyo');
      expect(resolveEmailTimezone(value, value)).toBeUndefined();
    }
  );
});

describe('readSavedTimezone', () => {
  it('reads the zone from a list or a single object', () => {
    const details = { timezone: 'Asia/Ho_Chi_Minh' };

    expect(readSavedTimezone([details])).toBe('Asia/Ho_Chi_Minh');
    expect(readSavedTimezone(details)).toBe('Asia/Ho_Chi_Minh');
  });

  it('returns null without saved details', () => {
    expect(readSavedTimezone(null)).toBeNull();
    expect(readSavedTimezone([])).toBeNull();
    expect(readSavedTimezone({ timezone: null })).toBeNull();
  });
});

describe.each([
  { fetchUsersByIds: fetchImmediateUsers, name: 'immediate' },
  { fetchUsersByIds: fetchBatchedUsers, name: 'batched' },
])('$name fetchUsersByIds', ({ fetchUsersByIds }) => {
  beforeEach(() => {
    mocks.rows = {};
    mocks.selects = [];
  });

  it('requests and returns the saved zone', async () => {
    mocks.rows.users = [savedZone('Asia/Ho_Chi_Minh')];

    const users = await fetchUsersByIds(db, ['user-1']);

    expect(users.get('user-1')).toMatchObject({
      email: 'reader@example.com',
      timezone: 'Asia/Ho_Chi_Minh',
    });
    expect(mocks.selects).toEqual([
      ['users', expect.stringContaining('timezone')],
    ]);
  });

  it('reads the zone from a one-to-one relation', async () => {
    mocks.rows.users = [user({ timezone: 'Asia/Ho_Chi_Minh' })];

    const users = await fetchUsersByIds(db, ['user-1']);

    expect(users.get('user-1')?.timezone).toBe('Asia/Ho_Chi_Minh');
  });
});

describe.each([
  { kind: 'reminder', label: (time: string) => time },
  { kind: 'summary', label: (time: string) => `at ${time}` },
])('$kind email sender', ({ kind, label }) => {
  beforeEach(() => {
    vi.stubEnv('CRON_SECRET', 'cron-secret');
    mocks.send.mockReset().mockResolvedValue({ success: true });
    mocks.selects = [];
    mocks.rows = {
      notification_batches: [
        {
          channel: 'email',
          email: 'reader@example.com',
          id: 'batch-1',
          user_id: 'user-1',
          window_end: SENT_AT,
          window_start: SENT_AT,
          ws_id: ROOT_WORKSPACE_ID,
        },
      ],
      notification_delivery_log: [
        { batch_id: 'batch-1', id: 'log-1', notification_id: 'notice-1' },
      ],
      notifications: [
        {
          created_at: SENT_AT,
          data: { end_date: SENT_AT, task_name: 'Worksheet' },
          description: '',
          entity_id: 'task-1',
          entity_type: 'task',
          id: 'notice-1',
          title: 'Worksheet',
          type: 'deadline_reminder',
          user_id: 'user-1',
          ws_id: ROOT_WORKSPACE_ID,
        },
      ],
      users: [savedZone('Asia/Ho_Chi_Minh')],
      workspaces: [
        { id: ROOT_WORKSPACE_ID, name: 'Center', timezone: 'Asia/Tokyo' },
      ],
    };
  });
  afterEach(() => vi.unstubAllEnvs());

  async function sentHtml() {
    const request = new NextRequest('http://localhost/api/notifications', {
      headers: { authorization: 'Bearer cron-secret' },
      method: kind === 'reminder' ? 'POST' : 'GET',
    });
    const response = await (kind === 'reminder' ? POST(request) : GET(request));

    expect(response.status).toBe(200);
    expect(mocks.send).toHaveBeenCalledTimes(1);
    const html: string = mocks.send.mock.calls[0]?.[0].content.html;
    // Some ICU versions put a narrow no-break space before AM and PM.
    return html.replace(/\s+/gu, ' ');
  }

  it("uses the reader's saved zone", async () => {
    expect(await sentHtml()).toContain(label('5:00 PM GMT+7'));
  });

  it.each([null, 'auto', 'Not/AZone'])(
    "falls back to the workspace's zone when the saved zone is %j",
    async (timezone) => {
      mocks.rows.users = [savedZone(timezone)];

      expect(await sentHtml()).toContain(label('7:00 PM GMT+9'));
    }
  );

  it("keeps the server's zone when neither zone is usable", async () => {
    mocks.rows.users = [savedZone('Not/AZone')];
    mocks.rows.workspaces = [
      { id: ROOT_WORKSPACE_ID, name: 'Center', timezone: 'auto' },
    ];
    const serverTime = new Date(SENT_AT)
      .toLocaleTimeString('en-US', {
        hour: 'numeric',
        minute: '2-digit',
        timeZoneName: 'short',
      })
      .replace(/\s+/gu, ' ');

    expect(await sentHtml()).toContain(label(serverTime));
  });
});
