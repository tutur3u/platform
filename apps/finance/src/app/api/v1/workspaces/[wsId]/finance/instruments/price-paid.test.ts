import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ rpc: vi.fn() }));
const WS_ID = '16810000-0000-4000-8000-000000000010';
const LOT_ID = '16810000-0000-4000-8000-000000000301';
const PRODUCT_ID = '16810000-0000-4000-8000-000000000100';
const TABLE_ID = '16810000-0000-4000-8000-000000000200';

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

/** Three certificates; `extra` is what the database adds about the price. */
const portfolio = (extra: object) => ({
  can_view_confidential: true,
  has_hidden_confidential_lots: false,
  lots: [
    {
      coupons: [],
      disposals: [],
      face_value: 100_000_000,
      id: LOT_ID,
      is_confidential: false,
      is_redacted: false,
      product_id: PRODUCT_ID,
      purchase_date: '2026-06-01',
      quantity: 3,
      rate_table_id: TABLE_ID,
      series_id: null,
      status: 'holding',
      tier_index: 0,
      underlying_series: null,
      ...extra,
    },
  ],
  products: [
    {
      currency: 'VND',
      face_value: 100_000_000,
      id: PRODUCT_ID,
      issuer_name: 'Synthetic Bank',
      product_name: 'Synthetic CD',
    },
  ],
  rate_tables: [
    {
      bands: [{ band_index: 0, max_days: 1830, min_days: 1 }],
      cells: [{ annual_rate: 7.7, band_index: 0, tier_index: 0 }],
      effective_from: '2025-11-01',
      effective_to: null,
      id: TABLE_ID,
      product_id: PRODUCT_ID,
      status: 'active',
      tiers: [{ max_amount: null, min_amount: 0, tier_index: 0 }],
      version: 1,
    },
  ],
  series: [],
});

const params = { params: Promise.resolve({ wsId: WS_ID }) };

/** The three pages' figures for this portfolio. */
async function figures(extra: object) {
  mocks.rpc.mockResolvedValue({ data: portfolio(extra), error: null });
  const [value, projection, optimise] = await Promise.all([
    import('./value/route'),
    import('./projection/route'),
    import('./optimise/route'),
  ]);
  const answers = await Promise.all([
    value.GET(
      new Request(`http://test/value?on=2026-08-23&lotId=${LOT_ID}&curve=1`),
      params
    ),
    projection.GET(
      new Request('http://test/projection?asOf=2026-08-23&horizonYears=5'),
      params
    ),
    optimise.POST(
      new Request('http://test/optimise', {
        body: JSON.stringify({
          alternative_rate: 5,
          cash_need: { amount: 100_000_000, date: '2026-09-01' },
          from: '2026-08-23',
          horizon: '2027-06-30',
          rollover_lot_id: LOT_ID,
        }),
        method: 'POST',
      }),
      params
    ),
  ]);
  expect(answers.map(({ status }) => status)).toEqual([200, 200, 200]);
  const [priced, projected, planned] = await Promise.all(
    answers.map((answer) => answer.json())
  );
  return { planned, priced, projected };
}

beforeEach(() => {
  mocks.rpc.mockReset();
  vi.stubEnv('ENABLE_FINANCE_INSTRUMENTS', 'true');
});
afterEach(() => vi.unstubAllEnvs());

describe('a lot bought above face value', () => {
  it('is valued, projected and planned on the price paid', async () => {
    const paid = await figures({ price_per_certificate: 101_500_000 });
    const atFace = await figures({ price_per_certificate: null });

    // 83 days: 101,500,000 x 7.7% x 83/365, for three certificates.
    expect(paid.priced.lots[0].breakdown).toMatchObject({
      daysHeld: 83,
      principal: 304_500_000,
      proceeds: 304_500_000 + 3 * 1_777_223,
      tableReturn: 3 * 1_777_223,
    });
    expect(paid.priced.totals.principal).toBe(304_500_000);
    expect(paid.projected.tiles.principal).toBe(304_500_000);
    expect(paid.projected.lots[0].returnToDate).toBe(3 * 1_777_223);
    expect(paid.planned.lots[0].bestSale.terminalValue).toBeGreaterThan(
      atFace.planned.lots[0].bestSale.terminalValue + 4_500_000
    );
    // New certificates cost face value, so the dearer sale needs less added.
    expect(paid.planned.rollover.topUp).toBe(
      300_000_000 - 304_500_000 - 3 * 1_777_223
    );
  });

  it('gives the same figures without a price as before it could be stored', async () => {
    const before = await figures({});
    const atFace = await figures({
      price_per_certificate: null,
      tier_is_manual: false,
    });
    expect(atFace).toEqual(before);
    expect(before.priced.totals.principal).toBe(300_000_000);
    expect(before.priced.lots[0].breakdown.tableReturn).toBe(3 * 1_750_959);
  });
});
