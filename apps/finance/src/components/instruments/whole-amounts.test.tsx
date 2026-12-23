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
import {
  AddLotDialog,
  RecordCouponDialog,
  SellLotDialog,
} from './instrument-dialogs';
import { InstrumentsWorkspace } from './instruments-workspace';
import type {
  InstrumentCoupon,
  InstrumentLotRow,
  InstrumentProduct,
  PortfolioResponse,
  ValuationResponse,
  WalletOption,
} from './types';
import { parseWholeAmount } from './whole-amounts';

const visibility = vi.hoisted(() => ({ isConfidential: false }));

vi.mock('next-intl', () => {
  const t = (key: string, params?: Record<string, unknown>) =>
    params ? `${key}:${JSON.stringify(params)}` : key;
  return { useLocale: () => 'en', useTranslations: () => t };
});
vi.mock(
  '@tuturuuu/ui/finance/shared/charts/use-finance-confidential-visibility',
  () => ({
    FINANCE_HIDDEN_AMOUNT: '••••••',
    useFinanceConfidentialVisibility: () => visibility,
  })
);

globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
} as unknown as typeof ResizeObserver;

const DONG: InstrumentProduct = {
  currency: 'VND',
  day_count_basis: 365,
  face_value: 100_000_000,
  id: 'p-vnd',
  issuer_name: 'Synthetic Bank',
  product_name: 'Synthetic CD',
  rounding_mode: 'half_up',
};
const DOLLARS: InstrumentProduct = {
  ...DONG,
  currency: 'USD',
  face_value: 1000,
  id: 'p-usd',
};
const WALLETS: WalletOption[] = [
  { currency: 'USD', id: 'w-usd', name: 'Dollars', type: 'STANDARD' },
  { currency: 'VND', id: 'w-vnd', name: 'Dong', type: 'STANDARD' },
];
const NOTICE = 'errors.currency_has_cents:{"currency":"USD"}';

function lot(
  product: InstrumentProduct,
  extra: Partial<InstrumentLotRow> = {}
) {
  return {
    bank_reference: null,
    coupons: [],
    disposals: [],
    face_value: product.face_value,
    id: 'lot-1',
    is_confidential: false,
    is_redacted: false,
    parent_lot_id: null,
    product_id: product.id,
    purchase_date: '2026-06-01',
    quantity: 3,
    rate_table_id: 't-1',
    seller_name: null,
    series_id: null,
    status: 'holding',
    tier_index: 0,
    underlying_series: 'lot-1',
    ...extra,
  } satisfies InstrumentLotRow;
}

const portfolio = (lots: InstrumentLotRow[] = []): PortfolioResponse => ({
  can_view_confidential: true,
  has_hidden_confidential_lots: false,
  lots,
  products: [DONG, DOLLARS],
  rate_tables: [],
  series: [],
});

let writes: Array<Record<string, unknown>> = [];
let answer: () => Response;

function reply(path: string): Response {
  if (path.endsWith('/portfolio')) return Response.json(portfolio());
  const breakdown = {
    couponsNetted: 0,
    daysHeld: 200,
    principal: 3000,
    proceeds: 3000,
    quantity: 3,
    rate: 800,
    tableReturn: 0,
  };
  return Response.json({
    asOf: '2026-12-22',
    lots: [{ breakdown, lotId: 'lot-1', quantity: 3 }],
  });
}

const show = (ui: ReactNode) =>
  render(
    <NuqsTestingAdapter hasMemory>
      <QueryClientProvider client={new QueryClient()}>{ui}</QueryClientProvider>
    </NuqsTestingAdapter>
  );
const noop = async () => {};
const type = (id: string, value: string) =>
  fireEvent.change(document.getElementById(id)!, { target: { value } });
const submit = () => fireEvent.submit(document.querySelector('form')!);
const button = (text: string) => screen.getByText(text) as HTMLButtonElement;

