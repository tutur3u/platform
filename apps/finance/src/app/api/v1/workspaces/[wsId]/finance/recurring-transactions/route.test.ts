import { beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({
  access: vi.fn(),
  denied: new Set<string>(),
  from: vi.fn(),
  calls: [] as string[],
  rows: [] as Record<string, unknown>[],
}));

vi.mock('@tuturuuu/apis/finance/request-access', () => ({
  getFinanceRouteContext: state.access,
}));
vi.mock('@tuturuuu/finance-core/route-auth', () => ({
  resolveFinanceRouteAuthContext: vi.fn(),
}));

const WS = '11111111-1111-4111-8111-111111111111';
const FOREIGN = '22222222-2222-4222-8222-222222222222';
const RECURRING = '33333333-3333-4333-8333-333333333333';
const WALLET = '44444444-4444-4444-8444-444444444444';

// Records every operation and applies `eq` filters, so a write whose filters
// exclude the stored row matches nothing, as it does in Postgres.
function table(name: string) {
  let rows = state.rows;
  const q = {
    select: vi.fn(() => q),
    insert: vi.fn(() => {
      state.calls.push(`insert:${name}`);
      return q;
    }),
    update: vi.fn(() => {
      state.calls.push(`update:${name}`);
      return q;
    }),
    delete: vi.fn(() => {
      state.calls.push(`delete:${name}`);
      return q;
    }),
    eq: vi.fn((key: string, value: unknown) => {
      rows = rows.filter((row) => row[key] === value);
      return q;
    }),
    order: vi.fn(async () => ({ data: rows, error: null })),
    maybeSingle: vi.fn(async () => ({ data: rows[0] ?? null, error: null })),
    single: vi.fn(async () => ({ data: rows[0] ?? null, error: null })),
  };
  return q;
}

const client = {
  from: (name: string) => {
    state.from(name);
    return table(name);
  },
  schema: () => client,
};

// A phone's bearer token runs as `authenticated`, which holds no grant on
// `recurring_transactions`.
const requestClient = {
  from: () => {
    const denied = {
      data: null,
      error: { code: '42501', message: 'permission denied' },
    };
    const q = {
      delete: () => q,
      eq: () => q,
      insert: () => q,
      maybeSingle: async () => denied,
      select: () => q,
      single: async () => denied,
      update: () => q,
    };
    return q;
  },
};

const body = {
  name: 'Rent',
  amount: -8_000_000,
  wallet_id: WALLET,
  frequency: 'monthly',
  start_date: '2026-12-01',
};
const request = (method: string, payload?: unknown) =>
  new Request('https://finance.test/api', {
    method,
    ...(payload === undefined
      ? {}
      : {
          body: JSON.stringify(payload),
          headers: { 'Content-Type': 'application/json' },
        }),
  });
const listParams = { params: Promise.resolve({ wsId: 'personal' }) };
const itemParams = {
  params: Promise.resolve({
    wsId: 'personal',
    recurringTransactionId: RECURRING,
  }),
};

beforeEach(() => {
  vi.clearAllMocks();
  state.denied.clear();
  state.calls.length = 0;
  state.rows = [{ id: RECURRING, ws_id: FOREIGN, name: 'Foreign rent' }];
  const permissions = {
    withoutPermission: (permission: string) => state.denied.has(permission),
  };
  state.access.mockResolvedValue({
    context: {
      normalizedWsId: WS,
      permissions,
      sbAdmin: client,
      supabase: requestClient,
      user: { id: 'user-1' },
    },
  });
});

describe('recurring transaction routes', () => {
  it('denies every write to a member without finance management before touching data', async () => {
    state.denied.add('manage_finance');
    const { POST } = await import('./route');
    const { PUT, DELETE } = await import('./[recurringTransactionId]/route');

    const responses = [
      await POST(request('POST', body), listParams),
      await PUT(request('PUT', body), itemParams),
      await DELETE(request('DELETE'), itemParams),
    ];

    expect(responses.map((response) => response.status)).toEqual([
      403, 403, 403,
    ]);
    expect(state.from).not.toHaveBeenCalled();
  });

  it('hides the schedule list from a member without transaction access', async () => {
    state.denied.add('view_transactions');
    const { GET } = await import('./route');

    const response = await GET(request('GET'), listParams);

    expect(response.status).toBe(403);
    expect(state.from).not.toHaveBeenCalled();
  });

  it('cannot update or delete a schedule that belongs to another workspace', async () => {
    state.rows.push({ id: WALLET, ws_id: WS });
    const { PUT, DELETE } = await import('./[recurringTransactionId]/route');

    const updated = await PUT(request('PUT', body), itemParams);
    const deleted = await DELETE(request('DELETE'), itemParams);

    expect(updated.status).toBe(404);
    expect(deleted.status).toBe(404);
    expect(state.calls).toEqual([
      'update:recurring_transactions',
      'delete:recurring_transactions',
    ]);
  });

  it('creates, edits and deletes a schedule for a phone session', async () => {
    state.rows = [
      { id: WALLET, ws_id: WS },
      { id: RECURRING, ws_id: WS },
    ];
    const { POST } = await import('./route');
    const { PUT, DELETE } = await import('./[recurringTransactionId]/route');

    const responses = [
      await POST(request('POST', body), listParams),
      await PUT(request('PUT', body), itemParams),
      await DELETE(request('DELETE'), itemParams),
    ];

    expect(responses.map((response) => response.status)).toEqual([
      200, 200, 200,
    ]);
    expect(state.calls).toEqual([
      'insert:recurring_transactions',
      'update:recurring_transactions',
      'delete:recurring_transactions',
    ]);
  });

  it.each([
    ['a string amount', { ...body, amount: '-8000000' }],
    ['an unknown frequency', { ...body, frequency: 'hourly' }],
    ['a missing start date', { ...body, start_date: '' }],
  ])('rejects %s before validating references', async (_label, payload) => {
    const { POST } = await import('./route');

    const response = await POST(request('POST', payload), listParams);

    expect(response.status).toBe(400);
    expect(state.from).not.toHaveBeenCalled();
  });
});
