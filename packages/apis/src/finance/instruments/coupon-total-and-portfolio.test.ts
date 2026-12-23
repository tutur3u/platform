import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ rpc: vi.fn() }));
const id = (n: number) =>
  `16810000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const [WS_ID, USER, PRODUCT, LOT, WALLET, TX] = [
  id(10),
  id(1),
  id(100),
  id(301),
  id(601),
  id(901),
];

vi.mock('../request-access', () => {
  // Every certificate in these tests is in dong.
  const inDong = {
    eq: () => inDong,
    maybeSingle: async () => ({
      data: { currency: 'VND', product_id: 'product' },
      error: null,
    }),
    select: () => inDong,
  };
  return {
    getFinanceRouteContext: async () => ({
      context: {
        normalizedWsId: WS_ID,
        permissions: { withoutPermission: () => false },
        sbAdmin: {
          schema: () => ({ from: () => inDong, rpc: mocks.rpc }),
        },
        user: { id: USER },
      },
    }),
    hasAnyFinancePermission: () => true,
    missingFinancePermissionResponse: () => new Response(null, { status: 403 }),
  };
});

const sent = () => mocks.rpc.mock.calls[0]?.[1] as Record<string, unknown>;
const answers = (data: unknown) =>
  mocks.rpc.mockResolvedValue({ data, error: null });
const fails = (code: string, message: string) =>
  mocks.rpc.mockResolvedValue({ data: null, error: { code, message } });

beforeEach(() => {
  mocks.rpc.mockReset();
  vi.stubEnv('ENABLE_FINANCE_INSTRUMENTS', 'true');
  answers({});
});
afterEach(() => vi.unstubAllEnvs());

describe('a single coupon', () => {
  async function coupon(extra: object) {
    const { POST } = await import('./lots/[lotId]/coupons/route.js');
    return POST(
      new Request('http://test/coupons', {
        body: JSON.stringify({ id: id(501), pay_date: '2026-09-01', ...extra }),
        method: 'POST',
      }),
      { params: Promise.resolve({ lotId: LOT, wsId: WS_ID }) }
    );
  }

  it('can be the total for the lot', async () => {
    expect((await coupon({ amount_total: 10 })).status).toBe(201);
    expect(sent()).toMatchObject({
      p_amount_per_certificate: null,
      p_amount_total: 10,
    });
  });

  it('per certificate does not name what an older database lacks', async () => {
    await coupon({ amount_per_certificate: 3 });
    expect(sent()).toMatchObject({ p_amount_per_certificate: 3 });
    expect(sent()).not.toHaveProperty('p_amount_total');
    expect(sent()).not.toHaveProperty('p_confirmed_rest');
  });

  it.each([{}, { amount_per_certificate: 3, amount_total: 9 }])(
    'has one amount, not %j',
    async (amounts) => {
      const res = await coupon(amounts);
      expect(res.status).toBe(400);
      expect((await res.json()).code).toBe('coupon_amount');
      expect(mocks.rpc).not.toHaveBeenCalled();
    }
  );
});

describe('a single lot', () => {
  it('is not paid by a wallet and a transaction', async () => {
    const { POST } = await import('./lots/route.js');
    const res = await POST(
      new Request('http://test/lots', {
        body: JSON.stringify({
          funding_wallet_id: WALLET,
          id: LOT,
          link_from_transaction_id: TX,
          product_id: PRODUCT,
          purchase_date: '2026-06-01',
          quantity: 3,
          tier_index: 0,
        }),
        method: 'POST',
      }),
      { params: Promise.resolve({ wsId: WS_ID }) }
    );
    expect(res.status).toBe(400);
    expect((await res.json()).code).toBe('linked_and_wallet');
    expect(mocks.rpc).not.toHaveBeenCalled();
  });
});

describe('the portfolio', () => {
  async function portfolio() {
    const { GET } = await import('./portfolio/route.js');
    return GET(new Request('http://test/portfolio?status=holding'), {
      params: Promise.resolve({ wsId: WS_ID }),
    });
  }
  const asked = () => mocks.rpc.mock.calls.map(([name]) => name);

  it('comes with purchases and links', async () => {
    answers({ lots: [{ purchase_id: id(400) }] });
    expect((await (await portfolio()).json()).lots).toHaveLength(1);
    expect(asked()).toEqual(['read_finance_instruments_overview']);
  });

  it('falls back while the database does not know them', async () => {
    mocks.rpc.mockResolvedValueOnce({
      data: null,
      error: { code: 'PGRST202', message: 'Could not find the function' },
    });
    mocks.rpc.mockResolvedValueOnce({ data: { lots: [] }, error: null });
    expect((await portfolio()).status).toBe(200);
    expect(asked()).toEqual([
      'read_finance_instruments_overview',
      'read_finance_instruments_portfolio',
    ]);
    expect(mocks.rpc.mock.calls[1]?.[1]).toEqual({
      p_actor_id: USER,
      p_status: 'holding',
      p_ws_id: WS_ID,
    });
  });

  it('does not fall back for another failure', async () => {
    fails('42501', 'Insufficient permissions');
    expect((await portfolio()).status).toBe(403);
    expect(asked()).toHaveLength(1);
  });
});
