import { beforeEach, describe, expect, it, vi } from 'vitest';

type Row = Record<string, unknown>;

const state = vi.hoisted(() => ({
  granted: [] as string[],
  rows: {} as Record<string, Array<Record<string, unknown>>>,
  failTable: null as string | null,
  onRpc: null as (() => void) | null,
  rpcs: [] as Array<{ args: Record<string, unknown>; name: string }>,
  writes: [] as string[],
}));

vi.mock('@tuturuuu/utils/workspace-helper', () => ({
  getWorkspaceConfig: vi.fn(async () => null),
}));

vi.mock('../request-access', () => ({
  getFinanceRouteContext: vi.fn(async () => ({
    context: {
      normalizedWsId: 'ws-1',
      permissions: {
        withoutPermission: (permission: string) =>
          !state.granted.includes(permission),
      },
      sbAdmin: client,
      supabase: client,
      user: { id: 'user-1' },
    },
  })),
}));

const SHARED = '11111111-1111-4111-8111-111111111111';
const PRIVATE = '22222222-2222-4222-8222-222222222222';
const RECENT = '33333333-3333-4333-8333-333333333333';
const OLD = '44444444-4444-4444-8444-444444444444';
const OLDER = '55555555-5555-4555-8555-555555555555';

// PostgREST returns at most this many rows (max_rows in supabase/config.toml).
const MAX_ROWS = 1000;

const daysAgo = (days: number) =>
  new Date(Date.now() - days * 86_400_000).toISOString();

// Applies the filters the routes ask for, so a missing filter shows up as data.
function query(table: string) {
  let rows = [...(state.rows[table] ?? [])];
  let patch: Row | null = null;
  let deleting = false;
  const filter = (keep: (row: Row) => boolean) => {
    rows = rows.filter(keep);
    return builder;
  };
  const result = () => {
    if (state.failTable === table) {
      return { data: null, error: { code: 'XX000', message: 'failed' } };
    }
    if (deleting) {
      state.rows[table] = (state.rows[table] ?? []).filter(
        (row) => !rows.includes(row)
      );
    }
    return {
      data: rows.slice(0, MAX_ROWS).map((row) => ({ ...row, ...patch })),
      error: null,
    };
  };
  const single = async () => {
    const { data, error } = result();
    return { data: data?.[0] ?? null, error };
  };
  const builder: Record<string, unknown> = {
    delete: () => {
      deleting = true;
      return builder;
    },
    // Postgres compares UUIDs by value, whatever their case.
    eq: (column: string, value: unknown) =>
      filter(
        (row) =>
          String(row[column]).toLowerCase() === String(value).toLowerCase()
      ),
    gte: (column: string, value: string) =>
      filter((row) => String(row[column]) >= value),
    in: (column: string, values: unknown[]) =>
      filter((row) => values.includes(row[column])),
    insert: (row: Row) => {
      state.writes.push(table);
      rows = [row];
      return builder;
    },
    limit: (count: number) => {
      rows = rows.slice(0, count);
      return builder;
    },
    lt: (column: string, value: string) =>
      filter((row) => String(row[column]) < value),
    maybeSingle: single,
    order: (column: string, options?: { ascending?: boolean }) => {
      if (column === 'checked_at' && options?.ascending === false) {
        rows.sort((a, b) => String(b[column]).localeCompare(String(a[column])));
      }
      return builder;
    },
    select: () => builder,
    single,
    // Awaiting the builder runs the query, as in supabase-js.
    then: (resolve: (value: ReturnType<typeof result>) => unknown) =>
      Promise.resolve(result()).then(resolve),
    update: (row: Row) => {
      state.writes.push(table);
      patch = row;
      return builder;
    },
  };
  return builder;
}

// Mirrors private.get_wallet_checkpoint_audit_status: latest row, no window.
function auditStatus(walletId: string) {
  const latest = (state.rows.workspace_wallet_checkpoints ?? [])
    .filter((row) => row.wallet_id === walletId)
    .sort((a, b) =>
      String(b.checked_at).localeCompare(String(a.checked_at))
    )[0];
  return {
    audited_balance: latest ? 750 : 900,
    checkpoint_ledger_balance: latest ? 800 : null,
    latest_actual_balance: latest?.actual_balance ?? null,
    latest_checked_at: latest?.checked_at ?? null,
    latest_checkpoint_id: latest?.id ?? null,
    ledger_balance: 900,
    post_checkpoint_delta: latest ? 100 : 0,
    post_checkpoint_transaction_count: latest ? 4 : 0,
    status: latest ? 'unresolved' : 'no_checkpoint',
    variance: latest ? -150 : 0,
    wallet_id: walletId,
  };
}

