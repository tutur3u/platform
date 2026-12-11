import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

// Board share recipients are addressable by account only when they are
// members of the board's workspace. The admin client is an in-memory store,
// and workspace membership is checked by the real
// verifyWorkspaceMembershipType against its rows.

const BOARD_WS = '00000000-0000-4000-8000-000000000123';
const OTHER_WS = '00000000-0000-4000-8000-000000000321';
const BOARD_ID = '00000000-0000-4000-8000-000000000456';
const MANAGER = '00000000-0000-4000-8000-000000000999';
const CO_MEMBER = '00000000-0000-4000-8000-0000000000c1';
const OUTSIDER = '00000000-0000-4000-8000-0000000000e1';

type Row = Record<string, any>;

const store = vi.hoisted(() => ({
  profiles: new Map<string, Row>(),
  shares: [] as Row[],
  userEmails: new Map<string, string>(),
  members: [] as Array<{ ws_id: string; user_id: string; type: string }>,
  nextId: 0,
}));

function withUsers(row: Row) {
  const profile = row.shared_with_user_id
    ? store.profiles.get(row.shared_with_user_id)
    : null;
  return { ...row, users: profile ?? null };
}

function tableQuery(table: string) {
  const filters: Array<[string, unknown]> = [];
  let write: { kind: 'insert' | 'update'; payload: Row } | null = null;
  let limit = Infinity;

  const source = (): Row[] => {
    if (table === 'task_board_shares') return store.shares;
    if (table === 'workspace_members') return store.members;
    if (table === 'user_private_details') {
      return [...store.userEmails].map(([user_id, email]) => ({
        email,
        user_id,
      }));
    }
    throw new Error(`Unexpected table: ${table}`);
  };
  const matches = (row: Row) =>
    filters.every(([column, value]) => row[column] === value);

  const run = (): Row[] => {
    if (write?.kind === 'insert') {
      const row = {
        created_at: '2026-12-11T00:00:00.000Z',
        id: `00000000-0000-4000-8000-${String(++store.nextId).padStart(12, '0')}`,
        ...write.payload,
      };
      store.shares.push(row);
      return [withUsers(row)];
    }
    const rows = source().filter(matches);
    if (write?.kind === 'update') {
      for (const row of rows) Object.assign(row, write.payload);
    }
    return rows
      .slice(0, limit)
      .map((row) => (table === 'task_board_shares' ? withUsers(row) : row));
  };

  const query: any = {
    delete: () => query,
    eq: (column: string, value: unknown) => {
      filters.push([column, value]);
      return query;
    },
    insert: (payload: Row) => {
      write = { kind: 'insert', payload };
      return query;
    },
    limit: (count: number) => {
      limit = count;
      return query;
    },
    maybeSingle: async () => ({ data: run()[0] ?? null, error: null }),
    order: () => query,
    select: () => query,
    then: (resolve: (value: unknown) => unknown) =>
      resolve({ data: run(), error: null }),
    update: (payload: Row) => {
      write = { kind: 'update', payload };
      return query;
    },
  };
  return query;
}

const sbAdmin = { from: (table: string) => tableQuery(table) };
const sessionUser = { id: MANAGER };

vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: async () => sbAdmin,
}));
vi.mock('@tuturuuu/utils/workspace-helper', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  normalizeWorkspaceId: async () => OTHER_WS,
}));
vi.mock('@tuturuuu/tasks-api/server/board-access', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  // The board belongs to BOARD_WS whatever workspace the request names.
  resolveTaskBoardAccess: async () => ({
    access: { mode: 'member' },
    boardId: BOARD_ID,
    wsId: BOARD_WS,
  }),
}));
vi.mock('@/lib/api-auth', () => ({
  withSessionAuth:
    <T>(
      handler: (
        request: NextRequest,
        context: { supabase: unknown; user: typeof sessionUser },
        params: T
      ) => Promise<Response> | Response
    ) =>
    async (request: NextRequest, routeContext: { params: Promise<T> }) =>
      handler(
        request,
        { supabase: {}, user: sessionUser },
        await routeContext.params
      ),
}));

import { GET, PATCH, POST } from './route';

const URL_BASE = `http://localhost/api/v1/workspaces/${OTHER_WS}/task-boards/${BOARD_ID}/shares`;
const params = {
  params: Promise.resolve({ boardId: BOARD_ID, wsId: OTHER_WS }),
};

async function share(email: string) {
  const response = await POST(
    new NextRequest(URL_BASE, {
      body: JSON.stringify({ email, permission: 'view' }),
      method: 'POST',
    }),
    params
  );
  return { body: await response.json(), status: response.status };
}

async function list() {
  return (await (await GET(new NextRequest(URL_BASE), params)).json())
    .shares as Row[];
}

async function patch(shareId: string) {
  const response = await PATCH(
    new NextRequest(URL_BASE, {
      body: JSON.stringify({ permission: 'edit', shareId }),
      method: 'PATCH',
    }),
    params
  );
  return (await response.json()).share as Row;
}

