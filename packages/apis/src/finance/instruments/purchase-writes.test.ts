import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  getFinanceRouteContext: vi.fn(),
  rpc: vi.fn(),
}));

vi.mock('../request-access', () => ({
  getFinanceRouteContext: mocks.getFinanceRouteContext,
  hasAnyFinancePermission: () => true,
  missingFinancePermissionResponse: () => new Response(null, { status: 403 }),
}));

const id = (n: number) =>
  `16810000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const [WS_ID, USER, PRODUCT, DOLLARS] = [id(10), id(1), id(100), id(101)];
const [LOT, OTHER_LOT, DOLLAR_LOT, TX, OLD_TX, WALLET] = [
  id(301),
  id(302),
  id(303),
  id(901),
  id(902),
  id(601),
];

type Row = Record<string, string | null>;
let rows: Record<string, Row[]>;
let currency: string | null;
let denied: Set<string>;
let reads: Array<{ filters: Record<string, unknown>; table: string }>;

/** Answers like the database: only the rows that match every filter. */
function table(name: string) {
  const filters: Record<string, unknown> = {};
  const answer = () => {
    reads.push({ filters, table: name });
    const found =
      name === 'workspace_configs'
        ? currency
          ? [{ value: currency }]
          : []
        : (rows[name] ?? []).filter((row) =>
            Object.entries(filters).every(([column, value]) =>
              Array.isArray(value)
                ? value.includes(row[column])
                : row[column] === value
            )
          );
    return { data: found, error: null };
  };
  const filter = (column: string, value: unknown) => {
    filters[column] = value;
    return query;
  };
  const query = {
    eq: filter,
    in: filter,
    maybeSingle: async () => ({ data: answer().data[0] ?? null, error: null }),
    select: () => query,
    then: (done: (value: unknown) => unknown) =>
      Promise.resolve(answer()).then(done),
  };
  return query;
}

const lot = (lotId: string, product: string): Row => ({
  id: lotId,
  product_id: product,
  ws_id: WS_ID,
});

const line = (n: number, extra: object = {}) => ({
  id: id(n),
  line_label: String(n - 400),
  price_paid: 304_500_000,
  quantity: 3,
  ...extra,
});
const purchase = {
  id: id(400),
  lines: [line(401), line(402)],
  product_id: PRODUCT,
  purchase_date: '2026-06-01',
  tier_index: 1,
};
const couponPayment = {
  lines: [
    { amount_total: 7, id: id(501), lot_id: LOT },
    { amount_total: 4, id: id(502), lot_id: OTHER_LOT },
  ],
  pay_date: '2026-09-01',
};
const link = {
  entry_ids: [LOT, OTHER_LOT],
  role: 'purchase_out',
  transaction_id: TX,
};
const importLot = {
  line: '1',
  product: 'cd',
  purchase_date: '2026-06-01',
  quantity: 3,
};
const importFile = {
  lots: [importLot],
  products: [
    {
      currency: 'VND',
      holding_wallet_id: WALLET,
      issuer_name: 'Synthetic Bank',
      key: 'cd',
      product_name: 'Synthetic CD',
    },
  ],
};

const ROUTES = {
  'coupon-payments': {
    body: couponPayment,
    load: () => import('./coupon-payments/route.js'),
    rpc: 'record_finance_instrument_coupon_payment',
  },
  import: {
    body: { file: importFile },
    load: () => import('./import/route.js'),
    rpc: 'import_finance_instruments',
  },
  links: {
    body: link,
    load: () => import('./links/route.js'),
    rpc: 'link_finance_instrument_transaction',
  },
  purchases: {
    body: purchase,
    load: () => import('./purchases/route.js'),
    rpc: 'create_finance_instrument_purchase',
  },
  removals: {
    body: { id: PRODUCT, kind: 'product' },
    load: () => import('./removals/route.js'),
    rpc: 'remove_finance_instrument_entry',
  },
};
type RouteName = keyof typeof ROUTES;
const NAMES = Object.keys(ROUTES) as RouteName[];

async function send(name: RouteName, extra: object | string = {}) {
  const { POST } = await ROUTES[name].load();
  return POST(
    new Request(`http://test/${name}`, {
      body:
        typeof extra === 'string'
          ? extra
          : JSON.stringify({ ...ROUTES[name].body, ...extra }),
      method: 'POST',
    }),
    { params: Promise.resolve({ wsId: 'personal' }) }
  );
}
const sent = () => mocks.rpc.mock.calls[0]?.[1] as Record<string, unknown>;
const answers = (data: unknown) =>
  mocks.rpc.mockResolvedValue({ data, error: null });
