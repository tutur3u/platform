import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { ThemeProvider } from '../../ui';
import { WalletFormSheet } from './WalletFormSheet';
import { editableCreditWallet } from './walletFormTestFixtures';
import type { WalletEditableRecord } from './walletTypes';

describe('WalletFormSheet', () => {
  test('validates server-refused fields inline and parses localized credit limits via shared parser', async () => {
    const onSave = jest.fn().mockResolvedValue(undefined);

    const { rerender } = await render(
      <ThemeProvider reducedMotion>
        <WalletFormSheet
          scopeKey="acc-1:ws-1"
          visible
          locale="vi"
          defaultCurrency="VND"
          showAmounts
          onSave={onSave}
          onClose={jest.fn()}
        />
      </ThemeProvider>
    );

    // Switch to Credit and submit empty/invalid values
    await fireEvent.press(screen.getByTestId('wallet-form-type-tabs-CREDIT'));
    await fireEvent.changeText(
      screen.getByTestId('wallet-form-name'),
      'a'.repeat(256)
    );
    await fireEvent.changeText(
      screen.getByTestId('wallet-form-description'),
      'd'.repeat(501)
    );
    await fireEvent.changeText(
      screen.getByTestId('wallet-form-credit-limit'),
      '500,5'
    );
    await fireEvent.changeText(
      screen.getByTestId('wallet-form-statement-date'),
      '32'
    );
    await fireEvent.changeText(
      screen.getByTestId('wallet-form-payment-date'),
      '0'
    );
    await fireEvent.press(screen.getByTestId('wallet-form-save'));

    expect(onSave).not.toHaveBeenCalled();

    // Valid Vietnamese grouped VND credit limit
    await fireEvent.changeText(
      screen.getByTestId('wallet-form-name'),
      'Thẻ chính'
    );
    await fireEvent.changeText(
      screen.getByTestId('wallet-form-description'),
      'Chi tiêu'
    );
    await fireEvent.changeText(
      screen.getByTestId('wallet-form-credit-limit'),
      '10.000.000'
    );
    await fireEvent.changeText(
      screen.getByTestId('wallet-form-statement-date'),
      '10'
    );
    await fireEvent.changeText(
      screen.getByTestId('wallet-form-payment-date'),
      '25'
    );
    await fireEvent.press(screen.getByTestId('wallet-form-save'));

    expect(onSave).toHaveBeenCalledWith(
      expect.objectContaining({
        name: 'Thẻ chính',
        description: 'Chi tiêu',
        type: 'CREDIT',
        currency: 'VND',
        limit: '10000000',
        statementDate: 10,
        paymentDate: 25,
      })
    );

    // English decimal parsing with grouping
    onSave.mockClear();
    await rerender(
      <ThemeProvider reducedMotion>
        <WalletFormSheet
          scopeKey="acc-1:ws-2"
          visible
          locale="en"
          defaultCurrency="USD"
          showAmounts
          onSave={onSave}
          onClose={jest.fn()}
        />
      </ThemeProvider>
    );

    // Scope change cleared previous draft
    expect(screen.getByTestId('wallet-form-name').props.value).toBe('');

    await fireEvent.press(screen.getByTestId('wallet-form-type-tabs-CREDIT'));
    await fireEvent.changeText(
      screen.getByTestId('wallet-form-name'),
      'USD Card'
    );
    await fireEvent.changeText(
      screen.getByTestId('wallet-form-credit-limit'),
      '1,250.50'
    );
    await fireEvent.changeText(
      screen.getByTestId('wallet-form-statement-date'),
      '5'
    );
    await fireEvent.changeText(
      screen.getByTestId('wallet-form-payment-date'),
      '20'
    );
    await fireEvent.press(screen.getByTestId('wallet-form-save'));

    expect(onSave).toHaveBeenCalledWith(
      expect.objectContaining({
        name: 'USD Card',
        currency: 'USD',
        limit: '1250.5',
      })
    );
  });

  test('hides credit limit value and accessibility label when showAmounts is false, and carries unshown fields on edit', async () => {
    const onSave = jest.fn().mockResolvedValue(undefined);

    await render(
      <ThemeProvider reducedMotion>
        <WalletFormSheet
          scopeKey="acc-1:ws-1"
          visible
          wallet={editableCreditWallet}
          showAmounts={false}
          onSave={onSave}
          onClose={jest.fn()}
        />
      </ThemeProvider>
    );

    const limitInput = screen.getByTestId('wallet-form-credit-limit');
    expect(limitInput.props.secureTextEntry).toBe(true);
    expect(limitInput.props.accessibilityLabel).toContain('Hidden amount');
    expect(limitInput.props.accessibilityLabel).not.toContain('5000');

    await fireEvent.press(screen.getByTestId('wallet-form-save'));

    expect(onSave).toHaveBeenCalledTimes(1);
    const saved = onSave.mock.calls[0][0];
    expect(saved).toEqual({
      name: 'Travel Card',
      description: 'Flights and hotels',
      type: 'CREDIT',
      currency: 'USD',
      icon: 'CreditCard',
      imageSrc: null,
      limit: '5000',
      statementDate: 15,
      paymentDate: 28,
      reportOptIn: false,
    });
    expect('id' in saved).toBe(false);
    expect('balance' in saved).toBe(false);
    expect('archivedAt' in saved).toBe(false);
    expect('preservedFields' in saved).toBe(false);
  });

  test('seeds credit limit with locale decimal separator, parses cross-locale decimals, and preserves untouched limit in vi', async () => {
    const onSave = jest.fn().mockResolvedValue(undefined);
    const viCreditWallet: WalletEditableRecord = {
      ...editableCreditWallet,
      creditLimit: '5000.50',
      reportOptIn: null,
    };

    const { rerender } = await render(
      <ThemeProvider reducedMotion>
        <WalletFormSheet
          scopeKey="acc-1:ws-vi"
          visible
          locale="vi"
          wallet={viCreditWallet}
          showAmounts
          onSave={onSave}
          onClose={jest.fn()}
        />
      </ThemeProvider>
    );

    expect(screen.getByTestId('wallet-form-credit-limit').props.value).toBe(
      '5000,50'
    );
    await fireEvent.changeText(
      screen.getByTestId('wallet-form-name'),
      'Travel Card VI'
    );
    await fireEvent.press(screen.getByTestId('wallet-form-save'));

    expect(onSave).toHaveBeenCalledTimes(1);
    const savedVi = onSave.mock.calls[0][0];
    expect(savedVi.limit).toBe('5000.50');
    expect('reportOptIn' in savedVi).toBe(false);
    expect('id' in savedVi).toBe(false);
    expect('archivedAt' in savedVi).toBe(false);

    // English accepts comma decimal for USD and rejects fractional VND
    onSave.mockClear();
    await rerender(
      <ThemeProvider reducedMotion>
        <WalletFormSheet
          scopeKey="acc-1:ws-en"
          visible
          locale="en"
          defaultCurrency="USD"
          showAmounts
          onSave={onSave}
          onClose={jest.fn()}
        />
      </ThemeProvider>
    );
    await fireEvent.press(screen.getByTestId('wallet-form-type-tabs-CREDIT'));
    await fireEvent.changeText(
      screen.getByTestId('wallet-form-name'),
      'Comma USD'
    );
    await fireEvent.changeText(
      screen.getByTestId('wallet-form-credit-limit'),
      '100,50'
    );
    await fireEvent.changeText(
      screen.getByTestId('wallet-form-statement-date'),
      '10'
    );
    await fireEvent.changeText(
      screen.getByTestId('wallet-form-payment-date'),
      '20'
    );
    await fireEvent.press(screen.getByTestId('wallet-form-save'));
    expect(onSave).toHaveBeenCalledWith(
      expect.objectContaining({ limit: '100.5' })
    );

    onSave.mockClear();
    await rerender(
      <ThemeProvider reducedMotion>
        <WalletFormSheet
          scopeKey="acc-1:ws-en-vnd"
          visible
          locale="en"
          defaultCurrency="VND"
          showAmounts
          onSave={onSave}
          onClose={jest.fn()}
        />
      </ThemeProvider>
    );
    await fireEvent.press(screen.getByTestId('wallet-form-type-tabs-CREDIT'));
    await fireEvent.changeText(
      screen.getByTestId('wallet-form-name'),
      'Bad VND'
    );
    await fireEvent.changeText(
      screen.getByTestId('wallet-form-credit-limit'),
      '500,5'
    );
    await fireEvent.changeText(
      screen.getByTestId('wallet-form-statement-date'),
      '10'
    );
    await fireEvent.changeText(
      screen.getByTestId('wallet-form-payment-date'),
      '20'
    );
    await fireEvent.press(screen.getByTestId('wallet-form-save'));
    expect(onSave).not.toHaveBeenCalled();
  });

  test('stores platform_icon enum keys and preserves unknown stored icons unchanged on save', async () => {
    const onSave = jest.fn().mockResolvedValue(undefined);
    const unknownIconWallet: WalletEditableRecord = {
      ...editableCreditWallet,
      type: 'STANDARD',
      icon: 'PiggyBank',
    };

    const { rerender } = await render(
      <ThemeProvider reducedMotion>
        <WalletFormSheet
          scopeKey="acc-1:ws-icon-1"
          visible
          wallet={unknownIconWallet}
          showAmounts
          onSave={onSave}
          onClose={jest.fn()}
        />
      </ThemeProvider>
    );

    expect(screen.getByTestId('wallet-form-visual-label')).toHaveTextContent(
      'PiggyBank'
    );
    await fireEvent.press(screen.getByTestId('wallet-form-save'));
    expect(onSave).toHaveBeenCalledWith(
      expect.objectContaining({ icon: 'PiggyBank' })
    );

    onSave.mockClear();
    await rerender(
      <ThemeProvider reducedMotion>
        <WalletFormSheet
          scopeKey="acc-1:ws-icon-2"
          visible
          wallet={editableCreditWallet}
          showAmounts
          onSave={onSave}
          onClose={jest.fn()}
        />
      </ThemeProvider>
    );
    await fireEvent.press(screen.getByTestId('wallet-form-pick-icon'));
    await fireEvent.press(screen.getByTestId('wallet-icon-option-Banknote'));
    await fireEvent.press(screen.getByTestId('wallet-form-save'));
    expect(onSave).toHaveBeenCalledWith(
      expect.objectContaining({ icon: 'Banknote' })
    );
  });
});
