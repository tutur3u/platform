import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ rpc: vi.fn() }));
const id = (n: number) =>
  `16810000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const [WS_ID, PRODUCT, YEN, TABLE, PURCHASE] = [
  id(10),
  id(100),
  id(101),
  id(200),
  id(400),
];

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

const lot = (n: number, extra: object = {}) => ({
  coupons: [],
  disposals: [],
  face_value: 100_000_000,
  id: id(n),
  is_confidential: false,
  is_redacted: false,
  product_id: PRODUCT,
  purchase_date: '2026-01-01',
  purchase_id: PURCHASE,
  quantity: 1,
  rate_table_id: TABLE,
  series_id: null,
  status: 'holding',
  tier_index: 0,
  underlying_series: null,
  ...extra,
});
const product = (productId: string, currency: string) => ({
  currency,
  face_value: 100_000_000,
  id: productId,
  issuer_name: 'Synthetic Bank',
  product_name: 'Synthetic CD',
});
// 7.3% for 100 days, then 3.65%: 20,000 and 10,000 a day for one certificate.
const portfolio = (lots: object[]) => ({
  can_view_confidential: true,
  has_hidden_confidential_lots: false,
  lots,
  products: [product(PRODUCT, 'VND'), product(YEN, 'JPY')],
  rate_tables: [
    {
      bands: [
        { band_index: 0, max_days: 100, min_days: 1 },
        { band_index: 1, max_days: 365, min_days: 101 },
      ],
      cells: [
        { annual_rate: 7.3, band_index: 0, tier_index: 0 },
        { annual_rate: 3.65, band_index: 1, tier_index: 0 },
      ],
      effective_from: '2025-11-01',
      effective_to: null,
      id: TABLE,
      product_id: PRODUCT,
      status: 'active',
      tiers: [{ max_amount: null, min_amount: 0, tier_index: 0 }],
      version: 1,
    },
  ],
  series: [],
});

async function value(lots: object[], query = '') {
  mocks.rpc.mockResolvedValue({ data: portfolio(lots), error: null });
  const { GET } = await import('./value/route');
  const res = await GET(
    new Request(`http://test/value?on=2026-01-11${query}`),
    { params: Promise.resolve({ wsId: WS_ID }) }
  );
  expect(res.status).toBe(200);
  return res.json();
}
const purchases = async (lots: object[], query?: string) =>
  (await value(lots, query)).purchases;

beforeEach(() => {
  mocks.rpc.mockReset();
  vi.stubEnv('ENABLE_FINANCE_INSTRUMENTS', 'true');
});
afterEach(() => vi.unstubAllEnvs());

const coupon = {
  amount: 50_000,
  amount_per_certificate: 50_000,
  id: id(501),
  pay_date: '2026-01-05',
  quantity_held: 1,
  status: 'received',
};

describe('the lots bought together', () => {
  it('are added up, with the earnings around the next rate change', async () => {
    const [purchase, ...others] = await purchases([
      lot(301, { coupons: [coupon] }),
      lot(302, { quantity: 2 }),
    ]);
    expect(others).toEqual([]);
    expect(purchase).toEqual({
      currency: 'VND',
      lotIds: [id(301), id(302)],
      nextRateChange: {
        date: '2026-04-12',
        dayBefore: '2026-04-11',
        earnedDayBefore: 3 * 100 * 20_000,
        earnedOnDate: 3 * 101 * 10_000,
        kind: 'drop',
      },
      noTotals: null,
      purchaseId: PURCHASE,
      totals: {
        couponsPaid: 50_000,
        earned: 600_000,
        paid: 300_000_000,
        saleValue: 300_550_000,
      },
    });
  });

  it('follow the price paid', async () => {
    const [purchase] = await purchases([
      lot(301, { price_per_certificate: 200_000_000 }),
    ]);
    expect(purchase.totals).toMatchObject({ earned: 400_000, paid: 200_000_000 });
  });

  it('are a purchase each when they were entered by themselves', async () => {
    const found = await purchases([
      lot(301, { purchase_id: null }),
      lot(302, { purchase_id: undefined }),
      lot(303),
    ]);
    expect(found.map((p: { purchaseId: string }) => p.purchaseId)).toEqual([
      id(301),
      id(302),
      PURCHASE,
    ]);
  });

  it('change on the first day any of them does', async () => {
    const [purchase] = await purchases([
      lot(301, { purchase_date: '2026-01-03' }),
      lot(302),
    ]);
    expect(purchase.nextRateChange).toMatchObject({
      date: '2026-04-12',
      earnedDayBefore: 98 * 20_000 + 100 * 20_000,
      earnedOnDate: 99 * 20_000 + 101 * 10_000,
    });
  });

  it('have no next change after the last one', async () => {
    const [purchase] = await purchases([
      lot(301, { purchase_date: '2025-06-01' }),
    ]);
    expect(purchase.totals).not.toBeNull();
    expect(purchase.nextRateChange).toBeNull();
  });
});

describe('a purchase has no totals', () => {
  it.each([
    ['a line is hidden', 'hidden', { is_confidential: true, is_redacted: true }],
    ['a line is missing here', 'hidden', { purchase_has_hidden_lines: true }],
    ['a line has no rate table', 'unpriceable', { rate_table_id: null }],
    ['a line is past its last day', 'unpriceable', {
      purchase_date: '2024-01-01',
    }],
    ['a line is in another currency', 'mixed_currencies', { product_id: YEN }],
  ])('when %s', async (_when, noTotals, extra) => {
    const [purchase, other] = await purchases([
      lot(301),
      lot(302, extra),
      lot(303, { purchase_id: null }),
    ]);
    expect(purchase).toMatchObject({
      lotIds: [id(301), id(302)],
      nextRateChange: null,
      noTotals,
      totals: null,
    });
    // Another purchase keeps its own.
    expect(other.totals).not.toBeNull();
  });

  it('when only one of its lots was asked for', async () => {
    expect(await purchases([lot(301), lot(302)], `&lotId=${id(301)}`)).toBeNull();
  });
});
