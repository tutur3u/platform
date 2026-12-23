import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

interface CurrencyQuery {
  eq: () => CurrencyQuery;
  maybeSingle: () => Promise<unknown>;
  select: () => CurrencyQuery;
}

const mocks = vi.hoisted(() => {
  const privateRpc = vi.fn();
  const getFinanceRouteContext = vi.fn();
  const withoutPermission = vi.fn();

  // Every certificate in these tests is in dong.
  const inDong: CurrencyQuery = {
    eq: () => inDong,
    maybeSingle: async () => ({
      data: { currency: 'VND', lot_id: 'lot', product_id: 'product' },
      error: null,
    }),
    select: () => inDong,
  };
  const sbAdmin = {
    schema: vi.fn(() => ({
      from: () => inDong,
      rpc: privateRpc,
    })),
  };

  return {
    getFinanceRouteContext,
    privateRpc,
    sbAdmin,
    withoutPermission,
  };
});

vi.mock('../request-access', () => ({
  getFinanceRouteContext: (
    ...args: Parameters<typeof mocks.getFinanceRouteContext>
  ) => mocks.getFinanceRouteContext(...args),
  hasAnyFinancePermission: (
    perms: { withoutPermission: (p: string) => boolean },
    ids: string[]
  ) => ids.some((id) => !perms.withoutPermission(id)),
  missingFinancePermissionResponse: () =>
    new Response(JSON.stringify({ message: 'Insufficient permissions' }), {
      status: 403,
      headers: { 'content-type': 'application/json' },
    }),
}));

const WS_ID = '16810000-0000-4000-8000-000000000010';
const WALLET_ID = '16810000-0000-4000-8000-000000000101';
const LOT_ID = '16810000-0000-4000-8000-000000000300';
const DISP_ID = '16810000-0000-4000-8000-000000000500';
const SESSION_USER = '16810000-0000-4000-8000-000000000001';

function jsonReq(url: string, method: string, body: unknown) {
  return new Request(url, {
    method,
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
}

describe('finance instruments RPC error mapping (L3, L-C1, L-C2, N3)', () => {
  const prevFlag = process.env.ENABLE_FINANCE_INSTRUMENTS;

  beforeEach(() => {
    vi.clearAllMocks();
    process.env.ENABLE_FINANCE_INSTRUMENTS = 'true';
    mocks.withoutPermission.mockReturnValue(false);
    mocks.getFinanceRouteContext.mockResolvedValue({
      context: {
        normalizedWsId: WS_ID,
        permissions: { withoutPermission: mocks.withoutPermission },
        sbAdmin: mocks.sbAdmin,
        user: { id: SESSION_USER },
      },
      response: null,
    });
  });

  afterEach(() => {
    if (prevFlag === undefined) {
      delete process.env.ENABLE_FINANCE_INSTRUMENTS;
    } else {
      process.env.ENABLE_FINANCE_INSTRUMENTS = prevFlag;
    }
  });

  it('L3-child-refusal: maps 55000 Clear the confidential parent lot first on PATCH /lots/[lotId] to 409', async () => {
    const lotById = await import('./lots/[lotId]/route.js');
    mocks.privateRpc.mockResolvedValueOnce({
      data: null,
      error: {
        code: '55000',
        message: 'Clear the confidential parent lot first',
      },
    });
    const res = await lotById.PATCH(
      jsonReq('http://test/lots/id', 'PATCH', { is_confidential: false }),
      { params: Promise.resolve({ wsId: WS_ID, lotId: LOT_ID }) }
    );
    expect(res.status).toBe(409);
    const body = await res.json();
    expect(body.message).toBe('Clear the confidential parent lot first');
  });

  it('L-C2: masks proceeds digits on 22000 Received amount mismatch when caller lacks view_confidential_amount', async () => {
    const dispose = await import('./lots/[lotId]/dispose/route.js');
    mocks.withoutPermission.mockImplementation(
      (perm: string) => perm === 'view_confidential_amount'
    );
    mocks.privateRpc.mockResolvedValueOnce({
      data: null,
      error: {
        code: '22000',
        message:
          'Received amount 100000000 does not match computed proceeds 105432100',
      },
    });
    const res = await dispose.POST(
      jsonReq('http://test/dispose', 'POST', {
        id: DISP_ID,
        disposal_date: '2026-08-01',
        quantity: 1,
        counterparty_name: 'Buyer',
        receiving_wallet_id: WALLET_ID,
        received_amount: 100_000_000,
      }),
      { params: Promise.resolve({ wsId: WS_ID, lotId: LOT_ID }) }
    );
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.message).toBe(
      'Received amount does not match computed proceeds'
    );
    expect(body.message).not.toMatch(/105432100|100000000/);
  });

  it('L-C1 & N3: maps P0500 to generic 500 and non-allowlisted 55000 to generic 409 Resource conflict', async () => {
    const lotById = await import('./lots/[lotId]/route.js');

    mocks.privateRpc.mockResolvedValueOnce({
      data: null,
      error: {
        code: 'P0500',
        message:
          'Failed to lock all linked postings for confidentiality update',
      },
    });
    const res500 = await lotById.PATCH(
      jsonReq('http://test/lots/id', 'PATCH', { is_confidential: true }),
      { params: Promise.resolve({ wsId: WS_ID, lotId: LOT_ID }) }
    );
    expect(res500.status).toBe(500);
    const body500 = await res500.json();
    expect(body500.message).toBe('Unable to complete instrument operation');
    expect(body500.message).not.toContain('Failed to lock');

    mocks.privateRpc.mockResolvedValueOnce({
      data: null,
      error: {
        code: '55000',
        message: 'Internal unallowlisted state detail 998877',
      },
    });
    const res409 = await lotById.PATCH(
      jsonReq('http://test/lots/id', 'PATCH', { is_confidential: true }),
      { params: Promise.resolve({ wsId: WS_ID, lotId: LOT_ID }) }
    );
    expect(res409.status).toBe(409);
    const body409 = await res409.json();
    expect(body409.message).toBe('Resource conflict');
    expect(body409.message).not.toContain('998877');
  });

  it('L-C2 permitted actor: passes through amount-bearing 22000 mismatch when caller has view_confidential_amount', async () => {
    const dispose = await import('./lots/[lotId]/dispose/route.js');
    mocks.withoutPermission.mockReturnValue(false);
    mocks.privateRpc.mockResolvedValueOnce({
      data: null,
      error: {
        code: '22000',
        message:
          'Received amount 100000000 does not match computed proceeds 105432100',
      },
    });
    const res = await dispose.POST(
      jsonReq('http://test/dispose', 'POST', {
        id: DISP_ID,
        disposal_date: '2026-08-01',
        quantity: 1,
        counterparty_name: 'Buyer',
        receiving_wallet_id: WALLET_ID,
        received_amount: 100_000_000,
      }),
      { params: Promise.resolve({ wsId: WS_ID, lotId: LOT_ID }) }
    );
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.message).toBe(
      'Received amount 100000000 does not match computed proceeds 105432100'
    );
  });
});
