import { describe, expect, it } from 'vitest';
import { getWorkspaceMembers } from './workspace-members';

type Row = Record<string, unknown>;
type Tables = Record<string, Row[]>;

const WS_ID = 'workspace-1';
const MAX_ROWS = 1000;
const MAX_FILTER_VALUES = 200;

const uuid = (index: number) =>
  `00000000-0000-4000-8000-${String(index).padStart(12, '0')}`;
const day = (index: number) =>
  new Date(Date.UTC(2020, 0, 1) + index * 60_000).toISOString();

function compare(a: unknown, b: unknown) {
  if (a === b) return 0;
  // Like the database, ascending order puts empty values last.
  if (a === null || a === undefined) return 1;
  if (b === null || b === undefined) return -1;
  return (a as string) < (b as string) ? -1 : 1;
}

/** Answers like the API: applies the filters, then stops at 1,000 rows. */
function createDatabase(tables: Tables, afterRead?: (table: string) => void) {
  const from = (table: string) => {
    const filters: Array<(row: Row) => boolean> = [];
    const orders: Array<{ ascending: boolean; column: string }> = [];
    let start = 0;
    let count = MAX_ROWS;

    const read = () => {
      const rows = (tables[table] ?? [])
        .filter((row) => filters.every((matches) => matches(row)))
        .sort((a, b) => {
          for (const { ascending, column } of orders) {
            const order = compare(a[column], b[column]);
            if (order) return ascending ? order : -order;
          }
          return 0;
        })
        .slice(start, start + Math.min(count, MAX_ROWS));
      afterRead?.(table);
      return { data: rows, error: null };
    };

    const query = {
      eq: (column: string, value: unknown) => {
        // Filters on joined tables are not part of this fake.
        if (!column.includes('.')) filters.push((row) => row[column] === value);
        return query;
      },
      gt: (column: string, value: string) => {
        filters.push((row) => {
          const cell = row[column];
          return typeof cell === 'string' && cell > value;
        });
        return query;
      },
      in: (column: string, values: unknown[]) => {
        if (values.length > MAX_FILTER_VALUES) throw new Error('URL too long');
        filters.push((row) => values.includes(row[column]));
        return query;
      },
      is: (column: string, value: null) => {
        filters.push((row) => row[column] === value);
        return query;
      },
      limit: (value: number) => {
        count = value;
        return query;
      },
      order: (column: string, options?: { ascending?: boolean }) => {
        orders.push({ ascending: options?.ascending !== false, column });
        return query;
      },
      range: (first: number, last: number) => {
        start = first;
        count = last - first + 1;
        return query;
      },
      select: () => query,
      single: async () => ({ data: read().data[0] ?? null, error: null }),
    };

    Object.defineProperty(query, 'then', {
      value: (resolve: (value: unknown) => unknown) =>
        Promise.resolve(read()).then(resolve),
    });
    return query;
  };

  return { from } as never;
}

function memberRow(index: number): Row {
  return {
    avatar_url: null,
    created_at: day(index),
    display_name: `Member ${index}`,
    email: `member-${index}@example.com`,
    handle: null,
    id: uuid(index),
    pending: false,
    type: 'MEMBER',
    ws_id: WS_ID,
  };
}

function workspaceTables(memberCount: number, emailInvitations = 0): Tables {
  const indexes = Array.from({ length: memberCount }, (_, index) => index + 1);

  return {
    workspace_members_and_invites: [
      ...indexes.map(memberRow),
      ...Array.from({ length: emailInvitations }, (_, index) => ({
        ...memberRow(index + 1),
        display_name: null,
        email: `invited-${index}@example.com`,
        id: null,
        pending: true,
      })),
    ],
    workspace_role_members: indexes.map((index) => ({
      role_id: 'role-1',
      user_id: uuid(index),
      workspace_roles: {
        id: 'role-1',
        name: 'Teacher',
        workspace_role_permissions: [],
      },
    })),
    workspace_users: indexes.map((index) => ({
      display_name: `Teacher ${index}`,
      email: `member-${index}@example.com`,
      full_name: null,
      id: `profile-${index}`,
      ws_id: WS_ID,
    })),
    workspaces: [{ creator_id: uuid(1), id: WS_ID }],
  };
}

function readMembers(
  database: ReturnType<typeof createDatabase>,
  status?: string
) {
  return getWorkspaceMembers({
    sbAdmin: database,
    status,
    supabase: database,
    wsId: WS_ID,
  });
}

describe('getWorkspaceMembers past the 1,000-row limit', () => {
  // Removing the default admin gives the Admin role to the joined members on
  // this list. Anyone missing from it would lose admin access.
  it('lists every member once, with their role and workspace name', async () => {
    const members = await readMembers(
      createDatabase(workspaceTables(2350, 1100)),
      'all'
    );
    const joined = members.filter((member) => !member.pending);

    expect(joined).toHaveLength(2350);
    expect(new Set(joined.map((member) => member.id)).size).toBe(2350);
    expect(
      joined.filter(
        (member) =>
          member.roles[0]?.name !== 'Teacher' ||
          !member.display_name?.startsWith('Teacher ')
      )
    ).toEqual([]);
    expect(members.filter((member) => member.pending)).toHaveLength(1100);
  });

  it('keeps joined members first and the newest member at the top', async () => {
    const members = await readMembers(
      createDatabase(workspaceTables(1500, 2)),
      'all'
    );

    expect(members[0]?.id).toBe(uuid(1500));
    expect(members[1499]?.id).toBe(uuid(1));
    expect(members.slice(1500).map((member) => member.email)).toEqual([
      'invited-1@example.com',
      'invited-0@example.com',
    ]);
  });

  it.each([
    ['joined', 1500],
    ['invited', 1200],
  ])('lists everyone who is %s', async (status, count) => {
    const members = await readMembers(
      createDatabase(workspaceTables(1500, 1200)),
      status
    );

    expect(members).toHaveLength(count);
  });

  it('keeps everyone else when a member leaves during the read', async () => {
    const tables = workspaceTables(1500);
    let left = false;
    const database = createDatabase(tables, (table) => {
      if (left || table !== 'workspace_members_and_invites') return;
      left = true;
      tables[table] = (tables[table] ?? []).filter((row) => row.id !== uuid(1));
    });

    const ids = new Set(
      (await readMembers(database, 'joined')).map((member) => member.id)
    );
    const missing = Array.from({ length: 1499 }, (_, index) => uuid(index + 2));
    expect(missing.filter((id) => !ids.has(id))).toEqual([]);
  });
});
