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
const WS_ID = id(10);
const PRODUCT = id(100);
const [OLD, NEW, DRAFT, ONE_TIER] = [id(201), id(202), id(203), id(204)];

type Row = Record<string, number | string | null>;
let rows: Record<string, Row[]>;
let broken: string | null;
let reads: Array<{ filters: Record<string, string>; table: string }>;

/** Answers like the database: only the rows that match every filter. */
function table(name: string) {
  const filters: Record<string, string> = {};
  const answer = () => {
    reads.push({ filters, table: name });
    if (broken === name) {
      return { data: null, error: { code: '57014', message: 'internal' } };
    }
    const data = (rows[name] ?? []).filter((row) =>
      Object.entries(filters).every(([column, value]) => row[column] === value)
    );
    return { data, error: null };
  };
  const query = {
    eq: (column: string, value: string) => {
      filters[column] = value;
      return query;
    },
    maybeSingle: async () => {
      const { data, error } = answer();
      return { data: data?.[0] ?? null, error };
    },
    select: () => query,
    then: (done: (value: unknown) => unknown) =>
      Promise.resolve(answer()).then(done),
  };
  return query;
}

const rateTable = (
  tableId: string,
  version: number,
  status: string,
  from: string,
  to: string | null
): Row => ({
  effective_from: from,
  effective_to: to,
  id: tableId,
  product_id: PRODUCT,
  status,
  version,
  ws_id: WS_ID,
});
const tier = (tableId: string, tierIndex: number): Row => ({
  table_id: tableId,
  tier_index: tierIndex,
  ws_id: WS_ID,
});

async function add(extra: Record<string, unknown> = {}) {
  const { POST } = await import('./lots/route.js');
  return POST(
    new Request('http://test/lots', {
      body: JSON.stringify({
        id: id(300),
        product_id: PRODUCT,
        purchase_date: '2026-06-01',
        quantity: 3,
        ...extra,
      }),
      headers: { 'content-type': 'application/json' },
      method: 'POST',
    }),
    { params: Promise.resolve({ wsId: WS_ID }) }
  );
}
const sent = () => mocks.rpc.mock.calls[0]?.[1] as Record<string, unknown>;

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv('ENABLE_FINANCE_INSTRUMENTS', 'true');
  broken = null;
  reads = [];
  rows = {
    finance_instrument_products: [
      { currency: 'VND', id: PRODUCT, ws_id: WS_ID },
    ],
    finance_rate_table_tiers: [
      tier(OLD, 0),
      tier(NEW, 0),
      tier(NEW, 1),
      tier(DRAFT, 0),
      tier(DRAFT, 1),
      tier(ONE_TIER, 0),
    ],
    finance_rate_tables: [
      rateTable(OLD, 1, 'superseded', '2025-01-01', '2026-05-31'),
      rateTable(NEW, 2, 'active', '2026-06-01', null),
      rateTable(DRAFT, 3, 'draft', '2026-01-01', null),
    ],
  };
  mocks.rpc.mockResolvedValue({ data: { id: id(300) }, error: null });
  mocks.getFinanceRouteContext.mockResolvedValue({
    context: {
      normalizedWsId: WS_ID,
      permissions: { withoutPermission: () => false },
      sbAdmin: {
        from: table,
        schema: () => ({ from: table, rpc: mocks.rpc }),
      },
      user: { id: id(1) },
    },
  });
});
afterEach(() => vi.unstubAllEnvs());

