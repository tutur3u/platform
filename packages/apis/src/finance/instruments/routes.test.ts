import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

interface ConfigQuery {
  eq: (column: string, value: string) => ConfigQuery;
  maybeSingle: () => unknown;
  select: () => ConfigQuery;
}

const mocks = vi.hoisted(() => {
  const privateRpc = vi.fn();
  const getFinanceRouteContext = vi.fn();
  const withoutPermission = vi.fn();

  const workspaceCurrency: ConfigQuery = {
    eq: () => workspaceCurrency,
    maybeSingle: async () => ({ data: { value: 'VND' }, error: null }),
    select: () => workspaceCurrency,
  };
  // Every certificate in these tests is in dong.
  const inDong: ConfigQuery = {
    eq: () => inDong,
    maybeSingle: async () => ({
      data: { currency: 'VND', lot_id: 'lot', product_id: 'product' },
      error: null,
    }),
    select: () => inDong,
  };
  const sbAdmin = {
    from: () => workspaceCurrency,
    schema: vi.fn(() => ({
      from: () => inDong,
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

vi.mock('../request-access', () => ({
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

const WS_ID = '16810000-0000-4000-8000-000000000010';
const PROD_ID = '16810000-0000-4000-8000-000000000100';
const WALLET_ID = '16810000-0000-4000-8000-000000000101';
const TABLE_ID = '16810000-0000-4000-8000-000000000200';
const LOT_ID = '16810000-0000-4000-8000-000000000300';
const COUPON_ID = '16810000-0000-4000-8000-000000000400';
const DISP_ID = '16810000-0000-4000-8000-000000000500';
const SESSION_USER = '16810000-0000-4000-8000-000000000001';
const SPOOFED_ACTOR = '99999999-9999-4999-8999-999999999999';

function jsonReq(url: string, method: string, body?: unknown) {
  return new Request(url, {
    method,
    headers: { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

describe('finance instruments API routes (GH-1681)', () => {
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
        user: { id: SESSION_USER },
      },
    });
    mocks.privateRpc.mockResolvedValue({ data: { id: LOT_ID }, error: null });
  });

  afterEach(() => {
    if (prevFlag === undefined) {
      delete process.env.ENABLE_FINANCE_INSTRUMENTS;
    } else {
      process.env.ENABLE_FINANCE_INSTRUMENTS = prevFlag;
    }
  });

  it('returns 404 on every endpoint when ENABLE_FINANCE_INSTRUMENTS is off', async () => {
    delete process.env.ENABLE_FINANCE_INSTRUMENTS;
    const portfolio = await import('./portfolio/route.js');
    const products = await import('./products/route.js');
    const series = await import('./series/route.js');
    const tables = await import('./rate-tables/route.js');
    const tableById = await import('./rate-tables/[tableId]/route.js');
    const lots = await import('./lots/route.js');
    const lotById = await import('./lots/[lotId]/route.js');
    const coupons = await import('./lots/[lotId]/coupons/route.js');
    const dispose = await import('./lots/[lotId]/dispose/route.js');

    const responses = await Promise.all([
      portfolio.GET(jsonReq('http://test/portfolio', 'GET'), {
        params: Promise.resolve({ wsId: WS_ID }),
      }),
      products.GET(jsonReq('http://test/products', 'GET'), {
        params: Promise.resolve({ wsId: WS_ID }),
      }),
      products.POST(jsonReq('http://test/products', 'POST', {}), {
        params: Promise.resolve({ wsId: WS_ID }),
      }),
      series.POST(jsonReq('http://test/series', 'POST', {}), {
        params: Promise.resolve({ wsId: WS_ID }),
      }),
      tables.POST(jsonReq('http://test/tables', 'POST', {}), {
        params: Promise.resolve({ wsId: WS_ID }),
      }),
      tableById.POST(jsonReq('http://test/tables/id', 'POST', {}), {
        params: Promise.resolve({ wsId: WS_ID, tableId: TABLE_ID }),
      }),
      lots.POST(jsonReq('http://test/lots', 'POST', {}), {
        params: Promise.resolve({ wsId: WS_ID }),
      }),
      lotById.PATCH(jsonReq('http://test/lots/id', 'PATCH', {}), {
        params: Promise.resolve({ wsId: WS_ID, lotId: LOT_ID }),
      }),
      coupons.POST(jsonReq('http://test/coupons', 'POST', {}), {
        params: Promise.resolve({ wsId: WS_ID, lotId: LOT_ID }),
      }),
      dispose.POST(jsonReq('http://test/dispose', 'POST', {}), {
        params: Promise.resolve({ wsId: WS_ID, lotId: LOT_ID }),
      }),
    ]);

    for (const res of responses) {
      expect(res.status).toBe(404);
    }
    expect(mocks.privateRpc).not.toHaveBeenCalled();
  });

  // Finding 28 (L-A4): coverage-only — routes already bound p_actor_id; proven by the F28 spoof mutant.
  it('ignores request-supplied actor_id across every RPC function (§11.2)', async () => {
    const portfolio = await import('./portfolio/route.js');
    const products = await import('./products/route.js');
    const series = await import('./series/route.js');
    const tables = await import('./rate-tables/route.js');
    const tableById = await import('./rate-tables/[tableId]/route.js');
    const lots = await import('./lots/route.js');
    const lotById = await import('./lots/[lotId]/route.js');
    const coupons = await import('./lots/[lotId]/coupons/route.js');
    const dispose = await import('./lots/[lotId]/dispose/route.js');

    const grid = {
      effective_from: '2025-11-01',
      bands: [
        { min_days: 1, max_days: 389 },
        { min_days: 390, max_days: 1830 },
      ],
      tiers: [{ min_amount: 0, max_amount: null }],
      cells: [
        { band_index: 0, tier_index: 0, annual_rate: 9.1 },
        { band_index: 1, tier_index: 0, annual_rate: 8.0 },
      ],
    };

    await portfolio.GET(
      jsonReq(
        `http://test/portfolio?actor_id=${SPOOFED_ACTOR}&p_actor_id=${SPOOFED_ACTOR}`,
        'GET'
      ),
      { params: Promise.resolve({ wsId: WS_ID }) }
    );
    await products.GET(
      jsonReq(
        `http://test/products?actor_id=${SPOOFED_ACTOR}&p_actor_id=${SPOOFED_ACTOR}`,
        'GET'
      ),
      { params: Promise.resolve({ wsId: WS_ID }) }
    );
    await products.POST(
      jsonReq('http://test/products', 'POST', {
        actor_id: SPOOFED_ACTOR,
        p_actor_id: SPOOFED_ACTOR,
        issuer_name: 'Synthetic Bank',
        product_name: 'Synthetic CD',
        holding_wallet_id: WALLET_ID,
      }),
      { params: Promise.resolve({ wsId: WS_ID }) }
    );
    await series.GET(
      jsonReq(
        `http://test/series?actor_id=${SPOOFED_ACTOR}&p_actor_id=${SPOOFED_ACTOR}`,
        'GET'
      ),
      { params: Promise.resolve({ wsId: WS_ID }) }
    );
    await series.POST(
      jsonReq('http://test/series', 'POST', {
        actor_id: SPOOFED_ACTOR,
        product_id: PROD_ID,
        series_code: 'C.SYN.CMB.2026.101.000',
        coupon_dates: [
          { pay_date: '2026-06-15', amount_per_certificate: 4_000_000 },
        ],
      }),
      { params: Promise.resolve({ wsId: WS_ID }) }
    );
    await tables.GET(
      jsonReq(
        `http://test/tables?actor_id=${SPOOFED_ACTOR}&p_actor_id=${SPOOFED_ACTOR}`,
        'GET'
      ),
      { params: Promise.resolve({ wsId: WS_ID }) }
    );
    const rateRes = await tables.POST(
      jsonReq('http://test/tables', 'POST', {
        actor_id: SPOOFED_ACTOR,
        product_id: PROD_ID,
        ...grid,
      }),
      { params: Promise.resolve({ wsId: WS_ID }) }
    );
    expect(rateRes.status).toBe(201);
    const rateBody = await rateRes.json();
    expect(rateBody.warnings).toHaveLength(1);
    expect(rateBody.warnings[0]).toMatchObject({
      band_index: 1,
      tier_index: 0,
      from_rate: 9.1,
      to_rate: 8.0,
    });

    await tableById.PATCH(
      jsonReq('http://test/tables/id', 'PATCH', {
        actor_id: SPOOFED_ACTOR,
        ...grid,
      }),
      { params: Promise.resolve({ wsId: WS_ID, tableId: TABLE_ID }) }
    );
    await tableById.POST(
      jsonReq('http://test/tables/id', 'POST', { actor_id: SPOOFED_ACTOR }),
      { params: Promise.resolve({ wsId: WS_ID, tableId: TABLE_ID }) }
    );
    await lots.GET(
      jsonReq(
        `http://test/lots?actor_id=${SPOOFED_ACTOR}&p_actor_id=${SPOOFED_ACTOR}`,
        'GET'
      ),
      { params: Promise.resolve({ wsId: WS_ID }) }
    );
    await lots.POST(
      jsonReq('http://test/lots', 'POST', {
        actor_id: SPOOFED_ACTOR,
        id: LOT_ID,
        product_id: PROD_ID,
        quantity: 3,
        purchase_date: '2026-01-10',
      }),
      { params: Promise.resolve({ wsId: WS_ID }) }
    );
    await lotById.GET(
      jsonReq(
        `http://test/lots/id?actor_id=${SPOOFED_ACTOR}&p_actor_id=${SPOOFED_ACTOR}`,
        'GET'
      ),
      { params: Promise.resolve({ wsId: WS_ID, lotId: LOT_ID }) }
    );
    await lotById.PATCH(
      jsonReq('http://test/lots/id', 'PATCH', {
        actor_id: SPOOFED_ACTOR,
        bank_reference: 'SYN-REF',
      }),
      { params: Promise.resolve({ wsId: WS_ID, lotId: LOT_ID }) }
    );
    await lotById.DELETE(
      jsonReq(`http://test/lots/id?actor_id=${SPOOFED_ACTOR}`, 'DELETE'),
      { params: Promise.resolve({ wsId: WS_ID, lotId: LOT_ID }) }
    );
    await coupons.GET(
      jsonReq(
        `http://test/coupons?actor_id=${SPOOFED_ACTOR}&p_actor_id=${SPOOFED_ACTOR}`,
        'GET'
      ),
      { params: Promise.resolve({ wsId: WS_ID, lotId: LOT_ID }) }
    );
    await coupons.POST(
      jsonReq('http://test/coupons', 'POST', {
        actor_id: SPOOFED_ACTOR,
        id: COUPON_ID,
        pay_date: '2026-06-15',
        amount_per_certificate: 4_000_000,
      }),
      { params: Promise.resolve({ wsId: WS_ID, lotId: LOT_ID }) }
    );
    await coupons.PATCH(
      jsonReq('http://test/coupons', 'PATCH', {
        actor_id: SPOOFED_ACTOR,
        coupon_id: COUPON_ID,
        decision: 'confirm_received',
      }),
      { params: Promise.resolve({ wsId: WS_ID, lotId: LOT_ID }) }
    );
    await coupons.DELETE(
      jsonReq('http://test/coupons', 'DELETE', {
        actor_id: SPOOFED_ACTOR,
        coupon_id: COUPON_ID,
      }),
      { params: Promise.resolve({ wsId: WS_ID, lotId: LOT_ID }) }
    );
    await dispose.POST(
      jsonReq('http://test/dispose', 'POST', {
        actor_id: SPOOFED_ACTOR,
        id: DISP_ID,
        disposal_date: '2026-08-01',
        quantity: 1,
        counterparty_name: 'Synthetic Counterparty',
        receiving_wallet_id: WALLET_ID,
      }),
      { params: Promise.resolve({ wsId: WS_ID, lotId: LOT_ID }) }
    );
    await dispose.DELETE(
      jsonReq('http://test/dispose', 'DELETE', {
        actor_id: SPOOFED_ACTOR,
        disposal_id: DISP_ID,
      }),
      { params: Promise.resolve({ wsId: WS_ID, lotId: LOT_ID }) }
    );
    const expectedRpcs = [
      'read_finance_instruments_portfolio',
      'read_finance_instruments_portfolio',
      'create_finance_instrument_product',
      'read_finance_instruments_portfolio',
      'upsert_finance_instrument_series',
      'read_finance_instruments_portfolio',
      'create_finance_rate_table',
      'update_finance_draft_rate_table',
      'activate_finance_rate_table',
      'read_finance_instruments_portfolio',
      'create_finance_instrument_lot',
      'read_finance_instruments_portfolio',
      'update_finance_instrument_lot',
      'void_finance_instrument_event',
      'read_finance_instruments_portfolio',
      'record_finance_instrument_coupon',
      'resolve_finance_instrument_coupon_review',
      'void_finance_instrument_event',
      'dispose_finance_instrument_lot',
      'void_finance_instrument_event',
    ];
    expect(mocks.privateRpc).toHaveBeenCalledTimes(expectedRpcs.length);
    expect(mocks.privateRpc.mock.calls.map(([fn]) => fn)).toEqual(expectedRpcs);
    for (const [, args] of mocks.privateRpc.mock.calls) {
      expect(args.p_ws_id).toBe(WS_ID);
      expect(args.p_actor_id).toBe(SESSION_USER);
      expect(args.p_actor_id).not.toBe(SPOOFED_ACTOR);
    }
  });

  it('enforces confidential write permissions on lot create and confidentiality toggle (§11.5)', async () => {
    const lots = await import('./lots/route.js');
    const lotById = await import('./lots/[lotId]/route.js');
    mocks.withoutPermission.mockImplementation(
      (perm: string) =>
        perm === 'create_confidential_transactions' ||
        perm === 'update_confidential_transactions'
    );

    const createRes = await lots.POST(
      jsonReq('http://test/lots', 'POST', {
        id: LOT_ID,
        product_id: PROD_ID,
        quantity: 2,
        purchase_date: '2026-01-10',
        is_confidential: true,
      }),
      { params: Promise.resolve({ wsId: WS_ID }) }
    );
    expect(createRes.status).toBe(403);

    const updateRes = await lotById.PATCH(
      jsonReq('http://test/lots/id', 'PATCH', {
        is_confidential: false,
      }),
      { params: Promise.resolve({ wsId: WS_ID, lotId: LOT_ID }) }
    );
    expect(updateRes.status).toBe(403);
    expect(mocks.privateRpc).not.toHaveBeenCalled();
  });

  it('maps idempotency replay (200), conflict (409), and missing pre-migration schema (503)', async () => {
    const lots = await import('./lots/route.js');
    const payload = {
      id: LOT_ID,
      product_id: PROD_ID,
      quantity: 2,
      purchase_date: '2026-01-10',
    };

    mocks.privateRpc.mockResolvedValueOnce({
      data: { id: LOT_ID, idempotent_replay: true },
      error: null,
    });
    const replayRes = await lots.POST(
      jsonReq('http://test/lots', 'POST', payload),
      {
        params: Promise.resolve({ wsId: WS_ID }),
      }
    );
    expect(replayRes.status).toBe(200);

    mocks.privateRpc.mockResolvedValueOnce({
      data: null,
      error: { code: 'P0409', message: 'Idempotency key conflict' },
    });
    const conflictRes = await lots.POST(
      jsonReq('http://test/lots', 'POST', payload),
      { params: Promise.resolve({ wsId: WS_ID }) }
    );
    expect(conflictRes.status).toBe(409);

    mocks.privateRpc.mockResolvedValueOnce({
      data: null,
      error: {
        code: '42883',
        message:
          'function private.create_finance_instrument_lot does not exist',
      },
    });
    const preMigRes = await lots.POST(
      jsonReq('http://test/lots', 'POST', payload),
      {
        params: Promise.resolve({ wsId: WS_ID }),
      }
    );
    expect(preMigRes.status).toBe(503);
  });

  it('enforces §11.12 input caps in route validation', async () => {
    const tables = await import('./rate-tables/route.js');
    const lots = await import('./lots/route.js');

    const tooManyBands = await tables.POST(
      jsonReq('http://test/tables', 'POST', {
        product_id: PROD_ID,
        effective_from: '2026-01-01',
        bands: Array.from({ length: 41 }, (_, i) => ({
          min_days: i + 1,
          max_days: i + 1,
        })),
        tiers: [{ min_amount: 0, max_amount: null }],
        cells: [{ band_index: 0, tier_index: 0, annual_rate: 5 }],
      }),
      { params: Promise.resolve({ wsId: WS_ID }) }
    );
    expect(tooManyBands.status).toBe(400);

    const badDate = await lots.POST(
      jsonReq('http://test/lots', 'POST', {
        id: LOT_ID,
        product_id: PROD_ID,
        quantity: 1,
        purchase_date: '1999-01-01',
      }),
      { params: Promise.resolve({ wsId: WS_ID }) }
    );
    expect(badDate.status).toBe(400);
  });

  it('blocks edits/deletes on linked transactions with 409 naming the lot and fails closed on missing lookup RPC (Finding 18)', async () => {
    const { guardLinkedInstrumentTransactions } =
      await import('./linked-transaction-guard.js');

    mocks.privateRpc.mockResolvedValueOnce({
      data: {
        link_id: 'link-1',
        lot_id: LOT_ID,
        coupon_id: null,
        disposal_id: null,
        role: 'purchase_in',
      },
      error: null,
    });
    const blocked = await guardLinkedInstrumentTransactions(
      mocks.sbAdmin as never,
      WS_ID,
      ['tx-1']
    );
    expect(blocked?.status).toBe(409);
    const blockedBody = await blocked?.json();
    expect(blockedBody.message).toContain(LOT_ID);

    mocks.privateRpc.mockResolvedValueOnce({
      data: null,
      error: { code: 'PGRST202', message: 'Could not find the function' },
    });
    const preMig = await guardLinkedInstrumentTransactions(
      mocks.sbAdmin as never,
      WS_ID,
      ['tx-2']
    );
    expect(preMig?.status).toBe(500);
  });

  it('Finding 1: allowlists and masks confidential mutation and replay responses without leaking fingerprints or private fields', async () => {
    const lots = await import('./lots/route.js');
    const lotById = await import('./lots/[lotId]/route.js');
    const coupons = await import('./lots/[lotId]/coupons/route.js');
    const dispose = await import('./lots/[lotId]/dispose/route.js');

    // Manager has confidential write perms but NOT view_confidential_amount
    mocks.withoutPermission.mockImplementation(
      (perm: string) => perm === 'view_confidential_amount'
    );

    const rawLotRow = {
      id: LOT_ID,
      ws_id: WS_ID,
      product_id: PROD_ID,
      rate_table_id: TABLE_ID,
      tier_index: 2,
      quantity: 7,
      face_value: 100_000_000,
      purchase_date: '2026-01-10',
      seller_name: 'SECRET-SELLER',
      bank_reference: 'SECRET-BANK-REF-999',
      is_confidential: true,
      idempotency_fingerprint: '{"secret":777}',
      idempotency_snapshot: { quantity: 7 },
      status: 'holding',
      idempotent_replay: true,
    };

    // Empty PATCH on confidential lot
    mocks.privateRpc.mockResolvedValueOnce({ data: rawLotRow, error: null });
    const patchRes = await lotById.PATCH(
      jsonReq('http://test/lots/id', 'PATCH', {}),
      { params: Promise.resolve({ wsId: WS_ID, lotId: LOT_ID }) }
    );
    expect(patchRes.status).toBe(200);
    const patchText = await patchRes.text();
    expect(patchText).not.toContain('SECRET-SELLER');
    expect(patchText).not.toContain('SECRET-BANK-REF-999');
    expect(patchText).not.toContain('idempotency_fingerprint');
    expect(patchText).not.toContain('idempotency_snapshot');
    const patchBody = JSON.parse(patchText);
    expect(patchBody.tier_index).toBeNull();
    expect(patchBody.quantity).toBeNull();
    expect(patchBody.face_value).toBeNull();
    expect(patchBody.rate_table_id).toBeNull();
    expect(patchBody.is_redacted).toBe(true);

    // Create lot replay response
    mocks.privateRpc.mockResolvedValueOnce({ data: rawLotRow, error: null });
    const postLotRes = await lots.POST(
      jsonReq('http://test/lots', 'POST', {
        id: LOT_ID,
        product_id: PROD_ID,
        quantity: 7,
        purchase_date: '2026-01-10',
        is_confidential: true,
      }),
      { params: Promise.resolve({ wsId: WS_ID }) }
    );
    const postLotText = await postLotRes.text();
    expect(postLotText).not.toContain('idempotency_fingerprint');
    expect(postLotText).not.toContain('SECRET-BANK-REF-999');
    expect(JSON.parse(postLotText).quantity).toBeNull();

    // Coupon replay response
    mocks.privateRpc.mockResolvedValueOnce({
      data: {
        id: COUPON_ID,
        ws_id: WS_ID,
        lot_id: LOT_ID,
        pay_date: '2026-06-15',
        quantity_held: 7,
        amount_per_certificate: 4_500_000,
        amount: 31_500_000,
        receipt_description: 'SECRET-RECEIPT',
        is_confidential: true,
        idempotency_fingerprint: '{"amount":31500000}',
        status: 'received',
        idempotent_replay: true,
      },
      error: null,
    });
    const cpRes = await coupons.POST(
      jsonReq('http://test/coupons', 'POST', {
        id: COUPON_ID,
        pay_date: '2026-06-15',
        amount_per_certificate: 4_500_000,
      }),
      { params: Promise.resolve({ wsId: WS_ID, lotId: LOT_ID }) }
    );
    const cpText = await cpRes.text();
    expect(cpText).not.toContain('31500000');
    expect(cpText).not.toContain('SECRET-RECEIPT');
    expect(cpText).not.toContain('idempotency_fingerprint');

    // Disposal replay response
    mocks.privateRpc.mockResolvedValueOnce({
      data: {
        id: DISP_ID,
        ws_id: WS_ID,
        lot_id: LOT_ID,
        disposal_date: '2026-08-01',
        quantity: 1,
        days_held: 203,
        band_index: 2,
        applied_rate: 9.15,
        principal_returned: 100_000_000,
        table_return: 5_088_000,
        proceeds: 105_088_000,
        counterparty_name: 'SECRET-BUYER',
        is_confidential: true,
        idempotency_fingerprint: '{"counterparty":"SECRET-BUYER"}',
        status: 'settled',
        idempotent_replay: true,
      },
      error: null,
    });
    const dispRes = await dispose.POST(
      jsonReq('http://test/dispose', 'POST', {
        id: DISP_ID,
        disposal_date: '2026-08-01',
        quantity: 1,
        counterparty_name: 'SECRET-BUYER',
        receiving_wallet_id: WALLET_ID,
      }),
      { params: Promise.resolve({ wsId: WS_ID, lotId: LOT_ID }) }
    );
    const dispText = await dispRes.text();
    expect(dispText).not.toContain('SECRET-BUYER');
    expect(dispText).not.toContain('105088000');
    expect(dispText).not.toContain('9.15');
    expect(dispText).not.toContain('idempotency_fingerprint');
    const dispBody = JSON.parse(dispText);
    expect(dispBody.band_index).toBeNull();
    expect(dispBody.applied_rate).toBeNull();
  });

  it('Finding 9: rejects unsupported rounding_mode (floor, half_even) and coupon_record_rule (on_or_after_purchase) at product creation', async () => {
    const products = await import('./products/route.js');
    for (const invalid of [
      { rounding_mode: 'floor' },
      { rounding_mode: 'half_even' },
      { coupon_record_rule: 'on_or_after_purchase' },
    ]) {
      const res = await products.POST(
        jsonReq('http://test/products', 'POST', {
          issuer_name: 'Synthetic Bank',
          product_name: 'Synthetic CD',
          holding_wallet_id: WALLET_ID,
          ...invalid,
        }),
        { params: Promise.resolve({ wsId: WS_ID }) }
      );
      expect(res.status).toBe(400);
    }
    expect(mocks.privateRpc).not.toHaveBeenCalled();
  });
});
