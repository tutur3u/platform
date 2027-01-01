import { beforeEach, describe, expect, it, vi } from 'vitest';

type Row = Record<string, unknown>;
type Call = {
  body?: Row;
  client: string;
  filters: Row;
  op: string;
  table: string;
};

const WS = 'workspace-1';
const mocks = vi.hoisted(() => ({ permissions: vi.fn() }));
let calls: Call[];
let tables: Record<string, Row[]>;
let writeError: { code: string } | null;

// Signed-in users cannot read wallets in the database, so their client refuses.
function client(name: 'admin' | 'user') {
  const from = (table: string) => {
    const call: Call = { client: name, filters: {}, op: 'select', table };
    const answer = async () => {
      calls.push(call);
      if (call.op !== 'select') {
        if (name === 'user') return { data: null, error: { code: '42501' } };
        if (writeError) return { data: null, error: writeError };
        return { data: { ...call.body, ...call.filters }, error: null };
      }
      const row = (tables[table] ?? []).find((candidate) =>
        Object.entries(call.filters).every(([key, v]) => candidate[key] === v)
      );
      return { data: row ?? null, error: null };
    };
    const query = {
      eq: (key: string, value: unknown) => {
        call.filters[key] = value;
        return query;
      },
      insert: (body: Row) => {
        Object.assign(call, { body, op: 'insert' });
        return query;
      },
      maybeSingle: answer,
      select: () => query,
      single: answer,
      update: (body: Row) => {
        Object.assign(call, { body, op: 'update' });
        return query;
      },
    };
    return query;
  };
  return { from, schema: () => ({ from }) };
}

vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: async () => client('admin'),
  createClient: async () => client('user'),
}));
vi.mock('@tuturuuu/utils/workspace-helper', () => ({
  getPermissions: mocks.permissions,
}));

const window = { viewing_window: '7_days' };
const request = (method: string, body: Row) =>
  new Request('https://example.test', { body: JSON.stringify(body), method });
// The address may hold an alias such as "personal"; checks use the real ID.
const params = (roleId: string, walletId: string) => ({
  params: Promise.resolve({ roleId, walletId, wsId: 'personal' }),
});

const routes: [
  string,
  'insert' | 'update',
  (roleId: string, walletId: string) => Promise<Response>,
][] = [
  [
    'adds a wallet to a role',
    'insert',
    async (roleId, walletId) => {
      const { POST } =
        await import('@/legacy-api-routes/v1/workspaces/[wsId]/roles/[roleId]/wallets/route');
      return POST(
        request('POST', { ...window, wallet_id: walletId }),
        params(roleId, walletId)
      );
    },
  ],
  [
    'adds a role to a wallet',
    'insert',
    async (roleId, walletId) => {
      const { POST } =
        await import('@/legacy-api-routes/v1/workspaces/[wsId]/wallets/[walletId]/roles/route');
      return POST(
        request('POST', { ...window, role_id: roleId }),
        params(roleId, walletId)
      );
    },
  ],
  [
    'changes the window from the role',
    'update',
    async (roleId, walletId) => {
      const { PUT } =
        await import('@/legacy-api-routes/v1/workspaces/[wsId]/roles/[roleId]/wallets/[walletId]/route');
      return PUT(
        request('PUT', window) as Parameters<typeof PUT>[0],
        params(roleId, walletId)
      );
    },
  ],
  [
    'changes the window from the wallet',
    'update',
    async (roleId, walletId) => {
      const { PUT } =
        await import('@/legacy-api-routes/v1/workspaces/[wsId]/wallets/[walletId]/roles/[roleId]/route');
      return PUT(request('PUT', window), params(roleId, walletId));
    },
  ],
];

const writes = () => calls.filter((call) => call.op !== 'select');

beforeEach(() => {
  calls = [];
  writeError = null;
  tables = {
    workspace_roles: [
      { id: 'role-1', ws_id: WS },
      { id: 'role-elsewhere', ws_id: 'workspace-2' },
    ],
    workspace_wallets: [
      { id: 'wallet-1', ws_id: WS },
      { id: 'wallet-elsewhere', ws_id: 'workspace-2' },
    ],
  };
  mocks.permissions.mockReset().mockResolvedValue({
    withoutPermission: () => false,
    wsId: WS,
  });
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

describe.each(routes)('%s', (_name, op, send) => {
  it('writes exactly one row with server rights', async () => {
    const response = await send('role-1', 'wallet-1');

    expect(response.status).toBe(200);
    expect(writes()).toHaveLength(1);
    const [write] = writes();
    expect(write).toMatchObject({
      client: 'admin',
      op,
      table: 'workspace_role_wallet_whitelist',
    });
    expect({ ...write?.body, ...write?.filters }).toEqual({
      custom_days: null,
      role_id: 'role-1',
      viewing_window: '7_days',
      wallet_id: 'wallet-1',
    });
  });

  it('reads the role as the signed-in user', async () => {
    await send('role-1', 'wallet-1');

    expect(calls[0]).toMatchObject({
      client: 'user',
      filters: { id: 'role-1', ws_id: WS },
      table: 'workspace_roles',
    });
  });

  it('refuses a person who may not manage roles', async () => {
    mocks.permissions.mockResolvedValue({
      withoutPermission: (id: string) => id === 'manage_workspace_roles',
      wsId: WS,
    });

    expect((await send('role-1', 'wallet-1')).status).toBe(403);
    expect(calls).toEqual([]);
  });

  it('refuses a person outside the workspace', async () => {
    mocks.permissions.mockResolvedValue(null);

    expect((await send('role-1', 'wallet-1')).status).toBe(404);
    expect(calls).toEqual([]);
  });

  it.each([
    ['a role of another workspace', 'role-elsewhere', 'wallet-1'],
    ['a role that does not exist', 'role-missing', 'wallet-1'],
    ['a wallet of another workspace', 'role-1', 'wallet-elsewhere'],
    ['a wallet that does not exist', 'role-1', 'wallet-missing'],
  ])('refuses %s', async (_case, roleId, walletId) => {
    expect((await send(roleId, walletId)).status).toBe(404);
    expect(writes()).toEqual([]);
  });
});

it.each(routes.slice(0, 2))(
  '%s: says when the wallet is already listed',
  async (_name, _op, send) => {
    writeError = { code: '23505' };

    expect((await send('role-1', 'wallet-1')).status).toBe(409);
  }
);