const fails = (code: string, message: string) =>
  mocks.rpc.mockResolvedValue({ data: null, error: { code, message } });

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv('ENABLE_FINANCE_INSTRUMENTS', 'true');
  currency = 'VND';
  denied = new Set();
  reads = [];
  rows = {
    finance_instrument_lots: [
      lot(LOT, PRODUCT),
      lot(OTHER_LOT, PRODUCT),
      lot(DOLLAR_LOT, DOLLARS),
    ],
    finance_instrument_products: [
      { currency: 'VND', id: PRODUCT, ws_id: WS_ID },
      { currency: 'USD', id: DOLLARS, ws_id: WS_ID },
    ],
    finance_rate_table_tiers: [
      { table_id: id(200), tier_index: '0', ws_id: WS_ID },
      { table_id: id(200), tier_index: '1', ws_id: WS_ID },
    ],
    finance_rate_tables: [
      {
        effective_from: '2026-01-01',
        effective_to: null,
        id: id(200),
        product_id: PRODUCT,
        status: 'active',
        ws_id: WS_ID,
      },
    ],
  };
  answers({});
  mocks.getFinanceRouteContext.mockImplementation(async () => ({
    context: {
      normalizedWsId: WS_ID,
      permissions: { withoutPermission: (p: string) => denied.has(p) },
      sbAdmin: {
        from: table,
        schema: () => ({ from: table, rpc: mocks.rpc }),
      },
      user: { id: USER },
    },
  }));
});
afterEach(() => vi.unstubAllEnvs());

