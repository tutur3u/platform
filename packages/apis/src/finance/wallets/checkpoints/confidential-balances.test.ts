import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  isBeforeHiddenAmount,
  isCheckpointShown,
  listCheckpointVisibility,
  resolveCheckpointVisibility,
} from './confidential-balances';

type Row = Record<string, unknown>;
type Transaction = { amount: number; hidden: boolean; taken_at: string };

const WALLET = '11111111-1111-4111-8111-111111111111';
const checkpointId = (day: number) =>
  `33333333-3333-4333-8333-${String(day).padStart(12, '0')}`;
const day = (n: number) => `2026-12-${String(n).padStart(2, '0')}T00:00:00Z`;

const state = vi.hoisted(() => ({
  checkpoints: [] as Array<Record<string, unknown>>,
  granted: [] as string[],
  transactions: [] as Array<{
    amount: number;
    hidden: boolean;
    taken_at: string;
  }>,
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
const ledgerAt = (checkedAt: unknown) =>
  sum(state.transactions.filter((row) => row.taken_at <= String(checkedAt)));
const newestFirst = () =>
  [...state.checkpoints].sort((a, b) =>
    String(b.checked_at).localeCompare(String(a.checked_at))
  );

function tableRows(table: string): Row[] {
  if (table === 'workspace_wallets') {
    return [
      {
        balance: sum(state.transactions),
        currency: 'USD',
        id: WALLET,
        name: 'Shared',
        type: 'STANDARD',
        ws_id: 'ws-1',
      },
    ];
  }
  if (table === 'workspace_wallet_checkpoints') return state.checkpoints;
  if (table === 'wallet_transactions') {
    return state.transactions.map((row) => ({
      is_amount_confidential: row.hidden,
      taken_at: row.taken_at,
      wallet_id: WALLET,
    }));
  }
  return [];
}

function query(table: string) {
  let rows = [...tableRows(table)];
  let patch: Row = {};
  let deleting = false;
  const filter = (keep: (row: Row) => boolean) => {
    rows = rows.filter(keep);
    return builder;
  };
  const result = () => {
    if (deleting) {
      state.checkpoints = state.checkpoints.filter(
        (row) => !rows.includes(row)
      );
    }
    return { data: rows.map((row) => ({ ...row, ...patch })), error: null };
  };
  const single = async () => ({ data: result().data[0] ?? null, error: null });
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
    select: () => builder,
    single,
    // Awaiting the builder runs the query, as in supabase-js.
    then: (resolve: (value: ReturnType<typeof result>) => unknown) =>
      Promise.resolve(result()).then(resolve),
    update: (row: Row) => {
      patch = row;
      return builder;
    },
  };
  return builder;
}

// These compute from the transactions, as the database functions do.
const rpcs: Record<string, (args: Row) => unknown> = {
  create_wallet_checkpoint_reconciliation: () => [{ offset_amount: 1 }],
  get_wallet_checkpoint_audit_status: () => {
    const [latest] = newestFirst();
    const ledger = sum(state.transactions);
    const delta = latest ? ledger - ledgerAt(latest.checked_at) : 0;
    const audited = latest ? Number(latest.actual_balance) + delta : ledger;
    return [
      {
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
        wallet_id: WALLET,
      },
    ];
  },
  get_wallet_ledger_balance_at: (args) => ledgerAt(args._checked_at),
  list_wallet_checkpoint_intervals: () => {
    const rows = newestFirst();
    return rows.slice(0, -1).map((end, index) => {
      const start = rows[index + 1] as Row;
      return {
        actual_delta: Number(end.actual_balance) - Number(start.actual_balance),
        end_actual_balance: end.actual_balance,
        end_checked_at: end.checked_at,
        end_checkpoint_id: end.id,
        interval_variance: 0,
        ledger_delta: ledgerAt(end.checked_at) - ledgerAt(start.checked_at),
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
const params = (checkpoint = 1) => ({
  params: Promise.resolve({
    checkpointId: checkpointId(checkpoint),
    walletId: WALLET,
    wsId: 'ws-1',
  }),
});
const send = (method: string, body: unknown) =>
  new Request(url, { body: JSON.stringify(body), method });

async function readEverything() {
  const [history, summary, wallet, list, detail] = await Promise.all([
    import('./history/route.js'),
    import('./route.js'),
    import('../walletId/checkpoints/route.js'),
    import('../route.js'),
    import('../walletId/route.js'),
  ]);
  const read = async (route: { GET: typeof wallet.GET }) =>
    (await route.GET(new Request(url), params())).json();

  return {
    detail: await read(detail as never),
    history: await read(history as never),
    list: await read(list as never),
    summary: await read(summary as never),
    wallet: await read(wallet),
  };
}

function addCheckpoint(n: number, storedLedger?: number) {
  const ledger = ledgerAt(day(n));
  state.checkpoints.push({
    actual_balance: ledger,
    checked_at: day(n),
    created_at: day(n),
    created_by: 'manager',
    currency: 'USD',
    id: checkpointId(n),
    ledger_balance: storedLedger ?? ledger,
    note: null,
    updated_at: day(n),
    wallet_id: WALLET,
  });
}

beforeEach(() => {
  state.granted = [
    'manage_finance',
    'view_transactions',
    'update_wallets',
    'create_transactions',
  ];
  state.checkpoints = [];
  state.transactions = [
    { amount: 1000, hidden: false, taken_at: day(1) },
    { amount: -777, hidden: true, taken_at: day(10) },
    { amount: -20, hidden: false, taken_at: day(11) },
  ];
});

describe('resolveCheckpointVisibility', () => {
  const shownDays = (
    checkpoints: number[],
    hidden: number[],
    isComplete = true
  ) =>
    resolveCheckpointVisibility({
      checkpoints: checkpoints.map((n) => ({
        checked_at: day(n),
        id: String(n),
      })),
      hiddenAmountTimes: hidden.map(day),
      isComplete,
    })
      .filter(({ isShown }) => isShown)
      .map(({ id }) => Number(id));

  it('leaves out a checkpoint one hidden amount before the current balance', () => {
    expect(shownDays([5, 15], [10])).toEqual([15]);
    expect(shownDays([5, 15], [8, 10])).toEqual([15, 5]);
  });

  it('counts an amount at the time of the checkpoint as before it', () => {
    expect(shownDays([10], [10])).toEqual([10]);
  });

  it('tells times within a millisecond apart', () => {
    const [checkpoint] = resolveCheckpointVisibility({
      checkpoints: [
        { checked_at: '2026-12-10T00:00:00.123455+00:00', id: 'a' },
      ],
      hiddenAmountTimes: ['2026-12-10T00:00:00.123456+00:00'],
      isComplete: true,
    });
    expect(checkpoint?.isShown).toBe(false);
  });

  it('never leaves two shown balances one hidden amount apart', () => {
    const days = [2, 4, 6, 8, 10];
    for (let mask = 0; mask < 3 ** 5; mask += 1) {
      // Zero, one or two hidden amounts before each checkpoint.
      const hidden = days.flatMap((n, index) =>
        Array<number>(Math.floor(mask / 3 ** index) % 3).fill(n + 1)
      );
      const after = (n: number) => hidden.filter((time) => time > n).length;
      const counts = [0, ...shownDays(days, hidden).map(after)];

      for (const a of counts) {
        for (const b of counts) expect(Math.abs(a - b)).not.toBe(1);
      }
    }
  });

  it('leaves out checkpoints older than the hidden amounts it could read', () => {
    expect(shownDays([1, 5, 9, 15], [12, 11, 7], false)).toEqual([15, 9]);
  });
});

describe('checkpoint balances around one hidden amount', () => {
  it('leaves the checkpoint out of every response', async () => {
    addCheckpoint(5);

    const everything = await readEverything();

    expect(everything.wallet).toEqual({
      data: [],
      intervals: [],
      latest: null,
    });
    expect(everything.summary).toMatchObject({
      latest_checkpoints: [],
      totals_by_currency: [],
    });
    expect(everything.history).toMatchObject({
      audit_statuses: [
        {
          audited_balance: 203,
          latest_checkpoint_id: null,
          post_checkpoint_delta: 0,
          status: 'no_checkpoint',
        },
      ],
      checkpoints: [],
      intervals: [],
      totals_by_currency: [],
    });
    for (const wallet of [everything.list[0], everything.detail]) {
      expect(wallet).toMatchObject({
        audit_balance: 203,
        audit_checkpoint_id: null,
        audit_post_checkpoint_delta: 0,
        audit_status: 'no_checkpoint',
      });
    }
    // 1000 is the balance before the hidden amount, -797 the change since.
    expect(JSON.stringify(everything)).not.toMatch(/\b(1000|797|777)\b/u);
  });

  it('leaves out the interval that spans it', async () => {
    addCheckpoint(5);
    addCheckpoint(15);

    const { history, wallet } = await readEverything();

    expect(wallet.data).toMatchObject([{ id: checkpointId(15) }]);
    expect(wallet.latest).toMatchObject({ id: checkpointId(15) });
    expect(wallet.intervals).toEqual([]);
    expect(history.intervals).toEqual([]);
  });

  it('keeps every checkpoint for a member who may see hidden amounts', async () => {
    state.granted.push('view_confidential_amount');
    addCheckpoint(5);
    addCheckpoint(15);

    const { detail, wallet } = await readEverything();

    expect(wallet.data).toHaveLength(2);
    expect(wallet.intervals).toMatchObject([{ ledger_delta: -797 }]);
    expect(detail).toMatchObject({ audit_checkpoint_id: checkpointId(15) });
  });

  it('keeps the checkpoint when two hidden amounts follow it', async () => {
    state.transactions.push({ amount: -5, hidden: true, taken_at: day(12) });
    addCheckpoint(5);

    const { summary, wallet } = await readEverything();

    expect(wallet.data).toMatchObject([{ id: checkpointId(5) }]);
    expect(summary.totals_by_currency).toMatchObject([{ checkpoint_count: 1 }]);
  });

  it('does not show the balance stored before a hidden amount was added', async () => {
    addCheckpoint(15, 980);

    const { history, list, wallet } = await readEverything();

    expect(wallet.data).toMatchObject([
      { ledger_balance: 203, original_variance: 0 },
    ]);
    expect(history.audit_statuses).toMatchObject([
      { checkpoint_ledger_balance: 203 },
    ]);
    expect(JSON.stringify({ history, list, wallet })).not.toContain('980');
  });
});

describe('checkpoint writes around a hidden amount', () => {
  const past = { actual_balance: 1, checked_at: day(5) };
  const refused = {
    message: 'checked_at is before a transaction with a hidden amount',
  };

  it('refuses to save a checkpoint from before it', async () => {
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
      expect(await response.json()).toEqual(refused);
    }
    expect(state.checkpoints).toEqual([]);
  });

  it('saves a checkpoint from after it', async () => {
    const { POST } = await import('../walletId/checkpoints/route.js');
    const response = await POST(
      send('POST', { actual_balance: 203, checked_at: day(15) }),
      params()
    );

    expect(response.status).toBe(201);
    expect(await response.json()).toMatchObject({ ledger_balance: 203 });
  });

  it('does not move a checkpoint to before it', async () => {
    addCheckpoint(15);
    const { PATCH } = await import(
      '../walletId/checkpoints/checkpointId/route.js'
    );

    const moved = await PATCH(
      send('PATCH', { checked_at: day(5) }),
      params(15)
    );
    expect(moved.status).toBe(403);
    expect(await moved.json()).toEqual(refused);

    const edited = await PATCH(send('PATCH', { note: 'ok' }), params(15));
    expect(edited.status).toBe(200);
  });

  it('treats a hidden checkpoint as missing', async () => {
    addCheckpoint(5);
    addCheckpoint(15);
    const [{ DELETE, PATCH }, { POST }] = await Promise.all([
      import('../walletId/checkpoints/checkpointId/route.js'),
      import('../walletId/checkpoints/checkpointId/reconcile/route.js'),
    ]);

    const remove = (n: number) =>
      DELETE(new Request(url, { method: 'DELETE' }), params(n));
    const hidden = await remove(5);
    const missing = await remove(6);

    expect([hidden.status, missing.status]).toEqual([404, 404]);
    expect(await hidden.text()).toBe(await missing.text());
    expect(state.checkpoints).toHaveLength(2);

    const edit = await PATCH(send('PATCH', { note: 'x' }), params(5));
    const reconcile = await POST(send('POST', {}), params(5));
    const interval = await POST(
      send('POST', { basis: 'interval' }),
      params(15)
    );
    const shown = await POST(send('POST', {}), params(15));

    expect([edit.status, reconcile.status, interval.status]).toEqual([
      404, 404, 404,
    ]);
    expect(shown.status).toBe(200);

    expect((await remove(15)).status).toBe(200);
    expect(state.checkpoints).toMatchObject([{ id: checkpointId(5) }]);
  });

  it('hides amounts when the permissions are not known', async () => {
    addCheckpoint(5);
    const context = { permissions: undefined, sbAdmin: client };

    const visibility = await listCheckpointVisibility(context, [WALLET]);

    expect(isCheckpointShown(visibility, WALLET, checkpointId(5))).toBe(false);
    expect(await isBeforeHiddenAmount(context, WALLET, day(5))).toBe(true);
  });
});