const client = {
  from: query,
  schema: () => ({
    from: query,
    rpc: async (name: string, args: Record<string, unknown>) => {
      state.rpcs.push({ args, name });
      state.onRpc?.();
      if (name === 'get_wallet_checkpoint_audit_status') {
        return {
          data: (args._wallet_ids as string[]).map(auditStatus),
          error: null,
        };
      }
      if (name === 'get_wallet_ledger_balance_at') {
        return { data: 800, error: null };
      }
      if (name === 'create_wallet_checkpoint_reconciliation') {
        return {
          data: [
            {
              checked_at: daysAgo(2),
              checkpoint_id: args._checkpoint_id,
              created: true,
              offset_amount: -150,
              transaction_id: null,
              wallet_id: args._wallet_id,
            },
          ],
          error: null,
        };
      }
      return { data: [], error: null };
    },
  }),
};

const checkpoint = (id: string, days: number, walletId = SHARED) => ({
  actual_balance: 650,
  checked_at: daysAgo(days),
  created_at: daysAgo(days),
  created_by: 'manager',
  currency: 'USD',
  id,
  ledger_balance: 800,
  note: 'count note',
  updated_at: daysAgo(days),
  wallet_id: walletId,
});

const LEDGER_ONLY = {
  audit_actual_balance: null,
  audit_balance: 900,
  audit_checked_at: null,
  audit_checkpoint_id: null,
  audit_ledger_balance: 900,
  audit_post_checkpoint_delta: 0,
  audit_post_checkpoint_transaction_count: 0,
  audit_status: 'no_checkpoint',
  audit_variance: 0,
  balance: 900,
};
const CHECKED = {
  audit_actual_balance: 650,
  audit_balance: 750,
  audit_post_checkpoint_delta: 100,
  audit_post_checkpoint_transaction_count: 4,
  audit_status: 'unresolved',
  audit_variance: -150,
  balance: 900,
};

const url = 'http://localhost/api/wallets';
const send = (method: string, body: unknown) =>
  new Request(url, { body: JSON.stringify(body), method });
const params = (walletId = SHARED, checkpointId = OLD) => ({
  params: Promise.resolve({ checkpointId, walletId, wsId: 'ws-1' }),
});

async function readWallet(source: string, walletId = SHARED) {
  if (source === 'detail') {
    const { GET } = await import('./walletId/route.js');
    const response = await GET(new Request(url), params(walletId));
    return response.status === 200 ? await response.json() : undefined;
  }
  const { GET } = await (source === 'list'
    ? import('./route.js')
    : import('./infinite/route.js'));
  const body = await (await GET(new Request(url), params())).json();
  const wallets: Row[] = source === 'list' ? body : body.data;
  return wallets.find((wallet) => wallet.id === walletId);
}

async function readHistory() {
  const { GET } = await import('./checkpoints/history/route.js');
  return (await GET(new Request(url), params())).json();
}

beforeEach(() => {
  state.granted = [
    'view_transactions',
    'update_wallets',
    'create_transactions',
  ];
  state.failTable = null;
  state.onRpc = null;
  state.rpcs = [];
  state.writes = [];
  state.rows = {
    workspace_role_members: [
      { role_id: 'role-1', user_id: 'user-1', 'workspace_roles.ws_id': 'ws-1' },
    ],
    workspace_role_wallet_whitelist: [
      {
        custom_days: null,
        role_id: 'role-1',
        viewing_window: '7_days',
        wallet_id: SHARED,
      },
    ],
    workspace_wallet_checkpoints: [
      checkpoint(OLD, 30),
      checkpoint('private-checkpoint', 1, PRIVATE),
    ],
    workspace_wallets: [SHARED, PRIVATE].map((id) => ({
      balance: 900,
      currency: 'USD',
      id,
      name: id === SHARED ? 'Shared' : 'Private',
      type: 'STANDARD',
      ws_id: 'ws-1',
    })),
  };
});

