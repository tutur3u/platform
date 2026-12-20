import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GET as list } from './route';
import { GET as upcoming } from './upcoming/route';

const access = vi.hoisted(() => vi.fn());
vi.mock('@tuturuuu/apis/finance/request-access', () => ({
  getFinanceRouteContext: access,
}));
vi.mock('@tuturuuu/finance-core/route-auth', () => ({
  resolveFinanceRouteAuthContext: vi.fn(),
}));

const schedule = {
  id: 'rent',
  ws_id: 'home',
  wallet_id: 'wallet',
  category_id: 'category',
  name: 'Rent',
  amount: -45,
  frequency: 'monthly',
  is_active: true,
  next_occurrence: '2027-01-01',
};
const tables: Record<string, Record<string, unknown>[]> = {};
let failedTable: string | undefined;

// Apply actual query filters to mixed-tenant data. A missing workspace
// predicate on any of the three tables changes the response.
function table(name: string) {
  let rows = tables[name] ?? [];
  const result = () =>
    name === 'denied' || failedTable === name
      ? { data: null, error: { message: 'private detail' } }
      : { data: rows, error: null };
  const query = {
    select: () => query,
    eq(key: string, value: unknown) {
      rows = rows.filter((row) => row[key] === value);
      return query;
    },
    lte(key: string, limit: string) {
      rows = rows.filter((row) => String(row[key]) <= limit);
      return query;
    },
    order(key: string, options: { ascending: boolean }) {
      expect(key).toBe('next_occurrence');
      expect(options.ascending).toBe(true);
      rows.sort((a, b) => String(a[key]).localeCompare(String(b[key])));
      return result();
    },
    in(key: string, values: string[]) {
      rows = rows.filter((row) => values.includes(String(row[key])));
      return result();
    },
  };
  return query;
}

const admin = {
  from: vi.fn(table),
  schema: vi.fn((schema: string) => ({
    from: (name: string) => table(schema + '.' + name),
  })),
};
const user = {
  from: vi.fn(() => table('denied')),
  rpc: vi.fn(() => ({
    data: null,
    error: { message: 'wallet access denied' },
  })),
};
const withoutPermission = vi.fn(
  (permission: string) => permission !== 'view_transactions'
);
const params = { params: Promise.resolve({ wsId: 'personal' }) };
const request = (query = '') => new Request('https://finance.test/api' + query);

beforeEach(() => {
  vi.clearAllMocks();
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-02T23:59:00Z'));
  failedTable = undefined;
  tables.recurring_transactions = [
    schedule,
    { ...schedule, id: 'other', ws_id: 'outside' },
    { ...schedule, id: 'invalid', wallet_id: 'foreign-wallet' },
    {
      ...schedule,
      id: 'early',
      category_id: 'foreign-category',
      next_occurrence: '2026-12-01',
    },
  ];
  tables['private.workspace_wallets'] = [
    { id: 'wallet', ws_id: 'home', name: 'Cash' },
    { id: 'foreign-wallet', ws_id: 'outside', name: 'Foreign wallet' },
  ];
  tables.transaction_categories = [
    { id: 'category', ws_id: 'home', name: 'Housing' },
    { id: 'foreign-category', ws_id: 'outside', name: 'Foreign category' },
  ];
  access.mockResolvedValue({
    context: {
      normalizedWsId: 'home',
      permissions: { withoutPermission },
      sbAdmin: admin,
      supabase: user,
    },
  });
});
afterEach(() => {
  vi.useRealTimers();
});

describe.each([
  ['list', list],
  ['upcoming', upcoming],
] as const)('%s reads', (_, get) => {
  it('stops before any read on rejected context or denied permission', async () => {
    access.mockResolvedValueOnce({
      response: new Response(null, { status: 401 }),
    });
    expect((await get(request(), params)).status).toBe(401);
    withoutPermission.mockReturnValueOnce(true);
    expect((await get(request(), params)).status).toBe(403);
    expect(withoutPermission).toHaveBeenCalledWith('view_transactions');
    expect(admin.from).not.toHaveBeenCalled();
    expect(admin.schema).not.toHaveBeenCalled();
    expect(user.from).not.toHaveBeenCalled();
    expect(user.rpc).not.toHaveBeenCalled();
  });

  it('reads empty schedules without a request client or reference lookup', async () => {
    tables.recurring_transactions = [];
    const response = await get(request(), params);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(
      get === list
        ? { recurringTransactions: [] }
        : { upcomingTransactions: [] }
    );
    expect(admin.from).toHaveBeenCalledExactlyOnceWith(
      'recurring_transactions'
    );
    expect(admin.schema).not.toHaveBeenCalled();
    expect(user.from).not.toHaveBeenCalled();
    expect(user.rpc).not.toHaveBeenCalled();
  });

  it.each([
    'recurring_transactions',
    'private.workspace_wallets',
    'transaction_categories',
  ])('fails closed on %s error', async (name) => {
    failedTable = name;
    const response = await get(request(), params);
    expect(response.status).toBe(500);
    expect(await response.text()).not.toContain('private detail');
  });
});

it('lists only local schedules and never exposes foreign reference IDs', async () => {
  const response = await list(request(), params);
  expect(await response.json()).toEqual({
    recurringTransactions: [
      {
        ...schedule,
        id: 'early',
        next_occurrence: '2026-12-01',
        category_id: null,
      },
      schedule,
    ],
  });
});

it('returns only scoped upcoming fields in order through the inclusive UTC cutoff', async () => {
  tables.recurring_transactions?.push(
    { ...schedule, id: 'inactive', is_active: false },
    { ...schedule, id: 'late', next_occurrence: '2027-01-02' }
  );
  const early = {
    id: 'early',
    name: 'Rent',
    amount: -45,
    frequency: 'monthly',
    next_occurrence: '2026-12-01',
    wallet_name: 'Cash',
    category_name: null,
  };
  for (const query of ['', '?daysAhead=invalid']) {
    const response = await upcoming(request(query), params);
    expect(await response.json()).toEqual({
      upcomingTransactions: [
        early,
        {
          ...early,
          id: 'rent',
          category_name: 'Housing',
          next_occurrence: '2027-01-01',
        },
      ],
    });
  }
  const response = await upcoming(request('?daysAhead=29'), params);
  expect(await response.json()).toEqual({ upcomingTransactions: [early] });
});
