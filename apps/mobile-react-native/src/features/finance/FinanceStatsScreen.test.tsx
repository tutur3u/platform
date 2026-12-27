import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react-native';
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

test('uses the wallet currency, masks balances and explains only mixed currencies', async () => {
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