describe.each(['list', 'infinite', 'detail'])(
  'wallet %s checkpoint window',
  (source) => {
    it('reports only the ledger balance when the sole checkpoint is outside the window', async () => {
      expect(await readWallet(source)).toMatchObject(LEDGER_ONLY);
      expect(await readHistory()).toMatchObject({
        audit_statuses: [
          {
            audited_balance: 900,
            latest_checkpoint_id: null,
            status: 'no_checkpoint',
          },
        ],
        checkpoints: [],
      });
    });

    it('returns a checkpoint inside the window, as the history does', async () => {
      state.rows.workspace_wallet_checkpoints?.push(checkpoint(RECENT, 2));

      expect(await readWallet(source)).toMatchObject({
        ...CHECKED,
        audit_checkpoint_id: RECENT,
      });
      expect(await readHistory()).toMatchObject({
        audit_statuses: [
          { audited_balance: 750, latest_checkpoint_id: RECENT },
        ],
        checkpoints: [{ id: RECENT }],
      });
    });

    it('uses the widest window when several roles share the wallet', async () => {
      state.rows.workspace_role_members?.push({
        role_id: 'role-2',
        user_id: 'user-1',
        'workspace_roles.ws_id': 'ws-1',
      });
      state.rows.workspace_role_wallet_whitelist?.push({
        custom_days: 60,
        role_id: 'role-2',
        viewing_window: 'custom',
        wallet_id: SHARED,
      });

      expect(await readWallet(source)).toMatchObject(CHECKED);
    });

    it('returns every checkpoint to a finance manager', async () => {
      state.granted.push('manage_finance');

      expect(await readWallet(source)).toMatchObject({
        ...CHECKED,
        audit_checkpoint_id: OLD,
      });
      expect(await readWallet(source, PRIVATE)).toMatchObject({
        audit_checkpoint_id: 'private-checkpoint',
      });
    });

    // Wallets have no confidential flag. One is private when no role shares it.
    it('never reads a confidential wallet for a member without access', async () => {
      expect(await readWallet(source, PRIVATE)).toBeUndefined();
      expect(JSON.stringify(state.rpcs)).not.toContain(PRIVATE);
    });
  }
);

it('applies the roles and windows when the permissions are not known', async () => {
  const access = await import('./checkpoints/access.js');
  const context = { normalizedWsId: 'ws-1', sbAdmin: client, userId: 'user-1' };

  const { wallets } = await access.listAccessibleCheckpointWallets(context);
  const windowStart = await access.getAccessibleCheckpointWindowStart(
    context,
    SHARED
  );

  expect(wallets.map((wallet) => wallet.id)).toEqual([SHARED]);
  expect(windowStart).toEqual(expect.any(String));
});

it('applies the window whatever the case of the wallet ID', async () => {
  const upper = 'ABCDEFAB-1111-4111-8111-111111111111';
  const stored = upper.toLowerCase();
  state.rows.workspace_role_wallet_whitelist = [
    {
      custom_days: null,
      role_id: 'role-1',
      viewing_window: '7_days',
      wallet_id: stored,
    },
  ];
  state.rows.workspace_wallets = [
    { balance: 900, currency: 'USD', id: stored, ws_id: 'ws-1' },
  ];
  state.rows.workspace_wallet_checkpoints = [checkpoint(OLD, 20, stored)];

  expect(await readWallet('detail', upper)).toMatchObject(LEDGER_ONLY);

  const { GET } = await import('./walletId/checkpoints/route.js');
  const response = await GET(new Request(url), params(upper));
  expect(await response.json()).toMatchObject({ data: [], latest: null });
});

it('leaves checkpoint data out of the detail when the window lookup fails', async () => {
  const context = {
    normalizedWsId: 'ws-1',
    permissions: { withoutPermission: () => true },
    sbAdmin: client,
    userId: 'user-1',
  };
  state.failTable = 'workspace_role_wallet_whitelist';
  vi.resetModules();
  vi.doMock('./wallet-access', () => ({
    flattenWalletCreditData: (wallet: Row) => wallet,
    getAccessibleWallet: async () => ({
      context,
      wallet: { balance: 900, id: SHARED },
    }),
  }));

  try {
    expect(await readWallet('detail')).toEqual({ balance: 900, id: SHARED });
  } finally {
    vi.doUnmock('./wallet-access');
    vi.resetModules();
  }
});

