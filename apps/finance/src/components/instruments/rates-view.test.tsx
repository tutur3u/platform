// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import en from '../../../messages/en.json';
import { RatesView } from './rates-view';
import type { InstrumentRateTable, PortfolioResponse } from './types';

vi.mock(
  '@tuturuuu/ui/finance/shared/charts/use-finance-confidential-visibility',
  () => ({
    FINANCE_HIDDEN_AMOUNT: '••••••',
    useFinanceConfidentialVisibility: () => ({ isConfidential: false }),
  })
);

const table = (id: string, rate: number, over: Partial<InstrumentRateTable>) =>
  ({
    bands: [{ band_index: 0, max_days: 364, min_days: 1 }],
    cells: [{ annual_rate: rate, band_index: 0, tier_index: 0 }],
    effective_from: '2026-01-01',
    effective_to: null,
    id,
    product_id: 'p-1',
    source_note: null,
    status: 'active',
    tiers: [{ max_amount: null, min_amount: 0, tier_index: 0 }],
    version: id,
    ...over,
  }) as InstrumentRateTable;

const PORTFOLIO = {
  can_view_confidential: false,
  has_hidden_confidential_lots: false,
  lots: [],
  products: [
    {
      currency: 'VND',
      id: 'p-1',
      issuer_name: 'Synthetic',
      product_name: 'CD',
    },
  ],
  rate_tables: [
    table('1', 8.6, {
      effective_from: '2025-01-01',
      effective_to: '2025-12-31',
      note: 'From the first leaflet',
      status: 'superseded',
    }),
    table('2', 7.4, {}),
    table('3', 9.1, { effective_from: '2027-01-01' }),
  ],
  series: [
    {
      coupon_dates: [
        '2025-06-20',
        '2025-12-20',
        '2026-12-20',
        '2027-06-20',
      ].map((pay_date) => ({ pay_date })),
      id: 's-1',
      product_id: 'p-1',
      series_code: 'SYN-1',
    },
  ],
} as unknown as PortfolioResponse;

beforeEach(() => {
  Element.prototype.scrollIntoView ??= () => {};
  Element.prototype.hasPointerCapture ??= () => false;
  render(
    <NextIntlClientProvider
      locale="en"
      messages={{ 'finance-instruments': en['finance-instruments'] }}
      timeZone="Asia/Ho_Chi_Minh"
    >
      <RatesView
        canManage={false}
        onAddProduct={() => {}}
        onAddRates={() => {}}
        onChanged={async () => {}}
        portfolio={PORTFOLIO}
        today="2026-12-20"
        valuation={null}
        wsId="ws-1"
      />
    </NextIntlClientProvider>
  );
});
afterEach(cleanup);

const choose = (version: RegExp) => {
  fireEvent.keyDown(screen.getByLabelText('Saved versions'), {
    key: 'ArrowDown',
  });
  fireEvent.keyDown(screen.getByRole('option', { name: version }), {
    key: 'Enter',
  });
};

it('lets a person who may only look open every saved version', () => {
  expect(screen.queryByRole('button', { name: 'Edit rates' })).toBeNull();
  expect(screen.getByText('7.4%')).toBeTruthy();

  choose(/Version 1/);
  expect(screen.getByText('8.6%')).toBeTruthy();
  expect(screen.queryByText('7.4%')).toBeNull();
  const summary = screen
    .getByText(/Percent a year/)
    .textContent?.replaceAll('\u00a0', ' ');
  expect(summary).toContain('No longer used');
  expect(summary).toContain('1 Jan 2025 to 31 Dec 2025');
  expect(summary).toContain('From the first leaflet');

  choose(/Version 3/);
  expect(screen.getByText('9.1%')).toBeTruthy();
  expect(screen.getByText(/Starts later/)).toBeTruthy();
});

it('shows every interest payment date of a series', () => {
  expect(screen.getByText('20 Dec 2026, 20 Jun 2027')).toBeTruthy();
  fireEvent.click(
    screen.getByRole('button', { name: 'All interest payment dates' })
  );
  expect(
    screen.getByText('20 Jun 2025, 20 Dec 2025, 20 Dec 2026, 20 Jun 2027')
  ).toBeTruthy();
});
