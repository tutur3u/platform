// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, describe, expect, it, vi } from 'vitest';
import en from '../../../messages/en.json';
import viMessages from '../../../messages/vi.json';
import { HoldingsView } from './holdings-view';
import type {
  PortfolioResponse,
  RateChangeItem,
  ValuationResponse,
} from './types';

vi.mock(
  '@tuturuuu/ui/finance/shared/charts/use-finance-confidential-visibility',
  () => ({
    FINANCE_HIDDEN_AMOUNT: '••••••',
    useFinanceConfidentialVisibility: () => ({ isConfidential: false }),
  })
);

const messages = { en, vi: viMessages };

function renderChange(
  locale: 'en' | 'vi',
  kind: RateChangeItem['kind'],
  date: string
) {
  const [rateBefore, rateAfter] = kind === 'drop' ? [860, 740] : [770, 830];
  const portfolio: PortfolioResponse = {
    products: [],
    series: [],
    rate_tables: [],
    lots: [
      {
        id: 'lot-1',
        product_id: 'prod-1',
        series_id: null,
        rate_table_id: 'tbl-1',
        tier_index: 0,
        quantity: 2,
        face_value: 100_000_000,
        purchase_date: '2026-01-15',
        underlying_series: null,
        seller_name: null,
        bank_reference: null,
        is_confidential: false,
        is_redacted: false,
        parent_lot_id: null,
        status: 'holding',
        coupons: [],
        disposals: [],
      },
    ],
    can_view_confidential: true,
    has_hidden_confidential_lots: false,
  };
  const valuation: ValuationResponse = {
    asOf: '2026-12-20',
    hasHiddenConfidentialLots: false,
    totals: null,
    lots: [
      {
        lotId: 'lot-1',
        isRedacted: false,
        isConfidential: false,
        purchaseDate: '2026-01-15',
        underlyingSeries: null,
        quantity: 2,
        tierIndex: 0,
        breakdown: null,
        rateChanges: [
          {
            day: 365,
            date,
            kind,
            rateBefore,
            rateAfter,
            tableReturnBefore: 2,
            tableReturnAfter: 1,
          },
        ],
        lastSaleDate: null,
        payoffCurve: null,
      },
    ],
  };

  render(
    <NextIntlClientProvider
      locale={locale}
      messages={messages[locale]}
      timeZone="Asia/Ho_Chi_Minh"
    >
      <HoldingsView
        portfolio={portfolio}
        valuation={valuation}
        currency="VND"
        canManage={false}
        onSelectLot={vi.fn()}
        onOpenSell={vi.fn()}
        onOpenCoupon={vi.fn()}
        onResolveCouponReview={vi.fn(async () => {})}
      />
    </NextIntlClientProvider>
  );
}

describe('HoldingsView rate change dates', () => {
  afterEach(cleanup);

  // The first day of the lower rate, then the last day at the higher one.
  it.each([
    ['inside a month', '2027-01-12', '2027-01-11'],
    ['across a month end', '2027-03-01', '2027-02-28'],
    ['across a leap day', '2028-03-01', '2028-02-29'],
    ['across a year end', '2027-01-01', '2026-12-31'],
  ])('shows the last day at the higher rate %s', (_name, drop, lastDay) => {
    renderChange('en', 'drop', drop);
    expect(screen.getByText(`Last day at 8.6%: ${lastDay}`)).toBeTruthy();
    expect(
      screen.getByText('Last day at 8.6%').parentElement?.textContent
    ).toBe(`Last day at 8.6%${lastDay}`);
    cleanup();

    renderChange('vi', 'drop', drop);
    expect(screen.getByText(`Ngày cuối còn 8.6%: ${lastDay}`)).toBeTruthy();
    expect(
      screen.getByText('Ngày cuối còn 8.6%').parentElement?.textContent
    ).toBe(`Ngày cuối còn 8.6%${lastDay}`);
  });

  it('shows a rise on the day the higher rate starts', () => {
    renderChange('en', 'rise', '2026-12-24');
    expect(screen.getByText('Rate rises to 8.3% on 2026-12-24')).toBeTruthy();
    expect(screen.getByText('No drop ahead')).toBeTruthy();
    cleanup();

    renderChange('vi', 'rise', '2026-12-24');
    expect(
      screen.getByText('Lãi suất tăng lên 8.3% vào 2026-12-24')
    ).toBeTruthy();
  });

  // This list keeps the first day of the new rate, so its text must say so.
  it.each([
    ['en', 'Dates when the rate changes'],
    ['vi', 'Các ngày lãi suất thay đổi'],
  ] as const)('labels the coming up list in %s', (locale, label) => {
    renderChange(locale, 'drop', '2027-01-12');
    expect(screen.getByText(label)).toBeTruthy();
    expect(screen.getByText('2027-01-12')).toBeTruthy();
  });
});
