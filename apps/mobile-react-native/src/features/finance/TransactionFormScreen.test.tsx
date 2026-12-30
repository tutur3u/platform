import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { toAmountInputText } from '../../logic/finance/amountExpression';
import { ThemeProvider } from '../../ui';
import { TransactionFormScreen } from './TransactionFormScreen';
import type {
  FinanceCategory,
  FinanceWallet,
  TransactionFormValues,
} from './types';

const wallets: FinanceWallet[] = [
  {
    id: 'w-usd',
    name: 'USD Cash',
    type: 'STANDARD',
    currency: 'USD',
    balance: '500',
  },
  {
    id: 'w-vnd',
    name: 'VND Bank',
    type: 'STANDARD',
    currency: 'VND',
    balance: '2000000',
  },
];
const categories: FinanceCategory[] = [
  { id: 'c-food', name: 'Food', isExpense: true },
  { id: 'c-salary', name: 'Salary', isExpense: false },
];

const validValues: TransactionFormValues = {
  kind: 'expense',
  amount: '42.50',
  destinationAmount: '',
  walletId: 'w-usd',
  destinationWalletId: null,
  categoryId: 'c-food',
  dateLabel: 'Dec 25, 2026',
  description: 'Lunch',
  reportOptIn: true,
  isAmountConfidential: false,
  isDescriptionConfidential: false,
  isCategoryConfidential: false,
};

