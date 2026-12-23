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

/** The page keeps a date on one line, so its spaces do not break. */
const oneLine = (date: string) => date.replaceAll(' ', '\u00a0');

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
  ...dates: string[]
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
        rateChanges: dates.map((date) => ({
          day: 365,
          date,
          kind,
          rateBefore,
          rateAfter,
          tableReturnBefore: 2,
          tableReturnAfter: 1,
        })),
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
        onResolveCouponReview={vi.fn(async () => {})}
      />
    </NextIntlClientProvider>
  );
}

describe('HoldingsView rate change dates', () => {
  afterEach(cleanup);

  // The first day of the lower rate, then the last day at the higher one.
  it.each([
    ['inside a month', '2027-01-12', 'Mon 11 Jan', 'thứ Hai, 11 thg 1'],
    ['across a month end', '2027-03-01', 'Sun 28 Feb', 'chủ nhật, 28 thg 2'],
    [
      'across a leap day',
      '2028-03-01',
      'Tue 29 Feb 2028',
      'thứ Ba, 29 thg 2, 2028',
    ],
    ['across a year end', '2027-01-01', 'Thu 31 Dec', 'thứ Năm, 31 thg 12'],
  ])(
    'shows the last day at the higher rate %s',
    (_name, drop, lastDay, ngayCuoi) => {
      renderChange('en', 'drop', drop);
      expect(
        screen.getByRole('heading', {
          name: `Last day at 8.6%: ${oneLine(lastDay)}`,
        })
      ).toBeTruthy();
      cleanup();

      renderChange('vi', 'drop', drop);
      expect(
        screen.getByRole('heading', {
          name: `Ngày cuối còn 8,6%: ${oneLine(ngayCuoi)}`,
        })
      ).toBeTruthy();
    }
  );

  it('puts each amount beside the day it applies to', () => {
    renderChange('en', 'drop', '2027-01-12');
    const amountOn = (date: string) =>
      screen.getByText(`Earned if sold on ${date}`).parentElement?.textContent;
    expect(amountOn('11 Jan')).toContain('₫2');
    expect(amountOn('12 Jan')).toContain('₫1');
  });

  it('shows a rise on the day the higher rate starts', () => {
    renderChange('en', 'rise', '2026-12-24');
    expect(
      screen.getByRole('heading', {
        name: `Rate rises to 8.3% on ${oneLine('Thu 24 Dec')}`,
      })
    ).toBeTruthy();
    expect(screen.queryByText(/Last day at/)).toBeNull();
    cleanup();

    renderChange('vi', 'rise', '2026-12-24');
    expect(
      screen.getByRole('heading', {
        name: `Lãi suất tăng lên 8,3% vào ${oneLine('thứ Năm, 24 thg 12')}`,
      })
    ).toBeTruthy();
  });

  // This list keeps the first day of the new rate, so its text must say so.
  it.each([
    [
      'en',
      'Dates when the rate changes',
      '1 Mar 2027: down to 7.4%',
      'Last day at 8.6%: 28 Feb 2027',
    ],
    [
      'vi',
      'Các ngày lãi suất thay đổi',
      '1 thg 3, 2027: giảm còn 7,4%',
      'Ngày cuối còn 8,6%: 28 thg 2, 2027',
    ],
  ] as const)(
    'labels the coming up list in %s',
    (locale, label, first, last) => {
      renderChange(locale, 'drop', '2027-01-12', '2027-03-01');
      expect(screen.getByText(label)).toBeTruthy();
      expect(screen.getByText(first)).toBeTruthy();
      expect(screen.getByText(last)).toBeTruthy();
    }
  );
});
