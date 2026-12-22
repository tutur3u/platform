import { ROOT_WORKSPACE_ID } from '@tuturuuu/utils/constants';
import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

type Row = Record<string, unknown>;

const mocks = vi.hoisted(() => ({
  blocked: [] as string[],
  blockLookups: [] as string[],
  confirmed: '',
  rows: {} as Record<string, Array<Record<string, unknown>>>,
  send: vi.fn(),
  updates: [] as Array<[string, Record<string, unknown>]>,
}));

interface Query extends Promise<{ data: Row[]; error: null }> {
  eq: () => Query;
  in: () => Query;
  limit: () => Query;
  lte: () => Query;
  or: () => Query;
  order: () => Query;
  range: () => Query;
  select: () => Query;
  single: () => Promise<{ data: Row | null; error: null }>;
  update: (patch: Row) => Query;
}

interface Database {
  auth: {
    admin: {
      getUserById: (id: string) => Promise<{
        data: { user: { email: string; email_confirmed_at: string } };
        error: null;
      }>;
    };
  };
  from: (table: string) => Query;
  rpc: (
    name: string,
    args: { p_emails?: string[] }
  ) => Promise<{ data: unknown; error: null }>;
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
    select: () => query,
    single: async () => ({ data: result.data[0] ?? null, error: null }),
    update: (patch: Row) => {
      mocks.updates.push([table, patch]);
      return query;
    },
  });
  return query;
}

const db: Database = {
  auth: {
    admin: {
      getUserById: async () => ({
        data: {
          user: {
            email: mocks.confirmed,
            email_confirmed_at: '2026-01-01T00:00:00Z',
          },
        },
        error: null,
      }),
    },
  },
  from: createQuery,
  rpc: async (name, args) => {
    if (name === 'should_send_notification') return { data: true, error: null };
    if (name !== 'get_email_block_statuses') return { data: [], error: null };

    const emails = args.p_emails ?? [];
    mocks.blockLookups.push(...emails);
    return {
      data: emails.map((email) => ({
        email,
        is_blocked: mocks.blocked.includes(email),
      })),
      error: null,
    };
  },
  schema: () => db,
};

vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: async () => db,
}));
vi.mock('@tuturuuu/email-service', () => ({ sendSystemEmail: mocks.send }));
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
vi.mock('@/lib/notifications/mail-push', async (original) => ({
  ...(await original<typeof import('./mail-push')>()),
  getMailPushSkipReason: async () => null,
}));
vi.mock('@/lib/notifications/push-delivery', () => ({
  sendPushNotificationBatch: vi.fn(),
}));

import { GET } from '@/app/api/cron/process-notification-batches/route';
import { POST } from '@/app/api/notifications/send-immediate/route';
import { readPrivateDetails } from './private-details';

const SAVED = 'saved@example.com';
const STORED = 'stored@example.com';

describe('readPrivateDetails', () => {
  it('reads one object or the first entry of a list', () => {
    const details = { email: SAVED, timezone: 'Asia/Tokyo' };

    expect(readPrivateDetails(details)).toEqual(details);
    expect(readPrivateDetails([details])).toEqual(details);
  });

  it('returns null without details', () => {
    expect(readPrivateDetails(null)).toBeNull();
    expect(readPrivateDetails(undefined)).toBeNull();
    expect(readPrivateDetails([])).toBeNull();
  });
});

describe.each(['immediate', 'batched'])('%s email recipient', (sender) => {
  beforeEach(() => {
    const now = new Date().toISOString();
    vi.stubEnv('CRON_SECRET', 'cron-secret');
    mocks.send.mockReset().mockResolvedValue({ success: true });
    mocks.blocked = [];
    mocks.blockLookups = [];
    mocks.confirmed = SAVED;
    mocks.updates = [];
    mocks.rows = {
      notification_batches: [
        {
          channel: 'email',
          email: STORED,
          id: 'batch-1',
          user_id: 'user-1',
          window_end: now,
          window_start: now,
          ws_id: ROOT_WORKSPACE_ID,
        },
      ],
      notification_delivery_log: [
        { batch_id: 'batch-1', id: 'log-1', notification_id: 'notice-1' },
      ],
      notifications: [
        {
          created_at: now,
          data: {},
          description: '',
          entity_id: null,
          entity_type: null,
          id: 'notice-1',
          scope: 'user',
          title: 'Notice',
          type: 'security_alert',
          user_id: 'user-1',
          ws_id: ROOT_WORKSPACE_ID,
        },
      ],
      workspaces: [{ id: ROOT_WORKSPACE_ID, name: 'Center', timezone: null }],
    };
    saveDetails({ email: SAVED });
  });
  afterEach(() => vi.unstubAllEnvs());

  function saveDetails(details: unknown) {
    mocks.rows.users = [
      { display_name: 'Reader', email: details, id: 'user-1' },
    ];
  }

  async function run() {
    const request = new NextRequest('http://localhost/api/notifications', {
      headers: { authorization: 'Bearer cron-secret' },
      method: sender === 'immediate' ? 'POST' : 'GET',
    });
    const response = await (sender === 'immediate'
      ? POST(request)
      : GET(request));

    expect(response.status).toBe(200);
  }

  function expectSentOnlyTo(email: string) {
    expect(mocks.send).toHaveBeenCalledTimes(1);
    expect(mocks.send.mock.calls[0]?.[0].recipients).toEqual({ to: [email] });
    expect(mocks.blockLookups).toContain(email);
  }

  function expectSkipped(detail: string) {
    expect(mocks.send).not.toHaveBeenCalled();
    expect(mocks.updates).toContainEqual([
      'notification_delivery_log',
      expect.objectContaining({
        error_message: `skipped: undeliverable_email:${detail}`,
      }),
    ]);
  }

  it.each([
    { details: { email: SAVED }, shape: 'a record' },
    { details: [{ email: SAVED }], shape: 'a list' },
  ])(
    'prefers the saved address over the stored one, read as $shape',
    async ({ details }) => {
      saveDetails(details);

      await run();

      expectSentOnlyTo(SAVED);
    }
  );

  it.each([
    { details: null, state: 'no details' },
    { details: [], state: 'an empty list' },
    { details: { email: null }, state: 'a record without an address' },
    { details: { email: '' }, state: 'a record with an empty address' },
    { details: [{ email: null }], state: 'a list without an address' },
  ])('uses the stored address with $state', async ({ details }) => {
    saveDetails(details);
    mocks.confirmed = STORED;

    await run();

    expectSentOnlyTo(STORED);
  });

  it('skips a blocked saved address without using the stored one', async () => {
    mocks.blocked = [SAVED];

    await run();

    expectSkipped('blocked_recipient_blacklist');
    expect(mocks.blockLookups).toEqual([SAVED]);
  });

  it('ignores a block on a stored address that is not used', async () => {
    mocks.blocked = [STORED];

    await run();

    expectSentOnlyTo(SAVED);
  });

  it('skips a blocked stored address when it is the one used', async () => {
    saveDetails(null);
    mocks.confirmed = STORED;
    mocks.blocked = [STORED];

    await run();

    expectSkipped('blocked_recipient_blacklist');
  });

  it('skips a saved address the account has not confirmed', async () => {
    mocks.confirmed = STORED;

    await run();

    expectSkipped('unverified_recipient_email');
  });
});
