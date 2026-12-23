// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { NuqsTestingAdapter } from 'nuqs/adapters/testing';
import { type ReactNode, useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import en from '../../../messages/en.json';
import viMessages from '../../../messages/vi.json';
import { AmountInput } from './amount-input';
import { InstrumentsWorkspace } from './instruments-workspace';
import { RateTimeline } from './rate-timeline';
import type {
  InstrumentLotRow,
  InstrumentRateTable,
  LotValuationItem,
  PortfolioResponse,
  RateChangeItem,
  ValuationResponse,
} from './types';

const visibility = vi.hoisted(() => ({ isConfidential: false }));
vi.mock(
  '@tuturuuu/ui/finance/shared/charts/use-finance-confidential-visibility',
  () => ({
    FINANCE_HIDDEN_AMOUNT: '••••••',
    useFinanceConfidentialVisibility: () => visibility,
  })
);

const AS_OF = '2026-12-20';
const messages = { en, vi: viMessages };
type Locale = keyof typeof messages;

function lot(id: string, over: Partial<InstrumentLotRow> = {}) {
  return {
    bank_reference: null,
    coupons: [],
    disposals: [],
    face_value: 100_000_000,
    id,
    is_confidential: false,
    is_redacted: false,
    parent_lot_id: null,
    product_id: 'prod-1',
    purchase_date: '2026-01-15',
    quantity: 2,
    rate_table_id: 'tbl-1',
    seller_name: null,
    series_id: null,
    status: 'holding',
    tier_index: 0,
    underlying_series: null,
    ...over,
  } as InstrumentLotRow;
}

function change(
  date: string,
  rateBefore: number,
  rateAfter: number
): RateChangeItem {
  return {
    date,
    day: 1,
    kind: rateAfter > rateBefore ? 'rise' : 'drop',
    rateAfter,
    rateBefore,
    tableReturnAfter: rateAfter * 10_000,
    tableReturnBefore: rateBefore * 10_000,
  };
}

const TABLE = {
  bands: [
    { band_index: 0, max_days: 364, min_days: 0 },
    { band_index: 1, max_days: 730, min_days: 365 },
  ],
  cells: [
    { annual_rate: 8.6, band_index: 0, tier_index: 0 },
    { annual_rate: 7.4, band_index: 1, tier_index: 0 },
    { annual_rate: 9.9, band_index: 0, tier_index: 1 },
    { annual_rate: 9.8, band_index: 1, tier_index: 1 },
  ],
  effective_from: '2026-01-01',
  effective_to: null,
  id: 'tbl-1',
  product_id: 'prod-1',
  status: 'active',
  tiers: [],
  version: '1',
} as unknown as InstrumentRateTable;

function portfolio(lots: InstrumentLotRow[]): PortfolioResponse {
  return {
    can_view_confidential: true,
    has_hidden_confidential_lots: false,
    lots,
    products: [
      {
        currency: 'VND',
        day_count_basis: 365,
        face_value: 100_000_000,
        id: 'prod-1',
        issuer_name: 'Synthetic Bank',
        product_name: 'Synthetic CD',
        rounding_mode: 'half_up',
      },
    ],
    rate_tables: [TABLE],
    series: [],
  };
}

function valuation(
  lots: Record<string, RateChangeItem[]>,
  over: Partial<ValuationResponse> = {}
): ValuationResponse {
  return {
    asOf: AS_OF,
    hasHiddenConfidentialLots: false,
    lots: Object.entries(lots).map(
      ([lotId, rateChanges]) =>
        ({
          breakdown: null,
          isRedacted: false,
          lotId,
          rateChanges,
        }) as unknown as LotValuationItem
    ),
    totals: {
      couponsPaid: 0,
      principal: 200_000_000,
      proceeds: 215_000_000,
      tableReturn: 15_000_000,
    },
    ...over,
  } as ValuationResponse;
}

function show(ui: ReactNode, locale: Locale = 'en', search = '') {
  return render(
    <NuqsTestingAdapter hasMemory searchParams={search}>
      <NextIntlClientProvider
        locale={locale}
        messages={messages[locale]}
        timeZone="Asia/Ho_Chi_Minh"
      >
        <QueryClientProvider client={new QueryClient()}>
          {ui}
        </QueryClientProvider>
      </NextIntlClientProvider>
    </NuqsTestingAdapter>
  );
}

function workspace({
  canManage = true,
  figures,
  locale,
  lots,
  search,
}: {
  canManage?: boolean;
  figures?: ValuationResponse | null;
  locale?: Locale;
  lots: InstrumentLotRow[];
  search?: string;
}) {
  return show(
    <InstrumentsWorkspace
      canCreateConfidential={false}
      canManage={canManage}
      currency="VND"
      initialPortfolio={portfolio(lots)}
      initialValuation={figures}
      wsId="ws-1"
    />,
    locale,
    search
  );
}

const card = () =>
  screen.getByText(/^(Next rate change|Coming rate drop)$/).closest('div')!
    .parentElement as HTMLElement;

beforeEach(() => {
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
  );
});

