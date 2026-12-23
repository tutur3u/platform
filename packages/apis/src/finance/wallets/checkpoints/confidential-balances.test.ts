import { beforeEach, describe, expect, it, vi } from 'vitest';
import { isBeforeHiddenAmount } from './confidential-balances';

type Row = Record<string, unknown>;
type Transaction = {
  amount: number;
  hidden: boolean;
  taken_at: string;
  wallet_id: string;
};

/** Holds a confidential amount. */
const WALLET = '11111111-1111-4111-8111-111111111111';
/** Holds none. */
const OPEN = '22222222-2222-4222-8222-222222222222';
const checkpointId = (day: number) =>
  `33333333-3333-4333-8333-${String(day).padStart(12, '0')}`;
const day = (n: number) => `2026-12-${String(n).padStart(2, '0')}T00:00:00Z`;

const state = vi.hoisted(() => ({
  checkpoints: [] as Array<Record<string, unknown>>,
  failTransactions: false,
  granted: [] as string[],
  transactions: [] as Array<{
    amount: number;
    hidden: boolean;
    taken_at: string;
    wallet_id: string;
  }>,
  updates: [] as Array<Record<string, unknown>>,
}));

vi.mock('@tuturuuu/utils/workspace-helper', () => ({
  getWorkspaceConfig: vi.fn(async () => null),
}));
vi.mock('../../request-access', () => ({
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

const sum = (rows: Transaction[]) =>
  rows.reduce((total, row) => total + row.amount, 0);
const balanceOf = (walletId: unknown) =>
  sum(state.transactions.filter((row) => row.wallet_id === walletId));
const ledgerAt = (walletId: unknown, checkedAt: unknown) =>
  sum(
    state.transactions.filter(
      (row) => row.wallet_id === walletId && row.taken_at <= String(checkedAt)
    )
  );
const newestFirst = (walletId: unknown) =>
  state.checkpoints
    .filter((row) => row.wallet_id === walletId)
    .sort((a, b) => String(b.checked_at).localeCompare(String(a.checked_at)));

function tableRows(table: string): Row[] {
  if (table === 'workspace_wallets') {
    return [
      { id: WALLET, name: 'Shared' },
      { id: OPEN, name: 'Till' },
    ].map((wallet) => ({
      ...wallet,
      balance: balanceOf(wallet.id),
      currency: 'USD',
      type: 'STANDARD',
      ws_id: 'ws-1',
    }));
  }
  if (table === 'workspace_wallet_checkpoints') return state.checkpoints;
  if (table === 'wallet_transactions') {
    return state.transactions.map((row) => ({
      is_amount_confidential: row.hidden,
      taken_at: row.taken_at,
      wallet_id: row.wallet_id,
    }));
  }
  return [];
}

function query(table: string) {
  let rows = [...tableRows(table)];
  let columns = '*';
  let patch: Row = {};
  let deleting = false;
  const filter = (keep: (row: Row) => boolean) => {
    rows = rows.filter(keep);
    return builder;
  };
  const pick = (row: Row) =>
    columns === '*'
      ? row
      : Object.fromEntries(
          columns
            .split(',')
            .map((column) => column.trim())
            .filter((column) => column in row)
            .map((column) => [column, row[column]])
        );
  const result = () => {
    if (table === 'wallet_transactions' && state.failTransactions) {
      return { data: null, error: { code: 'XX000', message: 'failed' } };
    }
    if (deleting) {
      state.checkpoints = state.checkpoints.filter(
        (row) => !rows.includes(row)
      );
    }
    return { data: rows.map((row) => pick({ ...row, ...patch })), error: null };
  };
  const single = async () => ({
    data: result().data?.[0] ?? null,
    error: result().error,
  });
  const builder: Record<string, unknown> = {
    delete: () => {
      deleting = true;
      return builder;
    },
    eq: (column: string, value: unknown) =>
      filter((row) => row[column] === value),
    in: (column: string, values: unknown[]) =>
      filter((row) => values.includes(row[column])),
    insert: (row: Row) => {
      rows = [{ id: checkpointId(99), ...row }];
      state.checkpoints.push(...rows);
      return builder;
    },
    limit: (count: number) => {
      rows = rows.slice(0, count);
      return builder;
    },
    maybeSingle: single,
    order: (column: string, options?: { ascending?: boolean }) => {
      if (options?.ascending === false) {
        rows.sort((a, b) =>
          String(b[column] ?? '').localeCompare(String(a[column] ?? ''))
        );
      }
      return builder;
    },
    select: (selected = '*') => {
      columns = selected;
      return builder;
    },
    single,
    // Awaiting the builder runs the query, as in supabase-js.
    then: (resolve: (value: ReturnType<typeof result>) => unknown) =>
      Promise.resolve(result()).then(resolve),
    update: (row: Row) => {
      state.updates.push(row);
      patch = row;
      return builder;
    },
  };
  return builder;
}

// These compute from the transactions, as the database functions do.
const rpcs: Record<string, (args: Row) => unknown> = {
  create_wallet_checkpoint_reconciliation: () => [{ offset_amount: 1 }],
  get_wallet_checkpoint_audit_status: ({ _wallet_ids }) =>
    (_wallet_ids as string[]).map((walletId) => {
      const [latest] = newestFirst(walletId);
      const ledger = balanceOf(walletId);
      const delta = latest ? ledger - ledgerAt(walletId, latest.checked_at) : 0;
      const audited = latest ? Number(latest.actual_balance) + delta : ledger;
      return {
        audited_balance: audited,
        checkpoint_ledger_balance: latest?.ledger_balance ?? null,
        latest_actual_balance: latest?.actual_balance ?? null,
        latest_checked_at: latest?.checked_at ?? null,
        latest_checkpoint_id: latest?.id ?? null,
        ledger_balance: ledger,
        post_checkpoint_delta: delta,
        post_checkpoint_transaction_count: 1,
        status: latest ? 'unresolved' : 'no_checkpoint',
        variance: audited - ledger,
        wallet_id: walletId,
      };
    }),
  create_workspace_wallet_checkpoints_batch: (args) =>
    (args._entries as Row[]).map((entry) => ({
      ...entry,
      checked_at: args._checked_at,
      currency: 'USD',
      id: checkpointId(98),
      ledger_balance: balanceOf(entry.wallet_id),
    })),
  get_wallet_ledger_balance_at: (args) =>
    ledgerAt(args._wallet_id, args._checked_at),
  list_wallet_checkpoint_intervals: ({ _wallet_id }) => {
    const rows = newestFirst(_wallet_id);
    return rows.slice(0, -1).map((end, index) => {
      const start = rows[index + 1] as Row;
      return {
        actual_delta: Number(end.actual_balance) - Number(start.actual_balance),
        end_actual_balance: end.actual_balance,
        end_checked_at: end.checked_at,
        end_checkpoint_id: end.id,
        interval_variance: 0,
        ledger_delta:
          ledgerAt(_wallet_id, end.checked_at) -
          ledgerAt(_wallet_id, start.checked_at),
        start_actual_balance: start.actual_balance,
        start_checked_at: start.checked_at,
        start_checkpoint_id: start.id,
        transaction_count: 1,
      };
    });
  },
};

const client = {
  from: query,
  schema: () => ({
    from: query,
    rpc: async (name: string, args: Row) => ({
      data: rpcs[name]?.(args) ?? null,
      error: null,
    }),
  }),
};

const url = 'http://localhost/api/wallets';
const params = (walletId = WALLET, checkpoint = 1) => ({
  params: Promise.resolve({
    checkpointId: checkpointId(checkpoint),
    walletId,
    wsId: 'ws-1',
  }),
});
const send = (method: string, body: unknown) =>
  new Request(url, { body: JSON.stringify(body), method });

type Route = {
  GET: (request: Request, params: unknown) => Promise<Response>;
};

async function readEverything(walletId = WALLET) {
  const routes = {
    checkpoints: await import('../walletId/checkpoints/route.js'),
    detail: await import('../walletId/route.js'),
    history: await import('./history/route.js'),
    list: await import('../route.js'),
    page: await import('../infinite/route.js'),
    summary: await import('./route.js'),
  };
  const read = async (route: unknown) => {
    const response = await (route as Route).GET(
      new Request(url),
      params(walletId)
    );
    return { body: await response.json(), status: response.status };
  };

  return {
    checkpoints: await read(routes.checkpoints),
    detail: await read(routes.detail),
    history: await read(routes.history),
    list: await read(routes.list),
    page: await read(routes.page),
    summary: await read(routes.summary),
  };
}

function addCheckpoint(n: number, walletId = WALLET) {
  const ledger = ledgerAt(walletId, day(n));
  state.checkpoints.push({
    actual_balance: ledger,
    checked_at: day(n),
    created_at: day(n),
    created_by: 'manager',
    currency: 'USD',
    id: checkpointId(n),
    ledger_balance: ledger,
    note: null,
    updated_at: day(n),
    wallet_id: walletId,
  });
}

const FINANCE_MANAGER = [
  'manage_finance',
  'view_transactions',
  'create_wallets',
  'update_wallets',
  'create_transactions',
];

beforeEach(() => {
  state.failTransactions = false;
  state.granted = [...FINANCE_MANAGER];
  state.checkpoints = [];
  state.updates = [];
  state.transactions = [
    { amount: 1000, hidden: false, taken_at: day(1), wallet_id: WALLET },
    { amount: -777, hidden: true, taken_at: day(10), wallet_id: WALLET },
    { amount: -20, hidden: false, taken_at: day(11), wallet_id: WALLET },
    { amount: 55, hidden: false, taken_at: day(11), wallet_id: OPEN },
  ];
  // Before and after the confidential amount, and in the other wallet.
  addCheckpoint(5);
  addCheckpoint(15);
  addCheckpoint(16, OPEN);
});

describe('balance of a wallet with a confidential amount', () => {
  it('is in every response for a member who may see it', async () => {
    state.granted.push('view_confidential_amount');

    const { checkpoints, detail, history, list, page, summary } =
      await readEverything();

    const shared = {
      audit_balance: 203,
      audit_checkpoint_id: checkpointId(15),
      balance: 203,
      id: WALLET,
    };
    expect(detail.body).toMatchObject(shared);
    expect(list.body).toMatchObject([shared, { balance: 55, id: OPEN }]);
    expect(page.body.data).toEqual(list.body);
    expect(checkpoints.body.data).toHaveLength(2);
    expect(checkpoints.body.intervals).toMatchObject([{ ledger_delta: -797 }]);
    expect(checkpoints.body.latest).toMatchObject({ id: checkpointId(15) });
    expect(history.body.checkpoints).toHaveLength(3);
    expect(summary.body.wallets).toMatchObject([
      { balance: 203 },
      { balance: 55 },
    ]);
    expect(summary.body.totals_by_currency).toMatchObject([
      { checkpoint_count: 2, ledger_total: 258 },
    ]);
    expect(
      JSON.stringify([checkpoints, detail, history, list, page, summary])
    ).not.toContain('is_balance_hidden');
  });

  it('is in no response for a member who may not see it', async () => {
    const everything = await readEverything();
    const { checkpoints, detail, history, list, page, summary } = everything;

    expect(Object.values(everything).map(({ status }) => status)).toEqual([
      200, 200, 200, 200, 200, 200,
    ]);
    const hidden = { balance: null, id: WALLET, is_balance_hidden: true };
    expect(detail.body).toMatchObject(hidden);
    for (const wallets of [
      list.body,
      page.body.data,
      history.body.wallets,
      summary.body.wallets,
    ]) {
      expect(wallets).toMatchObject([hidden, { balance: 55, id: OPEN }]);
      expect(wallets[1]).not.toHaveProperty('is_balance_hidden');
    }
    expect(checkpoints.body).toEqual({
      data: [],
      intervals: [],
      is_balance_hidden: true,
      latest: null,
    });

    // The totals are those of the other wallet.
    expect(summary.body.totals_by_currency).toMatchObject([
      { actual_total: 55, checkpoint_count: 1, ledger_total: 55 },
    ]);
    expect(history.body.audit_statuses).toMatchObject([{ wallet_id: OPEN }]);
    expect(history.body.checkpoints).toMatchObject([{ wallet_id: OPEN }]);

    // 203 is the balance, 1000 the one before the confidential amount, 258 the
    // sum of both wallets, and the rest the changes between two of them.
    expect(JSON.stringify(everything)).not.toMatch(
      /\b(203|1000|258|797|777|1055)\b/u
    );
  });

  it('stays hidden from a member with a role for that wallet only', async () => {
    state.granted = ['view_transactions'];
    vi.doMock('../wallet-access', async (load) => ({
      ...(await load<typeof import('../wallet-access')>()),
      getAccessibleWallet: async () => ({
        context: {
          normalizedWsId: 'ws-1',
          permissions: {
            withoutPermission: (permission: string) =>
              !state.granted.includes(permission),
          },
          sbAdmin: client,
          userId: 'user-1',
        },
        wallet: { balance: 203, id: WALLET, name: 'Shared' },
      }),
    }));
    vi.resetModules();

    try {
      const { GET } = await import('../walletId/route.js');
      const response = await GET(new Request(url), params());
      expect(await response.json()).toEqual({
        balance: null,
        id: WALLET,
        is_balance_hidden: true,
        name: 'Shared',
      });
    } finally {
      vi.doUnmock('../wallet-access');
      vi.resetModules();
    }
  });

  it('is in no response for a guest', async () => {
    state.granted = ['create_invoices'];

    const everything = await readEverything();
    const { checkpoints, detail, list, page } = everything;

    // A guest who creates invoices picks a wallet by its name.
    expect(list.body).toEqual([
      { currency: 'USD', id: WALLET, name: 'Shared', type: 'STANDARD' },
      { currency: 'USD', id: OPEN, name: 'Till', type: 'STANDARD' },
    ]);
    expect(page.body.data).toEqual(list.body);
    expect([checkpoints.status, detail.status]).toEqual([403, 403]);
    expect(JSON.stringify(everything)).not.toMatch(/balance|\b(203|55)\b/u);
  });

  it('is not shown when the confidential amounts cannot be read', async () => {
    state.failTransactions = true;

    const everything = await readEverything();

    for (const { body, status } of Object.values(everything)) {
      expect(status).toBe(500);
      expect(JSON.stringify(body)).not.toContain('203');
    }
  });

  it('does not change for a wallet without confidential amounts', async () => {
    const { checkpoints, detail } = await readEverything(OPEN);

    expect(detail.body).toMatchObject({ audit_balance: 55, balance: 55 });
    expect(checkpoints.body.latest).toMatchObject({
      current_ledger_balance: 55,
      id: checkpointId(16),
    });
  });
});

describe('writes to a wallet with a hidden balance', () => {
  const past = { actual_balance: 1, checked_at: day(5) };

  it('does not confirm a guessed balance', async () => {
    const { POST } = await import('../route.js');
    const guess = async (balance: number) => {
      const response = await POST(
        send('POST', {
          balance,
          currency: 'USD',
          id: WALLET,
          name: 'Shared',
          type: 'STANDARD',
        }),
        params()
      );
      return [response.status, await response.text()];
    };

    expect(await guess(203)).toEqual(await guess(204));

    state.granted.push('view_confidential_amount');
    expect((await guess(203))[0]).toBe(200);
    expect((await guess(204))[0]).toBe(409);
  });

  it('refuses a new balance and accepts other changes', async () => {
    const { PUT } = await import('../walletId/route.js');
    const update = async (body: unknown) =>
      (await PUT(send('PUT', body), params())).status;

    expect(await update({ balance: 0, name: 'New' })).toBe(403);
    expect(state.updates).toEqual([]);
    expect(await update({ balance: null, name: 'New' })).toBe(200);
    expect(state.updates).toEqual([{ name: 'New' }]);

    state.granted.push('view_confidential_amount');
    expect(await update({ balance: 0 })).toBe(200);
  });

  it('saves a count without saying what the ledger holds', async () => {
    const wallet = await import('../walletId/checkpoints/route.js');
    const batchRoute = await import('./route.js');
    const one = await wallet.POST(
      send('POST', { actual_balance: 200, checked_at: day(17) }),
      params()
    );
    const batch = await batchRoute.POST(
      send('POST', {
        checked_at: day(18),
        entries: [
          { actual_balance: 200, wallet_id: WALLET },
          { actual_balance: 50, wallet_id: OPEN },
        ],
      }),
      params()
    );

    const saved = {
      actual_balance: 200,
      current_ledger_balance: null,
      current_variance: null,
      is_balance_hidden: true,
      ledger_balance: null,
      original_variance: null,
    };
    expect([one.status, batch.status]).toEqual([201, 201]);
    expect(await one.json()).toMatchObject(saved);
    expect(await batch.json()).toMatchObject({
      data: [saved, { current_variance: -5, ledger_balance: 55 }],
      totals_by_currency: [{ actual_total: 50, checkpoint_count: 1 }],
    });
  });

  it('refuses a checkpoint from before the confidential amount', async () => {
    const wallet = await import('../walletId/checkpoints/route.js');
    const one = await wallet.POST(send('POST', past), params());
    const batchRoute = await import('./route.js');
    const batch = await batchRoute.POST(
      send('POST', {
        checked_at: day(5),
        entries: [{ actual_balance: 1, wallet_id: WALLET }],
      }),
      params()
    );

    for (const response of [one, batch]) {
      expect(response.status).toBe(403);
      expect(await response.json()).toEqual({
        message: 'checked_at is before a transaction with a hidden amount',
      });
    }
    expect(state.checkpoints).toHaveLength(3);
  });

  it('answers its checkpoints like missing ones', async () => {
    const [{ DELETE, PATCH }, { POST }] = await Promise.all([
      import('../walletId/checkpoints/checkpointId/route.js'),
      import('../walletId/checkpoints/checkpointId/reconcile/route.js'),
    ]);
    const remove = (n: number) =>
      DELETE(new Request(url, { method: 'DELETE' }), params(WALLET, n));

    for (const n of [5, 15]) {
      const hidden = await remove(n);
      const missing = await remove(6);
      expect([hidden.status, missing.status]).toEqual([404, 404]);
      expect(await hidden.text()).toBe(await missing.text());

      const edit = await PATCH(send('PATCH', { note: 'x' }), params(WALLET, n));
      const reconcile = await POST(send('POST', {}), params(WALLET, n));
      expect([edit.status, reconcile.status]).toEqual([404, 404]);
    }
    expect(state.checkpoints).toHaveLength(3);

    expect((await POST(send('POST', {}), params(OPEN, 16))).status).toBe(200);
    state.granted.push('view_confidential_amount');
    expect((await remove(5)).status).toBe(200);
  });
});

describe('isBeforeHiddenAmount', () => {
  const latest = (taken_at: string) => {
    state.transactions = [
      { amount: 1, hidden: true, taken_at, wallet_id: WALLET },
    ];
  };
  const context = { permissions: undefined, sbAdmin: client };

  it('hides amounts when the permissions are not known', async () => {
    expect(await isBeforeHiddenAmount(context, WALLET, day(5))).toBe(true);
    expect(await isBeforeHiddenAmount(context, WALLET, day(10))).toBe(false);
  });

  it('tells times within a millisecond apart', async () => {
    latest('2026-12-10T00:00:00.123456+00:00');
    const at = (micros: string) =>
      isBeforeHiddenAmount(context, WALLET, `2026-12-10T00:00:00.${micros}Z`);

    expect(await at('123455')).toBe(true);
    expect(await at('123456')).toBe(false);
  });
});
