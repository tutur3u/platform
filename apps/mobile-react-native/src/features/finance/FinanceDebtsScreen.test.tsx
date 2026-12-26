import React from 'react';
import {
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react-native';
import { ThemeProvider } from '../../ui';
import { FinanceDebtsScreen } from './FinanceDebtsScreen';
import type { FinanceDebtItem, FinanceDebtsSummary } from './types';

const summary: FinanceDebtsSummary = {
  youOweLabel: '$1,200.00',
  owedToYouLabel: '$400.00',
  netPositionLabel: '−$800.00',
};

const debts: FinanceDebtItem[] = [
  {
    id: 'debt-1',
    name: 'Laptop financing',
    type: 'debt',
    status: 'active',
    currency: 'EUR',
    counterparty: 'Store Co',
    principalLabel: '€1,200.00',
    principalRaw: '1200',
    paidLabel: '€300.00',
    interestPaidLabel: '€25.00',
    remainingLabel: '€900.00',
    repaidPercent: 25,
    startDate: '2026-01-15',
    dueDate: '2026-12-10',
    dueDateLabel: 'Dec 10, 2026',
    isOverdue: true,
  },
];

describe('FinanceDebtsScreen', () => {
  test('renders paid/interest totals, progressbar semantics, and surfaces mark-paid refusal on list', async () => {
    const onMarkPaid = jest.fn().mockRejectedValueOnce(new Error('forbidden'));

    await render(
      <ThemeProvider reducedMotion>
        <FinanceDebtsScreen
          scopeKey="acc-1:ws-1"
          status="ready"
          currency="USD"
          todayIso="2026-12-25"
          summary={summary}
          debts={debts}
          typeFilter="all"
          statusFilter="all"
          showAmounts
          describeError={() => 'You cannot update this debt'}
          onTypeFilterChange={jest.fn()}
          onStatusFilterChange={jest.fn()}
          onMarkPaid={onMarkPaid}
        />
      </ThemeProvider>
    );

    expect(screen.getByTestId('finance-debt-paid-debt-1')).toHaveTextContent(
      'Amount paid: €300.00'
    );
    expect(
      screen.getByTestId('finance-debt-interest-paid-debt-1')
    ).toHaveTextContent('Interest paid: €25.00');
    const meter = screen.getByTestId('finance-debt-progress-debt-1');
    expect(meter.props.accessibilityRole).toBe('progressbar');
    expect(meter.props.accessibilityValue).toEqual({
      min: 0,
      max: 100,
      now: 25,
    });

    await fireEvent.press(screen.getByTestId('finance-debt-mark-paid-debt-1'));
    expect(
      within(screen.getByTestId('finance-debts-action-error')).getByText(
        'You cannot update this debt'
      )
    ).toBeOnTheScreen();
  });

  test('validates interestRate, omits interestType when rate is empty/zero, preserves startDate/currency/status, and clears dueDate', async () => {
    const onSaveDebt = jest.fn().mockResolvedValue(undefined);

    await render(
      <ThemeProvider reducedMotion>
        <FinanceDebtsScreen
          scopeKey="acc-1:ws-1"
          status="ready"
          currency="USD"
          todayIso="2026-12-25"
          summary={summary}
          debts={debts}
          typeFilter="all"
          statusFilter="all"
          showAmounts={false}
          onTypeFilterChange={jest.fn()}
          onStatusFilterChange={jest.fn()}
          onSaveDebt={onSaveDebt}
          onPickDueDate={jest.fn().mockResolvedValue('2026-12-30')}
        />
      </ThemeProvider>
    );

    await fireEvent.press(screen.getByTestId('finance-debt-edit-debt-1'));
    expect(
      screen.getByTestId('finance-debt-amount-input').props.secureTextEntry
    ).toBe(true);
    expect(
      screen.queryByTestId('finance-debt-interest-type-select')
    ).toBeNull();

    await fireEvent.changeText(
      screen.getByTestId('finance-debt-interest-input'),
      '-5'
    );
    await fireEvent.press(screen.getByTestId('finance-debt-save'));
    expect(onSaveDebt).not.toHaveBeenCalled();

    await fireEvent.changeText(
      screen.getByTestId('finance-debt-interest-input'),
      ''
    );
    await fireEvent.press(screen.getByTestId('finance-debt-clear-due-date'));
    await fireEvent.press(screen.getByTestId('finance-debt-save'));

    expect(onSaveDebt).toHaveBeenCalledWith(
      expect.objectContaining({
        id: 'debt-1',
        currency: 'EUR',
        status: 'active',
        startDate: '2026-01-15',
        dueDate: null,
        interestRate: null,
        interestType: null,
        principalAmount: '1200',
      })
    );
  });

  test('parses Vietnamese grouped principal and resets open sheet when scopeKey changes', async () => {
    const onSaveDebt = jest.fn().mockResolvedValue(undefined);

    const { rerender } = await render(
      <ThemeProvider reducedMotion>
        <FinanceDebtsScreen
          scopeKey="acc-1:ws-1"
          status="ready"
          locale="vi"
          currency="VND"
          todayIso="2026-12-25"
          summary={summary}
          debts={[]}
          typeFilter="all"
          statusFilter="all"
          showAmounts
          onTypeFilterChange={jest.fn()}
          onStatusFilterChange={jest.fn()}
          onSaveDebt={onSaveDebt}
        />
      </ThemeProvider>
    );

    await fireEvent.press(screen.getByTestId('finance-debts-create'));
    await fireEvent.changeText(
      screen.getByTestId('finance-debt-name-input'),
      'Vay xe'
    );
    await fireEvent.changeText(
      screen.getByTestId('finance-debt-amount-input'),
      '2.500.000'
    );
    await fireEvent.press(screen.getByTestId('finance-debt-save'));
    expect(onSaveDebt).toHaveBeenCalledWith(
      expect.objectContaining({
        name: 'Vay xe',
        principalAmount: '2500000',
        currency: 'VND',
        startDate: '2026-12-25',
      })
    );

    await fireEvent.press(screen.getByTestId('finance-debts-create'));
    await rerender(
      <ThemeProvider reducedMotion>
        <FinanceDebtsScreen
          scopeKey="acc-2:ws-9"
          status="ready"
          locale="vi"
          currency="VND"
          todayIso="2026-12-25"
          summary={summary}
          debts={[]}
          typeFilter="all"
          statusFilter="all"
          showAmounts
          onTypeFilterChange={jest.fn()}
          onStatusFilterChange={jest.fn()}
          onSaveDebt={onSaveDebt}
        />
      </ThemeProvider>
    );
    expect(screen.queryByTestId('finance-debt-sheet')).toBeNull();
  });

  test('reads typed and pasted EN/VI amounts, rates 7,125/7.125, and saves stored debt unchanged in VI', async () => {
    const onSaveDebt = jest.fn().mockResolvedValue(undefined);
    const storedDebt: FinanceDebtItem = {
      ...debts[0]!,
      id: 'debt-stored',
      currency: 'USD',
      principalRaw: '100.50',
      interestRate: '7.125',
      interestType: 'simple',
    };

    const { rerender } = await render(
      <ThemeProvider reducedMotion>
        <FinanceDebtsScreen
          scopeKey="acc-1:ws-1"
          status="ready"
          locale="vi"
          currency="USD"
          todayIso="2026-12-25"
          summary={summary}
          debts={[storedDebt]}
          typeFilter="all"
          statusFilter="all"
          showAmounts
          onTypeFilterChange={jest.fn()}
          onStatusFilterChange={jest.fn()}
          onSaveDebt={onSaveDebt}
        />
      </ThemeProvider>
    );

    // Stored fractional principal and rate open with Vietnamese comma and save unchanged.
    await fireEvent.press(screen.getByTestId('finance-debt-edit-debt-stored'));
    expect(screen.getByTestId('finance-debt-amount-input').props.value).toBe(
      '100,50'
    );
    expect(screen.getByTestId('finance-debt-interest-input').props.value).toBe(
      '7,125'
    );
    await fireEvent.press(screen.getByTestId('finance-debt-save'));
    expect(onSaveDebt).toHaveBeenLastCalledWith(
      expect.objectContaining({
        id: 'debt-stored',
        principalAmount: '100.5',
        interestRate: '7.125',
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
          <FinanceDebtsScreen
            scopeKey={`acc-${locale}-${currency}`}
            status="ready"
            locale={locale}
            currency={currency}
            todayIso="2026-12-25"
            summary={summary}
            debts={[]}
            typeFilter="all"
            statusFilter="all"
            showAmounts
            onTypeFilterChange={jest.fn()}
            onStatusFilterChange={jest.fn()}
            onSaveDebt={onSaveDebt}
          />
        </ThemeProvider>
      );
      for (const [raw, expected] of cases) {
        await fireEvent.press(screen.getByTestId('finance-debts-create'));
        await fireEvent.changeText(
          screen.getByTestId('finance-debt-name-input'),
          'Loan'
        );
        await fireEvent.changeText(
          screen.getByTestId('finance-debt-amount-input'),
          raw
        );
        await fireEvent.changeText(
          screen.getByTestId('finance-debt-interest-input'),
          locale === 'en' ? '7,125' : '7.125'
        );
        await fireEvent.press(screen.getByTestId('finance-debt-save'));
        expect(onSaveDebt).toHaveBeenLastCalledWith(
          expect.objectContaining({
            principalAmount: expected,
            interestRate: '7.125',
            currency,
          })
        );
      }
    }

    // Ambiguous 1.250 in USD EN is refused without calling onSaveDebt.
    const callsBeforeRefusal = onSaveDebt.mock.calls.length;
    await rerender(
      <ThemeProvider reducedMotion>
        <FinanceDebtsScreen
          scopeKey="acc-refuse"
          status="ready"
          locale="en"
          currency="USD"
          todayIso="2026-12-25"
          summary={summary}
          debts={[]}
          typeFilter="all"
          statusFilter="all"
          showAmounts
          onTypeFilterChange={jest.fn()}
          onStatusFilterChange={jest.fn()}
          onSaveDebt={onSaveDebt}
        />
      </ThemeProvider>
    );
    await fireEvent.press(screen.getByTestId('finance-debts-create'));
    await fireEvent.changeText(
      screen.getByTestId('finance-debt-name-input'),
      'Bad'
    );
    await fireEvent.changeText(
      screen.getByTestId('finance-debt-amount-input'),
      '1.250'
    );
    await fireEvent.press(screen.getByTestId('finance-debt-save'));
    expect(onSaveDebt).toHaveBeenCalledTimes(callsBeforeRefusal);
  });
});
