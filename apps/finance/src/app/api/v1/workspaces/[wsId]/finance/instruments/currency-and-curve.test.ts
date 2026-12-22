import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ rpc: vi.fn() }));

vi.mock('@tuturuuu/apis/finance/request-access', () => ({
  getFinanceRouteContext: async () => ({
    context: {
      normalizedWsId: WS_ID,
      permissions: { withoutPermission: () => false },
      sbAdmin: { schema: () => ({ rpc: mocks.rpc }) },
      user: { id: 'viewer-1' },
    },
  }),
  hasAnyFinancePermission: () => true,
  missingFinancePermissionResponse: () => new Response(null, { status: 403 }),
}));
vi.mock('@tuturuuu/finance-core/route-auth', () => ({
  resolveFinanceRouteAuthContext: async () => ({}),
}));

const id = (n: number) =>
  `16810000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const WS_ID = id(10);
const [DONG_LOT, DOLLAR_LOT, HIDDEN_LOT] = [id(301), id(302), id(303)];

type Coupon = { amount_per_certificate: number; pay_date: string };

function product(n: number, currency: string) {
  return {
    id: id(n),
    issuer_name: 'Synthetic Bank',
    product_name: `Synthetic CD ${n}`,
    currency,
    face_value: 100_000_000,
  };
}

function table(n: number, lastDay = 1830) {
  return {
    id: id(n + 100),
    product_id: id(n),
    version: 1,
    effective_from: '2025-11-01',
    effective_to: null,
    status: 'active',
    bands: [
      { band_index: 0, min_days: 1, max_days: 183 },
      { band_index: 1, min_days: 184, max_days: lastDay },
    ],
    tiers: [{ tier_index: 0, min_amount: 0, max_amount: null }],
    cells: [
      { band_index: 0, tier_index: 0, annual_rate: 7.7 },
      { band_index: 1, tier_index: 0, annual_rate: 8.5 },
    ],
  };
}

function lot(lotId: string, n: number, coupons: Coupon[] = []) {
  return {
    id: lotId,
    product_id: id(n),
    series_id: null,
    rate_table_id: id(n + 100),
    tier_index: 0,
    quantity: 3,
    face_value: 100_000_000,
    purchase_date: '2026-06-01',
    underlying_series: null,
    is_confidential: false,
    is_redacted: false,
    status: 'holding',
    coupons: coupons.map((c, i) => ({
      ...c,
      id: id(1000 + i),
      status: 'received',
    })),
  };
}

const HIDDEN = {
  ...lot(HIDDEN_LOT, 100),
  face_value: null,
  is_confidential: true,
  is_redacted: true,
  quantity: null,
  tier_index: null,
};

function portfolio(currencies: [string, string]) {
  return {
    products: [product(100, currencies[0]), product(101, currencies[1])],
    series: [],
    rate_tables: [table(100), table(101)],
    lots: [lot(DONG_LOT, 100), lot(DOLLAR_LOT, 101)],
    can_view_confidential: true,
    has_hidden_confidential_lots: false,
  };
}

const params = { params: Promise.resolve({ wsId: WS_ID }) };

async function value(query: string) {
  const { GET } = await import('./value/route');
  const res = await GET(
    new Request(`http://test/value?on=2026-12-22${query}`),
    params
  );
  return { body: await res.json(), status: res.status };
}

async function projection() {
  const { GET } = await import('./projection/route');
  const res = await GET(
    new Request('http://test/projection?asOf=2026-12-22&horizonYears=5'),
    params
  );
  return res.json();
}

async function optimise() {
  const { POST } = await import('./optimise/route');
  const res = await POST(
    new Request('http://test/optimise', {
      method: 'POST',
      body: JSON.stringify({
        alternative_rate: 5,
        cash_need: { amount: 100_000_000, date: '2027-01-04' },
        from: '2026-12-22',
        horizon: '2027-12-31',
        rollover_lot_id: DONG_LOT,
      }),
    }),
    params
  );
  return res.json();
}

const answer = (data: unknown) =>
  mocks.rpc.mockResolvedValue({ data, error: null });

beforeEach(() => {
  mocks.rpc.mockReset();
  vi.stubEnv('ENABLE_FINANCE_INSTRUMENTS', 'true');
});
afterEach(() => vi.unstubAllEnvs());