afterEach(() => {
  cleanup();
  visibility.isConfidential = false;
  vi.unstubAllGlobals();
});

describe('the overview', () => {
  it('shows a coming drop first and leaves the earlier rise in the list', () => {
    workspace({
      figures: valuation({
        a: [change('2026-12-24', 770, 830)],
        b: [change('2027-01-12', 860, 740)],
      }),
      lots: [lot('a'), lot('b', { purchase_date: '2026-03-20' })],
    });
    expect(
      within(card()).getByRole('heading', {
        name: 'Last day at 8.6%: Mon\u00a011\u00a0Jan',
      })
    ).toBeTruthy();
    expect(screen.getByText('24 Dec 2026: up to 8.3%')).toBeTruthy();
    expect(screen.queryByText('12 Jan 2027: down to 7.4%')).toBeNull();
  });

  it('adds up nothing itself: earnings before and after are the server’s', () => {
    workspace({
      figures: valuation({
        a: [change('2026-12-24', 770, 830), change('2027-06-02', 830, 860)],
      }),
      lots: [lot('a')],
    });
    expect(
      screen.getByText('Earned: ₫8,300,000 before, ₫8,600,000 after')
    ).toBeTruthy();
  });

  it('shows the price of each only when it differs within a purchase', () => {
    const two = [lot('a'), lot('b', { price_per_certificate: 101_500_000 })];
    workspace({ figures: valuation({ a: [], b: [] }), lots: two });
    expect(screen.getByText('₫100,000,000 each')).toBeTruthy();
    expect(screen.getByText('₫101,500,000 each')).toBeTruthy();
    cleanup();

    workspace({
      figures: valuation({ a: [], b: [] }),
      lots: [lot('a'), lot('b')],
    });
    expect(screen.queryByText(/ each$/)).toBeNull();
  });

  it('adds the highest rate only when a better one follows', () => {
    const rise = change('2026-12-24', 770, 830);
    workspace({
      figures: valuation({ a: [rise, change('2027-03-20', 830, 860)] }),
      lots: [lot('a')],
    });
    expect(
      within(card()).getByText('Highest rate: 8.6% from 20 Mar 2027')
    ).toBeTruthy();
    cleanup();

    workspace({
      figures: valuation({ a: [rise, change('2027-03-20', 830, 800)] }),
      lots: [lot('a')],
    });
    expect(screen.queryByText(/^Highest rate/)).toBeNull();
  });

  it('says when interest may be missing from the totals', () => {
    const note = 'Interest received isn’t entered, so this may be too high.';
    workspace({ figures: valuation({ a: [] }), lots: [lot('a')] });
    expect(screen.getByText(note)).toBeTruthy();
    cleanup();

    const coupons = [
      { amount: 1, id: 'c-1', pay_date: '2026-06-20', status: 'received' },
    ] as InstrumentLotRow['coupons'];
    workspace({ figures: valuation({ a: [] }), lots: [lot('a', { coupons })] });
    expect(screen.queryByText(note)).toBeNull();
    cleanup();

    // Some is entered for one purchase, and none for the other.
    workspace({
      figures: valuation(
        { a: [], b: [] },
        {
          totals: {
            couponsPaid: 1,
            principal: 200_000_000,
            proceeds: 215_000_000,
            tableReturn: 15_000_000,
          },
        }
      ),
      lots: [lot('a', { coupons }), lot('b')],
    });
    expect(
      screen.getByText(
        'Some interest received may not be entered, so this may be too high.'
      )
    ).toBeTruthy();
  });

  it('tells failed figures apart from hidden ones', async () => {
    workspace({ figures: null, lots: [lot('a')] });
    expect(
      screen.getByRole('heading', {
        name: 'Today’s figures couldn’t be loaded',
      })
    ).toBeTruthy();
    expect(screen.queryByText('••••••')).toBeNull();
    expect(document.querySelector('[data-lot-id="a"]')).toBeTruthy();

    vi.stubGlobal('fetch', async (path: string) =>
      Response.json(
        path.endsWith('/portfolio')
          ? portfolio([lot('a')])
          : valuation({ a: [] })
      )
    );
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('₫215,000,000')).toBeTruthy();
    cleanup();

    visibility.isConfidential = true;
    workspace({ figures: valuation({ a: [] }), lots: [lot('a')] });
    expect(
      screen.getByText('Amounts are hidden. Choose Show numbers to see them.')
    ).toBeTruthy();
    expect(screen.queryByText(/215,000,000/)).toBeNull();
  });

  it('offers the first steps when empty, and none to a viewer', () => {
    workspace({ figures: valuation({}), lots: [] });
    expect(
      screen.getByRole('heading', { name: 'No certificates yet' })
    ).toBeTruthy();
    expect(
      screen.getAllByRole('button').map((button) => button.textContent)
    ).toContain('Add your first certificate');
    // Nothing that looks like a figure, a rate or a date without certificates.
    const page = document.body.textContent ?? '';
    expect(page).not.toMatch(/\d/u);
    expect(page).not.toContain('Import');
    cleanup();

    workspace({ canManage: false, figures: valuation({}), lots: [] });
    expect(screen.getByText('View only')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^Add/ })).toBeNull();
  });
});

