import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  admin: vi.fn(),
  permissions: vi.fn(),
  select: vi.fn(),
}));
vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: mocks.admin,
}));
vi.mock('@tuturuuu/users-core/lib/user-groups/groups-utils', () => ({
  fetchManagersForGroups: async () => ({
    'group-a': [
      {
        id: 'manager-a',
        full_name: 'Synthetic Teacher',
        email: 'manager@example.invalid',
      },
    ],
  }),
  getUserGroupMembershipsForActor: async () => ['group-a'],
}));
vi.mock('../../src/lib/user-groups/route-auth', () => ({
  getUserGroupRoutePermissions: mocks.permissions,
}));
vi.mock('../../src/lib/user-groups/route-helpers', () => ({
  resolveRequestActorAuthUid: async () => 'actor',
  resolveUserGroupRouteWorkspaceId: async () => 'workspace-a',
}));

import {
  REPORT_DETAIL_FIELDS,
  REPORT_LIST_FIELDS,
} from '../../src/reports/screen-fields';
import { GET } from '../../src/routes/users/reports/groups/[groupId]/dashboard/route';

const report = {
  id: 'report-a',
  title: 'Synthetic report',
  delivered_at: '2026-10-02T00:00:00Z',
  approved_by: 'approver-a',
  source_context: { prompt: 'Synthetic prompt' },
  creator_email: 'creator@example.invalid',
  creator_full_name: 'creator@example.invalid',
  last_delivery_error: 'Rejected: <student@example.invalid> is not verified.',
  modifier_email: 'editor@example.invalid',
  user_email: 'student@example.invalid',
  user_full_name: 'Synthetic Student',
  user_note: 'Private report note',
};
const person = {
  id: 'person-a',
  full_name: 'Synthetic Student',
  note: 'Private note',
  phone: '0900000123',
};
const classmate = {
  id: 'person-b',
  full_name: 'classmate@example.invalid',
  note: 'Private classmate note',
};

/** Accepts every filter; `maybeSingle` returns the first row. */
function query(rows: unknown[]) {
  let single = false;
  const builder: unknown = new Proxy(
    {},
    {
      get(_target, property) {
        if (property === 'then')
          return (resolve: (value: unknown) => unknown) =>
            resolve({ data: single ? (rows[0] ?? null) : rows, error: null });
        return (value: unknown) => {
          if (property === 'select') mocks.select(value);
          if (property === 'maybeSingle') single = true;
          return builder;
        };
      },
    }
  );
  return builder;
}

const client = {
  from: (table: string) =>
    query(
      table === 'workspace_user_groups'
        ? [{ id: 'group-a', name: 'Class' }]
        : []
    ),
  rpc: () => query([person, classmate]),
  schema: () => ({ from: () => query([report]), rpc: () => query([]) }),
};

async function load(...allowed: string[]) {
  mocks.permissions.mockResolvedValue({
    containsPermission: (permission: string) =>
      ['view_user_groups_reports', ...allowed].includes(permission),
  });
  const response = await GET(
    new Request(
      'https://example.invalid/dashboard?userId=person-a&reportId=report-a'
    ),
    { params: Promise.resolve({ groupId: 'group-a', wsId: 'workspace-a' }) }
  );
  expect(response.status).toBe(200);
  return response.json();
}

describe('reports dashboard private fields', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.admin.mockResolvedValue(client);
  });

  it.each([[[]], [['manage_users']]])(
    'returns no private note or email with only %j',
    async (allowed) => {
      const body = await load(...allowed);
      expect(JSON.stringify(body)).not.toMatch(/private|@/i);
      expect(body.users).toHaveLength(2);
      expect(body.users).toEqual(
        expect.arrayContaining([
          { id: 'person-a', full_name: 'Synthetic Student' },
          { id: 'person-b', full_name: null },
        ])
      );
      expect(body.reports).toHaveLength(1);
      expect(body.reportDetail).toMatchObject({
        creator_name: null,
        title: 'Synthetic report',
        user_name: 'Synthetic Student',
      });
      expect(body.managers).toEqual([
        { id: 'manager-a', full_name: 'Synthetic Teacher' },
      ]);
    }
  );

  it('keeps them for viewers with contact details', async () => {
    const body = await load('view_users_private_info');
    expect(body.users).toEqual(
      expect.arrayContaining([
        {
          id: 'person-a',
          full_name: 'Synthetic Student',
          note: 'Private note',
        },
        // The note belongs to the selected student only.
        { id: 'person-b', full_name: 'classmate@example.invalid' },
      ])
    );
    expect(body.reportDetail).toEqual({
      id: 'report-a',
      title: 'Synthetic report',
      delivered_at: '2026-10-02T00:00:00Z',
      creator_name: 'creator@example.invalid',
      last_delivery_error: report.last_delivery_error,
      user_name: 'Synthetic Student',
      user_note: 'Private report note',
    });
  });

  it('asks for and returns only the fields the page shows', async () => {
    const body = await load('view_users_private_info');
    expect(body.reports).toEqual([
      {
        id: 'report-a',
        title: 'Synthetic report',
        delivered_at: '2026-10-02T00:00:00Z',
      },
    ]);
    expect(body.managers).toEqual([
      { id: 'manager-a', full_name: 'Synthetic Teacher' },
    ]);
    const selected = mocks.select.mock.calls.map(([columns]) => columns);
    expect(selected).toContain(REPORT_LIST_FIELDS);
    expect(selected).toContain(REPORT_DETAIL_FIELDS);
    expect(selected).not.toContain('*');
  });
});
