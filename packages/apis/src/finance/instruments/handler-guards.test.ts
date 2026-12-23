import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  getFinanceRouteContext: vi.fn(),
  readConfig: vi.fn(),
  rename: vi.fn(),
  rpc: vi.fn(),
}));

vi.mock('../request-access', () => ({
  getFinanceRouteContext: mocks.getFinanceRouteContext,
  hasAnyFinancePermission: (
    perms: { withoutPermission: (p: string) => boolean },
    ids: string[]
  ) => ids.some((id) => !perms.withoutPermission(id)),
  missingFinancePermissionResponse: () => new Response(null, { status: 403 }),
}));

const id = (n: number) =>
  `16810000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const WS_ID = id(10);
const PRODUCT = id(100);
const WALLET = id(101);
const TABLE = id(200);
const LOT = id(300);

type Handler = (
  req: Request,
  ctx: { params: Promise<{ lotId: string; tableId: string; wsId: string }> }
) => Promise<Response>;

const MODULES = {
  coupons: () => import('./lots/[lotId]/coupons/route.js'),
  dispose: () => import('./lots/[lotId]/dispose/route.js'),
  lot: () => import('./lots/[lotId]/route.js'),
  lots: () => import('./lots/route.js'),
  portfolio: () => import('./portfolio/route.js'),
  products: () => import('./products/route.js'),
  series: () => import('./series/route.js'),
  table: () => import('./rate-tables/[tableId]/route.js'),
  tables: () => import('./rate-tables/route.js'),
};

const TABLE_BODY = {
  bands: [{ max_days: 1830, min_days: 1 }],
  cells: [{ annual_rate: 8.25, band_index: 0, tier_index: 0 }],
  effective_from: '2026-01-01',
  product_id: PRODUCT,
  tiers: [{ max_amount: null, min_amount: 0 }],
};
const LOT_BODY = {
  id: LOT,
  product_id: PRODUCT,
  purchase_date: '2026-06-01',
  quantity: 3,
};
const SALE_BODY = {
  counterparty_name: 'Synthetic Buyer',
  disposal_date: '2026-12-01',
  id: id(500),
  quantity: 1,
  receiving_wallet_id: WALLET,
};
const PRODUCT_BODY = {
  holding_wallet_id: WALLET,
  issuer_name: 'Synthetic Bank',
  product_name: 'Synthetic CD',
};
const COUPON_BODY = {
  amount_per_certificate: 4_000_000,
  id: id(400),
  pay_date: '2026-09-10',
};

async function allHandlers() {
  const found: Array<{ handler: Handler; method: string; name: string }> = [];
  for (const [module, load] of Object.entries(MODULES)) {
    const exported = (await load()) as unknown as Record<string, Handler>;
    for (const method of ['GET', 'POST', 'PUT', 'PATCH', 'DELETE']) {
      const handler = exported[method];
      if (handler) found.push({ handler, method, name: `${module}.${method}` });
    }
  }
  return found;
}

function call(handler: Handler, method: string, body: unknown = {}) {
  return handler(
    new Request('http://test/instruments', {
      body: method === 'GET' ? undefined : JSON.stringify(body),
      headers: { 'content-type': 'application/json' },
      method,
    }),
    { params: Promise.resolve({ lotId: LOT, tableId: TABLE, wsId: WS_ID }) }
  );
}

/** Records a rename, and answers a currency lookup with dong. */
function productTable(table: string) {
  const filters: Record<string, string> = {};
  let renames = false;
  const query = {
    eq: (column: string, value: string) => {
      filters[column] = value;
      return query;
    },
    maybeSingle: async () =>
      renames
        ? mocks.rename(table, filters)
        : {
            data: { currency: 'VND', lot_id: LOT, product_id: PRODUCT },
            error: null,
          },
    select: () => query,
    update: (names: Record<string, string>) => {
      renames = true;
      Object.assign(filters, names);
      return query;
    },
  };
  return query;
}

interface ConfigQuery {
  eq: (column: string, value: string) => ConfigQuery;
  maybeSingle: () => unknown;
  select: () => ConfigQuery;
}

/** Answers a settings lookup with the filters it was given. */
function configTable(table: string) {
  const filters: Record<string, string> = {};
  const query: ConfigQuery = {
    eq: (column: string, value: string) => {
      filters[column] = value;
      return query;
    },
    maybeSingle: () => mocks.readConfig(table, filters),
    select: () => query,
  };
  return query;
}
const workspaceCurrency = (value: string | null) =>
  mocks.readConfig.mockResolvedValue({
    data: value === null ? null : { value },
    error: null,
  });

function grant(...permissions: string[]) {
  mocks.getFinanceRouteContext.mockResolvedValue({
    context: {
      normalizedWsId: WS_ID,
      permissions: {
        withoutPermission: (p: string) => !permissions.includes(p),
      },
      sbAdmin: {
        from: configTable,
        schema: () => ({ from: productTable, rpc: mocks.rpc }),
      },
      user: { id: id(1) },
    },
  });
}

describe('finance instruments handler guards', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv('ENABLE_FINANCE_INSTRUMENTS', 'true');
    mocks.rpc.mockResolvedValue({ data: { id: LOT }, error: null });
    workspaceCurrency('VND');
    grant('manage_finance', 'view_transactions');
  });
  afterEach(() => vi.unstubAllEnvs());

  it.each(['', 'false', 'TRUE', '1'])(
    'answers 404 from all 21 handlers when the flag is %j',
    async (flag) => {
      vi.stubEnv('ENABLE_FINANCE_INSTRUMENTS', flag);
      const handlers = await allHandlers();
      expect(handlers).toHaveLength(21);
      for (const { handler, method, name } of handlers) {
        expect((await call(handler, method)).status, name).toBe(404);
      }
      expect(mocks.getFinanceRouteContext).not.toHaveBeenCalled();
      expect(mocks.rpc).not.toHaveBeenCalled();
    }
  );

  it.each([
    ['no session', 401],
    ['a workspace the caller is not in', 404],
  ])('passes on the refusal for %s without a query', async (_label, status) => {
    mocks.getFinanceRouteContext.mockImplementation(async () => ({
      response: new Response(null, { status }),
    }));
    for (const { handler, method, name } of await allHandlers()) {
      expect((await call(handler, method)).status, name).toBe(status);
      expect(mocks.getFinanceRouteContext.mock.lastCall?.[1], name).toBe(WS_ID);
    }
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it('refuses every write without manage_finance', async () => {
    grant('view_transactions', 'view_confidential_amount');
    const writes = (await allHandlers()).filter((h) => h.method !== 'GET');
    expect(writes.length).toBeGreaterThanOrEqual(12);
    for (const { handler, method, name } of writes) {
      expect((await call(handler, method)).status, name).toBe(403);
    }
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it('refuses every read without a finance permission', async () => {
    grant();
    for (const { handler, method, name } of await allHandlers()) {
      expect((await call(handler, method)).status, name).toBe(403);
    }
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it.each(['2027-02-31', '2026-13-01', '2025-02-29'])(
    'refuses %s, a date that does not exist, before the database',
    async (date) => {
      const { POST: addLot } = await MODULES.lots();
      const { POST: sell } = await MODULES.dispose();
      const { POST: addCoupon } = await MODULES.coupons();
      const { POST: addTable } = await MODULES.tables();
      const requests: Array<[unknown, Record<string, unknown>]> = [
        [addLot, { ...LOT_BODY, purchase_date: date }],
        [sell, { ...SALE_BODY, disposal_date: date }],
        [addCoupon, { ...COUPON_BODY, pay_date: date }],
        [addTable, { ...TABLE_BODY, effective_from: date }],
      ];
      for (const [handler, body] of requests) {
        const res = await call(handler as Handler, 'POST', body);
        expect(res.status).toBe(400);
      }
      expect(mocks.rpc).not.toHaveBeenCalled();
    }
  );

  it('accepts rates with 2 decimals and refuses more', async () => {
    const { POST } = await MODULES.tables();
    const withRate = (annual_rate: number) => ({
      ...TABLE_BODY,
      cells: [{ annual_rate, band_index: 0, tier_index: 0 }],
    });
    for (const rate of [0, 0.07, 8.25, 9.1, 50]) {
      const res = await call(POST as Handler, 'POST', withRate(rate));
      expect(res.status, String(rate)).toBeLessThan(300);
    }
    mocks.rpc.mockClear();
    for (const rate of [8.255, 0.001, 9.0001]) {
      const res = await call(POST as Handler, 'POST', withRate(rate));
      expect(res.status, String(rate)).toBe(400);
    }
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it('creates a product only in the workspace currency', async () => {
    const { POST } = await MODULES.products();
    const create = (currency?: string) =>
      call(POST as Handler, 'POST', {
        ...PRODUCT_BODY,
        currency,
        face_value: 1000,
      });

    for (const workspace of ['VND', 'JPY']) {
      workspaceCurrency(workspace);
      for (const asked of [undefined, workspace]) {
        mocks.rpc.mockClear();
        expect((await create(asked)).status).toBe(201);
        expect(mocks.rpc.mock.lastCall?.[1]).toMatchObject({
          p_currency: workspace,
        });
      }
      mocks.rpc.mockClear();
      const refused = await create('KRW');
      expect(refused.status).toBe(400);
      const { message } = await refused.json();
      expect(message).toContain(`This workspace uses ${workspace}`);
      expect(message).toContain('Settings > Finance > Default Currency');
      expect(mocks.rpc).not.toHaveBeenCalled();
    }
    expect(mocks.readConfig).toHaveBeenCalledWith('workspace_configs', {
      id: 'DEFAULT_CURRENCY',
      ws_id: WS_ID,
    });
  });

  it('fills in a face value only for a product in dong', async () => {
    const { POST } = await MODULES.products();
    const create = (face_value?: number) =>
      call(POST as Handler, 'POST', { ...PRODUCT_BODY, face_value });

    expect((await create()).status).toBe(201);
    expect(mocks.rpc.mock.lastCall?.[1]).toMatchObject({
      p_currency: 'VND',
      p_face_value: 100_000_000,
    });

    workspaceCurrency('JPY');
    mocks.rpc.mockClear();
    const refused = await create();
    expect(refused.status).toBe(400);
    expect((await refused.json()).message).toBe(
      'Face value is required for a product in JPY'
    );
    expect(mocks.rpc).not.toHaveBeenCalled();
    expect((await create(1000)).status).toBe(201);
    expect(mocks.rpc.mock.lastCall?.[1]).toMatchObject({
      p_currency: 'JPY',
      p_face_value: 1000,
    });
  });

  it.each([null, '', 'XYZ'])(
    'creates no product by default when the workspace currency is %j',
    async (setting) => {
      workspaceCurrency(setting);
      const { POST } = await MODULES.products();
      const create = (currency?: string) =>
        call(POST as Handler, 'POST', {
          ...PRODUCT_BODY,
          currency,
          face_value: 1000,
        });
      for (const asked of [undefined, 'VND']) {
        const refused = await create(asked);
        expect(refused.status, asked).toBe(400);
        const { message } = await refused.json();
        expect(message).toContain('has no default currency');
        expect(message).toContain('Settings > Finance > Default Currency');
      }
      expect((await create('USD')).status).toBe(400);
      expect(mocks.rpc).not.toHaveBeenCalled();
    }
  );

  it('creates no product when the workspace currency cannot be read', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
    mocks.readConfig.mockResolvedValue({
      data: null,
      error: { code: '57014', message: 'internal detail' },
    });
    const { POST } = await MODULES.products();
    for (const extra of [{}, { currency: 'USD', face_value: 1000 }]) {
      const res = await call(POST as Handler, 'POST', {
        ...PRODUCT_BODY,
        ...extra,
      });
      expect(res.status).toBe(503);
      const { message } = await res.json();
      expect(message).toContain('workspace currency could not be read');
      expect(message).not.toContain('internal detail');
    }
    expect(mocks.rpc).not.toHaveBeenCalled();
    expect(logged).toHaveBeenCalledTimes(2);
    logged.mockRestore();
  });

  it('renames a product of this workspace and changes nothing else', async () => {
    const { PATCH } = await MODULES.products();
    const names = { issuer_name: 'New Bank', product_name: 'New CD' };
    const rename = (body: unknown) => call(PATCH as Handler, 'PATCH', body);

    mocks.rename.mockResolvedValue({
      data: { id: PRODUCT, ...names },
      error: null,
    });
    const done = await rename({
      id: PRODUCT,
      issuer_name: ' New Bank ',
      product_name: 'New CD',
    });
    expect(done.status).toBe(200);
    expect(mocks.rename.mock.calls).toEqual([
      ['finance_instrument_products', { ...names, id: PRODUCT, ws_id: WS_ID }],
    ]);

    mocks.rename.mockClear();
    for (const body of [
      { id: PRODUCT, ...names, face_value: 1 },
      { id: PRODUCT, ...names, holding_wallet_id: WALLET },
      { id: PRODUCT, ...names, currency: 'USD' },
      { id: PRODUCT, ...names, ws_id: id(11) },
      { id: PRODUCT, ...names, issuer_name: ' ' },
      { id: 'x', ...names },
      names,
      null,
    ]) {
      expect((await rename(body)).status, JSON.stringify(body)).toBe(400);
    }
    grant('view_transactions');
    expect((await rename({ id: PRODUCT, ...names })).status).toBe(403);
    expect(mocks.rename).not.toHaveBeenCalled();
  });

  it('says when there is no such product and hides database errors', async () => {
    const { PATCH } = await MODULES.products();
    const rename = () =>
      call(PATCH as Handler, 'PATCH', {
        id: PRODUCT,
        issuer_name: 'New Bank',
        product_name: 'New CD',
      });
    mocks.rename.mockResolvedValue({ data: null, error: null });
    expect((await rename()).status).toBe(404);

    const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
    mocks.rename.mockResolvedValue({
      data: null,
      error: { code: 'XX000', message: 'internal detail' },
    });
    const failed = await rename();
    expect(failed.status).toBe(500);
    expect(JSON.stringify(await failed.json())).not.toContain(
      'internal detail'
    );
    logged.mockRestore();
  });

  it('refuses a scheduled coupon of nothing but accepts an unknown one', async () => {
    const { POST } = await MODULES.series();
    const schedule = (amount_per_certificate?: number | null) =>
      call(POST as Handler, 'POST', {
        coupon_dates: [{ amount_per_certificate, pay_date: '2026-09-10' }],
        product_id: PRODUCT,
        series_code: 'SYN-1',
      });
    for (const amount of [0, -1]) {
      expect((await schedule(amount)).status, String(amount)).toBe(400);
    }
    expect(mocks.rpc).not.toHaveBeenCalled();
    for (const amount of [1, null, undefined]) {
      expect((await schedule(amount)).status, String(amount)).toBeLessThan(300);
    }
  });

  it.each(['received', 'needs_review', 'projected', undefined])(
    'refuses a coupon of nothing with status %s',
    async (status) => {
      const { POST } = await MODULES.coupons();
      const record = (amount_per_certificate?: number) =>
        call(POST as Handler, 'POST', {
          ...COUPON_BODY,
          amount_per_certificate,
          status,
        });
      for (const amount of [0, -1, undefined]) {
        expect((await record(amount)).status, String(amount)).toBe(400);
      }
      expect(mocks.rpc).not.toHaveBeenCalled();
      expect((await record(1)).status).toBeLessThan(300);
    }
  );

  it.each([
    ['22023', 'Wallet currency must match the product currency'],
    [
      '55000',
      'Cannot record coupon paid on or before an earlier sale of this holding; void that sale first',
    ],
    ['55000', 'Void the sale that opened this lot instead of the lot itself'],
    ['22023', 'Linked transaction amount must match the coupon amount'],
    [
      '55000',
      'Cannot record sale before a coupon already received; void that coupon first',
    ],
    [
      '55000',
      'Cannot record sale before an earlier sale of this holding; use that sale date or later',
    ],
  ])('shows the database refusal %s: %s', async (code, message) => {
    mocks.rpc.mockResolvedValue({ data: null, error: { code, message } });
    const { POST } = await MODULES.coupons();
    const res = await call(POST as Handler, 'POST', COUPON_BODY);
    expect(res.status).toBeGreaterThanOrEqual(400);
    expect(res.status).toBeLessThan(500);
    expect((await res.json()).message).toBe(message);
  });
});
