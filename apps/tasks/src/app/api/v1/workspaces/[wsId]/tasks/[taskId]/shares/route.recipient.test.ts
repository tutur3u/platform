import { beforeEach, describe, expect, it, vi } from 'vitest';

const WS_ID = '00000000-0000-4000-8000-000000000002';
const TASK_ID = '00000000-0000-4000-8000-000000000001';
const ACTOR_ID = '00000000-0000-4000-8000-0000000000a1';
const MEMBER_ID = '00000000-0000-4000-8000-0000000000b2';
const OUTSIDER_ID = '00000000-0000-4000-8000-0000000000c3';

type Row = Record<string, any>;

const state = vi.hoisted(() => ({
  tables: {} as Record<string, Row[]>,
  members: new Set<string>(),
}));

/** Postgres ILIKE semantics: %, _ wildcards, backslash escapes, no case. */
function ilikeMatches(value: unknown, pattern: string) {
  if (typeof value !== 'string') return false;
  let source = '';
  for (let index = 0; index < pattern.length; index++) {
    const char = pattern[index]!;
    if (char === '\\') {
      source += (pattern[++index] ?? '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    } else if (char === '%') source += '.*';
    else if (char === '_') source += '.';
    else source += char.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }
  return new RegExp(`^${source}$`, 'i').test(value);
}

// Every account is visible, so only the route's own rules decide what a caller
// learns. It has no `.or()`: filters must be separate parameters. The task is
// read and shares are written with server access; the caller's own client
// refuses both.
function stateClient(access: 'server' | 'session') {
  return {
    rpc: async () => ({ data: true, error: null }),
    from(table: string) {
      const allowed =
        access === 'server'
          ? table === 'tasks' || table === 'task_shares'
          : table !== 'tasks';
      if (!allowed) throw new Error(`Unexpected table: ${table}`);
      const requireServerAccess = () => {
        if (access !== 'server')
          throw new Error(`Write without server access: ${table}`);
      };
      const filters: Array<(row: Row) => boolean> = [];
      let write: { kind: 'insert' | 'update'; row: Row } | null = null;
      const rows = () =>
        (state.tables[table] ??= []).filter((row) =>
          filters.every((test) => test(row))
        );
      const run = () => {
        if (write?.kind === 'insert') {
          const row = {
            id: `share-${state.tables[table]!.length + 1}`,
            ...write.row,
          };
          state.tables[table]!.push(row);
          return row;
        }
        const [first] = rows();
        if (write?.kind === 'update' && first) Object.assign(first, write.row);
        return first ?? null;
      };
      const builder: any = {
        select: () => builder,
        limit: () => builder,
        eq: (col: string, val: unknown) => {
          filters.push((row) => row[col] === val);
          return builder;
        },
        ilike: (col: string, pattern: string) => {
          filters.push((row) => ilikeMatches(row[col], pattern));
          return builder;
        },
        insert: (row: Row) => {
          requireServerAccess();
          write = { kind: 'insert', row };
          return builder;
        },
        update: (row: Row) => {
          requireServerAccess();
          write = { kind: 'update', row };
          return builder;
        },
        maybeSingle: async () => ({ data: run(), error: null }),
        single: async () => {
          const data = run();
          return { data, error: data ? null : { message: 'none' } };
        },
      };
      return builder;
    },
  };
}

vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: async () => stateClient('server'),
}));
vi.mock('@/lib/app-session-user', () => ({
  resolveAuthenticatedSessionUser: async () => ({
    user: { id: ACTOR_ID },
    authError: null,
    supabase: stateClient('session'),
  }),
}));
vi.mock('@/lib/workspace-helper', () => ({
  normalizeWorkspaceId: async (wsId: string) => wsId,
}));
vi.mock('@tuturuuu/utils/workspace-helper', () => ({
  getPermissions: async () => ({ containsPermission: () => true }),
  verifyWorkspaceMembershipType: async ({
    wsId,
    userId,
  }: {
    wsId: string;
    userId: string;
  }) => ({ ok: state.members.has(`${wsId}:${userId}`) }),
}));

import { POST } from './route';