function legacyShare(userId: string, email: string) {
  const row = {
    board_id: BOARD_ID,
    created_at: '2026-01-01T00:00:00.000Z',
    id: `00000000-0000-4000-8000-${String(++store.nextId).padStart(12, '0')}`,
    permission: 'view',
    shared_by_user_id: MANAGER,
    shared_with_email: email,
    shared_with_user_id: userId,
  };
  store.shares.push(row);
  return row;
}

const withoutIdentity = ({ id: _id, created_at: _at, ...rest }: Row) => rest;

describe('task board share recipients', () => {
  beforeEach(() => {
    store.nextId = 100;
    store.shares = [];
    store.members = [
      { type: 'MEMBER', user_id: MANAGER, ws_id: BOARD_WS },
      { type: 'MEMBER', user_id: CO_MEMBER, ws_id: BOARD_WS },
      // A member of the workspace the request names, not the board's.
      { type: 'MEMBER', user_id: OUTSIDER, ws_id: OTHER_WS },
    ];
    store.userEmails = new Map([
      [CO_MEMBER, 'member@example.com'],
      [OUTSIDER, 'outsider@example.com'],
    ]);
    store.profiles = new Map([
      [
        CO_MEMBER,
        {
          avatar_url: null,
          display_name: 'Member',
          handle: 'member',
          id: CO_MEMBER,
        },
      ],
      [
        OUTSIDER,
        {
          avatar_url: 'a.png',
          display_name: 'Outsider',
          handle: 'outsider',
          id: OUTSIDER,
        },
      ],
    ]);
  });

  it('binds a workspace member by account and returns their profile', async () => {
    const { body, status } = await share('Member@Example.com');

    expect(status).toBe(200);
    expect(body.share.user_id).toBe(CO_MEMBER);
    expect(body.share.user).toMatchObject({ handle: 'member', id: CO_MEMBER });
    expect(store.shares[0]?.shared_with_user_id).toBe(CO_MEMBER);
  });

  it('stores a non-member account as a plain email invite', async () => {
    const { body, status } = await share('outsider@example.com');

    expect(status).toBe(200);
    expect(body.share).toMatchObject({ user: null, user_id: null });
    expect(store.shares[0]).toMatchObject({
      shared_with_email: 'outsider@example.com',
      shared_with_user_id: null,
    });
  });

  it('answers the same for a registered non-member and an unknown address', async () => {
    const registered = await share('outsider@example.com');
    const unknown = await share('nobody@example.com');

    expect(registered.status).toBe(unknown.status);
    expect(withoutIdentity({ ...registered.body.share, email: null })).toEqual(
      withoutIdentity({ ...unknown.body.share, email: null })
    );
    expect(
      store.shares
        .map(withoutIdentity)
        .map((row) => ({ ...row, shared_with_email: null }))
    ).toEqual([
      expect.objectContaining({ shared_with_user_id: null }),
      expect.objectContaining({ shared_with_user_id: null }),
    ]);
  });

  it('clears a stored non-member account when the address is shared again', async () => {
    const legacy = legacyShare(OUTSIDER, 'outsider@example.com');

    const { body } = await share('outsider@example.com');

    expect(body.share).toMatchObject({
      id: legacy.id,
      user: null,
      user_id: null,
    });
    expect(store.shares).toHaveLength(1);
    expect(store.shares[0]?.shared_with_user_id).toBeNull();
  });

  it('lists stored non-member accounts by address only', async () => {
    const legacy = legacyShare(OUTSIDER, 'outsider@example.com');
    const member = legacyShare(CO_MEMBER, 'member@example.com');

    const shares = await list();

    expect(shares.find((row) => row.id === legacy.id)).toMatchObject({
      email: 'outsider@example.com',
      user: null,
      user_id: null,
    });
    expect(shares.find((row) => row.id === member.id)).toMatchObject({
      user: expect.objectContaining({ id: CO_MEMBER }),
      user_id: CO_MEMBER,
    });
  });

  it('redacts a stored non-member account in a permission update', async () => {
    const legacy = legacyShare(OUTSIDER, 'outsider@example.com');
    const member = legacyShare(CO_MEMBER, 'member@example.com');

    expect(await patch(legacy.id)).toMatchObject({
      permission: 'edit',
      user: null,
      user_id: null,
    });
    expect(await patch(member.id)).toMatchObject({
      permission: 'edit',
      user_id: CO_MEMBER,
    });
  });

  it('stops returning an account that has left the workspace', async () => {
    const member = legacyShare(CO_MEMBER, 'member@example.com');
    store.members = store.members.filter((row) => row.user_id !== CO_MEMBER);

    expect((await list()).find((row) => row.id === member.id)).toMatchObject({
      user: null,
      user_id: null,
    });
  });
});