const sell = (product: InstrumentProduct) => (
  <SellLotDialog
    lot={lot(product)}
    onOpenChange={() => {}}
    onSold={noop}
    products={[product]}
    wallets={WALLETS}
    wsId="ws-1"
  />
);
const coupon = (product: InstrumentProduct) => (
  <RecordCouponDialog
    lot={lot(product)}
    onOpenChange={() => {}}
    onRecorded={noop}
    products={[product]}
    wallets={WALLETS}
    wsId="ws-1"
  />
);
const addLot = (product: InstrumentProduct) => (
  <AddLotDialog
    canCreateConfidential
    onCreated={noop}
    onOpenChange={() => {}}
    open
    products={[product]}
    rateTables={[]}
    series={[]}
    wallets={WALLETS}
    wsId="ws-1"
  />
);
const page = (currency: string, lots: InstrumentLotRow[] = []) => (
  <InstrumentsWorkspace
    canCreateConfidential
    canManage
    currency={currency}
    initialPortfolio={portfolio(lots)}
    wallets={WALLETS}
    wsId="ws-1"
  />
);

beforeEach(() => {
  writes = [];
  answer = () => Response.json({ id: 'x' });
  visibility.isConfidential = false;
  vi.stubGlobal(
    'fetch',
    vi.fn(async (path: string, init?: RequestInit) => {
      if (!init?.method || init.method === 'GET') return reply(path);
      writes.push(JSON.parse(String(init.body)));
      return answer();
    })
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('a currency with cents', () => {
  it.each([
    ['sale', sell, 'actions.confirm_sale'],
    ['coupon', coupon, 'actions.submit'],
    ['lot', addLot, 'actions.submit'],
  ])('is refused at the top of the %s form', async (_form, form, save) => {
    show(form(DOLLARS));
    expect(screen.getByText(NOTICE)).toBeTruthy();
    if (form === sell) await screen.findByText('dialogs.expected_proceeds');
    if (form === coupon) type('cp-amt', '15');
    expect(button(save).disabled).toBe(true);
    submit();
    expect(writes).toEqual([]);
    cleanup();

    show(form(DONG));
    expect(screen.queryByText(/currency_has_cents/)).toBeNull();
    await waitFor(() => expect(button(save).disabled).toBe(false));
  });

  it('takes the place of the form for a new product', () => {
    show(page('USD'));
    fireEvent.click(screen.getByText('actions.manage_products'));
    expect(screen.getByText(NOTICE)).toBeTruthy();
    expect(screen.getByText(/products.currency_notice.*USD/)).toBeTruthy();
    expect(document.getElementById('pr-issuer')).toBeNull();
    cleanup();

    show(page('VND'));
    fireEvent.click(screen.getByText('actions.manage_products'));
    expect(screen.queryByText(/currency_has_cents/)).toBeNull();
    expect(document.getElementById('pr-issuer')).not.toBeNull();
  });

  it.each([
    ['sale', sell],
    ['coupon', coupon],
    ['lot', addLot],
  ])(
    'refused by the server is shown in the reader’s language: %s',
    async (_form, form) => {
      answer = () =>
        Response.json(
          { code: 'currency_has_cents', currency: 'USD', message: 'English' },
          { status: 400 }
        );
      show(form(DONG));
      if (form === sell) await screen.findByText('dialogs.expected_proceeds');
      if (form === coupon) type('cp-amt', '15');
      submit();
      expect(await screen.findByText(NOTICE)).toBeTruthy();
      expect(screen.queryByText('English')).toBeNull();
    }
  );

  it('is named when a coupon that waits for review cannot be confirmed', async () => {
    answer = () =>
      Response.json(
        { code: 'currency_has_cents', currency: 'USD', message: 'English' },
        { status: 400 }
      );
    const waiting: InstrumentCoupon = {
      amount: 45,
      amount_per_certificate: 15,
      id: 'c-1',
      lot_id: 'lot-1',
      pay_date: '2026-06-01',
      receipt_description: null,
      receipt_sequence: 1,
      receiving_wallet_id: null,
      review_reason: null,
      source: 'receipt',
      status: 'needs_review',
    };
    show(page('USD', [lot(DOLLARS, { coupons: [waiting] })]));
    fireEvent.click(screen.getByText('actions.confirm_received'));
    expect(await screen.findByText(NOTICE)).toBeTruthy();
    expect(writes).toEqual([
      { coupon_id: 'c-1', decision: 'confirm_received' },
    ]);
  });
});

describe('an amount with decimals', () => {
  it('is not rounded in a sale', async () => {
    show(sell(DONG));
    await screen.findByText('dialogs.expected_proceeds');
    type('sell-received', '3000.4');
    fireEvent.click(button('actions.confirm_sale'));
    expect(await screen.findByText('errors.whole_amount')).toBeTruthy();
    expect(writes).toEqual([]);

    type('sell-received', '3001');
    fireEvent.click(button('actions.confirm_sale'));
    await waitFor(() => expect(writes).toHaveLength(1));
    expect(writes[0]?.received_amount).toBe(3001);
  });

  it('is not rounded in a coupon', async () => {
    show(coupon(DONG));
    type('cp-amt', '15.5');
    fireEvent.click(button('actions.submit'));
    expect(await screen.findByText('errors.whole_amount')).toBeTruthy();
    expect(writes).toEqual([]);

    type('cp-amt', '16');
    fireEvent.click(button('actions.submit'));
    await waitFor(() => expect(writes).toHaveLength(1));
    expect(writes[0]?.amount_per_certificate).toBe(16);
  });

  it.each([
    [0, 0],
    [15, 15],
    [9007199254740991, 9007199254740991],
    [undefined, null],
    [Number.NaN, null],
    [-5, null],
    [12.5, null],
    [2 ** 53, null],
  ])('is told apart from a whole one: %j', (typed, amount) => {
    expect(parseWholeAmount(typed)).toBe(amount);
  });
});

describe('the reason under hidden amounts', () => {
  const holdings = (hasHiddenConfidentialLots: boolean) => {
    const valuation: ValuationResponse = {
      asOf: '2026-12-22',
      hasHiddenConfidentialLots,
      lots: [],
      totals: null,
    };
    show(
      <HoldingsView
        canManage={false}
        currency="VND"
        onResolveCouponReview={noop}
        onSelectLot={() => {}}
        portfolio={portfolio([lot(DONG)])}
        valuation={valuation}
      />
    );
  };

  it('is Show numbers when nothing else hides the totals', () => {
    visibility.isConfidential = true;
    holdings(false);
    expect(screen.getAllByText('stats.hidden_amounts_hint')).toHaveLength(1);
    expect(screen.queryByText('stats.hidden_totals_hint')).toBeNull();
  });

  it.each([true, false])(
    'is the confidential lots when there are any (numbers hidden: %s)',
    (hidden) => {
      visibility.isConfidential = hidden;
      holdings(true);
      expect(screen.getAllByText('stats.hidden_totals_hint')).toHaveLength(1);
      expect(screen.queryByText('stats.hidden_amounts_hint')).toBeNull();
    }
  );

  it('is given for the lot that is open', () => {
    visibility.isConfidential = true;
    const openLot = (extra: Partial<InstrumentLotRow>) => {
      show(page('VND', [lot(DONG, extra)]));
      fireEvent.click(document.querySelector('[data-lot-id="lot-1"]')!);
    };
    openLot({});
    expect(screen.getByText('stats.hidden_amounts_hint')).toBeTruthy();
    cleanup();
    openLot({ is_confidential: true, is_redacted: true });
    expect(screen.getByText('stats.hidden_totals_hint')).toBeTruthy();
    expect(screen.queryByText('stats.hidden_amounts_hint')).toBeNull();
  });
});

describe('messages', () => {
  it('has every new text in English and Vietnamese', () => {
    const texts = [en, vietnamese].map(({ 'finance-instruments': all }) => [
      all.errors.currency_has_cents,
      all.errors.whole_amount,
      all.stats.hidden_amounts_hint,
    ]);
    for (const [cents] of texts) expect(cents).toContain('{currency}');
    expect(new Set(texts.flat()).size).toBe(6);
  });

  it('names the button that shows the amounts as the page does', () => {
    for (const messages of [en, vietnamese]) {
      expect(
        messages['finance-instruments'].stats.hidden_amounts_hint
      ).toContain(messages['transaction-data-table'].show_confidential);
    }
  });
});
