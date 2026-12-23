// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { NuqsTestingAdapter } from 'nuqs/adapters/testing';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import en from '../../../messages/en.json';
import vietnamese from '../../../messages/vi.json';
import { FirstCertificate } from './first-certificate';
import { InstrumentsWorkspace } from './instruments-workspace';
import { flatRates } from './rate-table.fixture';
import type {
  InstrumentLotRow,
  InstrumentProduct,
  PortfolioResponse,
} from './types';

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

type Language = 'en' | 'vi';
const TEXTS = {
  en: en['finance-instruments'],
  vi: vietnamese['finance-instruments'],
};
const PRODUCT: InstrumentProduct = {
  currency: 'VND',
  day_count_basis: 365,
  face_value: 100_000_000,
  id: 'p-1',
  issuer_name: 'Synthetic Bank',
  product_name: 'Synthetic CD',
  rounding_mode: 'half_up',
};

let stored: PortfolioResponse;
let writes: Array<{ body: Record<string, unknown>; path: string }> = [];
let answer: (path: string) => Response | Promise<Response>;

const wrap = (language: Language, ui: ReactNode) => (
  <NextIntlClientProvider
    locale={language}
    messages={{ 'finance-instruments': TEXTS[language] }}
    timeZone="Asia/Ho_Chi_Minh"
  >
    <QueryClientProvider client={new QueryClient()}>
      <NuqsTestingAdapter hasMemory>{ui}</NuqsTestingAdapter>
    </QueryClientProvider>
  </NextIntlClientProvider>
);
const open = (language: Language) =>
  render(
    wrap(
      language,
      <InstrumentsWorkspace
        canCreateConfidential
        canManage
        currency="VND"
        initialPortfolio={stored}
        wallets={[
          { currency: 'VND', id: 'w-1', name: 'Dong', type: 'STANDARD' },
        ]}
        wsId="ws-1"
      />
    )
  );
const box = (id: string) =>
  document.getElementById(id) as HTMLInputElement | null;
const type = (id: string, value: string) =>
  fireEvent.change(box(id)!, { target: { value } });
const press = (name: string) =>
  fireEvent.click(screen.getByRole('button', { name }));
const submit = () => fireEvent.submit(document.querySelector('form')!);
const alerts = () =>
  screen.queryAllByRole('alert').map((alert) => alert.textContent);