describe('a quiet wallet beside a busy one', () => {
  const QUIET = PRIVATE;

  // Fills the busy wallet with checkpoints newer than the quiet wallet's.
  function fill(count: number) {
    state.rows.workspace_wallet_checkpoints = [
      ...Array.from({ length: count }, (_, index) =>
        checkpoint(`busy-${index}`, 1 + index / 1000)
      ),
      checkpoint('quiet-latest', 5, QUIET),
      checkpoint('quiet-older', 6, QUIET),
    ];
  }

  async function readSummary() {
    const { GET } = await import('./checkpoints/route.js');
    return (await GET(new Request(url), params())).json();
  }

  const bothWallets = {
    latest_checkpoints: [{ id: 'busy-0' }, { id: 'quiet-latest' }],
    totals_by_currency: [
      {
        actual_total: 1300,
        checkpoint_count: 2,
        currency: 'USD',
        ledger_total: 1600,
        variance_total: -300,
      },
    ],
  };

  it('counts both in the summary when one fills the row limit', async () => {
    state.granted.push('manage_finance');
    fill(MAX_ROWS);

    expect(await readSummary()).toMatchObject(bothWallets);
  });

  it('counts and lists both in the history when one fills the page', async () => {
    state.granted.push('manage_finance');
    // The page holds 25 rows for each of the two wallets.
    fill(50);

    const history = await readHistory();
    expect(history).toMatchObject(bothWallets);
    expect(history.checkpoints).toHaveLength(51);
    expect(history.checkpoints.at(-1)).toMatchObject({ id: 'quiet-latest' });
  });

  it('keeps each wallet inside its own viewing window', async () => {
    state.rows.workspace_role_wallet_whitelist?.push({
      custom_days: null,
      role_id: 'role-1',
      viewing_window: '3_days',
      wallet_id: QUIET,
    });
    fill(50);

    for (const body of [await readSummary(), await readHistory()]) {
      expect(body.latest_checkpoints).toMatchObject([{ id: 'busy-0' }]);
      expect(body.totals_by_currency).toMatchObject([{ checkpoint_count: 1 }]);
      expect(JSON.stringify(body)).not.toContain('quiet-');
    }
  });
});