describe('an opened certificate', () => {
  it('opens from its address and gives focus back to its row', async () => {
    workspace({
      figures: valuation({ a: [] }),
      lots: [lot('a')],
      search: '?certificate=a',
    });
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    await waitFor(() =>
      expect(document.activeElement?.getAttribute('data-lot-id')).toBe('a')
    );
    expect(screen.queryByRole('button', { name: 'Close' })).toBeNull();
  });

  it.each(['Preview a sale', 'Record interest', 'More actions'])(
    'gives focus back to what opened a form: %s',
    async (name) => {
      Element.prototype.scrollIntoView ??= () => {};
      workspace({
        figures: valuation({ a: [] }),
        lots: [lot('a')],
        search: '?certificate=a',
      });
      const opener = screen.getByRole('button', { name });
      opener.focus();
      if (name === 'More actions') {
        fireEvent.keyDown(opener, { key: 'Enter' });
        fireEvent.click(await screen.findByRole('menuitem'));
      } else {
        fireEvent.click(opener);
      }
      const form = await screen.findByRole('dialog');
      await waitFor(() =>
        expect(form.contains(document.activeElement)).toBe(true)
      );
      fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
      await waitFor(() =>
        expect(document.activeElement).toBe(
          screen.getByRole('button', { name })
        )
      );
    }
  );

  it('names every list box and every radio choice of the forms', async () => {
    workspace({
      figures: valuation({ a: [] }),
      lots: [lot('a')],
      search: '?certificate=a',
    });
    fireEvent.click(screen.getByRole('button', { name: 'Preview a sale' }));
    await screen.findByRole('dialog');
    expect(screen.getByRole('combobox', { name: 'How many' })).toBeTruthy();
    expect(
      screen.getByRole('combobox', { name: 'Money goes to' })
    ).toBeTruthy();
  });

  it('never shows part of a random id', () => {
    const id = '7c9e6679-7425-40de-944b-e07fc1f90ae7';
    workspace({
      figures: valuation({ [id]: [change('2027-01-12', 860, 740)] }),
      lots: [lot(id)],
      search: `?certificate=${id}`,
    });
    expect(screen.getByRole('button', { name: 'Close' })).toBeTruthy();
    expect(document.body.textContent).not.toContain(id.slice(0, 8));
  });

  it('ignores an address that names no certificate', () => {
    workspace({
      figures: valuation({ a: [] }),
      lots: [lot('a')],
      search: '?certificate=gone',
    });
    expect(screen.queryByRole('button', { name: 'Close' })).toBeNull();
    expect(document.querySelector('[data-lot-id="a"]')).toBeTruthy();
  });
});

