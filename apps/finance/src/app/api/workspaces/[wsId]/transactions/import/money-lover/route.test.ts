import { beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({
  actor: vi.fn(),
  permissions: vi.fn(),
  inserted: [] as Record<string, unknown>[][],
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

function chain(result: unknown) {
  const q: Record<string, unknown> = {};
  for (const method of ['select', 'eq']) q[method] = vi.fn(() => q);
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
      return chain({
        data: [{ id: CATEGORY, name: 'Food', is_expense: true }],
        error: null,
      });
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
    from: () => chain({ data: [{ id: WALLET, name: 'Cash' }], error: null }),
  }),
};

function row(amount: string, date = '30/11/2026') {
  return {
    id: crypto.randomUUID(),
    date,
    category: 'Food',
    amount,
    currency: 'VND',
    note: 'Lunch',
    wallet: 'Cash',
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
});
