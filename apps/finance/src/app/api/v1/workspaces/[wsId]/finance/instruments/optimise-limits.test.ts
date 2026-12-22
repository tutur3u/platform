import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ rpc: vi.fn(), withoutPermission: vi.fn() }));

vi.mock('@tuturuuu/apis/finance/request-access', () => ({
  getFinanceRouteContext: async () => ({
    context: {
      normalizedWsId: WS_ID,
      permissions: { withoutPermission: mocks.withoutPermission },
      sbAdmin: { schema: () => ({ rpc: mocks.rpc }) },
      user: { id: 'viewer-1' },
    },
  }),
  hasAnyFinancePermission: (
    perms: { withoutPermission: (p: string) => boolean },
    ids: string[]
  ) => ids.some((id) => !perms.withoutPermission(id)),
  missingFinancePermissionResponse: () => new Response(null, { status: 403 }),
}));
vi.mock('@tuturuuu/finance-core/route-auth', () => ({
  resolveFinanceRouteAuthContext: async () => ({}),
}));

const WS_ID = '16810000-0000-4000-8000-000000000010';
const PRODUCT = '16810000-0000-4000-8000-000000000100';
const TABLE = '16810000-0000-4000-8000-000000000200';
const lotId = (n: number) =>
  `16810000-0000-4000-8000-${String(n).padStart(12, '0')}`;

function portfolio(lotCount: number, quantity = 3) {
  return {
    products: [],
    series: [],
    rate_tables: [
      {
        id: TABLE,
        product_id: PRODUCT,
        version: 1,
        effective_from: '2025-11-01',
        effective_to: null,
        status: 'active',
        bands: [
          { band_index: 0, min_days: 1, max_days: 183 },
          { band_index: 1, min_days: 184, max_days: 1830 },
        ],
        tiers: [{ tier_index: 0, min_amount: 0, max_amount: null }],
        cells: [
          { band_index: 0, tier_index: 0, annual_rate: 7.7 },
          { band_index: 1, tier_index: 0, annual_rate: 8.5 },
        ],
      },
    ],
    lots: Array.from({ length: lotCount }, (_, i) => ({
      id: lotId(i + 1),
      product_id: PRODUCT,
      series_id: null,
      rate_table_id: TABLE,
      tier_index: 0,
      quantity,
      face_value: 100_000_000,
      purchase_date: '2026-12-01',
      underlying_series: null,
      is_confidential: false,
      is_redacted: false,
      status: 'holding',
      coupons: [],
    })),
    can_view_confidential: false,
    has_hidden_confidential_lots: false,
  };
}

async function optimise(body: Record<string, unknown>) {
  const { POST } = await import('./optimise/route');
  const start = performance.now();
  const res = await POST(
    new Request('http://test/optimise', {
      method: 'POST',
      body: JSON.stringify({
        from: '2026-12-22',
        alternative_rate: 5,
        ...body,
      }),
    }),
    { params: Promise.resolve({ wsId: WS_ID }) }
  );
  return {
    status: res.status,
    body: await res.json(),
    elapsed: performance.now() - start,
  };
}

describe('optimise request limits for a view-only caller', () => {
  const previousFlag = process.env.ENABLE_FINANCE_INSTRUMENTS;

  beforeEach(() => {
    mocks.rpc.mockReset();
    mocks.withoutPermission.mockImplementation(
      (id: string) => id !== 'view_transactions'
    );
    process.env.ENABLE_FINANCE_INSTRUMENTS = 'true';
  });
  afterEach(() => {
    if (previousFlag === undefined) {
      delete process.env.ENABLE_FINANCE_INSTRUMENTS;
    } else process.env.ENABLE_FINANCE_INSTRUMENTS = previousFlag;
  });

  it.each([
    ['daily rolls for 40 years', { horizon: '2066-12-22', roll_day: 1 }],
    ['daily rolls for 10 years', { horizon: '2036-12-22', roll_day: 1 }],
    ['a horizon past 50 years', { horizon: '2076-12-23' }],
    [
      'a horizon past 50 years, reinvest off',
      { horizon: '2100-12-31', reinvest: false },
    ],
    ['a zero roll day', { horizon: '2027-12-31', roll_day: 0 }],
    ['a fractional roll day', { horizon: '2027-12-31', roll_day: 1.5 }],
    ['an oversized roll day', { horizon: '2027-12-31', roll_day: 3651 }],
  ])('refuses %s before reading the portfolio', async (_label, body) => {
    const res = await optimise({ reinvest: true, ...body });
    expect(res.status).toBe(400);
    expect(typeof res.body.message).toBe('string');
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it.each([
    ['reinvesting', { reinvest: true, roll_day: 30 }],
    ['a cash need', { cash_need: { amount: 1, date: '2027-01-04' } }],
    ['a rollover', { rollover_lot_id: lotId(1) }],
  ])('refuses too much work across many lots with %s', async (_label, body) => {
    mocks.rpc.mockResolvedValue({ data: portfolio(500), error: null });
    const res = await optimise({ horizon: '2066-12-22', ...body });
    expect(res.status).toBe(400);
    expect(res.body.message).toMatch(/too large to calculate/);
    expect(res.elapsed).toBeLessThan(100);
  });

  it('still plans 20 lots over 5 years with every option on', async () => {
    mocks.rpc.mockResolvedValue({ data: portfolio(20), error: null });
    const res = await optimise({
      horizon: '2031-12-22',
      reinvest: true,
      cash_need: { amount: 250_000_000, date: '2027-01-04' },
      rollover_lot_id: lotId(1),
    });
    expect(res.status).toBe(200);
    expect(res.body.lots).toHaveLength(20);
    expect(res.body.lots[0].bestWithReinvest).not.toBeNull();
    expect(res.body.totals.bestTerminalValue).toBeGreaterThan(0);
    expect(res.body.cashNeed.options).toHaveLength(20);
    expect(res.body.rollover.lotId).toBe(lotId(1));
  });

  it('answers a cash need fast for the largest allowed quantity', async () => {
    mocks.rpc.mockResolvedValue({ data: portfolio(20, 100_000), error: null });
    const body = {
      horizon: '2027-12-31',
      cash_need: { amount: 9_000_000_000_000_000, date: '2027-01-04' },
    };
    const runs = [await optimise(body), await optimise(body)];
    expect(runs[0]?.status).toBe(200);
    expect(Math.min(...runs.map((r) => r.elapsed))).toBeLessThan(100);
  });
});