describe('currencies are never added together', () => {
  it('leaves out every total across two currencies and keeps each lot', async () => {
    answer(portfolio(['VND', 'USD']));
    const priced = await value('');
    const projected = await projection();
    const planned = await optimise();

    expect(priced.body.totals).toBeNull();
    expect(projected.tiles).toBeNull();
    expect(projected.lotReturnSeries).toBeNull();
    expect(projected.returnVsCoupons).toBeNull();
    expect(projected.scenarios).toBeNull();
    expect(planned.totals).toBeNull();
    expect(planned.cashNeed).toBeNull();
    // A rollover compares one lot with itself, in one currency.
    expect(planned.rollover.lotId).toBe(DONG_LOT);

    for (const body of [priced.body, projected, planned]) {
      expect(body.hasMixedCurrencies).toBe(true);
      expect(body.hasUnpriceableLots).toBe(false);
      expect(body.currency).toBeNull();
      expect(body.lots.map((l: { currency: string }) => l.currency)).toEqual([
        'VND',
        'USD',
      ]);
    }
    expect(priced.body.lots[1].breakdown.principal).toBe(300_000_000);
    expect(projected.lots[1].returnToDate).toBeGreaterThan(0);
    expect(planned.lots[1].bestSale.terminalValue).toBeGreaterThan(0);
  });

  it('adds up lots of one currency and names it', async () => {
    answer(portfolio(['USD', 'usd']));
    const priced = await value('');
    const projected = await projection();
    const planned = await optimise();
    expect(priced.body.totals.principal).toBe(600_000_000);
    expect(projected.tiles.principal).toBe(600_000_000);
    expect(projected.scenarios).not.toBeNull();
    expect(planned.totals.bestTerminalValue).toBeGreaterThan(600_000_000);
    expect(planned.cashNeed.options).toHaveLength(2);
    for (const body of [priced.body, projected, planned]) {
      expect(body.hasMixedCurrencies).toBe(false);
      expect(body.currency).toBe('USD');
    }
  });

  it('totals one lot on its own, whatever the others use', async () => {
    answer(portfolio(['VND', 'USD']));
    const { body } = await value(`&lotId=${DOLLAR_LOT}`);
    expect(body.hasMixedCurrencies).toBe(false);
    expect(body.currency).toBe('USD');
    expect(body.totals.principal).toBe(300_000_000);
  });
});

describe('payoff curve', () => {
  it('is refused for all lots at once, before the portfolio is read', async () => {
    const res = await value('&curve=1');
    expect(res.status).toBe(400);
    expect(res.body.message).toBe('curve requires lotId');
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it('is built for the one lot asked for, and never for a hidden one', async () => {
    const data = portfolio(['VND', 'VND']);
    answer({ ...data, lots: [...data.lots, HIDDEN] });
    const shown = await value(`&curve=1&lotId=${DONG_LOT}`);
    expect(shown.body.lots).toHaveLength(1);
    expect(shown.body.lots[0].payoffCurve.length).toBeGreaterThan(100);
    expect(shown.body.lots[0].payoffCurveTooLarge).toBe(false);

    const hidden = await value(`&curve=1&lotId=${HIDDEN_LOT}`);
    expect(hidden.body.lots[0].isRedacted).toBe(true);
    expect(hidden.body.lots[0].payoffCurve).toBeNull();

    const plain = await value(`&lotId=${DONG_LOT}`);
    expect(plain.body.lots[0].payoffCurve).toBeNull();
  });

  it('is left out when it needs too much work, and the price is kept', async () => {
    const coupons = Array.from({ length: 2_000 }, (_, i) => ({
      amount_per_certificate: 1,
      pay_date: new Date(Date.UTC(2026, 5, 2 + (i % 180)))
        .toISOString()
        .slice(0, 10),
    }));
    const data = portfolio(['VND', 'VND']);
    answer({ ...data, lots: [lot(DONG_LOT, 100, coupons)] });
    const { body, status } = await value(`&curve=1&lotId=${DONG_LOT}`);
    expect(status).toBe(200);
    expect(body.lots[0].payoffCurve).toBeNull();
    expect(body.lots[0].payoffCurveTooLarge).toBe(true);
    expect(body.lots[0].breakdown.couponsNetted).toBe(3 * 2_000);
  });

  it('estimates at least the points it builds, and allows ordinary lots', async () => {
    const math = await import('./portfolio-math');
    const data = portfolio(['VND', 'VND']);
    for (const count of [0, 10, 60]) {
      const coupons = Array.from({ length: count }, (_, i) => ({
        amount_per_certificate: 1_000_000,
        pay_date: new Date(Date.UTC(2026, 6 + i, 10))
          .toISOString()
          .slice(0, 10),
      }));
      const tables = new Map(
        data.rate_tables.map((t) => [t.id, math.toS1RateTable(t)])
      );
      const ctx = math.toLotContext(
        lot(DONG_LOT, 100, coupons),
        tables,
        new Map(),
        '2026-12-22',
        false
      );
      if (!ctx) throw new Error('The lot should be priceable');
      const perPoint = ctx.table.bands.length + ctx.coupons.length + 1;
      const work = math.estimatePayoffCurveWork(ctx);
      expect(work).toBeGreaterThanOrEqual(
        math.buildPayoffCurve(ctx).length * perPoint
      );
      expect(work).toBeLessThan(math.MAX_PAYOFF_CURVE_WORK);
    }
  });
});