describe('checkpoint writes outside the window', () => {
  async function patch(checkpointId: string, body: unknown) {
    const { PATCH } =
      await import('./walletId/checkpoints/checkpointId/route.js');
    return PATCH(send('PATCH', body), params(SHARED, checkpointId));
  }

  async function remove(checkpointId: string, walletId = SHARED) {
    const { DELETE } =
      await import('./walletId/checkpoints/checkpointId/route.js');
    return DELETE(
      new Request(url, { method: 'DELETE' }),
      params(walletId, checkpointId)
    );
  }

  async function reconcile(checkpointId: string, basis: string) {
    const { POST } =
      await import('./walletId/checkpoints/checkpointId/reconcile/route.js');
    return POST(send('POST', { basis }), params(SHARED, checkpointId));
  }

  async function create(checkedAt: string) {
    const { POST } = await import('./walletId/checkpoints/route.js');
    return POST(
      send('POST', { actual_balance: 1, checked_at: checkedAt }),
      params()
    );
  }

  async function createBatch(checkedAt: string) {
    const { POST } = await import('./checkpoints/route.js');
    return POST(
      send('POST', {
        checked_at: checkedAt,
        entries: [{ actual_balance: 1, wallet_id: SHARED }],
      }),
      params()
    );
  }

  const stored = () =>
    state.rows.workspace_wallet_checkpoints?.map((row) => row.id);
  const ran = (name: string) => state.rpcs.some((rpc) => rpc.name === name);

  it('hides an old checkpoint from edits and still allows a recent one', async () => {
    state.rows.workspace_wallet_checkpoints?.push(checkpoint(RECENT, 2));

    const hidden = await patch(OLD, { note: 'x' });
    expect(hidden.status).toBe(404);
    expect(await hidden.text()).not.toContain('650');
    expect(state.writes).toEqual([]);

    expect((await patch(RECENT, { note: 'x' })).status).toBe(200);
    expect((await patch(RECENT, { checked_at: daysAgo(30) })).status).toBe(403);
    expect(state.writes).toEqual(['workspace_wallet_checkpoints']);
  });

  it('keeps a checkpoint outside the window when a member deletes it', async () => {
    state.rows.workspace_wallet_checkpoints?.push(checkpoint(RECENT, 2));

    expect((await remove(OLD)).status).toBe(404);
    expect((await remove(OLD.toUpperCase(), SHARED.toUpperCase())).status).toBe(
      404
    );
    expect(stored()).toEqual([OLD, 'private-checkpoint', RECENT]);

    expect((await remove(RECENT)).status).toBe(200);
    expect(stored()).toEqual([OLD, 'private-checkpoint']);
  });

  it.each([
    ['delete', (id: string) => remove(id)],
    ['edit', (id: string) => patch(id, { note: 'x' })],
    ['backdated edit', (id: string) => patch(id, { checked_at: daysAgo(40) })],
    ['reconcile', (id: string) => reconcile(id, 'checkpoint')],
    ['interval reconcile', (id: string) => reconcile(id, 'interval')],
  ])(
    'answers a hidden and a missing checkpoint alike on %s',
    async (_, act) => {
      const hidden = await act(OLD);
      const missing = await act(OLDER);

      expect(hidden.status).toBe(404);
      expect(missing.status).toBe(404);
      expect(await hidden.text()).toBe(await missing.text());
    }
  );

  it('answers a left-out and a missing checkpoint alike on a backdated edit', async () => {
    state.rows.workspace_wallet_checkpoints = [checkpoint(RECENT, 2)];
    state.rows.wallet_transactions = [
      {
        is_amount_confidential: true,
        taken_at: daysAgo(1),
        wallet_id: SHARED,
      },
    ];

    const hidden = await patch(RECENT, { checked_at: daysAgo(40) });
    const missing = await patch(OLDER, { checked_at: daysAgo(40) });

    expect([hidden.status, missing.status]).toEqual([404, 404]);
    expect(await hidden.text()).toBe(await missing.text());
    expect(state.writes).toEqual([]);
  });

  it('deletes and edits nothing when the window cannot be read', async () => {
    vi.resetModules();
    vi.doMock('./wallet-access', () => ({
      getAccessibleWallet: async () => ({
        context: {
          normalizedWsId: 'ws-1',
          permissions: { withoutPermission: () => true },
          sbAdmin: client,
          userId: 'user-1',
        },
        wallet: { currency: 'USD', id: SHARED },
      }),
    }));
    state.failTable = 'workspace_role_wallet_whitelist';

    try {
      expect((await remove(OLD)).status).toBe(500);
      expect((await patch(OLD, { note: 'x' })).status).toBe(500);
      expect(stored()).toContain(OLD);
      expect(state.writes).toEqual([]);
    } finally {
      vi.doUnmock('./wallet-access');
      vi.resetModules();
    }
  });

  it('refuses an edit when the checkpoint leaves the window before the write', async () => {
    state.rows.workspace_wallet_checkpoints = [checkpoint(RECENT, 2)];
    state.onRpc = () => {
      state.rows.workspace_wallet_checkpoints = [checkpoint(RECENT, 30)];
    };

    const response = await patch(RECENT, { checked_at: daysAgo(1) });
    expect(response.status).toBe(404);
    expect(await response.text()).not.toContain('650');
  });

  it('refuses backdated creates before reading the old ledger balance', async () => {
    expect((await create(daysAgo(30))).status).toBe(403);
    expect((await createBatch(daysAgo(30))).status).toBe(403);
    expect(state.rpcs).toEqual([]);
    expect(state.writes).toEqual([]);

    expect((await create(daysAgo(2))).status).toBe(201);
    expect((await createBatch(daysAgo(2))).status).toBe(201);
  });

  it('refuses reconciliations that depend on an old checkpoint', async () => {
    state.rows.workspace_wallet_checkpoints?.push(checkpoint(RECENT, 2));

    expect((await reconcile(OLD, 'checkpoint')).status).toBe(404);
    expect((await reconcile(RECENT, 'interval')).status).toBe(404);
    expect(ran('create_wallet_checkpoint_reconciliation')).toBe(false);

    expect((await reconcile(RECENT, 'checkpoint')).status).toBe(200);
    state.rows.workspace_wallet_checkpoints?.push(checkpoint(OLDER, 4));
    expect((await reconcile(RECENT, 'interval')).status).toBe(200);
  });

  it('does not limit a finance manager', async () => {
    state.granted.push('manage_finance');

    expect((await patch(OLD, { note: 'x' })).status).toBe(200);
    expect((await create(daysAgo(30))).status).toBe(201);
    expect((await createBatch(daysAgo(30))).status).toBe(201);
    expect((await reconcile(OLD, 'interval')).status).toBe(200);
    expect((await remove(OLD)).status).toBe(200);
    expect(stored()).not.toContain(OLD);
  });
});