async function share(body: Row) {
  const response = await POST(
    new Request('https://synthetic.invalid/shares', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ permission: 'view', ...body }),
    }) as never,
    { params: Promise.resolve({ wsId: WS_ID, taskId: TASK_ID }) }
  );
  return { status: response.status, body: await response.json() };
}

function storedShares() {
  return state.tables.task_shares ?? [];
}

describe('task share recipient resolution', () => {
  beforeEach(() => {
    state.members = new Set([`${WS_ID}:${ACTOR_ID}`, `${WS_ID}:${MEMBER_ID}`]);
    state.tables = {
      tasks: [
        {
          id: TASK_ID,
          task_lists: { workspace_boards: { ws_id: WS_ID } },
        },
      ],
      user_private_details: [
        { user_id: MEMBER_ID, email: 'member@example.com' },
        { user_id: OUTSIDER_ID, email: 'outsider@example.com' },
      ],
      task_shares: [],
    };
  });

  it('resolves an exact co-member address to their account', async () => {
    const result = await share({ email: 'Member@Example.com' });

    expect(result.status).toBe(201);
    expect(result.body.share).toMatchObject({
      shared_with_user_id: MEMBER_ID,
      shared_with_email: null,
    });
  });

  it('treats wildcards in the address literally', async () => {
    const result = await share({ email: 'm_mber@example.com' });

    expect(result.status).toBe(201);
    expect(result.body.share).toMatchObject({
      shared_with_user_id: null,
      shared_with_email: 'm_mber@example.com',
    });
  });

  it('answers a non-member address exactly like an unregistered one', async () => {
    const outsider = await share({ email: 'outsider@example.com' });
    const unknown = await share({ email: 'nobody@example.com' });

    expect(JSON.stringify(outsider.body)).not.toContain(OUTSIDER_ID);
    expect(outsider.status).toBe(unknown.status);
    expect(outsider.body.share.shared_with_user_id).toBeNull();
    expect(unknown.body.share.shared_with_user_id).toBeNull();
    expect(storedShares().map((row) => row.shared_with_user_id)).toEqual([
      null,
      null,
    ]);
  });

  it('answers a non-member id exactly like an unknown id', async () => {
    const outsider = await share({ userId: OUTSIDER_ID });
    const unknown = await share({
      userId: '00000000-0000-4000-8000-0000000000d4',
    });

    expect(outsider).toEqual(unknown);
    expect(outsider.status).toBe(404);
    expect(storedShares()).toEqual([]);
  });

  it('never echoes a non-member id stored on an existing share', async () => {
    state.tables.task_shares = [
      {
        id: 'legacy-share',
        task_id: TASK_ID,
        shared_with_user_id: OUTSIDER_ID,
        shared_with_email: 'outsider@example.com',
        permission: 'view',
      },
    ];

    const result = await share({
      email: 'outsider@example.com',
      permission: 'edit',
    });

    expect(result.status).toBe(200);
    expect(result.body.share).toMatchObject({
      id: 'legacy-share',
      permission: 'edit',
      shared_with_user_id: null,
    });
    expect(JSON.stringify(result.body)).not.toContain(OUTSIDER_ID);
  });

  it('finds a co-member share by account and by address separately', async () => {
    state.tables.task_shares = [
      {
        id: 'invite-share',
        task_id: TASK_ID,
        shared_with_user_id: null,
        shared_with_email: 'member@example.com',
        permission: 'view',
      },
    ];

    const result = await share({ email: 'member@example.com' });

    expect(result.status).toBe(200);
    expect(result.body.share.id).toBe('invite-share');
    expect(storedShares()).toHaveLength(1);
  });

  it('never updates another address share through a wildcard', async () => {
    state.tables.task_shares = [
      {
        id: 'nobody-share',
        task_id: TASK_ID,
        shared_with_user_id: null,
        shared_with_email: 'nobody@example.com',
        permission: 'view',
      },
    ];

    const result = await share({
      email: 'n_body@example.com',
      permission: 'edit',
    });

    expect(result.status).toBe(201);
    expect(storedShares()).toHaveLength(2);
    expect(storedShares()[0]).toMatchObject({ permission: 'view' });
  });
});
