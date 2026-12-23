import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  getFinanceRouteContext: vi.fn(),
  rpc: vi.fn(),
  timezone: vi.fn(),
}));

vi.mock('@tuturuuu/apis/finance/request-access', () => ({
  getFinanceRouteContext: mocks.getFinanceRouteContext,
  hasAnyFinancePermission: (
    perms: { withoutPermission: (p: string) => boolean },
    ids: string[]
  ) => ids.some((id) => !perms.withoutPermission(id)),
  missingFinancePermissionResponse: () => new Response(null, { status: 403 }),
}));
vi.mock('@tuturuuu/finance-core/route-auth', () => ({
  resolveFinanceRouteAuthContext: async () => ({}),
}));

const id = (n: number) =>
  `16810000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const WS_ID = id(10);
const PRODUCT = id(100);

function table(
  n: number,
  from: string,
  to: string | null,
  rate: number,
  extra: Record<string, unknown> = {}
) {
  return {
    bands: [{ band_index: 0, max_days: 1830, min_days: 1 }],
    cells: [{ annual_rate: rate, band_index: 0, tier_index: 0 }],
    effective_from: from,
    effective_to: to,
    id: id(n),
    product_id: PRODUCT,
    status: 'active',
    tiers: [{ max_amount: null, min_amount: 0, tier_index: 0 }],
    version: n,
    ...extra,
  };
}

function lot(n: number, quantity = 3, extra: Record<string, unknown> = {}) {
  return {
    coupons: [],
    face_value: 100_000_000,
    id: id(n),
    is_confidential: false,
    is_redacted: false,
    product_id: PRODUCT,
    purchase_date: '2026-06-01',
    quantity,
    rate_table_id: id(201),
    series_id: null,
    status: 'holding',
    tier_index: 0,
    underlying_series: null,
    ...extra,
  };
}

const PLAIN = table(201, '2026-01-01', null, 8);

function holds(
  lots: ReturnType<typeof lot>[],
  rate_tables: ReturnType<typeof table>[] = [PLAIN]
) {
  mocks.rpc.mockResolvedValue({
    data: {
      can_view_confidential: true,
      has_hidden_confidential_lots: false,
      lots,
      products: [],
      rate_tables,
      series: [],
    },
    error: null,
  });
}

function grant(...permissions: string[]) {
  const query = { eq: () => query, maybeSingle: mocks.timezone };
  mocks.getFinanceRouteContext.mockResolvedValue({
    context: {
      normalizedWsId: WS_ID,
      permissions: {
        withoutPermission: (p: string) => !permissions.includes(p),
      },
      sbAdmin: {
        from: () => ({ select: () => query }),
        schema: () => ({ rpc: mocks.rpc }),
      },
      user: { id: id(1) },
    },
  });
}

const params = { params: Promise.resolve({ wsId: WS_ID }) };
const value = async (query = '') =>
  (await import('./value/route')).GET(
    new Request(`http://test/value${query}`),
    params
  );
const projection = async (query = '') =>
  (await import('./projection/route')).GET(
    new Request(`http://test/projection${query}`),
    params
  );
const optimise = async (body: Record<string, unknown>) =>
  (await import('./optimise/route')).POST(
    new Request('http://test/optimise', {
      body: JSON.stringify({
        alternative_rate: 5,
        horizon: '2028-12-31',
        ...body,
      }),
      method: 'POST',
    }),
    params
  );

