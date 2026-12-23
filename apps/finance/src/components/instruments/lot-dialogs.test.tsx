// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { NuqsTestingAdapter } from 'nuqs/adapters/testing';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import en from '../../../messages/en.json';
import vietnamese from '../../../messages/vi.json';
import {
  AddLotDialog,
  RecordCouponDialog,
  SellLotDialog,
} from './instrument-dialogs';
import { InstrumentsWorkspace } from './instruments-workspace';
import { OptimiserView } from './optimiser-view';
import { ProjectionView } from './projection-view';
import { flatRates } from './rate-table.fixture';
import type {
  InstrumentLotRow,
  InstrumentProduct,
  InstrumentRateTable,
  PortfolioResponse,
  ProjectionResponse,
  WalletOption,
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
const WALLETS: WalletOption[] = [
  { currency: 'USD', id: 'w-usd', name: 'Dollars', type: 'STANDARD' },
  { currency: 'VND', id: 'w-vnd', name: 'Dong', type: 'STANDARD' },
];

function lot(id: string, extra: Partial<InstrumentLotRow> = {}) {
  return {
    bank_reference: null,
    coupons: [],
    disposals: [],
    face_value: 100_000_000,
    id,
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
    underlying_series: id,
    ...extra,
  } satisfies InstrumentLotRow;
}

const PORTFOLIO: PortfolioResponse = {
  can_view_confidential: true,
  has_hidden_confidential_lots: false,
  lots: [
    lot('lot-1', {
      coupons: [
        {
          amount: 12_000_000,
          amount_per_certificate: 4_000_000,
          id: 'c-1',
          lot_id: 'lot-1',
          pay_date: '2026-09-10',
          receipt_description: null,
          receipt_sequence: 1,
          receiving_wallet_id: null,
          review_reason: null,
          source: 'manual',
          status: 'received',
        },
      ],
      disposals: [
        {
          applied_rate: 8,
          band_index: 0,
          bank_adjustment: 0,
          counterparty_name: 'Synthetic Buyer',
          coupons_netted: 0,
          days_held: 183,
          disposal_date: '2026-12-01',
          id: 'd-1',
          lot_id: 'lot-1',
          principal_returned: 100_000_000,
          proceeds: 104_000_000,
          quantity: 1,
          receiving_wallet_id: 'w-vnd',
          status: 'settled',
          table_return: 4_000_000,
        },
      ],
      status: 'sold',
    }),
    lot('lot-2', { parent_lot_id: 'lot-1', quantity: 2 }),
    lot('lot-3'),
  ],
  products: [PRODUCT],
  rate_tables: [flatRates('p-1')],
  series: [],
};

type Sent = { body: Record<string, unknown>; method: string; path: string };
let sent: Sent[] = [];
let failPreview = false;

/** Prices a lot at its number: lot-7 sells for 7,000,000 a certificate. */
function reply(url: URL): Response {
  if (url.pathname.endsWith('/portfolio')) return Response.json(PORTFOLIO);
  if (!url.pathname.endsWith('/value')) return Response.json({ id: 'x' });
  if (failPreview) return Response.json({ lots: [] }, { status: 400 });
  const lotId = url.searchParams.get('lotId') ?? 'lot-1';
  const quantity = Number(url.searchParams.get('quantity') ?? 3);
  const proceeds = Number(lotId.split('-')[1]) * 1_000_000 * quantity;
  const breakdown = {
    couponsNetted: 0,
    daysHeld: 200,
    principal: proceeds,
    proceeds,
    quantity,
    rate: 800,
    tableReturn: 0,
  };
  return Response.json({
    asOf: '2026-12-22',
    lots: [{ breakdown, lotId, quantity }],
  });
}

function show(ui: ReactNode) {
  const client = new QueryClient();
  const wrap = (node: ReactNode) => (
    <NuqsTestingAdapter hasMemory>
      <QueryClientProvider client={client}>{node}</QueryClientProvider>
    </NuqsTestingAdapter>
  );
  const view = render(wrap(ui));
  return { rerender: (node: ReactNode) => view.rerender(wrap(node)) };
}

const noop = async () => {};
const input = (id: string) =>
  document.getElementById(id) as HTMLInputElement | null;
const type = (id: string, value: string) =>
  fireEvent.change(input(id)!, { target: { value } });
const submit = () => fireEvent.submit(document.querySelector('form')!);
const writes = () => sent.filter((r) => r.method !== 'GET');

beforeEach(() => {
  sent = [];
  failPreview = false;
  vi.stubGlobal(
    'fetch',
    vi.fn(async (path: string, init?: RequestInit) => {
      const url = new URL(path, 'http://finance.test');
      sent.push({
        body: init?.body ? JSON.parse(String(init.body)) : {},
        method: init?.method ?? 'GET',
        path: url.pathname.split('/instruments/')[1] ?? '',
      });
      return reply(url);
    })
  );
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('sale form', () => {
  const sell = (target: InstrumentLotRow | null, wallets = WALLETS) => (
    <SellLotDialog
      lot={target}
      onOpenChange={() => {}}
      onSold={noop}
      products={[PRODUCT]}
      wallets={wallets}
      wsId="ws-1"
    />
  );
  const confirm = () =>
    screen.getByText('actions.confirm_sale') as HTMLButtonElement;

  it('starts blank for each lot and prices that lot', async () => {
    const view = show(sell(lot('lot-1')));
    await screen.findAllByText(/3,000,000/);
    type('sell-counterparty', 'First Buyer');
    type('sell-received', '555');
    fireEvent.click(input('sell-accept-bank')!);

    view.rerender(sell(lot('lot-2')));
    expect(input('sell-counterparty')?.value).toBe('');
    expect(input('sell-received')?.value).toBe('');
    expect(input('sell-accept-bank')?.getAttribute('aria-checked')).toBe(
      'false'
    );
    expect(screen.queryByText(/3,000,000/)).toBeNull();
    expect(confirm().disabled).toBe(true);
    await screen.findAllByText(/6,000,000/);

    type('sell-counterparty', 'Second Buyer');
    submit();
    await waitFor(() => expect(writes()).toHaveLength(1));
    expect(writes()[0]).toMatchObject({
      body: {
        accept_bank_figure: false,
        counterparty_name: 'Second Buyer',
        quantity: 3,
        received_amount: null,
        receiving_wallet_id: 'w-vnd',
      },
      path: 'lots/lot-2/dispose',
    });
  });

  it('starts blank and takes a new id when the same lot is reopened', async () => {
    const view = show(sell(lot('lot-1')));
    for (const buyer of ['First Buyer', 'Second Buyer']) {
      await waitFor(() => expect(confirm().disabled).toBe(false));
      expect(input('sell-counterparty')?.value).toBe('');
      type('sell-counterparty', buyer);
      submit();
      await waitFor(() => expect(writes().length).toBeGreaterThan(0));
      view.rerender(sell(null));
      view.rerender(sell(lot('lot-1')));
    }
    await waitFor(() => expect(writes()).toHaveLength(2));
    expect(writes()[0]?.body.id).not.toBe(writes()[1]?.body.id);
  });

  it('cannot be confirmed without a price for the sale', async () => {
    failPreview = true;
    show(sell(lot('lot-1')));
    await screen.findByText('dialogs.preview_failed');
    expect(confirm().disabled).toBe(true);
    submit();
    expect(writes()).toEqual([]);
  });

  it('cannot be paid into a wallet in another currency', async () => {
    show(sell(lot('lot-1'), [WALLETS[0]!]));
    await screen.findAllByText(/3,000,000/);
    expect(screen.getByText(/dialogs.no_wallet_in_currency.*VND/)).toBeTruthy();
    expect(confirm().disabled).toBe(true);
    submit();
    expect(writes()).toEqual([]);
  });
});

describe('coupon and lot forms', () => {
  it('starts a coupon blank for each lot', async () => {
    const coupon = (id: string) => (
      <RecordCouponDialog
        lot={lot(id)}
        onOpenChange={() => {}}
        onRecorded={noop}
        products={[PRODUCT]}
        wallets={WALLETS}
        wsId="ws-1"
      />
    );
    const view = show(coupon('lot-1'));
    type('cp-amt', '4000000');
    type('cp-desc', 'Receipt one');
    view.rerender(coupon('lot-2'));
    expect(input('cp-amt')?.value).toBe('');
    expect(input('cp-desc')?.value).toBe('');
  });

  it('starts a lot blank on every opening', async () => {
    const add = (open: boolean) => (
      <AddLotDialog
        canCreateConfidential
        onCreated={noop}
        onOpenChange={() => {}}
        open={open}
        products={[PRODUCT]}
        rateTables={[]}
        series={[]}
        wallets={WALLETS}
        wsId="ws-1"
      />
    );
    const view = show(add(true));
    type('lot-qty', '9');
    type('lot-seller', 'Someone');
    fireEvent.click(input('lot-conf')!);
    view.rerender(add(false));
    await waitFor(() => expect(input('lot-qty')).toBeNull());
    view.rerender(add(true));
    expect(input('lot-qty')?.value).toBe('1');
    expect(input('lot-seller')?.value).toBe('');
    expect(input('lot-conf')?.getAttribute('aria-checked')).toBe('false');
  });

  it('says how to add the first product and sends no lot without one', async () => {
    const page = (products: InstrumentProduct[]) => (
      <InstrumentsWorkspace
        canCreateConfidential
        canManage
        currency="USD"
        initialPortfolio={{ ...PORTFOLIO, lots: [], products }}
        wallets={WALLETS}
        wsId="ws-1"
      />
    );
    show(page([]));
    fireEvent.click(screen.getByText('actions.add_first_lot'));
    expect(screen.getByText('products.first_step')).toBeTruthy();
    expect(input('lot-qty')).toBeNull();
    expect(writes()).toEqual([]);

    cleanup();
    show(page([PRODUCT]));
    fireEvent.click(screen.getByText('actions.add_first_lot'));
    expect(screen.queryByText('products.first_step')).toBeNull();
    submit();
    await waitFor(() => expect(writes()).toHaveLength(1));
  });

  it('sends no lot for a day without saved rates, and says why', () => {
    const form = (rateTables: InstrumentRateTable[]) => (
      <AddLotDialog
        canCreateConfidential
        onCreated={noop}
        onOpenChange={() => {}}
        open
        products={[PRODUCT]}
        rateTables={rateTables}
        series={[]}
        wallets={WALLETS}
        wsId="ws-1"
      />
    );
    show(form([]));
    submit();
    expect(screen.getByRole('alert').textContent).toBe('dialogs.no_rates');
    cleanup();

    show(form([flatRates('p-1')]));
    expect(screen.queryByText(/dialogs.no_rates/)).toBeNull();
    type('lot-buy-date', '2019-12-31');
    submit();
    expect(screen.getAllByText(/no_rates_on.*31 Dec 2019/)).toHaveLength(2);
    expect(writes()).toEqual([]);
  });

  it('does not say that there is no product when loading failed', async () => {
    vi.stubGlobal('fetch', async () => new Response(null, { status: 500 }));
    show(
      <InstrumentsWorkspace
        canCreateConfidential
        canManage
        currency="USD"
        wallets={WALLETS}
        wsId="ws-1"
      />
    );
    await screen.findByText('errors.load_failed');
    expect(screen.queryByText('actions.add_first_lot')).toBeNull();
    fireEvent.click(screen.getByText('actions.add_lot'));
    expect(
      (screen.getByText('actions.submit') as HTMLButtonElement).disabled
    ).toBe(true);
  });

  it('dates new entries by the local calendar', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const localMorning = new Date(2026, 11, 22, 0, 30);
    const localNight = new Date(2026, 11, 22, 23, 30);
    for (const now of [localMorning, localNight]) {
      vi.setSystemTime(now);
      show(
        <SellLotDialog
          lot={lot('lot-1')}
          onOpenChange={() => {}}
          onSold={noop}
          products={[PRODUCT]}
          wallets={WALLETS}
          wsId="ws-1"
        />
      );
      expect(input('sell-date')?.value).toBe('2026-12-22');
      cleanup();
    }
  });
});

/** The row of a certificate; sold ones sit in a section that opens first. */
function pick(lotId: string) {
  const row = () =>
    document.querySelector<HTMLElement>(`[data-lot-id="${lotId}"]`);
  if (!row()) fireEvent.click(screen.getByText(/^overview\.closed_heading/));
  fireEvent.click(row()!);
}

function openMenu() {
  fireEvent.keyDown(screen.getByLabelText('certificate.more_actions'), {
    key: 'Enter',
  });
}

/** Interest and sales have their own button; the whole lot is in the menu. */
async function startVoid(kind: string) {
  if (kind === 'lot') openMenu();
  fireEvent.click(await screen.findByText(`void.${kind}_action`));
}

describe('voiding', () => {
  function open(canManage: boolean, lotId: string) {
    show(
      <InstrumentsWorkspace
        canCreateConfidential={false}
        canManage={canManage}
        currency="VND"
        initialPortfolio={PORTFOLIO}
        wallets={WALLETS}
        wsId="ws-1"
      />
    );
    pick(lotId);
  }

  it.each([
    ['lot-1', 'disposal', 'lots/lot-1/dispose', { disposal_id: 'd-1' }],
    ['lot-1', 'coupon', 'lots/lot-1/coupons', { coupon_id: 'c-1' }],
    ['lot-3', 'lot', 'lots/lot-3', {}],
  ])('asks before voiding: %s %s', async (lotId, kind, path, body) => {
    open(true, lotId);
    await startVoid(kind);
    await screen.findByText(`void.${kind}_description`);
    expect(writes()).toEqual([]);

    fireEvent.click(screen.getByText('actions.cancel'));
    await waitFor(() =>
      expect(screen.queryByText(`void.${kind}_description`)).toBeNull()
    );
    expect(writes()).toEqual([]);

    await startVoid(kind);
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(
      [...dialog.querySelectorAll('button')].find(
        (b) => b.textContent === `void.${kind}_action`
      )!
    );
    await waitFor(() =>
      expect(writes()).toEqual([{ body, method: 'DELETE', path }])
    );
  });

  it('sends a partial sale back to its sale, and hides voids from viewers', () => {
    open(true, 'lot-2');
    expect(screen.queryByLabelText('certificate.more_actions')).toBeNull();
    cleanup();
    for (const lotId of ['lot-1', 'lot-3']) {
      open(false, lotId);
      expect(screen.queryByText(/^void\./)).toBeNull();
      expect(screen.queryByLabelText('certificate.more_actions')).toBeNull();
      expect(screen.queryByText('actions.preview_sale')).toBeNull();
      expect(screen.queryByText('actions.record_coupon')).toBeNull();
      cleanup();
    }
  });
});

describe('results that could not be calculated', () => {
  it('says why projection charts are missing', () => {
    const projection = {
      asOf: '2026-12-22',
      chartsUnavailable: 'too_large',
      hasHiddenConfidentialLots: false,
      lotReturnSeries: null,
      lots: [],
      returnVsCoupons: null,
      scenarios: null,
      settings: {
        alternativeRate: 0,
        horizonYears: 50,
        inflation: 4,
        rateOffset: 0,
        reinvest: true,
        rollDay: 1,
        wholeCertificates: true,
      },
      tiles: null,
    } satisfies ProjectionResponse;
    show(
      <ProjectionView
        currency="VND"
        initialProjection={projection}
        wsId="ws-1"
      />
    );
    expect(screen.getByText('projection.charts_too_large')).toBeTruthy();
  });

  it('says when a rollover cannot be compared', async () => {
    vi.stubGlobal('fetch', async () =>
      Response.json({
        alternativeRate: 5,
        cashNeed: null,
        from: '2026-12-22',
        hasHiddenConfidentialLots: false,
        horizon: '2027-12-31',
        lots: [],
        rollover: null,
        rolloverError: 'No matching rate table tier',
        totals: null,
      })
    );
    show(<OptimiserView currency="VND" lots={[]} wsId="ws-1" />);
    fireEvent.click(screen.getByText('plan.change'));
    fireEvent.click(screen.getByText('actions.recalculate'));
    expect(
      await screen.findByText('optimiser.rollover_unavailable')
    ).toBeTruthy();
  });
});

describe('messages', () => {
  it('has every text used above in English and Vietnamese', () => {
    const lookup = (messages: unknown, key: string) =>
      key
        .split('.')
        .reduce<unknown>(
          (node, part) => (node as Record<string, unknown> | undefined)?.[part],
          messages
        );
    expect(used.size).toBeGreaterThan(50);
    for (const key of [...used, 'projection.charts_uncomputable']) {
      for (const messages of [en, vietnamese]) {
        expect(typeof lookup(messages['finance-instruments'], key), key).toBe(
          'string'
        );
      }
    }
  });
});
