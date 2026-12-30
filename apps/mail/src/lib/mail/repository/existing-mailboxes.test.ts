import { beforeEach, expect, it, vi } from 'vitest';
import { DEFAULT_GROUP_POLICY } from '../groups/policy';
import type { MailRouteContext } from '../types';
import { listExistingMailboxes } from './existing-mailboxes';
import { getAdminClient } from './shared';

vi.mock('./shared', async (original) => ({
  ...(await original<object>()),
  getAdminClient: vi.fn(),
}));

const ctx = {
  user: { email: 'person@example.com', id: 'user' },
} as MailRouteContext;

const own = {
  address: 'person@example.com',
  created_by: 'user',
  display_name: 'Old name',
  domain_id: 'domain',
  id: 'own',
  metadata: {},
  status: 'active',
  type: 'personal',
};
const shared = {
  address: 'team@example.com',
  created_by: 'other',
  display_name: 'Team',
  domain_id: 'domain',
  id: 'shared',
  metadata: {},
  signature_text: 'private',
  status: 'active',
  type: 'shared',
};
const group = {
  ...shared,
  address: 'group@example.com',
  display_name: 'Group',
  id: 'group',
  metadata: { mail_group: DEFAULT_GROUP_POLICY },
};
type Mailbox = typeof own | typeof shared;
type Member = { mailbox: Mailbox; role: string; user_id: string };
const member = (mailbox: Mailbox, role = 'viewer', user_id = 'user') => ({
  mailbox,
  role,
  user_id,
});

/** Filters as the database would. It can only read, so a write fails a test. */
function setMemberships(members: Member[], error: object | null = null) {
  const rowsOf = (table: string): Record<string, unknown>[] => {
    if (table === 'users') return [{ display_name: 'Person', id: 'user' }];
    if (table === 'mail_mailboxes') return members.map((row) => row.mailbox);
    return members;
  };
  const from = (table: string) => {
    let rows = rowsOf(table);
    const valueOf = (row: Record<string, unknown>, column: string) =>
      column
        .split('.')
        .reduce<unknown>(
          (value, name) => (value as Record<string, unknown>)[name],
          row
        );
    const query = {
      eq: (column: string, value: unknown) => {
        rows = rows.filter((row) => valueOf(row, column) === value);
        return query;
      },
      in: () => query,
      maybeSingle: async () => ({ data: rows[0] ?? null, error: null }),
      select: () => query,
      then: (resolve: (value: object) => unknown) =>
        Promise.resolve({ data: rows, error }).then(resolve),
    };
    return query;
  };
  vi.mocked(getAdminClient).mockResolvedValue({
    auth: {
      admin: {
        getUserById: async (id: string) => ({
          data: {
            user: {
              email: 'person@example.com',
              email_confirmed_at: '2026-06-01T00:00:00.000Z',
              id,
            },
          },
          error: null,
        }),
      },
    },
    from,
    schema: () => ({ from }),
  } as never);
}
const ids = async () =>
  (await listExistingMailboxes(ctx)).mailboxes.map(({ id }) => id);

beforeEach(() => vi.clearAllMocks());

it('lists the mailboxes of the caller with named fields only', async () => {
  setMemberships([member(shared), member(own, 'owner')]);
  expect(await listExistingMailboxes(ctx)).toEqual({
    mailboxes: [
      {
        address: 'person@example.com',
        displayName: 'Person',
        id: 'own',
        role: 'owner',
        type: 'personal',
      },
      {
        address: 'team@example.com',
        displayName: 'Team',
        id: 'shared',
        role: 'viewer',
        type: 'shared',
      },
    ],
    user: { id: 'user' },
  });
});

it('leaves out a mailbox that belongs to somebody else', async () => {
  setMemberships([member(own, 'owner'), member(shared, 'owner', 'other')]);
  expect(await ids()).toEqual(['own']);
});

it('leaves out every mailbox that is not active', async () => {
  for (const status of ['disabled', 'quarantined', 'archived']) {
    setMemberships([member(own, 'owner'), member({ ...shared, status })]);
    expect(await ids()).toEqual(['own']);
  }
});

it('lists a group only with an active personal mailbox on its domain', async () => {
  setMemberships([member(own, 'owner'), member(group, 'owner')]);
  expect(await ids()).toEqual(['own', 'group']);
  setMemberships([member(group, 'owner')]);
  expect(await ids()).toEqual([]);
  setMemberships([
    member({ ...own, status: 'disabled' }, 'owner'),
    member(group, 'owner'),
  ]);
  expect(await ids()).toEqual([]);
  setMemberships([
    member({ ...own, domain_id: 'elsewhere' }, 'owner'),
    member(group, 'owner'),
  ]);
  expect(await ids()).toEqual(['own']);
});

it('answers with an empty list when the caller has no mailbox', async () => {
  setMemberships([]);
  expect(await listExistingMailboxes(ctx)).toEqual({
    mailboxes: [],
    user: { id: 'user' },
  });
});

it('reports a failed read instead of an empty list', async () => {
  setMemberships([], { message: 'offline' });
  await expect(listExistingMailboxes(ctx)).rejects.toThrow('offline');
});
