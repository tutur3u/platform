import React from 'react';
import {
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react-native';
import { ThemeProvider } from '../../ui';
import { FinanceRecurringScreen } from './FinanceRecurringScreen';
import type {
  FinanceRecurringItem,
  FinanceRecurringSummary,
  FinanceSelectOption,
} from './types';

const summary: FinanceRecurringSummary = {
  expectedInLabel: '+$3,000.00',
  expectedOutLabel: '−$950.00',
};

const wallets: FinanceSelectOption[] = [
  { id: 'w-1', label: 'Checking', currency: 'USD' },
  { id: 'w-vnd', label: 'Tiền mặt', currency: 'VND' },
];

const rules: FinanceRecurringItem[] = [
  {
    id: 'rec-1',
    name: 'Apartment Rent',
    description: 'Monthly lease',
    currency: 'USD',
    amountLabel: '−$950.00',
    amountRaw: '-950',
    isExpense: true,
    frequency: 'monthly',
    nextDateLabel: 'Jan 1, 2027',
    startDate: '2026-01-01',
    startDateLabel: 'Jan 1, 2026',
    walletId: 'w-1',
    walletName: 'Checking',
    isActive: true,
  },
];

describe('FinanceRecurringScreen', () => {
  test('requires walletId, preserves description and ISO startDate without isActive, shows Edit title, and obscures amount when hidden', async () => {
    const onSaveRule = jest.fn().mockResolvedValue(undefined);

    await render(
      <ThemeProvider reducedMotion>
        <FinanceRecurringScreen
          scopeKey="acc-1:ws-1"
          status="ready"
          todayIso="2026-12-25"
          activeTab="upcoming"
          summary={summary}
          rules={rules}
          wallets={wallets}
          showAmounts={false}
          onTabChange={jest.fn()}
          onSaveRule={onSaveRule}
        />
      </ThemeProvider>
    );

    await fireEvent.press(screen.getByTestId('finance-recurring-edit-rec-1'));
    expect(
      screen.getByTestId('finance-recurring-amount-input').props.secureTextEntry
    ).toBe(true);
    expect(screen.getAllByText('Edit').length).toBeGreaterThanOrEqual(1);

    await fireEvent.press(screen.getByTestId('finance-recurring-save'));
    expect(onSaveRule).toHaveBeenCalledWith({
      id: 'rec-1',
      name: 'Apartment Rent',
      description: 'Monthly lease',
      signedAmount: '-950',
      frequency: 'monthly',
      walletId: 'w-1',
      categoryId: null,
      startDate: '2026-01-01',
      endDate: null,
    });
  });

  test('parses Vietnamese signed amounts, rejects missing wallet, and shows delete error on list', async () => {
    const onSaveRule = jest.fn().mockResolvedValue(undefined);
    const onDeleteRule = jest.fn().mockRejectedValueOnce(new Error('500'));

    await render(
      <ThemeProvider reducedMotion>
        <FinanceRecurringScreen
          scopeKey="acc-1:ws-1"
          status="ready"
          locale="vi"
          currency="VND"
          todayIso="2026-12-25"
          activeTab="all"
          summary={summary}
          rules={rules}
          wallets={[{ id: 'w-vnd', label: 'Tiền mặt', currency: 'VND' }]}
          showAmounts
          describeError={() => 'Không thể xóa giao dịch định kỳ'}
          onTabChange={jest.fn()}
          onSaveRule={onSaveRule}
          onDeleteRule={onDeleteRule}
        />
      </ThemeProvider>
    );

    await fireEvent.press(screen.getByTestId('finance-recurring-delete-rec-1'));
    expect(screen.getAllByText('Apartment Rent')).toHaveLength(2);
    await fireEvent.press(
      within(screen.getByTestId('finance-recurring-delete-dialog')).getByRole(
        'button',
        { name: 'Xóa' }
      )
    );
    expect(
      screen.getByTestId('finance-recurring-action-error')
    ).toHaveTextContent(/Không thể xóa giao dịch định kỳ/);

    await fireEvent.press(screen.getByTestId('finance-recurring-create'));
    await fireEvent.changeText(
      screen.getByTestId('finance-recurring-name-input'),
      'Tiền nhà'
    );
    await fireEvent.changeText(
      screen.getByTestId('finance-recurring-amount-input'),
      '-5.000.000'
    );
    await fireEvent.press(screen.getByTestId('finance-recurring-save'));
    expect(onSaveRule).toHaveBeenCalledWith(
      expect.objectContaining({
        name: 'Tiền nhà',
        signedAmount: '-5000000',
        walletId: 'w-vnd',
        startDate: '2026-12-25',
      })
    );
  });

  test('resets open sheet when scopeKey changes', async () => {
    const { rerender } = await render(
      <ThemeProvider reducedMotion>
        <FinanceRecurringScreen
          scopeKey="acc-1:ws-1"
          status="ready"
          activeTab="all"
          summary={summary}
          rules={rules}
          wallets={wallets}
          showAmounts
          onTabChange={jest.fn()}
          onSaveRule={jest.fn()}
        />
      </ThemeProvider>
    );

    await fireEvent.press(screen.getByTestId('finance-recurring-create'));
    await rerender(
      <ThemeProvider reducedMotion>
        <FinanceRecurringScreen
          scopeKey="acc-2:ws-2"
          status="ready"
          activeTab="all"
          summary={summary}
          rules={rules}
          wallets={wallets}
          showAmounts
          onTabChange={jest.fn()}
          onSaveRule={jest.fn()}
        />
      </ThemeProvider>
    );
    expect(screen.queryByTestId('finance-recurring-sheet')).toBeNull();
  });

  test('reads EN/VI typed and pasted VND/USD amounts and saves stored fractional recurring rule unchanged in VI', async () => {
    const onSaveRule = jest.fn().mockResolvedValue(undefined);
    const storedRule: FinanceRecurringItem = {
      ...rules[0]!,
      id: 'rec-stored',
      currency: 'USD',
      amountRaw: '-100.50',
      walletId: 'w-1',
    };

    const { rerender } = await render(
      <ThemeProvider reducedMotion>
        <FinanceRecurringScreen
          scopeKey="acc-1:ws-stored"
          status="ready"
          locale="vi"
          currency="USD"
          todayIso="2026-12-25"
          activeTab="all"
          summary={summary}
          rules={[storedRule]}
          wallets={wallets}
          showAmounts
          onTabChange={jest.fn()}
          onSaveRule={onSaveRule}
        />
      </ThemeProvider>
    );

    await fireEvent.press(
      screen.getByTestId('finance-recurring-edit-rec-stored')
    );
    expect(
      screen.getByTestId('finance-recurring-amount-input').props.value
    ).toBe('-100,50');
    await fireEvent.press(screen.getByTestId('finance-recurring-save'));
    expect(onSaveRule).toHaveBeenLastCalledWith(
      expect.objectContaining({ id: 'rec-stored', signedAmount: '-100.5' })
    );

    for (const [locale, wallet, cases] of [
      [
        'en',
        wallets[1]!,
        [
          ['50.000', '50000'],
          ['50,000', '50000'],
        ],
      ],
      [
        'vi',
        wallets[1]!,
        [
          ['50.000', '50000'],
          ['50,000', '50000'],
        ],
      ],
      [
        'en',
        wallets[0]!,
        [
          ['100.50', '100.5'],
          ['100,50', '100.5'],
          ['1.250,50', '1250.5'],
          ['1,250.50', '1250.5'],
        ],
      ],
      [
        'vi',
        wallets[0]!,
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
          <FinanceRecurringScreen
            scopeKey={`acc-${locale}-${wallet.id}`}
            status="ready"
            locale={locale}
            currency={wallet.currency}
            todayIso="2026-12-25"
            activeTab="all"
            summary={summary}
            rules={[]}
            wallets={[wallet]}
            showAmounts
            onTabChange={jest.fn()}
            onSaveRule={onSaveRule}
          />
        </ThemeProvider>
      );
      for (const [raw, expected] of cases) {
        await fireEvent.press(screen.getByTestId('finance-recurring-create'));
        await fireEvent.changeText(
          screen.getByTestId('finance-recurring-name-input'),
          'Bill'
        );
        await fireEvent.changeText(
          screen.getByTestId('finance-recurring-amount-input'),
          raw
        );
        await fireEvent.press(screen.getByTestId('finance-recurring-save'));
        expect(onSaveRule).toHaveBeenLastCalledWith(
          expect.objectContaining({ signedAmount: expected })
        );
      }
    }
  });
});