beforeEach(() => {
  Element.prototype.scrollIntoView ??= () => {};
  Element.prototype.hasPointerCapture ??= () => false;
  stored = {
    can_view_confidential: true,
    has_hidden_confidential_lots: false,
    lots: [],
    products: [],
    rate_tables: [],
    series: [],
  };
  writes = [];
  answer = (path) => {
    if (path === 'products') stored = { ...stored, products: [PRODUCT] };
    if (path === 'rate-tables') {
      stored = { ...stored, rate_tables: [flatRates('p-1')] };
    }
    return Response.json({ id: 'p-1' }, { status: 201 });
  };
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      const path = url.split('/instruments/')[1]!;
      if (init?.method === 'POST') {
        writes.push({ body: JSON.parse(String(init.body)), path });
        return answer(path);
      }
      return path === 'portfolio'
        ? Response.json(stored)
        : Response.json({ asOf: '2026-12-22', lots: [] });
    })
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('the first start', () => {
  it.each(['en', 'vi'] as const)(
    'runs from the product to its rates to the certificate: %s',
    async (language) => {
      const {
        actions,
        dialogs,
        first_rates: rates,
        products,
      } = TEXTS[language];
      open(language);
      press(actions.add_first_lot);
      expect(screen.getByText(products.first_step)).toBeTruthy();
      type('pr-issuer', 'Synthetic Bank');
      type('pr-name', 'Synthetic CD');
      fireEvent.keyDown(box('pr-wallet')!, { key: 'ArrowDown' });
      fireEvent.keyDown(screen.getByRole('option', { name: /Dong/ }), {
        key: 'Enter',
      });
      submit();

      await waitFor(() => expect(box('rates-from')).not.toBeNull());
      type('rates-from', '2026-01-01');
      press(rates.add_limit);
      type('rates-limit-0', '100000000');
      fireEvent.click(box('rates-rule-from')!);
      press(rates.add_period);
      type('rates-to-0', '180');
      type('rates-0-0', '3');
      type('rates-0-1', '3.5');
      type('rates-to-1', '365');
      type('rates-1-0', '8.2');
      type('rates-1-1', '8,6');
      submit();

      // Nothing is sent before everything was written out once more.
      const review = document
        .querySelector('form')!
        .textContent!.replaceAll('\u00a0', ' ');
      const written =
        language === 'en'
          ? [
              '1 Jan 2026',
              'Under ₫100,000,000',
              'From ₫100,000,000',
              '3.0% for 1 to 180 days',
              '8.6% for 181 to 365 days',
            ]
          : [
              '1 thg 1, 2026',
              '100.000.000',
              '3,0% khi giữ từ 1 đến 180 ngày',
              '8,6% khi giữ từ 181 đến 365 ngày',
            ];
      for (const text of written) expect(review).toContain(text);
      expect(document.activeElement?.textContent).toBe(rates.review_heading);
      expect(writes.map(({ path }) => path)).toEqual(['products']);

      submit();
      await waitFor(() => expect(box('lot-qty')).not.toBeNull());
      expect(writes[1]).toEqual({
        body: {
          bands: [
            { max_days: 180, min_days: 1 },
            { max_days: 365, min_days: 181 },
          ],
          cells: [
            { annual_rate: 3, band_index: 0, tier_index: 0 },
            { annual_rate: 3.5, band_index: 0, tier_index: 1 },
            { annual_rate: 8.2, band_index: 1, tier_index: 0 },
            { annual_rate: 8.6, band_index: 1, tier_index: 1 },
          ],
          effective_from: '2026-01-01',
          id: expect.any(String),
          product_id: 'p-1',
          source: 'manual',
          status: 'active',
          tiers: [
            { max_amount: 99_999_999, min_amount: 0 },
            { max_amount: null, min_amount: 100_000_000 },
          ],
        },
        path: 'rate-tables',
      });
      expect(screen.queryByText(dialogs.no_rates)).toBeNull();
      submit();
      await waitFor(() => expect(writes[2]?.path).toBe('lots'));
      expect(writes[2]?.body.product_id).toBe('p-1');
    }
  );

  it('goes on where it was left', () => {
    stored = { ...stored, products: [PRODUCT] };
    open('en');
    press('Add your first certificate');
    expect(box('rates-from')).not.toBeNull();
    cleanup();

    stored = { ...stored, rate_tables: [flatRates('p-1')] };
    open('en');
    press('Add your first certificate');
    expect(box('lot-qty')).not.toBeNull();
  });

  it('offers Import only when there is something to open', () => {
    const onImport = vi.fn();
    render(wrap('en', <FirstCertificate canManage onStart={() => {}} />));
    expect(screen.queryByRole('button', { name: 'Import' })).toBeNull();
    cleanup();
    render(
      wrap(
        'en',
        <FirstCertificate canManage onImport={onImport} onStart={() => {}} />
      )
    );
    press('Import');
    expect(onImport).toHaveBeenCalledTimes(1);
  });
});