describe('the price paid', () => {
  it('reaches the database as the total, with the chosen tier', async () => {
    const res = await add({ price_paid: 304_500_000, tier_index: 0 });
    expect(res.status).toBe(201);
    expect(sent()).toMatchObject({
      p_price_paid: 304_500_000,
      p_tier_index: 0,
    });
  });

  it('is not named when left out, so today’s database accepts the call', async () => {
    await add({ purchase_date: '2026-05-01' });
    await add({
      price_paid: null,
      purchase_date: '2026-05-01',
      tier_index: null,
    });
    for (const [, args] of mocks.rpc.mock.calls) {
      expect(args).not.toHaveProperty('p_price_paid');
      expect(args).not.toHaveProperty('p_tier_index');
    }
    expect(mocks.rpc).toHaveBeenCalledTimes(2);
  });

  it('must divide evenly by the quantity', async () => {
    const res = await add({ price_paid: 304_500_001, tier_index: 0 });
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.code).toBe('price_paid_uneven');
    expect(body.message).toContain('separate lots');
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it.each([0, -3, 1.5, 'x', Number.MAX_SAFE_INTEGER + 1])(
    'is refused as %s',
    async (price) => {
      expect((await add({ price_paid: price, tier_index: 0 })).status).toBe(
        400
      );
      expect(mocks.rpc).not.toHaveBeenCalled();
    }
  );

  it('keeps the database’s own refusal readable', async () => {
    const message =
      'Price paid must divide evenly by the quantity; enter certificates with different prices as separate lots';
    mocks.rpc.mockResolvedValue({
      data: null,
      error: { code: '22023', message },
    });
    const res = await add({ tier_index: 0 });
    expect(res.status).toBe(400);
    expect((await res.json()).message).toBe(message);
  });

  it.each([
    [{ price_paid: 3, tier_index: 0 }, 'cannot be saved yet'],
    [{ purchase_date: '2026-05-01' }, 'not yet migrated'],
  ])('says so when the database cannot take it', async (extra, said) => {
    mocks.rpc.mockResolvedValue({
      data: null,
      error: { code: 'PGRST202', message: 'Could not find the function' },
    });
    const res = await add(extra);
    expect(res.status).toBe(503);
    expect((await res.json()).message).toContain(said);
  });

  it('is shown in the answer, and hidden with the other figures', async () => {
    mocks.rpc.mockResolvedValue({
      data: {
        face_value: 100,
        id: id(300),
        price_per_certificate: 101,
        tier_is_manual: true,
      },
      error: null,
    });
    const shown = await (await add({ tier_index: 0 })).json();
    expect(shown).toMatchObject({
      price_per_certificate: 101,
      tier_is_manual: true,
    });

    const { sanitizeLotMutationResponse } = await import('./shared.js');
    const hidden = sanitizeLotMutationResponse(
      {
        id: id(300),
        is_confidential: true,
        price_per_certificate: 101,
        tier_is_manual: true,
      },
      false
    );
    expect(hidden).toMatchObject({
      price_per_certificate: null,
      tier_is_manual: null,
    });
  });
});

describe('the tier', () => {
  it('must be chosen when the table in force has several', async () => {
    const res = await add();
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.code).toBe('tier_required');
    expect(body.message).toContain('from T1 to T2');
    expect(mocks.rpc).not.toHaveBeenCalled();
    for (const { filters, table: name } of reads) {
      expect(filters.ws_id, name).toBe(WS_ID);
    }
  });

  it.each([
    ['the table in force has one tier', { purchase_date: '2026-05-01' }],
    ['the named table has one tier', { rate_table_id: OLD }],
    ['no table is in force', { purchase_date: '2024-01-01' }],
    ['a tier was chosen', { tier_index: 1 }],
  ])('is not asked for when %s', async (_when, extra) => {
    expect((await add(extra)).status).toBe(201);
    expect(mocks.rpc).toHaveBeenCalledTimes(1);
  });

  it('is asked for on the table the database picks', async () => {
    // Two tables in force on one day: the later version counts.
    rows.finance_rate_tables!.push(
      rateTable(ONE_TIER, 4, 'active', '2026-06-01', null)
    );
    expect((await add()).status).toBe(201);
    expect((await add({ rate_table_id: NEW })).status).toBe(400);
  });

  it('ignores a later version that has ended', async () => {
    rows.finance_rate_tables!.push(
      rateTable(ONE_TIER, 4, 'superseded', '2025-06-01', '2026-05-31')
    );
    expect((await add()).status).toBe(400);
  });

  it.each(['finance_rate_tables', 'finance_rate_table_tiers'])(
    'stops the entry when %s cannot be read',
    async (name) => {
      const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
      broken = name;
      const res = await add();
      expect(res.status).toBeGreaterThanOrEqual(500);
      expect(await res.text()).not.toContain('internal');
      expect(mocks.rpc).not.toHaveBeenCalled();
      logged.mockRestore();
    }
  );

  it.each([-1, 10, 0.5, '1'])('is refused as %s', async (choice) => {
    expect((await add({ tier_index: choice })).status).toBe(400);
    expect(mocks.rpc).not.toHaveBeenCalled();
  });
});
