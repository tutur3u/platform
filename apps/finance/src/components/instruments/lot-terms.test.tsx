// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import en from '../../../messages/en.json';
import vietnamese from '../../../messages/vi.json';
import { AddLotDialog } from './instrument-dialogs';
import { LotDetailView } from './lot-detail-view';
import { pricePerCertificate, rateTableOn } from './lot-terms';
import type {
  InstrumentLotRow,
  InstrumentProduct,
  InstrumentRateTable,
  LotValuationItem,
} from './types';

const used = vi.hoisted(() => new Set<string>());

vi.mock('next-intl', () => {
  const t = (key: string, params?: Record<string, unknown>) => {
    used.add(key);
    return params ? `${key}:${JSON.stringify(params)}` : key;
  };
  return { useLocale: () => 'en', useTranslations: () => t };
});
vi.mock(
  '@tuturuuu/ui/finance/shared/charts/use-finance-confidential-visibility',
  () => ({
    FINANCE_HIDDEN_AMOUNT: '••••••',
    useFinanceConfidentialVisibility: () => ({ isConfidential: false }),
  })
);
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
} as unknown as typeof ResizeObserver;

const PRODUCT: InstrumentProduct = {
  currency: 'VND',
  day_count_basis: 365,
  face_value: 100_000_000,
  id: 'p-1',
  issuer_name: 'Synthetic Bank',
  product_name: 'Synthetic CD',
  rounding_mode: 'half_up',
};

const TIERS = [
  { max_amount: 200_000_000, min_amount: 0, tier_index: 0 },
  { max_amount: null, min_amount: 200_000_001, tier_index: 1 },
];
function table(extra: Partial<InstrumentRateTable> = {}): InstrumentRateTable {
  return {
    bands: [{ band_index: 0, max_days: 1830, min_days: 1 }],
    cells: [
      { annual_rate: 7.7, band_index: 0, tier_index: 0 },
      { annual_rate: 8.1, band_index: 0, tier_index: 1 },
    ],
    effective_from: '2025-01-01',
    effective_to: null,
    id: 't-1',
    product_id: 'p-1',
    source_note: null,
    status: 'active',
    tiers: TIERS,
    version: '1',
    ...extra,
  } as InstrumentRateTable;
}

let writes: Array<Record<string, unknown>> = [];
let answer: () => Response;

const type = (id: string, value: string) =>
  fireEvent.change(document.getElementById(id)!, { target: { value } });
const submit = () => fireEvent.submit(document.querySelector('form')!);

function open(tables: InstrumentRateTable[]) {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <AddLotDialog
        canCreateConfidential
        onCreated={async () => {}}
        onOpenChange={() => {}}
        open
        products={[PRODUCT]}
        rateTables={tables}
        series={[]}
        wallets={[]}
        wsId="ws-1"
      />
    </QueryClientProvider>
  );
}
const tiers = () => screen.queryAllByRole('radio');
const chooseTier = (index: number) => fireEvent.click(tiers()[index]!);

