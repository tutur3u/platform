import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  getFinanceRouteContext: vi.fn(),
  read: vi.fn(),
  rpc: vi.fn(),
}));

vi.mock('../request-access', () => ({
  getFinanceRouteContext: mocks.getFinanceRouteContext,
  hasAnyFinancePermission: () => true,
  missingFinancePermissionResponse: () => new Response(null, { status: 403 }),
}));

const id = (n: number) =>
  `16810000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const WS_ID = id(10);
const PRODUCT = id(100);
const WALLET = id(101);
const LOT = id(300);
const COUPON = id(400);

interface Query {
  eq: (column: string, value: string) => Query;
  maybeSingle: () => unknown;
  select: (column: string) => Query;
}

/** Passes the table, the column and the filters of a read to `mocks.read`. */
function table(name: string): Query {
  const filters: Record<string, string> = {};
  let selected = '';
  const query: Query = {
    eq: (column, value) => {
      filters[column] = value;
      return query;
    },
    maybeSingle: () => mocks.read(name, selected, filters),
    select: (column) => {
      selected = column;
      return query;
    },
  };
  return query;
}

type Handler = (
  req: Request,
  ctx: { params: Promise<{ lotId: string; wsId: string }> }
) => Promise<Response>;

/** One coupon on one lot of one product, which is kept in this currency. */
function certificatesIn(currency: string) {
  const rows: Record<string, Record<string, string>> = {
    finance_instrument_coupons: { id: COUPON, lot_id: LOT },
    finance_instrument_lots: { id: LOT, product_id: PRODUCT },
    finance_instrument_products: { currency, id: PRODUCT },
    workspace_configs: { id: 'DEFAULT_CURRENCY', value: currency },
  };
  mocks.read.mockImplementation(
    async (name: string, _column: string, filters: Record<string, string>) => {
      const row = rows[name];
      const found = row?.id === filters.id && filters.ws_id === WS_ID;
      return { data: found ? row : null, error: null };
    }
  );
}

const products = () => import('./products/route.js');
const lots = () => import('./lots/route.js');
const dispose = () => import('./lots/[lotId]/dispose/route.js');
const coupons = () => import('./lots/[lotId]/coupons/route.js');

interface Entry {
  body: Record<string, unknown>;
  load: () => Promise<unknown>;
  method: 'PATCH' | 'POST';
  rpc: string;
}
const ENTRIES: Record<string, Entry> = {
  'a new product': {
    body: {
      face_value: 1000,
      holding_wallet_id: WALLET,
      issuer_name: 'Synthetic Bank',
      product_name: 'Synthetic CD',
    },
    load: products,
    method: 'POST',
    rpc: 'create_finance_instrument_product',
  },
  'a new lot': {
    body: {
      id: LOT,
      product_id: PRODUCT,
      purchase_date: '2026-06-01',
      quantity: 3,
    },
    load: lots,
    method: 'POST',
    rpc: 'create_finance_instrument_lot',
  },
  'a sale': {
    body: {
      counterparty_name: 'Synthetic Buyer',
      disposal_date: '2026-12-01',
      id: id(500),
      quantity: 1,
      receiving_wallet_id: WALLET,
    },
    load: dispose,
    method: 'POST',
    rpc: 'dispose_finance_instrument_lot',
  },
  'a coupon': {
    body: {
      amount_per_certificate: 15,
      id: COUPON,
      pay_date: '2026-09-10',
    },
    load: coupons,
    method: 'POST',
    rpc: 'record_finance_instrument_coupon',
  },
  'a confirmed coupon': {
    body: { coupon_id: COUPON, decision: 'confirm_received' },
    load: coupons,
    method: 'PATCH',
    rpc: 'resolve_finance_instrument_coupon_review',
  },
};

async function send(entry: Entry, extra: object = {}, lotId = LOT) {
  const handlers = (await entry.load()) as Record<string, Handler>;
  return handlers[entry.method]!(
    new Request('http://test/instruments', {
      body: JSON.stringify({ ...entry.body, ...extra }),
      headers: { 'content-type': 'application/json' },
      method: entry.method,
    }),
    { params: Promise.resolve({ lotId, wsId: WS_ID }) }
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv('ENABLE_FINANCE_INSTRUMENTS', 'true');
  mocks.rpc.mockResolvedValue({ data: { id: LOT }, error: null });
  mocks.getFinanceRouteContext.mockResolvedValue({
    context: {
      normalizedWsId: WS_ID,
      permissions: { withoutPermission: () => false },
      sbAdmin: {
        from: table,
        schema: () => ({ from: table, rpc: mocks.rpc }),
      },
      user: { id: id(1) },
    },
  });
});
afterEach(() => vi.unstubAllEnvs());

describe.each(Object.entries(ENTRIES))('%s', (_name, entry) => {
  it.each(['USD', 'EUR', 'XYZ'])('is refused in %s', async (currency) => {
    certificatesIn(currency);
    const res = await send(entry, entry.load === products ? { currency } : {});
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body).toMatchObject({ code: 'currency_has_cents', currency });
    expect(body.message).toContain(`Certificates cannot use ${currency} yet`);
    expect(body.message).toContain('Nothing was saved');
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it.each(['VND', 'JPY'])('is saved in %s', async (currency) => {
    certificatesIn(currency);
    expect((await send(entry)).status).toBeLessThan(300);
    expect(mocks.rpc.mock.calls.map(([name]) => name)).toEqual([entry.rpc]);
  });

  it('is refused when the currency cannot be read', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
    mocks.read.mockResolvedValue({
      data: null,
      error: { code: '57014', message: 'internal detail' },
    });
    const res = await send(entry);
    expect(res.status).toBeGreaterThanOrEqual(500);
    expect(await res.text()).not.toContain('internal detail');
    expect(mocks.rpc).not.toHaveBeenCalled();
    logged.mockRestore();
  });
});

describe('the currency of a certificate', () => {
  it('is looked up in the workspace of the request only', async () => {
    certificatesIn('VND');
    for (const entry of Object.values(ENTRIES)) await send(entry);
    expect(mocks.read.mock.calls.length).toBeGreaterThan(5);
    for (const [name, , filters] of mocks.read.mock.calls) {
      expect(filters.ws_id, name).toBe(WS_ID);
    }
  });

  it('is needed: an unknown product, lot or coupon is not found', async () => {
    certificatesIn('VND');
    for (const [name, extra, lotId] of [
      ['a new lot', { product_id: id(999) }, LOT],
      ['a sale', {}, id(999)],
      ['a coupon', {}, id(999)],
      ['a confirmed coupon', { coupon_id: id(999) }, LOT],
    ] as const) {
      const res = await send(ENTRIES[name]!, extra, lotId);
      expect(res.status, name).toBe(404);
    }
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it('follows the coupon itself, not the lot in the address', async () => {
    certificatesIn('USD');
    const res = await send(ENTRIES['a confirmed coupon']!, {}, id(301));
    expect((await res.json()).code).toBe('currency_has_cents');
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it('does not stop a coupon from being dismissed', async () => {
    certificatesIn('USD');
    const res = await send(ENTRIES['a confirmed coupon']!, {
      decision: 'dismiss',
    });
    expect(res.status).toBe(200);
    expect(mocks.rpc).toHaveBeenCalledTimes(1);
  });

  it('is refused for a new product before the workspace is told to change', async () => {
    certificatesIn('VND');
    const res = await send(ENTRIES['a new product']!, { currency: 'USD' });
    expect((await res.json()).code).toBe('currency_has_cents');
    expect(mocks.rpc).not.toHaveBeenCalled();
  });
});
