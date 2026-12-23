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
import { HoldingsView } from './holdings-view';
import { RecordCouponDialog } from './instrument-dialogs';
import { InstrumentsWorkspace } from './instruments-workspace';
import { OptimiserView } from './optimiser-view';
import { ProjectionView } from './projection-view';
import { RateTablesView } from './rate-tables-view';
import type {
  InstrumentLotRow,
  InstrumentProduct,
  PortfolioResponse,
  ValuationResponse,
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
  can_view_confidential: false,
  has_hidden_confidential_lots: false,
  lots: [lot('lot-1'), lot('lot-2', { product_id: 'p-usd' })],
  products: [PRODUCT, { ...PRODUCT, currency: 'USD', id: 'p-usd' }],
  rate_tables: [],
  series: [],
};
const CURVE = [1, 100, 200].map((day) => ({
  date: '2026-12-01',
  day,
  proceeds: 300_000_000 + day,
  rate: 800,
  tableReturn: day,
}));

let requests: string[] = [];
let curveReply: 'fails' | 'ready' | 'too large' = 'ready';

function reply(url: URL): Response {
  if (url.pathname.endsWith('/portfolio')) return Response.json(PORTFOLIO);
  const wantsCurve = url.searchParams.get('curve') === '1';
  if (wantsCurve && curveReply === 'fails') {
    return Response.json({ message: 'Synthetic failure' }, { status: 500 });
  }
  return Response.json({
    asOf: '2026-12-22',
    hasHiddenConfidentialLots: false,
    lots: [
      {
        breakdown: null,
        lotId: url.searchParams.get('lotId') ?? 'lot-1',
        payoffCurve: wantsCurve && curveReply === 'ready' ? CURVE : null,
        payoffCurveTooLarge: wantsCurve && curveReply === 'too large',
        rateChanges: null,
      },
    ],
    totals: null,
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

beforeEach(() => {
  requests = [];
  curveReply = 'ready';
  vi.stubGlobal(
    'fetch',
    vi.fn(async (path: string) => {
      const url = new URL(path, 'http://finance.test');
      requests.push(
        `${url.pathname.split('/instruments/')[1] ?? ''}${url.search}`
      );
      return reply(url);
    })
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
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

describe('payoff chart', () => {
  const portfolio: PortfolioResponse = {
    ...PORTFOLIO,
    has_hidden_confidential_lots: true,
    lots: [
      ...PORTFOLIO.lots,
      lot('lot-3', { status: 'sold' }),
      lot('lot-4', { is_confidential: true, is_redacted: true }),
    ],
  };
  const curveRequests = () => requests.filter((r) => r.includes('curve=1'));
  const chart = () =>
    screen.findByRole('img', { name: 'lot_detail.return_by_sell_date' });

  function openLots(initialPortfolio?: PortfolioResponse) {
    show(
      <InstrumentsWorkspace
        canCreateConfidential={false}
        canManage
        currency="VND"
        initialPortfolio={initialPortfolio}
        wsId="ws-1"
      />
    );
  }
  const openDetail = () => pick('lot-1');

  it('is asked for one held, visible lot at a time', async () => {
    openLots(portfolio);
    expect(curveRequests()).toEqual([]);
    openDetail();
    await chart();
    expect(curveRequests()).toEqual(['value?changes=0&curve=1&lotId=lot-1']);

    pick('lot-3');
    expect(screen.getByText('lot_detail.not_held')).toBeTruthy();
    pick('lot-4');
    expect(screen.getByText('stats.hidden_totals_hint')).toBeTruthy();
    expect(curveRequests()).toHaveLength(1);

    pick('lot-2');
    await chart();
    expect(curveRequests()[1]).toBe('value?changes=0&curve=1&lotId=lot-2');
    // Its amounts are in dollars although the workspace uses dong.
    expect(screen.getByText(/\$300,000,/)).toBeTruthy();
  });

  it('says when a lot has too much for a chart', async () => {
    curveReply = 'too large';
    openLots(portfolio);
    openDetail();
    expect(await screen.findByText('lot_detail.curve_too_large')).toBeTruthy();
  });

  it('says when the chart cannot be calculated', async () => {
    curveReply = 'fails';
    openLots(portfolio);
    openDetail();
    expect(screen.getByText('lot_detail.curve_loading')).toBeTruthy();
    expect(
      await screen.findByText('lot_detail.curve_unavailable')
    ).toBeTruthy();
  });

  it('is not asked for when the page loads, and again after a change', async () => {
    openLots();
    await waitFor(() => expect(requests).toHaveLength(2));
    expect([...requests].sort()).toEqual(['portfolio', 'value?changes=1']);

    await waitFor(() =>
      expect(document.querySelector('[data-lot-id="lot-1"]')).toBeTruthy()
    );
    openDetail();
    await chart();
    expect(curveRequests()).toHaveLength(1);
    openMenu();
    fireEvent.click(await screen.findByText('void.lot_action'));
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(
      [...dialog.querySelectorAll('button')].find(
        (b) => b.textContent === 'void.lot_action'
      )!
    );
    await waitFor(() => expect(curveRequests()).toHaveLength(2));
  });
});

describe('lots in different currencies', () => {
  const totals = {
    couponsPaid: 0,
    principal: 600_000_000,
    proceeds: 610_000_000,
    tableReturn: 10_000_000,
  };

  it('labels each lot with its own currency and says why totals are missing', () => {
    const breakdown = {
      bandIndex: 0,
      couponsNetted: 0,
      daysHeld: 200,
      principal: 300_000_000,
      proceeds: 305_000_000,
      quantity: 3,
      rate: 800,
      tableReturn: 5_000_000,
    };
    const priced = (lotId: string, currency: string) => ({
      breakdown,
      currency,
      isConfidential: false,
      isRedacted: false,
      lastSaleDate: null,
      lotId,
      payoffCurve: null,
      purchaseDate: '2026-06-01',
      quantity: 3,
      rateChanges: null,
      tierIndex: 0,
      underlyingSeries: lotId,
    });
    const view = (valuation: ValuationResponse) => (
      <HoldingsView
        canManage={false}
        currency="VND"
        onResolveCouponReview={async () => {}}
        onSelectLot={() => {}}
        portfolio={PORTFOLIO}
        valuation={valuation}
      />
    );
    const lots = [priced('lot-1', 'VND'), priced('lot-2', 'USD')];
    const page = show(
      view({
        asOf: '2026-12-22',
        currency: null,
        hasHiddenConfidentialLots: false,
        hasMixedCurrencies: true,
        lots,
        totals: null,
      })
    );
    expect(screen.getAllByText('stats.mixed_currencies_hint')).toHaveLength(1);
    expect(screen.queryByText('stats.hidden_totals_hint')).toBeNull();
    expect(screen.getByText(/₫305,000,000/)).toBeTruthy();
    expect(screen.getByText(/\$305,000,000/)).toBeTruthy();

    // One currency that is not the workspace's: the totals carry it too.
    page.rerender(
      view({
        asOf: '2026-12-22',
        currency: 'USD',
        hasHiddenConfidentialLots: false,
        hasMixedCurrencies: false,
        lots,
        totals,
      })
    );
    expect(screen.getByText(/\$610,000,000/)).toBeTruthy();
  });

  it('says so in the projection and in a plan', async () => {
    vi.stubGlobal('fetch', async (path: string) =>
      Response.json({
        cashNeed: null,
        currency: null,
        hasHiddenConfidentialLots: false,
        hasMixedCurrencies: true,
        lots: [],
        rollover: null,
        settings: {},
        tiles: null,
        totals: null,
        ...(path.includes('projection') ? {} : { horizon: '2027-12-31' }),
      })
    );
    show(<ProjectionView currency="VND" wsId="ws-1" />);
    expect(await screen.findByText('stats.mixed_currencies_hint')).toBeTruthy();
    cleanup();
    show(<OptimiserView currency="VND" lots={[]} wsId="ws-1" />);
    fireEvent.click(screen.getByText('plan.change'));
    fireEvent.click(screen.getByText('actions.recalculate'));
    expect(await screen.findByText('stats.mixed_currencies_hint')).toBeTruthy();
  });

  it('asks for cash in the workspace currency and takes any whole amount', async () => {
    const bodies: unknown[] = [];
    vi.stubGlobal('fetch', async (_path: string, init?: RequestInit) => {
      bodies.push(JSON.parse(String(init?.body)));
      return Response.json({ message: 'Synthetic refusal' }, { status: 400 });
    });
    show(<OptimiserView currency="USD" lots={[]} wsId="ws-1" />);
    fireEvent.click(screen.getByText('plan.change'));
    const amount = document.getElementById('opt-cash-need') as HTMLInputElement;
    expect(amount.placeholder).toBe(
      'optimiser.cash_need_placeholder:{"currency":"USD"}'
    );
    for (const messages of [en, vietnamese]) {
      const hint =
        messages['finance-instruments'].optimiser.cash_need_placeholder;
      expect(hint).toContain('{currency}');
      expect(hint).not.toContain('VND');
    }
    fireEvent.change(amount, { target: { value: '5001' } });
    expect(amount.value).toBe('5,001');
    fireEvent.change(document.getElementById('opt-need-date')!, {
      target: { value: '2027-03-01' },
    });
    fireEvent.click(screen.getByText('actions.recalculate'));
    // The browser let the amount through: the answer is on the page.
    expect(await screen.findByText('Synthetic refusal')).toBeTruthy();
    expect(bodies).toEqual([
      expect.objectContaining({
        cash_need: { amount: 5001, date: '2027-03-01' },
      }),
    ]);
  });
});

describe('coupon form', () => {
  it('names the currency of the certificate', () => {
    show(
      <RecordCouponDialog
        lot={lot('lot-2', { product_id: 'p-usd' })}
        onOpenChange={() => {}}
        onRecorded={async () => {}}
        products={PORTFOLIO.products}
        wallets={[]}
        wsId="ws-1"
      />
    );
    const amount = document.getElementById('cp-amt') as HTMLInputElement;
    expect(amount.placeholder).toBe(
      'dialogs.coupon_per_cert_placeholder:{"currency":"USD"}'
    );
    for (const messages of [en, vietnamese]) {
      const hint =
        messages['finance-instruments'].dialogs.coupon_per_cert_placeholder;
      expect(hint).toContain('{currency}');
      expect(hint).not.toContain('VND');
    }
  });

  it('refuses a scheduled amount of zero and sends an empty one', async () => {
    const changed = vi.fn(async () => {});
    show(
      <RateTablesView
        today="2026-12-20"
        canManage
        onChanged={changed}
        products={[PRODUCT]}
        rateTables={[]}
        series={[]}
        wsId="ws-1"
      />
    );
    fireEvent.change(document.getElementById('series-code')!, {
      target: { value: 'SYN-1' },
    });
    const amount = screen.getByPlaceholderText(
      'rate_tables.coupon_amount_placeholder'
    );
    const send = () => fireEvent.click(screen.getByText('actions.save_series'));
    fireEvent.change(amount, { target: { value: '0' } });
    send();
    expect(requests).toEqual([]);

    fireEvent.change(amount, { target: { value: '' } });
    send();
    await waitFor(() => expect(changed).toHaveBeenCalledTimes(1));
    expect(requests).toEqual(['series']);
  });

  it('sends nothing until the amount is above zero', async () => {
    const recorded = vi.fn(async () => {});
    show(
      <RecordCouponDialog
        lot={lot('lot-1')}
        onOpenChange={() => {}}
        onRecorded={recorded}
        products={[PRODUCT]}
        wallets={[]}
        wsId="ws-1"
      />
    );
    const amount = document.getElementById('cp-amt') as HTMLInputElement;
    const send = () => fireEvent.click(screen.getByText('actions.submit'));
    for (const value of ['', '0', '-5']) {
      fireEvent.change(amount, { target: { value } });
      send();
    }
    expect(requests).toEqual([]);

    fireEvent.change(amount, { target: { value: '4000000' } });
    send();
    await waitFor(() => expect(recorded).toHaveBeenCalledTimes(1));
    expect(requests).toEqual(['lots/lot-1/coupons']);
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
    expect(used.size).toBeGreaterThan(30);
    for (const key of used) {
      for (const messages of [en, vietnamese]) {
        expect(typeof lookup(messages['finance-instruments'], key), key).toBe(
          'string'
        );
      }
    }
  });
});