describe('TransactionFormScreen', () => {
  test('locks save button on double tap while promise is open and calls onSave once', async () => {
    let finish!: () => void;
    const onSave = jest.fn(
      () =>
        new Promise<void>((resolve) => {
          finish = resolve;
        })
    );
    await render(
      <ThemeProvider reducedMotion>
        <TransactionFormScreen
          status="ready"
          mode="create"
          values={validValues}
          wallets={wallets}
          categories={categories}
          onChange={jest.fn()}
          onPressDate={jest.fn()}
          onSave={onSave}
        />
      </ThemeProvider>
    );

    const saveButton = screen.getByTestId('tx-form-save');
    await fireEvent.press(saveButton);
    await fireEvent.press(saveButton);

    expect(onSave).toHaveBeenCalledTimes(1);
    expect(onSave).toHaveBeenCalledWith(validValues);
    expect(screen.getByTestId('tx-form-save')).toBeDisabled();

    await act(async () => {
      finish();
      await Promise.resolve();
    });

    await fireEvent.press(screen.getByTestId('tx-form-save'));
    expect(onSave).toHaveBeenCalledTimes(2);
  });

  test('reopens save button when parent returns synchronously without saving prop', async () => {
    const onSave = jest.fn(() => undefined);
    await render(
      <ThemeProvider reducedMotion>
        <TransactionFormScreen
          status="ready"
          mode="edit"
          values={validValues}
          wallets={wallets}
          categories={categories}
          onChange={jest.fn()}
          onPressDate={jest.fn()}
          onSave={onSave}
        />
      </ThemeProvider>
    );

    await fireEvent.press(screen.getByTestId('tx-form-save'));
    await fireEvent.press(screen.getByTestId('tx-form-save'));
    expect(onSave).toHaveBeenCalledTimes(2);
  });

  test('forwards rejection to onSaveError and allows retry tap', async () => {
    const failure = new Error('save rejected');
    const onSaveError = jest.fn();
    let rejectSave!: (err: Error) => void;
    const onSave = jest
      .fn<void | Promise<void>, [TransactionFormValues]>()
      .mockImplementationOnce(
        () =>
          new Promise<void>((_, reject) => {
            rejectSave = reject;
          })
      )
      .mockImplementationOnce(() => undefined);

    await render(
      <ThemeProvider reducedMotion>
        <TransactionFormScreen
          status="ready"
          mode="create"
          values={validValues}
          wallets={wallets}
          categories={categories}
          onChange={jest.fn()}
          onPressDate={jest.fn()}
          onSave={onSave}
          onSaveError={onSaveError}
        />
      </ThemeProvider>
    );

    await fireEvent.press(screen.getByTestId('tx-form-save'));
    await act(async () => {
      rejectSave(failure);
      await Promise.resolve();
    });
    expect(onSaveError).toHaveBeenCalledWith(failure);

    await fireEvent.press(screen.getByTestId('tx-form-save'));
    expect(onSave).toHaveBeenCalledTimes(2);
  });

  test('validates same-wallet transfer and keeps form usable while offline', async () => {
    const onSave = jest.fn();
    await render(
      <ThemeProvider reducedMotion>
        <TransactionFormScreen
          status="ready"
          offline
          mode="create"
          values={{
            ...validValues,
            kind: 'transfer',
            walletId: 'w-usd',
            destinationWalletId: 'w-usd',
          }}
          wallets={wallets}
          categories={categories}
          onChange={jest.fn()}
          onPressDate={jest.fn()}
          onSave={onSave}
        />
      </ThemeProvider>
    );

    expect(screen.getByTestId('screen-offline-banner')).toBeOnTheScreen();
    await fireEvent.press(screen.getByTestId('tx-form-save'));
    expect(
      screen.getByText('Source and destination wallets must be different')
    ).toBeOnTheScreen();
    expect(onSave).not.toHaveBeenCalled();
  });

  test('accepts EN/VI grouped amounts and expressions, rejects VND decimals, allows empty optional destination amount, and confirms dirty discard', async () => {
    const onSave = jest.fn();
    const onBack = jest.fn();

    const { rerender } = await render(
      <ThemeProvider reducedMotion>
        <TransactionFormScreen
          status="ready"
          locale="vi"
          mode="create"
          values={{
            ...validValues,
            walletId: 'w-vnd',
            amount: '1.000.000+500.000',
          }}
          wallets={wallets}
          categories={categories}
          onChange={jest.fn()}
          onPressDate={jest.fn()}
          onSave={onSave}
          onBack={onBack}
        />
      </ThemeProvider>
    );

    await fireEvent.press(screen.getByTestId('tx-form-save'));
    expect(onSave).toHaveBeenCalledTimes(1);

    await rerender(
      <ThemeProvider reducedMotion>
        <TransactionFormScreen
          status="ready"
          locale="en"
          mode="create"
          values={{
            ...validValues,
            walletId: 'w-vnd',
            amount: '100.55',
          }}
          wallets={wallets}
          categories={categories}
          onChange={jest.fn()}
          onPressDate={jest.fn()}
          onSave={onSave}
          onBack={onBack}
        />
      </ThemeProvider>
    );

    await fireEvent.press(screen.getByTestId('tx-form-save'));
    expect(screen.getByTestId('tx-form-validation-error')).toBeOnTheScreen();
    expect(onSave).toHaveBeenCalledTimes(1);

    await rerender(
      <ThemeProvider reducedMotion>
        <TransactionFormScreen
          status="ready"
          locale="en"
          mode="create"
          values={{
            ...validValues,
            kind: 'transfer',
            walletId: 'w-usd',
            destinationWalletId: 'w-vnd',
            amount: '1,000+50',
            destinationAmount: '',
          }}
          wallets={wallets}
          categories={categories}
          onChange={jest.fn()}
          onPressDate={jest.fn()}
          onSave={onSave}
          onBack={onBack}
        />
      </ThemeProvider>
    );

    await fireEvent.press(screen.getByTestId('tx-form-save'));
    expect(onSave).toHaveBeenCalledTimes(2);

    await fireEvent.press(screen.getByLabelText('Back'));
    expect(screen.getByTestId('tx-form-discard-dialog')).toBeOnTheScreen();
    expect(onBack).not.toHaveBeenCalled();
  });

  test('validates EN/VI typed, pasted, and stored-roundtrip amounts across VND and USD and refuses ambiguous USD input', async () => {
    const onSave = jest.fn();
    const cases: readonly ['en' | 'vi', string, string, boolean][] = [
      ['en', 'w-vnd', '50.000', true],
      ['en', 'w-vnd', '50,000', true],
      ['vi', 'w-vnd', '50.000', true],
      ['vi', 'w-vnd', '50,000', true],
      ['en', 'w-usd', '100.50', true],
      ['en', 'w-usd', '100,50', true],
      ['en', 'w-usd', '1.250,50', true],
      ['en', 'w-usd', '1,250.50', true],
      ['vi', 'w-usd', '100.50', true],
      ['vi', 'w-usd', '100,50', true],
      ['vi', 'w-usd', '1.250,50', true],
      ['vi', 'w-usd', '1,250.50', true],
      ['vi', 'w-usd', toAmountInputText('100.50', ','), true],
      ['en', 'w-usd', '1.250', false],
      ['vi', 'w-usd', '1,000', false],
    ];

    const { rerender } = await render(
      <ThemeProvider reducedMotion>
        <TransactionFormScreen
          status="ready"
          locale="en"
          mode="edit"
          values={{ ...validValues, walletId: 'w-vnd', amount: '50.000' }}
          wallets={wallets}
          categories={categories}
          onChange={jest.fn()}
          onPressDate={jest.fn()}
          onSave={onSave}
        />
      </ThemeProvider>
    );

    let expectedCalls = 0;
    for (const [locale, walletId, amount, shouldSave] of cases) {
      await rerender(
        <ThemeProvider reducedMotion>
          <TransactionFormScreen
            status="ready"
            locale={locale}
            mode="edit"
            values={{ ...validValues, walletId, amount }}
            wallets={wallets}
            categories={categories}
            onChange={jest.fn()}
            onPressDate={jest.fn()}
            onSave={onSave}
          />
        </ThemeProvider>
      );
      await fireEvent.press(screen.getByTestId('tx-form-save'));
      if (shouldSave) expectedCalls += 1;
      expect(onSave).toHaveBeenCalledTimes(expectedCalls);
    }
  });
});
