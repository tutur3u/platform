import React from 'react';
import {
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react-native';
import { ThemeProvider } from '../../ui';
import { FinanceStatsScreen } from './FinanceStatsScreen';
import type { FinanceStatsSummary } from './types';

const summary: FinanceStatsSummary = {
  openingBalanceLabel: '$4,200.00',
  closingBalanceLabel: '$6,699.75',
  netChangeLabel: '+$2,499.75',
  incomeLabel: '+$3,000.00',
  expenseLabel: '−$500.25',
  isConverted: true,
  hasMissingRates: true,
  trend: [
    { key: 'w1', label: 'Week 1', balanceLabel: '$5,100.00', ratioPercent: 75 },
    {
      key: 'w2',
      label: 'Week 2',
      balanceLabel: '$6,699.75',
      ratioPercent: 100,
    },
  ],
  categories: [
    {
      id: 'cat-food',
      name: 'Groceries',
      kind: 'expense',
      tone: 'orange',
      amountLabel: '−$350.00',
      sharePercent: 70,
    },
  ],
  expenseCategories: [
    {
      id: 'cat-food',
      name: 'Groceries',
      kind: 'expense',
      tone: 'orange',
      amountLabel: '−$350.00',
      sharePercent: 70,
    },
  ],
  incomeCategories: [
    {
      id: 'cat-salary',
      name: 'Salary',
      kind: 'income',
      tone: 'green',
      amountLabel: '+$3,000.00',
      sharePercent: 100,
    },
  ],
};

describe('FinanceStatsScreen', () => {
  test('toggles expense/income category breakdown and resets toggle on scopeKey change', async () => {
    const onCategoryKindChange = jest.fn();

    const { rerender } = await render(
      <ThemeProvider reducedMotion>
        <FinanceStatsScreen
          scopeKey="acc-1:ws-1"
          status="ready"
          period="month"
          periodHeading="December 2026"
          summary={summary}
          showAmounts
          onCategoryKindChange={onCategoryKindChange}
          onPeriodChange={jest.fn()}
          onPreviousPeriod={jest.fn()}
          onNextPeriod={jest.fn()}
        />
      </ThemeProvider>
    );

    expect(screen.getByText('Groceries')).toBeOnTheScreen();
    const bar = screen.getByTestId('finance-stats-category-bar-cat-food');
    expect(bar.props.accessibilityRole).toBe('progressbar');
    expect(bar.props.accessibilityValue).toEqual({ min: 0, max: 100, now: 70 });

    await fireEvent.press(screen.getByRole('tab', { name: 'Income' }));
    expect(onCategoryKindChange).toHaveBeenCalledWith('income');
    expect(screen.getByText('Salary')).toBeOnTheScreen();

    await rerender(
      <ThemeProvider reducedMotion>
        <FinanceStatsScreen
          scopeKey="acc-2:ws-2"
          status="ready"
          period="month"
          periodHeading="December 2026"
          summary={summary}
          showAmounts
          onCategoryKindChange={onCategoryKindChange}
          onPeriodChange={jest.fn()}
          onPreviousPeriod={jest.fn()}
          onNextPeriod={jest.fn()}
        />
      </ThemeProvider>
    );
    expect(screen.getByText('Groceries')).toBeOnTheScreen();
  });

  test('hides subtitle and header actions on no-permission even with cached summary', async () => {
    await render(
      <ThemeProvider reducedMotion>
        <FinanceStatsScreen
          scopeKey="acc-1:ws-1"
          status="no-permission"
          period="month"
          periodHeading="December 2026"
          summary={summary}
          onToggleAmounts={jest.fn()}
          onPeriodChange={jest.fn()}
          onPreviousPeriod={jest.fn()}
          onNextPeriod={jest.fn()}
        />
      </ThemeProvider>
    );

    expect(screen.getByText('Finance access required')).toBeOnTheScreen();
    expect(screen.queryByText('December 2026')).toBeNull();
    expect(screen.queryByTestId('finance-stats-toggle-amounts')).toBeNull();
  });
});

const chart = (
  trend: FinanceStatsSummary['trend'],
  locale: 'en' | 'vi' = 'en',
  showAmounts = true
) => (
  <ThemeProvider reducedMotion>
    <FinanceStatsScreen
      status="ready"
      period="month"
      periodHeading="December"
      locale={locale}
      summary={{ ...summary, trend }}
      showAmounts={showAmounts}
      onPeriodChange={jest.fn()}
      onPreviousPeriod={jest.fn()}
      onNextPeriod={jest.fn()}
    />
  </ThemeProvider>
);

test('uses the wallet currency, masks balances and explains only mixed currencies', async () => {
  const vnd = {
    currency: 'VND',
    data: [{ date: '2026-12-01', balance: 125000 }],
  };
  const mixed = { hasSeveralCurrencies: true, data: [] };
  const { rerender } = await render(chart(vnd));
  expect(screen.getByText('125.000 ₫')).toBeOnTheScreen();
  await rerender(chart(vnd, 'en', false));
  expect(screen.queryByText('125.000 ₫')).toBeNull();
  await rerender(chart(mixed));
  expect(
    screen.getByText(/wallets use different currencies/)
  ).toBeOnTheScreen();
  expect(screen.queryByTestId('finance-stats-trend')).toBeNull();
  expect(screen.getByText('Groceries')).toBeOnTheScreen();
  await rerender(chart(mixed, 'vi'));
  expect(
    screen.getByText(/các ví sử dụng nhiều loại tiền tệ/)
  ).toBeOnTheScreen();
  await rerender(chart({ data: [] }));
  expect(screen.queryByText('Balance trend')).toBeNull();
});

test.each(['en', 'vi'] as const)(
  'shows signed balances in date order and hides their values and bars (%s)',
  async (locale) => {
    const trend = {
      currency: 'VND',
      data: [
        { date: '2026-12-03', balance: 100 },
        { date: '2026-12-02', balance: 0 },
        { date: '2026-12-01', balance: -100 },
      ],
    };
    const { rerender } = await render(chart(trend, locale));
    const section = () => within(screen.getByTestId('finance-stats-trend'));
    const labels = () =>
      section()
        .getAllByTestId(/^finance-trend-row-/)
        .map((row) => row.props.accessibilityLabel);
    expect(labels()).toEqual([
      '2026-12-01, −100 ₫',
      '2026-12-02, 0 ₫',
      '2026-12-03, 100 ₫',
    ]);
    expect(section().queryByRole('progressbar')).toBeNull();
    expect(screen.getByTestId('finance-trend-fill-2026-12-01')).toHaveStyle({
      left: '0%',
      width: '50%',
    });
    expect(screen.queryByTestId('finance-trend-fill-2026-12-02')).toBeNull();
    expect(screen.getByTestId('finance-trend-fill-2026-12-03')).toHaveStyle({
      left: '50%',
      width: '50%',
    });
    await rerender(chart(trend, locale, false));
    expect(
      section().queryAllByTestId(/^finance-trend-(track|fill)-/)
    ).toHaveLength(0);
    expect(section().queryByText(/₫/)).toBeNull();
    const hidden = locale === 'en' ? 'Balance hidden' : 'Số dư bị ẩn';
    expect(labels()).toEqual(
      ['01', '02', '03'].map((day) => `2026-12-${day}, ${hidden}`)
    );
  }
);