describe('the first rates', () => {
  const start = (language: Language = 'en') => {
    stored = { ...stored, products: [PRODUCT] };
    open(language);
    press(TEXTS[language].actions.add_first_lot);
  };
  const fill = () => {
    type('rates-from', '2026-01-01');
    type('rates-to-0', '365');
    type('rates-0-0', '8.6');
  };

  it.each<[Language, string]>([
    ['en', 'Period 2 starts on day 181, so it can’t end before that.'],
    [
      'vi',
      'Giai đoạn 2 bắt đầu từ ngày thứ 181 nên không thể kết thúc trước đó.',
    ],
  ])('stay in the form with the reason: %s', (language, reason) => {
    const { first_rates: rates } = TEXTS[language];
    start(language);
    submit();
    expect(alerts()).toEqual([rates.problems.start]);

    type('rates-from', '2026-01-01');
    type('rates-to-0', '180');
    type('rates-0-0', '3');
    press(rates.add_period);
    type('rates-to-1', '90');
    type('rates-1-0', '8.6');
    submit();
    expect(alerts()).toEqual([reason]);
    expect(box('rates-to-1')?.value).toBe('90');
    expect(writes).toEqual([]);
  });

  it.each<[Language, string, string, string]>([
    [
      'en',
      'The term is 36 months, about 1,095 days.',
      'The rates already end on day 365.',
      'After day 365, this page can’t show a value.',
    ],
    [
      'vi',
      'Kỳ hạn là 36 tháng, khoảng 1.095 ngày.',
      'Lãi suất đã dừng ở ngày thứ 365.',
      'Sau ngày thứ 365, trang này không tính được giá trị.',
    ],
  ])(
    'warn when they end before the term does: %s',
    (language, term, early, end) => {
      const { first_rates: rates } = TEXTS[language];
      const text = () => document.querySelector('form')?.textContent;
      stored = {
        ...stored,
        products: [{ ...PRODUCT, underlying_term_months: 36 }],
      };
      open(language);
      press(TEXTS[language].actions.add_first_lot);
      fill();
      press(rates.add_period);
      type('rates-to-1', '1095');
      type('rates-1-0', '7.4');
      // The note stands at the last period only, and is read with its box.
      expect(screen.getAllByText(new RegExp(term))).toHaveLength(1);
      expect(box('rates-to-0')?.getAttribute('aria-describedby')).toBeNull();
      expect(box('rates-to-1')?.getAttribute('aria-describedby')).toBe(
        'rates-end-hint'
      );
      submit();
      expect(text()).toContain(rates.review_hint);
      expect(text()).not.toContain(term);

      press(rates.back);
      press(rates.remove_period.replace('{number}', '2'));
      submit();
      expect(alerts()).toEqual([expect.stringContaining(`${term} ${early}`)]);
      expect(text()).toContain(end);
      expect(writes).toEqual([]);
    }
  );

  it('keep what was typed when something is changed after the check', () => {
    start();
    fill();
    submit();
    expect(box('rates-to-0')).toBeNull();
    press('Change something');
    expect(box('rates-to-0')?.value).toBe('365');
    expect(box('rates-0-0')?.value).toBe('8.6');
  });

  it('drop the rates of an amount that is removed', () => {
    start();
    press('Add an amount');
    press('Add an amount');
    type('rates-limit-0', '100000000');
    type('rates-limit-1', '500000000');
    ['1', '2', '3'].forEach((rate, tier) => type(`rates-0-${tier}`, rate));
    press('Remove amount 1');
    expect(box('rates-limit-0')?.value).toBe('500,000,000');
    expect(box('rates-0-0')?.value).toBe('1');
    expect(box('rates-0-1')?.value).toBe('3');
    expect(box('rates-0-2')).toBeNull();
  });

  it('leave a certificate form alone that was opened in the meantime', async () => {
    const lot: InstrumentLotRow = {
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
      quantity: 1,
      rate_table_id: null,
      seller_name: null,
      series_id: null,
      status: 'holding',
      tier_index: 0,
      underlying_series: null,
    };
    stored = {
      ...stored,
      lots: [lot],
      products: [PRODUCT],
    };
    open('en');
    fireEvent.mouseDown(screen.getByRole('tab', { name: 'Rates' }));
    press('Enter the rates');
    fill();
    submit();
    let refreshed = () => {};
    const list = new Promise<void>((resolve) => {
      refreshed = resolve;
    });
    const plain = globalThis.fetch;
    vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
      if (init?.method !== 'POST') await list;
      return plain(url, init);
    });
    submit();
    await waitFor(() => expect(document.querySelector('form')).toBeNull());
    press('Add certificate');
    type('lot-seller', 'Synthetic seller');
    refreshed();
    // The fresh list is there once nothing asks for the rates any more.
    await waitFor(() =>
      expect(screen.queryByText('Enter the rates')).toBeNull()
    );
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(box('lot-seller')?.value).toBe('Synthetic seller');
  });

  it('are not saved twice, and say so when they are there already', async () => {
    start();
    fill();
    submit();
    answer = () => Promise.reject(new TypeError('Failed to fetch'));
    submit();
    await waitFor(() => expect(alerts()).toEqual([TEXTS.en.errors.reply_lost]));

    answer = () =>
      Response.json(
        {
          message:
            'Rate table effective date range overlaps an existing active or superseded version',
        },
        { status: 409 }
      );
    submit();
    await waitFor(() =>
      expect(alerts()).toEqual([TEXTS.en.errors.rates_overlap])
    );
    expect(box('lot-qty')).toBeNull();
  });
});
