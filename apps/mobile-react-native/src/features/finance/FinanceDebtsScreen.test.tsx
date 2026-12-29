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

  test('reads typed and pasted EN/VI amounts, rates 7,125/7.125, and preserves fractional input for correction in VI', async () => {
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

    // A stored fractional amount stays visible until corrected.
    await fireEvent.press(screen.getByTestId('finance-debt-edit-debt-stored'));
    expect(screen.getByTestId('finance-debt-amount-input').props.value).toBe(
      '100,50'
    );
    expect(screen.getByTestId('finance-debt-interest-input').props.value).toBe(
      '7,125'
    );
    await fireEvent.press(screen.getByTestId('finance-debt-save'));
    expect(onSaveDebt).not.toHaveBeenCalled();
    expect(screen.getByText(/Nhập số tiền nguyên/)).toBeOnTheScreen();
    await fireEvent.changeText(
      screen.getByTestId('finance-debt-amount-input'),
      '101'
    );
    await fireEvent.press(screen.getByTestId('finance-debt-save'));
    expect(onSaveDebt).toHaveBeenLastCalledWith(
      expect.objectContaining({
        id: 'debt-stored',
        principalAmount: '101',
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
          ['100.00', '100'],
          ['100,00', '100'],
          ['1.250,00', '1250'],
          ['1,250.00', '1250'],
        ],
      ],
      [
        'vi',
        'USD',
        [
          ['100.00', '100'],
          ['100,00', '100'],
          ['1.250,00', '1250'],
          ['1,250.00', '1250'],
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
  test.each(['en', 'vi'] as const)(
    'validates dates, amounts and rates and keeps one ID through a failed create (%s)',
    async (locale) => {
      const save = jest
        .fn()
        .mockRejectedValueOnce(new Error('offline'))
        .mockResolvedValue(undefined);
      const pick = jest
        .fn()
        .mockResolvedValueOnce('2026-12-24')
        .mockResolvedValueOnce('2026-12-25');
      await render(
        <ThemeProvider reducedMotion>
          <FinanceDebtsScreen
            locale={locale}
            status="ready"
            todayIso="2026-12-25"
            summary={summary}
            debts={[]}
            typeFilter="all"
            statusFilter="all"
            onTypeFilterChange={jest.fn()}
            onStatusFilterChange={jest.fn()}
            onSaveDebt={save}
            onPickDueDate={pick}
          />
        </ThemeProvider>
      );
      const press = (id: string) => fireEvent.press(screen.getByTestId(id));
      const enter = (field: string, value: string) =>
        fireEvent.changeText(
          screen.getByTestId('finance-debt-' + field + '-input'),
          value
        );
      await press('finance-debts-create');
      await enter('name', 'Loan');
      await enter('amount', '5.25');
      await enter('interest', '101');
      await press('finance-debt-due-date');
      await press('finance-debt-save');
      expect(save).not.toHaveBeenCalled();
      expect(
        screen.getByText(
          locale === 'en' ? /whole amount/ : /Nhập số tiền nguyên/
        )
      ).toBeOnTheScreen();
      expect(
        screen.getByText(locale === 'en' ? /0% to 100%/ : /0% đến 100%/)
      ).toBeOnTheScreen();
      expect(
        screen.getByText(
          locale === 'en' ? /on or after/ : /ngày bắt đầu trở đi/
        )
      ).toBeOnTheScreen();
      await enter('amount', '5');
      await enter('interest', '0.00');
      await press('finance-debt-save');
      expect(save).not.toHaveBeenCalled();
      await press('finance-debt-due-date');
      await press('finance-debt-save');
      const first = save.mock.calls[0][0];
      save
        .mockResolvedValueOnce({ replayed: first })
        .mockRejectedValueOnce(new Error('offline'));
      await enter('name', 'Corrected');
      await press('finance-debt-save');
      const id = save.mock.calls[0][0].client_debt_id;
      expect(id).toMatch(/^[a-f0-9-]{36}$/);
      expect(save.mock.calls[1][0]).toMatchObject({
        client_debt_id: id,
        interestRate: null,
        interestType: null,
        dueDate: '2026-12-25',
      });
      expect(save.mock.calls[2][0]).toMatchObject({ id, name: 'Corrected' });
      expect(save.mock.calls[2][0]).not.toHaveProperty('client_debt_id');
      await press('finance-debt-save');
      expect(save.mock.calls[3][0]).toEqual(save.mock.calls[2][0]);
      await press('finance-debts-create');
      await enter('name', 'Second');
      await enter('amount', '8');
      await enter('interest', '100');
      await press('finance-debt-save');
      expect(save.mock.calls[4][0].client_debt_id).not.toBe(id);
      expect(save.mock.calls[4][0].interestRate).toBe('100');
    }
  );
});
