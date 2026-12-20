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
const LOT_PUBLIC = '16810000-0000-4000-8000-000000000301';
const LOT_CONF = '16810000-0000-4000-8000-000000000302';

const SYNTHETIC_TABLE = {
  id: TBL_ID,
  product_id: PROD_ID,
  version: 1,
  effective_from: '2025-11-01',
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

describe('finance instruments value and optimise routes', () => {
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
        supabase: mocks.sbAdmin,
        user: { id: 'session-user-1' },
      },
    });
  });

  afterEach(() => {
    if (prevFlag === undefined) {
      delete process.env.ENABLE_FINANCE_INSTRUMENTS;
    } else {
      process.env.ENABLE_FINANCE_INSTRUMENTS = prevFlag;
    }
  });

  it('returns 404 when ENABLE_FINANCE_INSTRUMENTS is off', async () => {
    delete process.env.ENABLE_FINANCE_INSTRUMENTS;
    const { GET } = await import('./value/route');
    const { POST } = await import('./optimise/route');

    const vRes = await GET(new Request('http://test/value?on=2026-07-04'), {
      params: Promise.resolve({ wsId: WS_ID }),
    });
    const oRes = await POST(
      new Request('http://test/optimise', {
        method: 'POST',
        body: JSON.stringify({ horizon: '2027-02-01', alternative_rate: 5 }),
      }),
      { params: Promise.resolve({ wsId: WS_ID }) }
    );
    expect(vRes.status).toBe(404);
    expect(oRes.status).toBe(404);
  });

  it('computes exact đồng valuation and sets totals=null when a confidential lot is redacted (§11.5)', async () => {
    const { GET } = await import('./value/route');
    mocks.privateRpc.mockResolvedValueOnce({
      data: {
        products: [],
        series: [],
        rate_tables: [SYNTHETIC_TABLE],
        lots: [
          {
            id: LOT_PUBLIC,
            product_id: PROD_ID,
            series_id: null,
            rate_table_id: TBL_ID,
            tier_index: 1,
            quantity: 3,
            face_value: 100_000_000,
            purchase_date: '2026-01-01',
            underlying_series: 'C.SYN.CMB.2026.101.000',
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
            tier_index: null,
            quantity: null,
            face_value: null,
            purchase_date: '2026-01-01',
            underlying_series: null,
            is_confidential: true,
            is_redacted: true,
            status: 'holding',
            coupons: [],
          },
        ],
        can_view_confidential: false,
        has_hidden_confidential_lots: true,
      },
      error: null,
    });

    const res = await GET(
      new Request('http://test/value?on=2026-07-04&curve=1'),
      { params: Promise.resolve({ wsId: WS_ID }) }
    );
    expect(res.status).toBe(200);
    const body = await res.json();
    // Totals MUST be null because a confidential lot is hidden (§11.5)
    expect(body.hasHiddenConfidentialLots).toBe(true);
    expect(body.totals).toBeNull();
    // Public lot matches exact day-184 model.py value: 3 * 4,587,397 = 13,762,191
    expect(body.lots[0].breakdown.tableReturn).toBe(13_762_191);
    expect(body.lots[0].payoffCurve.length).toBeGreaterThan(10);
    // Confidential lot hides quantity, tier, breakdown, rateChanges, payoffCurve
    expect(body.lots[1].isRedacted).toBe(true);
    expect(body.lots[1].quantity).toBeNull();
    expect(body.lots[1].tierIndex).toBeNull();
    expect(body.lots[1].breakdown).toBeNull();
    expect(body.lots[1].payoffCurve).toBeNull();
  });

  it('returns 404 for invisible (non-whitelisted) lot and hides optimiser totals when confidential lot is hidden', async () => {
    const { GET } = await import('./value/route');
    const { POST } = await import('./optimise/route');

    // Non-whitelisted wallet makes lot absent from portfolio read -> 404 on lotId filter
    mocks.privateRpc.mockResolvedValueOnce({
      data: {
        products: [],
        series: [],
        rate_tables: [],
        lots: [],
        can_view_confidential: false,
        has_hidden_confidential_lots: false,
      },
      error: null,
    });
    const invisibleRes = await GET(
      new Request(`http://test/value?on=2026-07-04&lotId=${LOT_PUBLIC}`),
      { params: Promise.resolve({ wsId: WS_ID }) }
    );
    expect(invisibleRes.status).toBe(404);

    // Optimiser hides totals when has_hidden_confidential_lots is true
    mocks.privateRpc.mockResolvedValueOnce({
      data: {
        products: [],
        series: [],
        rate_tables: [SYNTHETIC_TABLE],
        lots: [
          {
            id: LOT_PUBLIC,
            product_id: PROD_ID,
            series_id: null,
            rate_table_id: TBL_ID,
            tier_index: 1,
            quantity: 3,
            face_value: 100_000_000,
            purchase_date: '2026-01-01',
            underlying_series: 'C.SYN.CMB.2026.101.000',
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
            tier_index: null,
            quantity: null,
            face_value: null,
            purchase_date: '2026-01-01',
            underlying_series: null,
            is_confidential: true,
            is_redacted: true,
            status: 'holding',
            coupons: [],
          },
        ],
        can_view_confidential: false,
        has_hidden_confidential_lots: true,
      },
      error: null,
    });

    const optRes = await POST(
      new Request('http://test/optimise', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          from: '2026-12-19',
          horizon: '2027-12-31',
          alternative_rate: 5.0,
        }),
      }),
      { params: Promise.resolve({ wsId: WS_ID }) }
    );
    expect(optRes.status).toBe(200);
    const optBody = await optRes.json();
    expect(optBody.totals).toBeNull();
    // Hand verification on SYNTHETIC_TABLE (3x100M, bought 2026-01-01, alt 5.0%, horizon 2027-12-31 = day 729):
    // - Day 389 (9.1%): 3 * roundHalfUp(100M * 910 * 389 / 3,650,000) = 29,095,068; proceeds = 329,095,068;
    //   grown 340d at 5.0% -> 329,095,068 * 3,820,000 / 3,650,000 = 344,422,783 VND.
    // - Day 729 (8.0%): 3 * roundHalfUp(100M * 800 * 729 / 3,650,000) = 47,934,246; proceeds = 347,934,246 VND.
    // Band 2 (8.0%) beats alternative_rate (5.0%) by +3.0 pp over 340d, recovering the day-390 cliff by +3,511,463 VND.
    expect(optBody.lots[0].bestSale.daysHeld).toBe(729);
    expect(optBody.lots[0].bestSale.terminalValue).toBe(347_934_246);
    expect(optBody.lots[1].isRedacted).toBe(true);
    expect(optBody.lots[1].bestSale).toBeNull();
  });

  it('Finding 10: GET /value?lotId&quantity=1 quotes exactly one certificate preserving pinned tier', async () => {
    const valRoute = await import('./value/route');
    mocks.privateRpc.mockResolvedValueOnce({
      data: {
        products: [],
        series: [],
        rate_tables: [SYNTHETIC_TABLE],
        lots: [
          {
            id: LOT_PUBLIC,
            product_id: PROD_ID,
            series_id: null,
            rate_table_id: TBL_ID,
            tier_index: 1,
            quantity: 3,
            face_value: 100_000_000,
            purchase_date: '2026-01-01',
            underlying_series: 'C.SYN.CMB.2026.101.000',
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

    const res = await valRoute.GET(
      new Request(
        `http://test/value?on=2026-07-04&lotId=${LOT_PUBLIC}&quantity=1`
      ),
      { params: Promise.resolve({ wsId: WS_ID }) }
    );
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.lots).toHaveLength(1);
    expect(body.lots[0].quantity).toBe(1);
    expect(body.lots[0].breakdown.principal).toBe(100_000_000);
    expect(body.lots[0].tierIndex).toBe(1);
  });

  it('Finding 21: cashNeed.shortfall is null when hidden confidential lots exist', async () => {
    const optRoute = await import('./optimise/route');
    mocks.privateRpc.mockResolvedValueOnce({
      data: {
        products: [],
        series: [],
        rate_tables: [SYNTHETIC_TABLE],
        lots: [
          {
            id: LOT_PUBLIC,
            product_id: PROD_ID,
            series_id: null,
            rate_table_id: TBL_ID,
            tier_index: 0,
            quantity: 3,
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
            rate_table_id: null,
            tier_index: null,
            quantity: null,
            face_value: null,
            purchase_date: '2026-01-01',
            underlying_series: null,
            is_confidential: true,
            is_redacted: true,
            status: 'holding',
            coupons: [],
          },
        ],
        can_view_confidential: false,
        has_hidden_confidential_lots: true,
      },
      error: null,
    });

    const res = await optRoute.POST(
      new Request('http://test/optimise', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          from: '2026-07-04',
          horizon: '2027-12-31',
          alternative_rate: 5.0,
          cash_need: { amount: 250_000_000, date: '2026-07-04' },
        }),
      }),
      { params: Promise.resolve({ wsId: WS_ID }) }
    );
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.totals).toBeNull();
    expect(body.cashNeed.incompleteDueToConfidentialLots).toBe(true);
    expect(body.cashNeed.shortfall).toBeNull();
    expect(body.cashNeed.options.length).toBeGreaterThanOrEqual(1);
  });

  it('Finding 22: unpriceable expired lot reports per-lot error and suppresses incomplete totals in /value and /optimise', async () => {
    const valRoute = await import('./value/route');
    const optRoute = await import('./optimise/route');

    const payload = {
      products: [],
      series: [],
      rate_tables: [SYNTHETIC_TABLE],
      lots: [
        {
          id: LOT_PUBLIC,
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
          purchase_date: '2018-01-01', // > 1830 days before 2026-07-04 -> past final band
          underlying_series: null,
          is_confidential: false,
          is_redacted: false,
          status: 'holding',
          coupons: [],
        },
      ],
      can_view_confidential: true,
      has_hidden_confidential_lots: false,
    };

    mocks.privateRpc.mockResolvedValueOnce({ data: payload, error: null });
    const valRes = await valRoute.GET(
      new Request('http://test/value?on=2026-07-04'),
      { params: Promise.resolve({ wsId: WS_ID }) }
    );
    expect(valRes.status).toBe(200);
    const valBody = await valRes.json();
    expect(valBody.hasUnpriceableLots).toBe(true);
    expect(valBody.totals).toBeNull();
    expect(valBody.lots[0].breakdown).not.toBeNull();
    expect(valBody.lots[1].breakdown).toBeNull();
    expect(typeof valBody.lots[1].error).toBe('string');

    mocks.privateRpc.mockResolvedValueOnce({ data: payload, error: null });
    const optRes = await optRoute.POST(
      new Request('http://test/optimise', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          from: '2026-07-04',
          horizon: '2027-12-31',
          alternative_rate: 5.0,
        }),
      }),
      { params: Promise.resolve({ wsId: WS_ID }) }
    );
    expect(optRes.status).toBe(200);
    const optBody = await optRes.json();
    expect(optBody.hasUnpriceableLots).toBe(true);
    expect(optBody.totals).toBeNull();
    expect(optBody.lots[1].bestSale).toBeNull();
    expect(typeof optBody.lots[1].error).toBe('string');
  });

  it('M2 Finding 5 (L-A1 coverage/mutant): /value and /optimise call portfolio RPC with verified actor and consume filtered set', async () => {
    const valRoute = await import('./value/route');
    const optRoute = await import('./optimise/route');
    const filteredPortfolio = {
      products: [],
      series: [],
      rate_tables: [SYNTHETIC_TABLE],
      lots: [],
      can_view_confidential: true,
      has_hidden_confidential_lots: false,
    };

    mocks.privateRpc.mockResolvedValueOnce({
      data: filteredPortfolio,
      error: null,
    });
    const valRes = await valRoute.GET(
      new Request(`http://test/value?on=2026-07-04&lotId=${LOT_CONF}`),
      { params: Promise.resolve({ wsId: WS_ID }) }
    );
    expect(valRes.status).toBe(404);

    mocks.privateRpc.mockResolvedValueOnce({
      data: filteredPortfolio,
      error: null,
    });
    const optRes = await optRoute.POST(
      new Request('http://test/optimise', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          from: '2026-07-04',
          horizon: '2027-12-31',
          alternative_rate: 5.0,
        }),
      }),
      { params: Promise.resolve({ wsId: WS_ID }) }
    );
    expect(optRes.status).toBe(200);
    const optBody = await optRes.json();
    expect(optBody.lots).toEqual([]);
    expect(mocks.privateRpc).toHaveBeenCalledWith(
      'read_finance_instruments_portfolio',
      { p_ws_id: WS_ID, p_actor_id: 'session-user-1', p_status: 'holding' }
    );
  });
});