describe.each(NAMES)('%s', (name) => {
  it('asks the database for the checked workspace and the caller', async () => {
    const res = await send(name);
    expect(res.status).toBeLessThan(300);
    expect(mocks.rpc).toHaveBeenCalledTimes(1);
    expect(mocks.rpc.mock.calls[0]?.[0]).toBe(ROUTES[name].rpc);
    expect(sent()).toMatchObject({ p_actor_id: USER, p_ws_id: WS_ID });
    for (const { filters, table: from } of reads) {
      expect(filters.ws_id, from).toBe(WS_ID);
    }
  });

  it('does not exist while the feature is off', async () => {
    vi.stubEnv('ENABLE_FINANCE_INSTRUMENTS', 'TRUE');
    expect((await send(name)).status).toBe(404);
    expect(mocks.getFinanceRouteContext).not.toHaveBeenCalled();
  });

  it('passes on the refusal of somebody who is not signed in', async () => {
    mocks.getFinanceRouteContext.mockResolvedValue({
      response: new Response(null, { status: 401 }),
    });
    expect((await send(name)).status).toBe(401);
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it('needs the right to manage finance', async () => {
    denied.add('manage_finance');
    expect((await send(name)).status).toBe(403);
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it.each([
    ['a caller named in the body', { p_actor_id: id(2) }, 400],
    ['another workspace named in the body', { ws_id: id(11) }, 400],
    ['no JSON', '{', 400],
    ['no object', 'null', 400],
    ['a body without end', `"${'x'.repeat(1_000_001)}"`, 413],
  ])('refuses %s', async (_what, body, status) => {
    expect((await send(name, body)).status).toBe(status);
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it('says so while the database does not know it yet', async () => {
    fails('PGRST202', 'Could not find the function');
    const res = await send(name);
    expect(res.status).toBe(503);
    expect((await res.json()).message).toContain('Nothing was saved');
  });

  it('keeps an internal database message to itself', async () => {
    for (const code of ['22023', '23505', '42501', 'XX000']) {
      fails(code, 'relation secret_table is broken');
      const res = await send(name);
      expect(res.status).toBeGreaterThanOrEqual(400);
      expect(await res.text()).not.toContain('secret_table');
    }
  });
});

describe('a purchase', () => {
  it('sends every line with the one tier', async () => {
    const res = await send('purchases', { bank_reference: ' REF-1 ' });
    expect(res.status).toBe(201);
    expect(sent()).toMatchObject({
      p_bank_reference: 'REF-1',
      p_id: id(400),
      p_lines: [
        { id: id(401), line_label: '1', price_paid: 304_500_000, quantity: 3 },
        { id: id(402), line_label: '2', price_paid: 304_500_000, quantity: 3 },
      ],
      p_tier_index: 1,
    });
  });

  it('is a repeat when it is already saved', async () => {
    answers({ id: id(400), idempotent_replay: true, lots: [] });
    const res = await send('purchases');
    expect(res.status).toBe(200);
    expect((await res.json()).idempotent_replay).toBe(true);
  });

  it('names the line whose price does not divide', async () => {
    const lines = [line(401), line(402, { price_paid: 304_500_001 })];
    const res = await send('purchases', { lines });
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({
      code: 'price_paid_uneven',
      line: 1,
    });
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it.each([
    ['without a tier', { tier_index: undefined }, 'tier_required'],
    ['in dollars', { product_id: DOLLARS }, 'currency_has_cents'],
    [
      'paid by a wallet and a transaction',
      { funding_wallet_id: WALLET, link_from_transaction_id: TX },
      'linked_and_wallet',
    ],
    [
      'paid by a wallet, with a linked deposit',
      { funding_wallet_id: WALLET, link_to_transaction_id: TX },
      'linked_and_wallet',
    ],
  ])('is refused %s', async (_what, extra, code) => {
    const res = await send('purchases', extra);
    expect(res.status).toBe(400);
    expect((await res.json()).code).toBe(code);
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it.each([
    ['no lines', { lines: [] }],
    ['too many lines', { lines: Array.from({ length: 201 }, () => line(401)) }],
    ['half a certificate', { lines: [line(401, { quantity: 1.5 })] }],
    ['a tier per line', { lines: [line(401, { tier_index: 0 })] }],
  ])('is refused with %s', async (_what, extra) => {
    expect((await send('purchases', extra)).status).toBe(400);
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it('is hidden only by somebody who may do that', async () => {
    denied.add('create_confidential_transactions');
    expect((await send('purchases', { is_confidential: true })).status).toBe(
      403
    );
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it('answers without the figures of a hidden lot', async () => {
    denied.add('view_confidential_amount');
    answers({
      id: id(400),
      lots: [
        {
          create_fingerprint: 'x',
          id: LOT,
          is_confidential: true,
          line_label: '7',
          purchase_id: id(400),
          quantity: 3,
        },
      ],
    });
    const { lots } = await (await send('purchases')).json();
    expect(lots[0]).toMatchObject({
      id: LOT,
      line_label: null,
      purchase_id: id(400),
      quantity: null,
    });
    expect(lots[0]).not.toHaveProperty('create_fingerprint');
  });
});

describe('a payment larger than its entries', () => {
  it.each(['purchases', 'coupon-payments', 'links'] as const)(
    'is told apart with the difference (%s)',
    async (name) => {
      fails(
        '22000',
        'Linked transaction has a rest of 20000000 that no entry explains'
      );
      const res = await send(name);
      expect(res.status).toBe(409);
      const body = await res.json();
      expect(body).toMatchObject({ code: 'link_rest', rest: 20_000_000 });
      expect(body.message).toContain('Nothing was saved');
    }
  );

  it('is saved with the difference a person confirmed', async () => {
    await send('links', { confirmed_rest: 20_000_000 });
    expect(sent().p_confirmed_rest).toBe(20_000_000);
  });

  it('is not larger when the entries are', async () => {
    fails(
      '22023',
      'Linked transaction is smaller than the entries it would pay for'
    );
    const res = await send('links');
    expect(res.status).toBe(400);
    expect((await res.json()).code).toBeUndefined();
  });
});

describe('a coupon payment', () => {
  it('sends the total of every lot', async () => {
    expect((await send('coupon-payments')).status).toBe(201);
    expect(sent()).toMatchObject({
      p_lines: couponPayment.lines,
      p_pay_date: '2026-09-01',
      p_receipt_sequence: 1,
    });
  });

  it('is refused when one lot is in dollars', async () => {
    const lines = [
      ...couponPayment.lines,
      { amount_total: 1, id: id(503), lot_id: DOLLAR_LOT },
    ];
    const res = await send('coupon-payments', { lines });
    expect((await res.json()).code).toBe('currency_has_cents');
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it('is refused for a lot that is not in this workspace', async () => {
    rows.finance_instrument_lots![1]!.ws_id = id(11);
    expect((await send('coupon-payments')).status).toBe(404);
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it('looks at every lot of a long payment', async () => {
    const lots = Array.from({ length: 200 }, (_, n) => id(1000 + n));
    rows.finance_instrument_lots = lots.map((l) => lot(l, PRODUCT));
    rows.finance_instrument_lots[199]!.product_id = DOLLARS;
    const lines = lots.map((lot_id, n) => ({
      amount_total: 1,
      id: id(2000 + n),
      lot_id,
    }));
    const res = await send('coupon-payments', { lines });
    expect((await res.json()).code).toBe('currency_has_cents');
  });

  it.each([
    ['a wallet and a transaction', {
      link_transaction_id: TX,
      receiving_wallet_id: WALLET,
    }],
    ['one lot twice', {
      lines: [couponPayment.lines[0], couponPayment.lines[0]],
    }],
    ['nothing paid', {
      lines: [{ ...couponPayment.lines[0], amount_total: 0 }],
    }],
  ])('is refused with %s', async (_what, extra) => {
    expect((await send('coupon-payments', extra)).status).toBe(400);
    expect(mocks.rpc).not.toHaveBeenCalled();
  });
});

describe('a link', () => {
  it('replaces only the one that was named', async () => {
    await send('links', { replaces_transaction_id: OLD_TX });
    expect(sent()).toMatchObject({
      p_entry_ids: [LOT, OTHER_LOT],
      p_replaces_transaction_id: OLD_TX,
      p_transaction_id: TX,
    });
  });

  it('is taken off with a null transaction', async () => {
    const res = await send('links', {
      replaces_transaction_id: OLD_TX,
      transaction_id: null,
    });
    expect(res.status).toBe(200);
    expect(sent().p_transaction_id).toBeNull();
  });

  it.each([
    ['taken off without naming it', { transaction_id: null }],
    ['without a transaction', { transaction_id: undefined }],
    ['made for a sale', { role: 'sale_return' }],
    ['made twice for one entry', { entry_ids: [LOT, LOT] }],
  ])('is refused when %s', async (_what, extra) => {
    expect((await send('links', extra)).status).toBe(400);
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it('says when another person changed it meanwhile', async () => {
    const message =
      'Linked transaction of this entry is another one; reload and choose again';
    fails('P0409', message);
    const res = await send('links');
    expect(res.status).toBe(409);
    expect((await res.json()).message).toBe(message);
  });
});

describe('a removal', () => {
  it('only looks unless it is told to apply', async () => {
    answers({ action: 'delete', applied: false, void_lots: 0 });
    const res = await send('removals');
    expect(sent()).toMatchObject({ p_apply: false, p_kind: 'product' });
    expect(await res.json()).toMatchObject({
      action: 'delete',
      applied: false,
    });
    await send('removals', { apply: true });
    expect(mocks.rpc.mock.calls[1]?.[1]).toMatchObject({ p_apply: true });
  });

  it('says why something in use stays', async () => {
    const message = 'Product has lots that are held or sold and stays';
    fails('55000', message);
    const res = await send('removals', { apply: true });
    expect(res.status).toBe(409);
    expect((await res.json()).message).toBe(message);
  });
});

describe('an import', () => {
  const digest = 'a'.repeat(64);

  it('only looks unless it is told to apply', async () => {
    const res = await send('import');
    expect(res.status).toBe(200);
    expect(sent()).toMatchObject({ p_apply: false, p_digest: null });
    expect(sent().p_file).toMatchObject({
      coupons: [],
      lots: [{ is_confidential: false, line: '1' }],
      products: [{ face_value: 100_000_000 }],
    });
  });

  it('is saved with the digest of what was shown', async () => {
    answers({ saved: true });
    expect((await send('import', { apply: true, digest })).status).toBe(201);
    expect(sent()).toMatchObject({ p_apply: true, p_digest: digest });
  });

  it.each([
    ['saving without having looked', { apply: true }],
    ['a digest that is none', { apply: true, digest: 'yes' }],
    ['a field nobody knows', {
      file: { lots: [{ ...importLot, price: 5 }] },
    }],
    ['too many lots', {
      file: { lots: Array.from({ length: 201 }, () => importLot) },
    }],
    ['a rate with 3 decimals', {
      file: {
        rate_tables: [
          {
            bands: [{ max_days: 30, min_days: 1 }],
            cells: [{ annual_rate: 7.125, band_index: 0, tier_index: 0 }],
            effective_from: '2026-01-01',
            product: 'cd',
            tiers: [{ max_amount: null, min_amount: 0 }],
          },
        ],
      },
    }],
  ])('refuses %s', async (_what, extra) => {
    expect((await send('import', extra)).status).toBe(400);
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it.each([
    ['a currency with cents', 'USD', 'USD'],
    ['another currency than the workspace', 'VND', 'JPY'],
    ['a workspace without a currency', null, 'VND'],
  ])('refuses %s', async (_what, workspace, asked) => {
    currency = workspace;
    const products = [{ ...importFile.products[0], currency: asked }];
    const res = await send('import', { file: { products } });
    expect(res.status).toBe(400);
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it('of a hidden lot needs the right to make one', async () => {
    denied.add('create_confidential_transactions');
    const lots = [{ ...importLot, is_confidential: true }];
    expect((await send('import', { file: { lots } })).status).toBe(403);
    expect((await send('import')).status).toBe(200);
  });

  it('shows what each entry needs, and no text the database made up', async () => {
    answers({
      digest,
      lots: [
        {
          needs: ['line', 'tier'],
          new_id: 'x',
          position: 1,
          status: 'incomplete',
          tiers: 2,
        },
        {
          position: 2,
          problem: 'Import file has this entry twice',
          status: 'error',
        },
        {
          position: 3,
          problem: 'new row violates secret_check',
          status: 'error',
        },
      ],
      new: 0,
      problems: 3,
      saved: false,
    });
    const body = await (await send('import')).json();
    expect(body).toMatchObject({ digest, problems: 3, saved: false });
    expect(body.lots[0]).toEqual({
      needs: ['line', 'tier'],
      position: 1,
      status: 'incomplete',
      tiers: 2,
    });
    expect(body.lots[1].problem).toBe('Import file has this entry twice');
    expect(body.lots[2].problem).toBe(
      'Import entry has a value that is not accepted'
    );
  });
});
