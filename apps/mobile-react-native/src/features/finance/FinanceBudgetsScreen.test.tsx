import React from 'react';
import {
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react-native';
import { ThemeProvider } from '../../ui';
import { FinanceBudgetsScreen } from './FinanceBudgetsScreen';
import type { FinanceBudgetItem, FinanceMonthlyBudgetSummary } from './types';

const budgets: FinanceBudgetItem[] = [
  {
    id: 'b-1',
    name: 'Groceries',
    description: 'Weekly food',
    period: 'monthly',
    periodLabel: 'December 2026',
    currency: 'USD',
    limitLabel: '$500.00',
    limitRaw: '500',
    spentLabel: '$560.00',
    remainingLabel: '$60.00',
    perDayLabel: '$10.00',
    usedPercent: 112,
    health: 'over',
    daysLeft: 6,
    alertThresholdPercent: 75,
    startDate: '2026-12-01',
    startDateLabel: 'Dec 1, 2026',
    hasMissingRates: true,
  },
  {
    id: 'b-2',
    name: 'Dining',
    period: 'monthly',
    periodLabel: 'December 2026',
    currency: 'USD',
    limitLabel: '$200.00',
    limitRaw: '200',
    spentLabel: '$170.00',
    remainingLabel: '$30.00',
    usedPercent: 85,
    health: 'near_limit',
    daysLeft: 6,
    alertThresholdPercent: 80,
    startDate: '2026-12-01',
  },
];

const monthlySummaries: FinanceMonthlyBudgetSummary[] = [
  {
    currency: 'USD',
    spentLabel: '$730.00',
    limitLabel: '$700.00',
    remainingLabel: '$30.00',
    usedPercent: 104,
    health: 'over',
  },
];

describe('FinanceBudgetsScreen', () => {
  test('renders near_limit without crashing, displays progressbar semantics, per-day pace, and monthly summary', async () => {
    await render(
      <ThemeProvider reducedMotion>
        <FinanceBudgetsScreen
          scopeKey="acc-1:ws-1"
          status="ready"
          currency="USD"
          todayIso="2026-12-25"
          monthlySummaries={monthlySummaries}
          budgets={budgets}
          showAmounts
        />
      </ThemeProvider>
    );

    expect(screen.getByTestId('finance-budget-summary-USD')).toBeOnTheScreen();
    expect(screen.getByText('Near limit')).toBeOnTheScreen();
    expect(screen.getByTestId('finance-budget-per-day-b-1')).toHaveTextContent(
      'Per day: $10.00'
    );
    const meter = screen.getByTestId('finance-budget-progress-b-2');
    expect(meter.props.accessibilityRole).toBe('progressbar');
    expect(meter.props.accessibilityValue).toEqual({
      min: 0,
      max: 100,
      now: 85,
    });
  });

  test('hidden amounts leave no trace in the bar, the colour or the wording', async () => {
    await render(
      <ThemeProvider reducedMotion>
        <FinanceBudgetsScreen
          scopeKey="acc-1:ws-1"
          status="ready"
          currency="USD"
          todayIso="2026-12-25"
          monthlySummaries={monthlySummaries}
          budgets={budgets}
          showAmounts={false}
        />
      </ThemeProvider>
    );

    expect(screen.queryAllByText(/near limit|on track|over/i)).toEqual([]);
    for (const { id } of budgets) {
      const meter = screen.getByTestId(`finance-budget-progress-${id}`);
      expect(meter.props.accessibilityValue).toEqual({
        text: 'Hidden amount',
      });
      expect(meter.children[0]).toHaveStyle({ width: '0%' });
    }
  });

  test('obscures amount input when showAmounts=false and preserves alertThreshold, currency, and ISO startDate on edit', async () => {
    const onSaveBudget = jest.fn().mockResolvedValue(undefined);

    await render(
      <ThemeProvider reducedMotion>
        <FinanceBudgetsScreen
          scopeKey="acc-1:ws-1"
          status="ready"
          currency="EUR"
          todayIso="2026-12-25"
          budgets={budgets}
          showAmounts={false}
          onSaveBudget={onSaveBudget}
        />
      </ThemeProvider>
    );

    await fireEvent.press(screen.getByTestId('finance-budget-edit-b-1'));
    const limitInput = screen.getByTestId('finance-budget-limit-input');
    expect(limitInput.props.secureTextEntry).toBe(true);

    await fireEvent.press(screen.getByTestId('finance-budget-save'));
    expect(onSaveBudget).toHaveBeenCalledWith(
      expect.objectContaining({
        id: 'b-1',
        name: 'Groceries',
        limitAmount: '500',
        currency: 'USD',
        startDate: '2026-12-01',
        endDate: null,
        alertThreshold: 75,
      })
    );
  });

  test('parses Vietnamese grouped/decimal amounts via logic and rejects fractional VND', async () => {
    const onSaveBudget = jest.fn().mockResolvedValue(undefined);

    const { rerender } = await render(
      <ThemeProvider reducedMotion>
        <FinanceBudgetsScreen
          scopeKey="acc-1:ws-1"
          status="ready"
          locale="vi"
          currency="VND"
          todayIso="2026-12-25"
          budgets={[]}
          showAmounts
          onSaveBudget={onSaveBudget}
        />
      </ThemeProvider>
    );

    await fireEvent.press(screen.getByTestId('finance-budgets-create'));
    await fireEvent.changeText(
      screen.getByTestId('finance-budget-name-input'),
      'Ăn uống'
    );
    await fireEvent.changeText(
      screen.getByTestId('finance-budget-limit-input'),
      '500,5'
    );
    await fireEvent.press(screen.getByTestId('finance-budget-save'));
    expect(onSaveBudget).not.toHaveBeenCalled();

    await fireEvent.changeText(
      screen.getByTestId('finance-budget-limit-input'),
      '1.000.000'
    );
    await fireEvent.press(screen.getByTestId('finance-budget-save'));
    expect(onSaveBudget).toHaveBeenCalledWith(
      expect.objectContaining({
        name: 'Ăn uống',
        limitAmount: '1000000',
        currency: 'VND',
        startDate: '2026-12-01',
      })
    );

    await rerender(
      <ThemeProvider reducedMotion>
        <FinanceBudgetsScreen
          scopeKey="acc-1:ws-2"
          status="ready"
          locale="vi"
          currency="USD"
          todayIso="2026-12-25"
          budgets={[]}
          showAmounts
          onSaveBudget={onSaveBudget}
        />
      </ThemeProvider>
    );

    await fireEvent.press(screen.getByTestId('finance-budgets-create'));
    await fireEvent.changeText(
      screen.getByTestId('finance-budget-name-input'),
      'Coffee'
    );
    await fireEvent.changeText(
      screen.getByTestId('finance-budget-limit-input'),
      '100,50'
    );
    await fireEvent.press(screen.getByTestId('finance-budget-save'));
    expect(onSaveBudget).toHaveBeenLastCalledWith(
      expect.objectContaining({ limitAmount: '100.5', currency: 'USD' })
    );
  });

  test('validates custom endDate >= startDate and surfaces list delete failure via describeError', async () => {
    const onSaveBudget = jest.fn().mockResolvedValue(undefined);
    const onDeleteBudget = jest.fn().mockRejectedValueOnce(new Error('403'));

    await render(
      <ThemeProvider reducedMotion>
        <FinanceBudgetsScreen
          scopeKey="acc-1:ws-1"
          status="ready"
          currency="USD"
          todayIso="2026-12-25"
          budgets={budgets}
          showAmounts
          describeError={() => 'Delete denied by workspace policy'}
          onSaveBudget={onSaveBudget}
          onDeleteBudget={onDeleteBudget}
          onPickStartDate={jest.fn().mockResolvedValue('2026-12-15')}
          onPickEndDate={jest.fn().mockResolvedValue('2026-12-10')}
        />
      </ThemeProvider>
    );

    await fireEvent.press(screen.getByTestId('finance-budget-delete-b-1'));
    await fireEvent.press(
      within(screen.getByTestId('finance-budget-delete-dialog')).getByRole(
        'button',
        { name: 'Delete' }
      )
    );
    expect(
      screen.getByTestId('finance-budgets-action-error')
    ).toHaveTextContent(/Delete denied by workspace policy/);

    await fireEvent.press(screen.getByTestId('finance-budgets-create'));
    await fireEvent.changeText(
      screen.getByTestId('finance-budget-name-input'),
      'Trip'
    );
    await fireEvent.changeText(
      screen.getByTestId('finance-budget-limit-input'),
      '300'
    );
    await fireEvent.press(screen.getByTestId('finance-budget-period-select'));
    await fireEvent.press(screen.getByText('Custom'));
    await fireEvent.press(screen.getByTestId('finance-budget-start-date'));
    await fireEvent.press(screen.getByTestId('finance-budget-end-date'));
    await fireEvent.press(screen.getByTestId('finance-budget-save'));
    expect(
      screen.getByText('Choose an end date on or after the start date')
    ).toBeOnTheScreen();
    expect(onSaveBudget).not.toHaveBeenCalled();
  });

  test('resets open sheet/dialog on scopeKey change and hides header actions on no-permission', async () => {
    const { rerender } = await render(
      <ThemeProvider reducedMotion>
        <FinanceBudgetsScreen
          scopeKey="acc-1:ws-1"
          status="ready"
          currency="USD"
          budgets={budgets}
          showAmounts
          onSaveBudget={jest.fn()}
          onDeleteBudget={jest.fn()}
          onToggleAmounts={jest.fn()}
        />
      </ThemeProvider>
    );

    await fireEvent.press(screen.getByTestId('finance-budgets-create'));
    await fireEvent.changeText(
      screen.getByTestId('finance-budget-name-input'),
      'Draft A'
    );

    await rerender(
      <ThemeProvider reducedMotion>
        <FinanceBudgetsScreen
          scopeKey="acc-1:ws-2"
          status="ready"
          currency="USD"
          budgets={budgets}
          showAmounts
          onSaveBudget={jest.fn()}
          onDeleteBudget={jest.fn()}
          onToggleAmounts={jest.fn()}
        />
      </ThemeProvider>
    );

    expect(screen.queryByTestId('finance-budget-sheet')).toBeNull();

    await rerender(
      <ThemeProvider reducedMotion>
        <FinanceBudgetsScreen
          scopeKey="acc-1:ws-2"
          status="no-permission"
          currency="USD"
          budgets={budgets}
          showAmounts
          onSaveBudget={jest.fn()}
          onDeleteBudget={jest.fn()}
          onToggleAmounts={jest.fn()}
        />
      </ThemeProvider>
    );

    expect(screen.queryByTestId('finance-budgets-create')).toBeNull();
    expect(screen.queryByTestId('finance-budgets-toggle-amounts')).toBeNull();
    expect(screen.getByText('Finance access required')).toBeOnTheScreen();
  });

  test('reads EN/VI typed and pasted VND/USD limits and saves stored fractional budget unchanged in VI', async () => {
    const onSaveBudget = jest.fn().mockResolvedValue(undefined);
    const storedBudget: FinanceBudgetItem = {
      ...budgets[0]!,
      id: 'b-stored',
      currency: 'USD',
      limitRaw: '100.50',
    };

    const { rerender } = await render(
      <ThemeProvider reducedMotion>
        <FinanceBudgetsScreen
          scopeKey="acc-1:ws-stored"
          status="ready"
          locale="vi"
          currency="USD"
          todayIso="2026-12-25"
          budgets={[storedBudget]}
          showAmounts
          onSaveBudget={onSaveBudget}
        />
      </ThemeProvider>
    );

    await fireEvent.press(screen.getByTestId('finance-budget-edit-b-stored'));
    expect(screen.getByTestId('finance-budget-limit-input').props.value).toBe(
      '100,50'
    );
    await fireEvent.press(screen.getByTestId('finance-budget-save'));
    expect(onSaveBudget).toHaveBeenLastCalledWith(
      expect.objectContaining({
        id: 'b-stored',
        limitAmount: '100.5',
        currency: 'USD',
      })
    );

    for (const [locale, currency, cases] of [
      [
        'en',
        'VND',
        [
          ['50.000', '50000'],
          ['50,000', '50000'],
        ],
      ],
      [
        'vi',
        'VND',
        [
          ['50.000', '50000'],
          ['50,000', '50000'],
        ],
      ],
      [
        'en',
        'USD',
        [
          ['100.50', '100.5'],
          ['100,50', '100.5'],
          ['1.250,50', '1250.5'],
          ['1,250.50', '1250.5'],
        ],
      ],
      [
        'vi',
        'USD',
        [
          ['100.50', '100.5'],
          ['100,50', '100.5'],
          ['1.250,50', '1250.5'],
          ['1,250.50', '1250.5'],
        ],
      ],
    ] as const) {
      await rerender(
        <ThemeProvider reducedMotion>
          <FinanceBudgetsScreen
            scopeKey={`acc-${locale}-${currency}`}
            status="ready"
            locale={locale}
            currency={currency}
            todayIso="2026-12-25"
            budgets={[]}
            showAmounts
            onSaveBudget={onSaveBudget}
          />
        </ThemeProvider>
      );
      for (const [raw, expected] of cases) {
        await fireEvent.press(screen.getByTestId('finance-budgets-create'));
        await fireEvent.changeText(
          screen.getByTestId('finance-budget-name-input'),
          'Budget'
        );
        await fireEvent.changeText(
          screen.getByTestId('finance-budget-limit-input'),
          raw
        );
        await fireEvent.press(screen.getByTestId('finance-budget-save'));
        expect(onSaveBudget).toHaveBeenLastCalledWith(
          expect.objectContaining({ limitAmount: expected, currency })
        );
      }
    }
  });
});
