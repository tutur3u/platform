import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  buildLotCoupons,
  type DbCouponRow,
  type DbLotRow,
} from './portfolio-math';

const mocks = vi.hoisted(() => ({ rpc: vi.fn() }));

vi.mock('@tuturuuu/apis/finance/request-access', () => ({
  getFinanceRouteContext: async () => ({
    context: {
      normalizedWsId: 'ws',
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

/** The bank paid 11 for 4 certificates; one was sold after that. */
const COUPON: DbCouponRow = {
  amount: 11,
  amount_per_certificate: 2,
  id: 'coupon',
  pay_date: '2026-03-10',
  quantity_held: 4,
  status: 'received',
};
const LOT: DbLotRow = {
  coupons: [COUPON],
  face_value: 1000,
  id: 'lot',
  is_confidential: false,
  is_redacted: false,
  product_id: 'product',
  purchase_date: '2026-01-10',
  quantity: 3,
  rate_table_id: 'table',
  series_id: null,
  status: 'holding',
  tier_index: 0,
  underlying_series: null,
};

async function value(query: string) {
  mocks.rpc.mockResolvedValue({
    data: {
      can_view_confidential: true,
      has_hidden_confidential_lots: false,
      lots: [LOT],
      products: [{ currency: 'VND', id: 'product' }],
      rate_tables: [
        {
          bands: [{ band_index: 0, max_days: 1830, min_days: 1 }],
          cells: [{ annual_rate: 0, band_index: 0, tier_index: 0 }],
          effective_from: '2025-01-01',
          effective_to: null,
          id: 'table',
          product_id: 'product',
          status: 'active',
          tiers: [{ max_amount: null, min_amount: 0, tier_index: 0 }],
          version: 1,
        },
      ],
      series: [],
    },
    error: null,
  });
  const { GET } = await import('./value/route');
  const res = await GET(
    new Request(`http://test/value?on=2026-04-02&lotId=lot${query}`),
    { params: Promise.resolve({ wsId: 'ws' }) }
  );
  return (await res.json()).lots[0];
}

beforeEach(() => vi.stubEnv('ENABLE_FINANCE_INSTRUMENTS', 'true'));
afterEach(() => vi.unstubAllEnvs());

describe('a coupon entered as a total', () => {
  it('knows what the total leaves over', () => {
    const [coupon] = buildLotCoupons(LOT, new Map(), '2026-04-02', false);
    expect(coupon).toEqual({
      amountPerCertificate: 2,
      payDate: '2026-03-10',
      remainder: 3,
    });
  });

  it('has nothing over when the database does not say the total', () => {
    const { amount: _, quantity_held: __, ...old } = COUPON;
    const [coupon] = buildLotCoupons(
      { ...LOT, coupons: [old] },
      new Map(),
      '2026-04-02',
      false
    );
    expect(coupon).toEqual({ amountPerCertificate: 2, payDate: '2026-03-10' });
  });

  it('is deducted in full when the lot is sold whole', async () => {
    const lot = await value('&curve=1');
    expect(lot.breakdown.couponsNetted).toBe(9);
    expect(lot.breakdown.proceeds).toBe(2991);
    expect(lot.payoffCurve.at(-1).proceeds).toBe(2991);
  });

  it('leaves the rest with the certificates that are kept', async () => {
    const lot = await value('&quantity=1&curve=1');
    expect(lot.breakdown.couponsNetted).toBe(2);
    expect(lot.breakdown.proceeds).toBe(998);
    expect(lot.payoffCurve.at(-1).proceeds).toBe(998);
  });
});