beforeEach(() => {
  writes = [];
  answer = () => Response.json({ id: 'x' });
  vi.stubGlobal(
    'fetch',
    vi.fn(async (_path: string, init?: RequestInit) => {
      if (!init?.method || init.method === 'GET') {
        return Response.json({ lots: [] });
      }
      writes.push(JSON.parse(String(init.body)));
      return answer();
    })
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('the tier and the price of one certificate', () => {
  it('is a whole number for each certificate, or none', () => {
    expect(pricePerCertificate(304_500_000, 3)).toBe(101_500_000);
    expect(pricePerCertificate(304_500_001, 3)).toBeNull();
    for (const quantity of [0, -1, 1.5, Number.NaN]) {
      expect(pricePerCertificate(300, quantity)).toBeNull();
    }
  });

  it('uses the latest table in force on the purchase date', () => {
    const tables = [
      table({ effective_to: '2026-05-31', id: 'old', status: 'superseded' }),
      table({ effective_from: '2026-06-01', id: 'new', version: '10' }),
      table({ effective_from: '2026-06-01', id: 'middle', version: '9' }),
      table({ id: 'draft', status: 'draft', version: '11' }),
      table({ id: 'other', product_id: 'p-2', version: '12' }),
    ];
    expect(rateTableOn(tables, 'p-1', '2026-05-31')?.id).toBe('old');
    expect(rateTableOn(tables, 'p-1', '2026-06-01')?.id).toBe('new');
    expect(rateTableOn(tables, 'p-1', '2024-12-31')).toBeNull();
  });
});

describe('adding a lot', () => {
  it('sends the total paid and shows what one certificate cost', async () => {
    open([table({ tiers: TIERS.slice(0, 1) })]);
    expect(tiers()).toEqual([]);
    expect(screen.getByText(/price_paid_empty/).textContent).toContain('100');
    type('lot-qty', '3');
    type('lot-price-paid', '304500000');
    expect(screen.getByText(/price_paid_each/).textContent).toContain('101');
    submit();
    await waitFor(() => expect(writes).toHaveLength(1));
    expect(writes[0]).toMatchObject({ price_paid: 304_500_000, quantity: 3 });
    expect(writes[0]).not.toHaveProperty('tier_index');
  });

  it('sends neither value when the price is empty and there is one tier', async () => {
    open([table({ tiers: TIERS.slice(0, 1) })]);
    submit();
    await waitFor(() => expect(writes).toHaveLength(1));
    expect(writes[0]).not.toHaveProperty('price_paid');
    expect(writes[0]).not.toHaveProperty('tier_index');
  });

  it.each([
    ['304500001', 'errors.price_paid_uneven'],
    ['304500000.5', 'amounts.decimals'],
    ['0', 'amounts.not_positive'],
  ])('does not send a price of %s for three', (price, reason) => {
    open([table({ tiers: TIERS.slice(0, 1) })]);
    type('lot-qty', '3');
    type('lot-price-paid', price);
    submit();
    expect(screen.getByRole('alert').textContent).toContain(reason);
    expect(writes).toEqual([]);
  });

  it('keeps a refused zero refused once the box is left', () => {
    open([table({ tiers: TIERS.slice(0, 1) })]);
    const box = document.getElementById('lot-price-paid') as HTMLInputElement;
    type('lot-price-paid', '0');
    fireEvent.blur(box);
    submit();
    expect(box.value).toBe('0');
    expect(screen.queryByText(/price_paid_empty/)).toBeNull();
    expect(screen.getByRole('alert').textContent).toBe('amounts.not_positive');
    expect(writes).toEqual([]);
  });

  it('lists every tier with its rates and waits for a choice', async () => {
    open([table()]);
    type('lot-qty', '3');
    type('lot-price-paid', '304500000');
    expect(tiers()).toHaveLength(2);
    expect(
      screen.getAllByText(/tier_band_rate/).map((node) => node.textContent)
    ).toEqual([
      expect.stringContaining('7.7%'),
      expect.stringContaining('8.1%'),
    ]);
    submit();
    expect(screen.getByRole('alert').textContent).toBe('errors.tier_required');
    expect(writes).toEqual([]);

    chooseTier(0);
    submit();
    await waitFor(() => expect(writes).toHaveLength(1));
    expect(writes[0]).toMatchObject({ rate_table_id: 't-1', tier_index: 0 });
  });

  it('never points at the tier the amount paid falls in', () => {
    const page = () => screen.getByRole('radiogroup').parentElement!.innerHTML;
    open([table()]);
    const before = page();
    for (const price of ['100000000', '200000001', '900000000']) {
      type('lot-price-paid', price);
      expect(page()).toBe(before);
    }
    expect(tiers().filter((tier) => tier.ariaChecked === 'true')).toEqual([]);
    expect(before).not.toContain('aria-checked="true"');
  });

  it('asks again when another purchase date brings another table', () => {
    open([
      table({ effective_to: '2025-12-31', id: 'old' }),
      table({ effective_from: '2026-01-01', id: 'new', version: '2' }),
    ]);
    type('lot-buy-date', '2026-06-01');
    chooseTier(0);
    type('lot-buy-date', '2025-06-01');
    submit();
    expect(screen.getByRole('alert').textContent).toBe('errors.tier_required');
    expect(writes).toEqual([]);
  });

  it.each(['tier_required', 'price_paid_uneven'])(
    'translates the server’s %s',
    async (code) => {
      answer = () =>
        Response.json({ code, message: 'English' }, { status: 400 });
      open([table({ tiers: TIERS.slice(0, 1) })]);
      submit();
      const alert = await screen.findByRole('alert');
      expect(alert.textContent).toBe(`errors.${code}`);
    }
  );
});

describe('the lot page', () => {
  const lot = (extra: Partial<InstrumentLotRow>): InstrumentLotRow => ({
    bank_reference: null,
    coupons: [],
    disposals: [],
    face_value: 100_000_000,
    id: 'lot-1',
    is_confidential: false,
    is_redacted: false,
    parent_lot_id: null,
    product_id: 'p-1',
    purchase_date: '2026-06-01',
    quantity: 3,
    rate_table_id: 't-1',
    seller_name: null,
    series_id: null,
    status: 'holding',
    tier_index: 0,
    underlying_series: 'lot-1',
    ...extra,
  });
  const valued = (row: InstrumentLotRow): LotValuationItem => ({
    breakdown: row.is_redacted
      ? null
      : {
          bandIndex: 0,
          couponsNetted: 0,
          daysHeld: 204,
          principal: 304_500_123,
          proceeds: 317_000_000,
          quantity: 3,
          rate: 770,
          tableReturn: 12_499_877,
        },
    isConfidential: row.is_confidential,
    isRedacted: row.is_redacted,
    lastSaleDate: null,
    lotId: row.id,
    payoffCurve: null,
    purchaseDate: row.purchase_date,
    quantity: row.quantity,
    rateChanges: null,
    tierIndex: row.tier_index,
    underlyingSeries: row.underlying_series,
  });
  const show = (row: InstrumentLotRow) =>
    render(
      <QueryClientProvider client={new QueryClient()}>
        <LotDetailView
          asOf="2026-12-22"
          canManage
          currency="VND"
          figures="ready"
          lot={row}
          onClose={() => {}}
          onOpenCoupon={() => {}}
          onOpenSell={() => {}}
          onVoid={() => {}}
          portfolio={{
            can_view_confidential: true,
            has_hidden_confidential_lots: false,
            lots: [row],
            products: [PRODUCT],
            rate_tables: [table()],
            series: [],
          }}
          valuation={valued(row)}
          wsId="ws-1"
        />
      </QueryClientProvider>
    );

  const fact = (label: string) =>
    screen.queryByText(label)?.nextElementSibling?.textContent ?? null;

  it('shows the price paid beside the face value', () => {
    show(lot({ price_per_certificate: 101_500_000, tier_is_manual: true }));
    // The total is the server's own figure, not a sum made here.
    expect(fact('overview.invested')).toBe('₫304,500,123');
    expect(fact('lot_detail.price_each')).toBe('₫101,500,000');
    expect(fact('certificate.face_value')).toBe('₫100,000,000');
    expect(fact('certificate.tier')).toContain('tiers.up_to');
    expect(screen.getByText(/lot_detail.tier_is_manual/)).toBeTruthy();
    expect(screen.getByText(/lot_detail.price_base/)).toBeTruthy();
  });

  it('shows only the face value when nothing else was paid', () => {
    show(lot({}));
    expect(fact('lot_detail.price_each')).toBeNull();
    expect(fact('certificate.face_value')).toBe('₫100,000,000');
    expect(screen.queryByText(/lot_detail.tier_is_manual/)).toBeNull();
    expect(screen.getByText(/lot_detail.tier_check/)).toBeTruthy();
  });

  it('shows none of it for a hidden lot', () => {
    show(
      lot({
        face_value: null,
        is_confidential: true,
        is_redacted: true,
        price_per_certificate: null,
        quantity: null,
        tier_index: null,
        tier_is_manual: null,
      })
    );
    expect(document.body.textContent).not.toMatch(/₫/);
    expect(
      screen.queryByText(/overview.invested|price_each|certificate.tier|tier_/)
    ).toBeNull();
  });
});

describe('the texts', () => {
  it('exist in English and Vietnamese', () => {
    expect(used.size).toBeGreaterThan(20);
    for (const messages of [en, vietnamese]) {
      for (const key of used) {
        let node: unknown = messages['finance-instruments'];
        for (const part of key.split('.')) {
          node = (node as Record<string, unknown> | undefined)?.[part];
        }
        expect(node, key).toBeTypeOf('string');
      }
    }
  });
});
