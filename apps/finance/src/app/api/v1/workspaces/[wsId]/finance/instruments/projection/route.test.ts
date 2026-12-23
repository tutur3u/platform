import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => {
  const privateRpc = vi.fn();
  const getFinanceRouteContext = vi.fn();
  const withoutPermission = vi.fn();

  const sbAdmin = {
    schema: vi.fn(() => ({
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

vi.mock('@tuturuuu/apis/finance/request-access', () => ({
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

vi.mock('@tuturuuu/finance-core/route-auth', () => ({
  resolveFinanceRouteAuthContext: vi.fn(async () => ({})),
}));

const WS_ID = '16810000-0000-4000-8000-000000000010';
const PROD_ID = '16810000-0000-4000-8000-000000000100';
const TBL_ID = '16810000-0000-4000-8000-000000000200';
const LOT_SYN = '16810000-0000-4000-8000-000000000311';
const LOT_CONF = '16810000-0000-4000-8000-000000000312';

const SYNTHETIC_TABLE = {
  id: TBL_ID,
  product_id: PROD_ID,
  version: 'v-syn-1',
  effective_from: '2026-01-01',
  effective_to: null,
  status: 'active',
  bands: [
    { band_index: 0, min_days: 1, max_days: 183 },
    { band_index: 1, min_days: 184, max_days: 389 },
    { band_index: 2, min_days: 390, max_days: 1830 },
  ],
  tiers: [
    { tier_index: 0, min_amount: 0, max_amount: 100_000_000 },
    { tier_index: 1, min_amount: 100_000_001, max_amount: null },
  ],
  cells: [
    { band_index: 0, tier_index: 0, annual_rate: 7.7 },
    { band_index: 0, tier_index: 1, annual_rate: 8.3 },
    { band_index: 1, tier_index: 0, annual_rate: 8.5 },
    { band_index: 1, tier_index: 1, annual_rate: 9.1 },
    { band_index: 2, tier_index: 0, annual_rate: 7.5 },
    { band_index: 2, tier_index: 1, annual_rate: 8.0 },
  ],
};

function makePortfolio(hasHiddenConfidentialLots: boolean) {
  return {
    products: [
      {
        id: PROD_ID,
        product_name: 'Synthetic CD',
        issuer_name: 'Synthetic Bank',
        face_value: 100_000_000,
      },
    ],
    series: [],
    rate_tables: [SYNTHETIC_TABLE],
    lots: [
      {
        id: LOT_SYN,
        product_id: PROD_ID,
        series_id: null,
        rate_table_id: TBL_ID,
        tier_index: 1,
        quantity: 5,
        face_value: 100_000_000,
        purchase_date: '2026-02-01',
        underlying_series: 'C.SYN.CMB.2026.901.000',
        is_confidential: false,
        is_redacted: false,
        status: 'holding',
        coupons: [
          {
            id: '16810000-0000-4000-8000-000000000401',
            pay_date: '2026-04-01',
            amount_per_certificate: 3_500_000,
            status: 'received',
          },
        ],
      },
      ...(hasHiddenConfidentialLots
        ? [
            {
              id: LOT_CONF,
              product_id: PROD_ID,
              series_id: null,
              rate_table_id: TBL_ID,
              tier_index: null,
              quantity: null,
              face_value: null,
              purchase_date: '2026-03-01',
              underlying_series: 'C.SYN.CMB.2026.902.000',
              is_confidential: true,
              is_redacted: true,
              status: 'holding',
              coupons: [],
            },
          ]
        : []),
    ],
    can_view_confidential: !hasHiddenConfidentialLots,
    has_hidden_confidential_lots: hasHiddenConfidentialLots,
  };
}

describe('instruments /projection and /optimise reinvest routes', () => {
  const originalFlag = process.env.ENABLE_FINANCE_INSTRUMENTS;

  beforeEach(() => {
    vi.clearAllMocks();
    process.env.ENABLE_FINANCE_INSTRUMENTS = 'true';
    mocks.withoutPermission.mockReturnValue(false);
    mocks.getFinanceRouteContext.mockResolvedValue({
      context: {
        normalizedWsId: WS_ID,
        permissions: { withoutPermission: mocks.withoutPermission },
        sbAdmin: mocks.sbAdmin,
        user: { id: '16810000-0000-4000-8000-000000000099' },
      },
    });
  });

  afterEach(() => {
    if (originalFlag === undefined) {
      delete process.env.ENABLE_FINANCE_INSTRUMENTS;
    } else {
      process.env.ENABLE_FINANCE_INSTRUMENTS = originalFlag;
    }
  });

  it('returns 404 when ENABLE_FINANCE_INSTRUMENTS is disabled', async () => {
    delete process.env.ENABLE_FINANCE_INSTRUMENTS;
    const { GET } = await import('./route');
    const res = await GET(
      new Request(
        `http://localhost/api/v1/workspaces/${WS_ID}/finance/instruments/projection`
      ),
      { params: Promise.resolve({ wsId: WS_ID }) }
    );
    expect(res.status).toBe(404);
  });

  it('computes tiles, stacked return series, return-vs-coupons crossover, and 4 scenarios', async () => {
    mocks.privateRpc.mockResolvedValue({
      data: makePortfolio(false),
      error: null,
    });
    const { GET } = await import('./route');
    const res = await GET(
      new Request(
        `http://localhost/api/v1/workspaces/${WS_ID}/finance/instruments/projection?asOf=2026-08-15&reinvest=1&rollDay=184&inflation=4&horizonYears=10`
      ),
      { params: Promise.resolve({ wsId: WS_ID }) }
    );
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.hasHiddenConfidentialLots).toBe(false);
    expect(body.tiles.principal).toBe(500_000_000);
    expect(body.tiles.couponsPaid).toBe(17_500_000);
    expect(body.lotReturnSeries.length).toBeGreaterThan(200);
    expect(body.returnVsCoupons.crossoverDate).not.toBeNull();
    expect(
      body.scenarios.today.milestones.map((m: { years: number }) => m.years)
    ).toEqual([5, 10]);
    expect(body.scenarios.today.milestones[1].nominal).toBeGreaterThan(
      body.scenarios.noReinvest.milestones[1].nominal
    );
  });

  it('suppresses aggregate totals and charts when hidden confidential lots exist (§11.5)', async () => {
    mocks.privateRpc.mockResolvedValue({
      data: makePortfolio(true),
      error: null,
    });
    const { GET } = await import('./route');
    const res = await GET(
      new Request(
        `http://localhost/api/v1/workspaces/${WS_ID}/finance/instruments/projection?asOf=2026-08-15`
      ),
      { params: Promise.resolve({ wsId: WS_ID }) }
    );
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.hasHiddenConfidentialLots).toBe(true);
    expect(body.tiles).toBeNull();
    expect(body.lotReturnSeries).toBeNull();
    expect(body.returnVsCoupons).toBeNull();
    expect(body.scenarios).toBeNull();
    expect(
      body.lots.find((l: { lotId: string }) => l.lotId === LOT_CONF).isRedacted
    ).toBe(true);
  });

  it('supports reinvest toggle on /optimise and reports bestWithReinvest delta', async () => {
    mocks.privateRpc.mockResolvedValue({
      data: makePortfolio(false),
      error: null,
    });
    const { POST } = await import('../optimise/route');
    const res = await POST(
      new Request(
        `http://localhost/api/v1/workspaces/${WS_ID}/finance/instruments/optimise`,
        {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            from: '2026-08-15',
            horizon: '2028-08-15',
            alternative_rate: 4.0,
            reinvest: true,
            roll_day: 184,
            rate_offset: 0,
          }),
        }
      ),
      { params: Promise.resolve({ wsId: WS_ID }) }
    );
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.reinvest).toBe(true);
    expect(body.lots[0].bestWithReinvest).toBeTruthy();
    expect(body.lots[0].bestWithReinvest.terminalValue).toBeGreaterThanOrEqual(
      body.lots[0].bestSale.terminalValue
    );
    expect(typeof body.lots[0].bestWithReinvest.dateDeltaDays).toBe('number');
    expect(typeof body.lots[0].bestWithReinvest.valueDelta).toBe('number');
  });

  it('Finding 22: unpriceable expired lot returns 200 with per-lot error and suppresses incomplete tiles and scenarios', async () => {
    const { GET } = await import('./route');
    mocks.privateRpc.mockResolvedValueOnce({
      data: {
        products: [],
        series: [],
        rate_tables: [SYNTHETIC_TABLE],
        lots: [
          {
            id: LOT_SYN,
            product_id: PROD_ID,
            series_id: null,
            rate_table_id: TBL_ID,
            tier_index: 0,
            quantity: 1,
            face_value: 100_000_000,
            purchase_date: '2026-01-01',
            underlying_series: null,
            is_confidential: false,
            is_redacted: false,
            status: 'holding',
            coupons: [],
          },
          {
            id: LOT_CONF,
            product_id: PROD_ID,
            series_id: null,
            rate_table_id: TBL_ID,
            tier_index: 0,
            quantity: 1,
            face_value: 100_000_000,
            purchase_date: '2018-01-01', // expired beyond 1830-day band
            underlying_series: null,
            is_confidential: false,
            is_redacted: false,
            status: 'holding',
            coupons: [],
          },
        ],
        can_view_confidential: true,
        has_hidden_confidential_lots: false,
      },
      error: null,
    });

    const res = await GET(
      new Request('http://test/projection?asOf=2026-07-04'),
      { params: Promise.resolve({ wsId: WS_ID }) }
    );
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.hasUnpriceableLots).toBe(true);
    expect(body.tiles).toBeNull();
    expect(body.scenarios).toBeNull();
    expect(body.lots[0].error).toBeNull();
    expect(typeof body.lots[1].error).toBe('string');
  });

  it('Finding 23: multi-product projection produces identical scenarios regardless of table/lot ordering', async () => {
    const { GET } = await import('./route');
    const PROD_B = '16810000-0000-4000-8000-000000000299';
    const TBL_B = '16810000-0000-4000-8000-000000000399';
    const tableB = {
      ...SYNTHETIC_TABLE,
      id: TBL_B,
      product_id: PROD_B,
      bands: [{ band_index: 0, min_days: 1, max_days: 1830 }],
      tiers: [{ tier_index: 0, min_amount: 0, max_amount: null }],
      cells: [{ band_index: 0, tier_index: 0, annual_rate: 4.5 }],
    };
    const lotA = {
      id: LOT_SYN,
      product_id: PROD_ID,
      series_id: null,
      rate_table_id: TBL_ID,
      tier_index: 0,
      quantity: 2,
      face_value: 100_000_000,
      purchase_date: '2026-01-02',
      underlying_series: null,
      is_confidential: false,
      is_redacted: false,
      status: 'holding',
      coupons: [],
    };
    const lotB = {
      id: LOT_CONF,
      product_id: PROD_B,
      series_id: null,
      rate_table_id: TBL_B,
      tier_index: 0,
      quantity: 4,
      face_value: 50_000_000,
      purchase_date: '2026-01-02',
      underlying_series: null,
      is_confidential: false,
      is_redacted: false,
      status: 'holding',
      coupons: [],
    };

    mocks.privateRpc.mockResolvedValueOnce({
      data: {
        products: [],
        series: [],
        rate_tables: [SYNTHETIC_TABLE, tableB],
        lots: [lotA, lotB],
        can_view_confidential: true,
        has_hidden_confidential_lots: false,
      },
      error: null,
    });
    const resAB = await GET(
      new Request('http://test/projection?asOf=2026-04-01&horizonYears=5'),
      { params: Promise.resolve({ wsId: WS_ID }) }
    );
    const bodyAB = await resAB.json();

    mocks.privateRpc.mockResolvedValueOnce({
      data: {
        products: [],
        series: [],
        rate_tables: [tableB, SYNTHETIC_TABLE],
        lots: [lotB, lotA],
        can_view_confidential: true,
        has_hidden_confidential_lots: false,
      },
      error: null,
    });
    const resBA = await GET(
      new Request('http://test/projection?asOf=2026-04-01&horizonYears=5'),
      { params: Promise.resolve({ wsId: WS_ID }) }
    );
    const bodyBA = await resBA.json();

    expect(bodyAB.scenarios.today.milestones).toEqual(
      bodyBA.scenarios.today.milestones
    );
  });

  it('M2 Finding 5 (L-A1 coverage/mutant): /projection calls portfolio RPC with verified actor and consumes filtered set', async () => {
    const { GET } = await import('./route');
    mocks.privateRpc.mockResolvedValueOnce({
      data: {
        products: [],
        series: [],
        rate_tables: [SYNTHETIC_TABLE],
        lots: [],
        can_view_confidential: true,
        has_hidden_confidential_lots: false,
      },
      error: null,
    });
    const res = await GET(
      new Request('http://test/projection?asOf=2026-07-04'),
      { params: Promise.resolve({ wsId: WS_ID }) }
    );
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.lots).toEqual([]);
    expect(mocks.privateRpc).toHaveBeenCalledWith(
      'read_finance_instruments_portfolio',
      {
        p_ws_id: WS_ID,
        p_actor_id: '16810000-0000-4000-8000-000000000099',
        p_status: 'holding',
      }
    );
  });
});
