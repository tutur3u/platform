import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { runFinanceCommand } from './finance';

vi.mock('./render', () => ({
  render: vi.fn(),
}));

describe('ttr finance instruments CLI', () => {
  const prevFlag = process.env.ENABLE_FINANCE_INSTRUMENTS;

  const mockInstruments = {
    listProducts: vi.fn(async () => ({ products: [] })),
    createProduct: vi.fn(async () => ({ id: 'prod-1' })),
    listSeries: vi.fn(async () => ({ series: [] })),
    upsertSeries: vi.fn(async () => ({ id: 'ser-1' })),
    listRateTables: vi.fn(async () => ({ rate_tables: [] })),
    createRateTable: vi.fn(async () => ({ id: 'tbl-1' })),
    listLots: vi.fn(async () => ({ lots: [] })),
    getLot: vi.fn(async () => ({ lot: { id: 'lot-1', quantity: 3 } })),
    createLot: vi.fn(async () => ({ id: 'lot-1' })),
    disposeLot: vi.fn(async () => ({ id: 'disp-1' })),
    listCoupons: vi.fn(async () => ({ coupons: [] })),
    recordCoupon: vi.fn(async () => ({ id: 'cp-1' })),
    resolveCouponReview: vi.fn(async () => ({
      id: 'cp-1',
      status: 'received',
    })),
    getValue: vi.fn(
      async (_wsId: string, q?: { lotId?: string; quantity?: string }) => ({
        totals: { proceeds: 104_000_000 },
        lots: [
          {
            lotId: q?.lotId ?? 'lot-1',
            isRedacted: false,
            quantity: q?.quantity ? Number(q.quantity) : 3,
            breakdown: {
              principal: (q?.quantity ? Number(q.quantity) : 3) * 100_000_000,
              tableReturn: 4_000_000,
              couponsNetted: 0,
              proceeds:
                (q?.quantity ? Number(q.quantity) : 3) * 100_000_000 +
                4_000_000,
            },
          },
        ],
      })
    ),
    optimise: vi.fn(async () => ({ lots: [] })),
  };

  const client = {
    finance: { instruments: mockInstruments },
  } as never;

  beforeEach(() => {
    vi.clearAllMocks();
    process.env.ENABLE_FINANCE_INSTRUMENTS = 'true';
  });

  afterEach(() => {
    if (prevFlag === undefined) delete process.env.ENABLE_FINANCE_INSTRUMENTS;
    else process.env.ENABLE_FINANCE_INSTRUMENTS = prevFlag;
  });

  it('refuses instruments commands when ENABLE_FINANCE_INSTRUMENTS is off', async () => {
    delete process.env.ENABLE_FINANCE_INSTRUMENTS;
    await expect(
      runFinanceCommand({
        client,
        flags: {},
        json: true,
        positionals: ['finance', 'instruments', 'lots', 'list'],
        workspaceId: 'ws-1',
      })
    ).rejects.toThrow('disabled');
    expect(mockInstruments.listLots).not.toHaveBeenCalled();
  });

  it('requires --yes before committing lots sell and allows --dry-run preview', async () => {
    await runFinanceCommand({
      client,
      flags: { one: true, date: '2026-07-04', 'dry-run': true },
      json: true,
      positionals: ['finance', 'instruments', 'lots', 'sell', 'lot-1'],
      workspaceId: 'ws-1',
    });
    expect(mockInstruments.getValue).toHaveBeenCalledTimes(1);
    expect(mockInstruments.disposeLot).not.toHaveBeenCalled();

    await expect(
      runFinanceCommand({
        client,
        flags: { one: true, date: '2026-07-04' },
        json: true,
        positionals: ['finance', 'instruments', 'lots', 'sell', 'lot-1'],
        workspaceId: 'ws-1',
      })
    ).rejects.toThrow('--yes');
    expect(mockInstruments.disposeLot).not.toHaveBeenCalled();

    await runFinanceCommand({
      client,
      flags: {
        one: true,
        date: '2026-07-04',
        counterparty: 'Synthetic Buyer',
        'to-wallet': 'w-1',
        yes: true,
      },
      json: true,
      positionals: ['finance', 'instruments', 'lots', 'sell', 'lot-1'],
      workspaceId: 'ws-1',
    });
    expect(mockInstruments.disposeLot).toHaveBeenCalledWith(
      'ws-1',
      'lot-1',
      expect.objectContaining({
        quantity: 1,
        counterparty_name: 'Synthetic Buyer',
        receiving_wallet_id: 'w-1',
        source: 'cli',
      })
    );
  });

  it('leaves the currency and face value of a product to the server', async () => {
    const create = (flags: Record<string, string>) =>
      runFinanceCommand({
        client,
        flags: {
          'holding-wallet': 'w-1',
          issuer: 'Synthetic Bank',
          name: 'Synthetic CD',
          ...flags,
        },
        json: true,
        positionals: ['finance', 'instruments', 'products', 'create'],
        workspaceId: 'ws-1',
      });
    const base = {
      holding_wallet_id: 'w-1',
      issuer_name: 'Synthetic Bank',
      product_name: 'Synthetic CD',
    };
    await create({});
    expect(mockInstruments.createProduct).toHaveBeenLastCalledWith(
      'ws-1',
      base
    );
    await create({ currency: 'USD', 'face-value': '1000' });
    expect(mockInstruments.createProduct).toHaveBeenLastCalledWith('ws-1', {
      ...base,
      currency: 'USD',
      face_value: 1000,
    });
  });

  it('parses --need amount@date for optimise', async () => {
    await runFinanceCommand({
      client,
      flags: {
        horizon: '2027-12-31',
        'alt-rate': '5.0',
        need: '400000000@2027-01-02',
      },
      json: true,
      positionals: ['finance', 'instruments', 'optimise'],
      workspaceId: 'ws-1',
    });
    expect(mockInstruments.optimise).toHaveBeenCalledWith(
      'ws-1',
      expect.objectContaining({
        horizon: '2027-12-31',
        alternative_rate: 5,
        cash_need: { amount: 400_000_000, date: '2027-01-02' },
      })
    );
  });

  it('Finding 10: fails closed with zero writes on --all --yes when lot quantity is redacted', async () => {
    mockInstruments.getLot.mockResolvedValueOnce({
      lot: { id: 'lot-redacted', quantity: null, is_redacted: true },
    } as never);
    await expect(
      runFinanceCommand({
        client,
        flags: {
          all: true,
          yes: true,
          date: '2026-07-04',
          counterparty: 'Synthetic Buyer',
          'to-wallet': 'w-1',
        },
        json: true,
        positionals: ['finance', 'instruments', 'lots', 'sell', 'lot-redacted'],
        workspaceId: 'ws-1',
      })
    ).rejects.toThrow('Cannot sell --all: lot quantity is redacted');
    expect(mockInstruments.getValue).not.toHaveBeenCalled();
    expect(mockInstruments.disposeLot).not.toHaveBeenCalled();
  });

  it('Finding 10: fails closed on --one when preview is redacted and quotes exact 1 certificate when visible', async () => {
    mockInstruments.getValue.mockResolvedValueOnce({
      totals: null,
      lots: [
        { lotId: 'lot-1', isRedacted: true, quantity: null, breakdown: null },
      ],
    } as never);
    await expect(
      runFinanceCommand({
        client,
        flags: {
          one: true,
          yes: true,
          date: '2026-07-04',
          counterparty: 'Synthetic Buyer',
          'to-wallet': 'w-1',
        },
        json: true,
        positionals: ['finance', 'instruments', 'lots', 'sell', 'lot-1'],
        workspaceId: 'ws-1',
      })
    ).rejects.toThrow('Cannot preview exact sale proceeds');
    expect(mockInstruments.disposeLot).not.toHaveBeenCalled();

    // Visible 3-cert lot with --one --dry-run must request quantity: '1'
    await runFinanceCommand({
      client,
      flags: { one: true, date: '2026-07-04', 'dry-run': true },
      json: true,
      positionals: ['finance', 'instruments', 'lots', 'sell', 'lot-1'],
      workspaceId: 'ws-1',
    });
    expect(mockInstruments.getValue).toHaveBeenLastCalledWith(
      'ws-1',
      expect.objectContaining({
        lotId: 'lot-1',
        on: '2026-07-04',
        quantity: '1',
      })
    );
  });

  it('L6: fails closed with zero writes when valuation preview returns no matching lotId', async () => {
    mockInstruments.getValue.mockResolvedValueOnce({
      totals: { proceeds: 104_000_000 },
      lots: [
        {
          lotId: 'different-lot-id',
          isRedacted: false,
          quantity: 1,
          breakdown: { proceeds: 104_000_000 },
        },
      ],
    } as never);
    await expect(
      runFinanceCommand({
        client,
        flags: {
          one: true,
          yes: true,
          date: '2026-07-04',
          counterparty: 'Synthetic Buyer',
          'to-wallet': 'w-1',
        },
        json: true,
        positionals: ['finance', 'instruments', 'lots', 'sell', 'lot-1'],
        workspaceId: 'ws-1',
      })
    ).rejects.toThrow('Cannot preview exact sale proceeds');
    expect(mockInstruments.disposeLot).not.toHaveBeenCalled();
  });
});