describe('instrument calculations', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime('2026-12-21T18:30:00Z');
    vi.stubEnv('ENABLE_FINANCE_INSTRUMENTS', 'true');
    mocks.timezone.mockResolvedValue({ data: null, error: null });
    grant('view_transactions');
    holds([lot(301)]);
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  const routes = [
    ['value', () => value()],
    ['projection', () => projection()],
    ['optimise', () => optimise({})],
  ] as const;

  it.each(routes)('%s refuses callers it should', async (_name, call) => {
    grant();
    expect((await call()).status).toBe(403);
    for (const status of [401, 404]) {
      mocks.getFinanceRouteContext.mockResolvedValue({
        response: new Response(null, { status }),
      });
      expect((await call()).status).toBe(status);
      expect(mocks.getFinanceRouteContext.mock.lastCall?.[1]).toBe(WS_ID);
    }
    vi.stubEnv('ENABLE_FINANCE_INSTRUMENTS', 'TRUE');
    mocks.getFinanceRouteContext.mockClear();
    expect((await call()).status).toBe(404);
    expect(mocks.getFinanceRouteContext).not.toHaveBeenCalled();
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it.each([
    ['America/New_York', '2026-12-21'],
    ['Asia/Ho_Chi_Minh', '2026-12-22'],
    ['auto', '2026-12-22'],
    ['Not/AZone', '2026-12-22'],
    [null, '2026-12-22'],
  ])('takes today from the workspace time zone %s', async (zone, today) => {
    mocks.timezone.mockResolvedValue({ data: { timezone: zone }, error: null });
    expect((await (await value()).json()).asOf).toBe(today);
    expect((await (await projection()).json()).asOf).toBe(today);
    expect((await (await optimise({})).json()).from).toBe(today);
  });

  it('prices on the bank calendar when the time zone cannot be read', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    mocks.timezone.mockResolvedValue({ data: null, error: { code: 'XX' } });
    const body = await (await value()).json();
    expect(body.asOf).toBe('2026-12-22');
    expect(body.lots[0].breakdown.daysHeld).toBe(204);
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it('refuses rates it would have to round', async () => {
    for (const body of [
      { alternative_rate: 5.005 },
      { rate_offset: 0.125, reinvest: true },
    ]) {
      expect((await optimise(body)).status).toBe(400);
    }
    for (const query of ['?inflation=4.005', '?rateOffset=-0.125']) {
      expect((await projection(query)).status).toBe(400);
    }
    expect((await optimise({ alternative_rate: 5.07 })).status).toBe(200);
    expect((await projection('?inflation=4.25')).status).toBe(200);
    expect((await value('?on=2027-02-31')).status).toBe(400);
  });

  it('reinvests on the table in force, not one entered for later', async () => {
    const current = table(201, '2026-01-01', '2027-05-31', 8, {
      status: 'superseded',
    });
    const upcoming = table(202, '2027-06-01', null, 2);
    const plan = async (tables: ReturnType<typeof table>[]) => {
      holds([lot(301)], tables);
      const optimised = await optimise({
        reinvest: true,
        rollover_lot_id: id(301),
      });
      const projected = await projection('?horizonYears=5');
      return {
        projected: (await projected.json()).scenarios.today.milestones,
        rollover: (await optimised.json()).rollover,
      };
    };
    const expected = await plan([PLAIN]);
    expect(expected.rollover).not.toBeNull();
    expect(await plan([upcoming, current])).toEqual(expected);
    expect(await plan([current, upcoming])).toEqual(expected);
  });

  it('keeps the plan when only the rollover cannot be compared', async () => {
    // The table in force has no tier for a purchase this small.
    const bigTicket = table(202, '2026-07-01', null, 9, {
      tiers: [{ max_amount: null, min_amount: 900_000_000, tier_index: 0 }],
    });
    const old = table(201, '2026-01-01', '2026-06-30', 8);
    holds([lot(301)], [bigTicket, old]);
    const res = await optimise({ rollover_lot_id: id(301) });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.rollover).toBeNull();
    expect(typeof body.rolloverError).toBe('string');
    expect(body.lots[0].bestSale.terminalValue).toBeGreaterThan(300_000_000);

    const charts = await projection();
    expect(charts.status).toBe(200);
    const projected = await charts.json();
    expect(projected.chartsUnavailable).toBe('uncomputable');
    expect(projected.scenarios).toBeNull();
    expect(projected.lotReturnSeries).toBeNull();
    expect(projected.tiles.principal).toBe(300_000_000);
  });

  it('leaves out charts too large to calculate but keeps the figures', async () => {
    holds(Array.from({ length: 1_000 }, (_, i) => lot(1_000 + i, 1)));
    const res = await projection('?horizonYears=50&rollDay=1');
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.chartsUnavailable).toBe('too_large');
    expect(body.scenarios).toBeNull();
    expect(body.returnVsCoupons).toBeNull();
    expect(body.lots).toHaveLength(1_000);
    expect(body.tiles.principal).toBe(100_000_000_000);

    holds([lot(301)]);
    const small = await (await projection('?horizonYears=50')).json();
    expect(small.chartsUnavailable).toBeNull();
    expect(small.scenarios).not.toBeNull();
  });
});
