import { beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({
  actor: vi.fn(),
  permissions: vi.fn(),
  inserted: [] as Record<string, unknown>[][],
  createdWallets: [] as Record<string, unknown>[][],
  createdCategories: [] as Record<string, unknown>[][],
}));

vi.mock('@tuturuuu/satellite/workspace-access', () => ({
  resolveSatelliteRequestActor: state.actor,
}));
vi.mock('@tuturuuu/utils/workspace-helper', () => ({
  getPermissions: state.permissions,
}));

const WS = '11111111-1111-4111-8111-111111111111';
const WALLET = '22222222-2222-4222-8222-222222222222';
const CATEGORY = '33333333-3333-4333-8333-333333333333';

// Postgres rejects the whole multi-row insert when one `taken_at` is not a
// real calendar date.
function isCalendarDate(value: unknown) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return false;
  }
  return new Date(`${value}T00:00:00Z`).toISOString().startsWith(value);
}

function chain(result: unknown, created?: Record<string, unknown>[][]) {
  const q: Record<string, unknown> = {};
  for (const method of ['select', 'eq']) q[method] = vi.fn(() => q);
  q.insert = vi.fn((rows: Record<string, unknown>[]) => {
    created?.push(rows);
    return chain({
      data: rows.map((entry) => ({ ...entry, id: crypto.randomUUID() })),
      error: null,
    });
  });
  q.single = vi.fn(async () => result);
  q.then = (resolve: (value: unknown) => unknown) =>
    Promise.resolve(result).then(resolve);
  return q;
}

const admin = {
  from: (table: string) => {
    if (table === 'workspace_user_linked_users') {
      return chain({ data: { virtual_user_id: 'virtual-1' }, error: null });
    }
    if (table === 'transaction_categories') {
      return chain(
        {
          data: [{ id: CATEGORY, name: 'Food', is_expense: true }],
          error: null,
        },
        state.createdCategories
      );
    }
    if (table === 'wallet_transactions') {
      return {
        insert: vi.fn(async (rows: Record<string, unknown>[]) => {
          state.inserted.push(rows);
          return rows.every((row) => isCalendarDate(row.taken_at))
            ? { error: null }
            : { error: { message: 'date/time field value out of range' } };
        }),
      };
    }
    throw new Error(`Unexpected table ${table}`);
  },
  schema: () => ({
    from: () =>
      chain(
        { data: [{ id: WALLET, name: 'Cash', currency: 'VND' }], error: null },
        state.createdWallets
      ),
  }),
};

function row(
  amount: string,
  date = '30/11/2026',
  { category = 'Food', currency = 'VND', wallet = 'Cash' } = {}
) {
  return {
    id: crypto.randomUUID(),
    date,
    category,
    amount,
    currency,
    note: 'Lunch',
    wallet,
  };
}

async function importRows(rows: ReturnType<typeof row>[]) {
  const { POST } = await import('./route');
  const body = new FormData();
  body.set('transactions', JSON.stringify(rows));
  const response = await POST(
    new Request('https://finance.test/import', { method: 'POST', body }),
    { params: Promise.resolve({ wsId: 'personal' }) }
  );
  const events = (await response.text())
    .split('\n\n')
    .filter(Boolean)
    .map((event) => JSON.parse(event.replace(/^data: /, '')));
  return events.at(-1) as {
    type: string;
    imported: number;
    errors?: string[];
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  state.inserted.length = 0;
  state.createdWallets.length = 0;
  state.createdCategories.length = 0;
  state.actor.mockResolvedValue({ admin, user: { id: 'user-1' } });
  state.permissions.mockResolvedValue({
    wsId: WS,
    withoutPermission: () => false,
  });
});

describe('Money Lover import', () => {
  it('imports exact amounts and reports grouped amounts instead of truncating them', async () => {
    const result = await importRows([
      row('-50000'),
      row('-50,000'),
      row('1.234.567'),
    ]);

    expect(state.inserted.flat().map((entry) => entry.amount)).toEqual([
      -50_000,
    ]);
    expect(result).toMatchObject({ type: 'complete', imported: 1 });
    expect(result.errors).toEqual([
      'Invalid amount "-50,000" for transaction on 30/11/2026',
      'Invalid amount "1.234.567" for transaction on 30/11/2026',
    ]);
  });

  it('skips an impossible date so the rest of the batch still imports', async () => {
    const result = await importRows([
      row('-120000', '31/02/2026'),
      row('-80000', '1/3/2026'),
    ]);

    expect(state.inserted).toHaveLength(1);
    expect(state.inserted[0]).toEqual([
      expect.objectContaining({
        amount: -80_000,
        taken_at: '2026-03-01',
        wallet_id: WALLET,
        category_id: CATEGORY,
      }),
    ]);
    expect(result).toMatchObject({ type: 'complete', imported: 1 });
    expect(result.errors).toEqual([
      'Invalid date "31/02/2026" for transaction with amount -120000',
    ]);
  });

  it('creates no wallet or category when every row is rejected', async () => {
    const result = await importRows([
      row('-50,000', '30/11/2026', { category: 'Travel', wallet: 'Bank' }),
      row('-80000', '31/02/2026', { category: 'Gifts', wallet: 'Savings' }),
      row('-90000', '30/11/2026', { category: 'Fees', wallet: '' }),
    ]);

    expect(state.createdWallets).toEqual([]);
    expect(state.createdCategories).toEqual([]);
    expect(state.inserted).toEqual([]);
    expect(result).toMatchObject({ type: 'complete', imported: 0 });
    expect(result.errors).toHaveLength(3);
  });

  it('creates only the wallets and categories that accepted rows use', async () => {
    const result = await importRows([
      row('-50000', '30/11/2026', { category: 'Travel', wallet: 'Bank' }),
      row('-50,000', '30/11/2026', { category: 'Gifts', wallet: 'Savings' }),
      row('-80000', '31/02/2026', { category: 'Fees', wallet: 'Card' }),
    ]);

    expect(state.createdWallets).toEqual([
      [{ ws_id: WS, name: 'Bank', balance: 0, currency: 'VND' }],
    ]);
    expect(state.createdCategories).toEqual([
      [{ ws_id: WS, name: 'travel', is_expense: true }],
    ]);
    expect(result).toMatchObject({ type: 'complete', imported: 1 });
  });

  it('creates a wallet in the currency of its rows', async () => {
    const result = await importRows([
      row('-50', '30/11/2026', { currency: 'usd', wallet: 'Travel card' }),
      row('-20', '30/11/2026', { currency: '', wallet: 'Travel card' }),
      row('-90', '30/11/2026', { currency: 'EUR', wallet: 'Travel card' }),
    ]);

    expect(state.createdWallets).toEqual([
      [{ ws_id: WS, name: 'Travel card', balance: 0, currency: 'USD' }],
    ]);
    expect(state.inserted.flat().map((entry) => entry.amount)).toEqual([
      -50, -20,
    ]);
    expect(result.errors).toEqual([
      'Wallet "Travel card" uses USD, so the EUR transaction on 30/11/2026 was not imported',
    ]);
  });

  it('never records a foreign amount in an existing wallet', async () => {
    const result = await importRows([
      row('-50', '30/11/2026', { category: 'Travel', currency: 'USD' }),
      row('-70', '30/11/2026', { currency: 'XXX' }),
    ]);

    expect(state.inserted).toEqual([]);
    expect(state.createdCategories).toEqual([]);
    expect(result.errors).toEqual([
      'Wallet "Cash" uses VND, so the USD transaction on 30/11/2026 was not imported',
      'Unknown currency "XXX" for transaction on 30/11/2026',
    ]);
  });
});