describe('the rate timeline', () => {
  const describeLine = (locale: Locale, over = {}) => {
    show(
      <RateTimeline asOf={AS_OF} lot={lot('a', over)} table={TABLE} />,
      locale
    );
    // Dates keep to one line, which only their spaces show.
    return screen
      .getByRole('img')
      .getAttribute('aria-label')
      ?.replaceAll('\u00a0', ' ');
  };

  it('reads out each rate with its first day, and today', () => {
    expect(describeLine('en')).toBe(
      'Rate over time. From 15 Jan 2026: 8.6%. From 15 Jan 2027: 7.4%. Today: 8.6%'
    );
    cleanup();
    expect(describeLine('vi')).toBe(
      'Lãi suất theo thời gian giữ. Từ 15 thg 1, 2026: 8,6%. Từ 15 thg 1, 2027: 7,4%. Hôm nay: 8,6%'
    );
  });

  it('uses the rates of its own tier, and says when none covers today', () => {
    expect(describeLine('en', { tier_index: 1 })).toContain('Today: 9.9%');
    cleanup();
    expect(describeLine('en', { purchase_date: '2024-01-15' })).toContain(
      'Today: no saved rate'
    );
  });
});

describe('the amount box', () => {
  function Box({ onAmount }: { onAmount: (text: string) => void }) {
    const [value, setValue] = useState('');
    return (
      <AmountInput
        aria-label="amount"
        currency="VND"
        id="box"
        value={value}
        onChange={(next) => {
          setValue(next);
          onAmount(next);
        }}
      />
    );
  }

  it.each([
    ['en', '203,000,000', '2,030,000,005'],
    ['vi', '203.000.000', '2.030.000.005'],
  ] as const)(
    'groups digits as the text does in %s',
    (locale, shown, longer) => {
      const onAmount = vi.fn();
      show(<Box onAmount={onAmount} />, locale);
      const box = screen.getByLabelText<HTMLInputElement>('amount');
      fireEvent.change(box, { target: { value: '203000000' } });
      expect(box.value).toBe(shown);
      // Typed on after the marks are there.
      fireEvent.change(box, { target: { value: `${shown}5` } });
      expect(box.value).toBe(longer);
      expect(onAmount).toHaveBeenLastCalledWith(longer);
      // A deleted mark comes back, with the caret still where it was.
      const caret = longer.indexOf(longer[1]!) + 1;
      fireEvent.change(box, {
        target: {
          selectionEnd: caret - 1,
          selectionStart: caret - 1,
          value: longer.slice(0, 1) + longer.slice(2),
        },
      });
      expect(box.value).toBe(longer);
      expect(box.selectionStart).toBe(1);
    }
  );
});
