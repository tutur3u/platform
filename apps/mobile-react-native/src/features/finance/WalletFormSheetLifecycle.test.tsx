import React from 'react';
import { BackHandler } from 'react-native';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { ThemeProvider } from '../../ui';
import { WalletDeleteDialog, WalletFormSheet } from './WalletFormSheet';
import { editableCreditWallet } from './walletFormTestFixtures';

describe('WalletFormSheet lifecycle and states', () => {
  test('a reload without data keeps the typed name, and leaving during it asks first', async () => {
    const onClose = jest.fn();
    const base = {
      scopeKey: 'acc-1:ws-1',
      visible: true,
      onSave: jest.fn(),
      onClose,
    };
    const { rerender } = await render(
      <ThemeProvider reducedMotion>
        <WalletFormSheet {...base} wallet={editableCreditWallet} />
      </ThemeProvider>
    );
    await fireEvent.changeText(
      screen.getByTestId('wallet-form-name'),
      'Typed name'
    );
    let backCallback!: () => boolean | null | undefined;
    const backSpy = jest
      .spyOn(BackHandler, 'addEventListener')
      .mockImplementation((_event, handler) => {
        backCallback = () =>
          handler({ type: 'hardwareBackPress', timeStamp: 1 }) ?? false;
        return { remove: jest.fn() };
      });
    await rerender(
      <ThemeProvider reducedMotion>
        <WalletFormSheet {...base} wallet={null} status="loading" />
      </ThemeProvider>
    );
    await act(async () => {
      backCallback();
    });
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByTestId('wallet-form-discard-dialog')).toBeOnTheScreen();
    backSpy.mockRestore();

    await rerender(
      <ThemeProvider reducedMotion>
        <WalletFormSheet {...base} wallet={editableCreditWallet} />
      </ThemeProvider>
    );
    expect(screen.getByTestId('wallet-form-name').props.value).toBe(
      'Typed name'
    );
  });

  test('preserves typed text across background reload, resets submit lock on scope switch, guards type tabs during save, and closes pickers on permission loss', async () => {
    const onSave = jest.fn(() => new Promise<void>(() => {}));

    const { rerender } = await render(
      <ThemeProvider reducedMotion>
        <WalletFormSheet
          scopeKey="acc-1:ws-1"
          visible
          status="ready"
          wallet={editableCreditWallet}
          showAmounts
          onSave={onSave}
          onClose={jest.fn()}
        />
      </ThemeProvider>
    );

    // Background reload keeps typed text
    await fireEvent.changeText(
      screen.getByTestId('wallet-form-name'),
      'Keep My Draft'
    );
    await rerender(
      <ThemeProvider reducedMotion>
        <WalletFormSheet
          scopeKey="acc-1:ws-1"
          visible
          status="loading"
          wallet={editableCreditWallet}
          showAmounts
          onSave={onSave}
          onClose={jest.fn()}
        />
      </ThemeProvider>
    );
    await rerender(
      <ThemeProvider reducedMotion>
        <WalletFormSheet
          scopeKey="acc-1:ws-1"
          visible
          status="ready"
          wallet={editableCreditWallet}
          showAmounts
          onSave={onSave}
          onClose={jest.fn()}
        />
      </ThemeProvider>
    );
    expect(screen.getByTestId('wallet-form-name').props.value).toBe(
      'Keep My Draft'
    );

    // Type tabs are ignored while a save is in flight
    await fireEvent.press(screen.getByTestId('wallet-form-save'));
    expect(onSave).toHaveBeenCalledTimes(1);
    await fireEvent.press(screen.getByTestId('wallet-form-type-tabs-STANDARD'));
    expect(screen.getByTestId('wallet-form-credit-limit')).toBeOnTheScreen();

    // Switching scopeKey clears the hung submit lock
    const onSaveNewScope = jest.fn().mockResolvedValue(undefined);
    await rerender(
      <ThemeProvider reducedMotion>
        <WalletFormSheet
          scopeKey="acc-1:ws-2"
          visible
          status="ready"
          wallet={editableCreditWallet}
          showAmounts
          onSave={onSaveNewScope}
          onClose={jest.fn()}
        />
      </ThemeProvider>
    );
    await fireEvent.press(screen.getByTestId('wallet-form-save'));
    expect(onSaveNewScope).toHaveBeenCalledTimes(1);

    // Opening currency picker then losing edit permission closes picker immediately
    await fireEvent.press(screen.getByTestId('wallet-form-currency-trigger'));
    expect(
      screen.getByTestId('wallet-currency-picker-sheet')
    ).toBeOnTheScreen();
    await rerender(
      <ThemeProvider reducedMotion>
        <WalletFormSheet
          scopeKey="acc-1:ws-2"
          visible
          status="ready"
          wallet={editableCreditWallet}
          canEditWallet={false}
          showAmounts
          onSave={onSaveNewScope}
          onClose={jest.fn()}
        />
      </ThemeProvider>
    );
    expect(screen.queryByTestId('wallet-currency-picker-sheet')).toBeNull();
  });

  test('maps server field errors to the field, keeps form open with typed text, and locks duplicate submits', async () => {
    let rejectFirst!: (err: unknown) => void;
    const onSave = jest.fn(
      () =>
        new Promise<void>((_resolve, reject) => {
          rejectFirst = reject;
        })
    );
    const onClose = jest.fn();

    await render(
      <ThemeProvider reducedMotion>
        <WalletFormSheet
          scopeKey="acc-1:ws-1"
          visible
          showAmounts
          onSave={onSave}
          onClose={onClose}
        />
      </ThemeProvider>
    );

    await fireEvent.press(screen.getByTestId('wallet-form-type-tabs-CREDIT'));
    await fireEvent.changeText(
      screen.getByTestId('wallet-form-name'),
      'Corp Card'
    );
    await fireEvent.changeText(
      screen.getByTestId('wallet-form-credit-limit'),
      '9000'
    );
    await fireEvent.changeText(
      screen.getByTestId('wallet-form-statement-date'),
      '1'
    );
    await fireEvent.changeText(
      screen.getByTestId('wallet-form-payment-date'),
      '15'
    );

    // Double press triggers only one save
    await fireEvent.press(screen.getByTestId('wallet-form-save'));
    await fireEvent.press(screen.getByTestId('wallet-form-save'));
    expect(onSave).toHaveBeenCalledTimes(1);

    rejectFirst({
      errors: [{ path: ['limit'], message: 'Limit exceeds workspace cap' }],
    });

    expect(
      await screen.findByText('Limit exceeds workspace cap')
    ).toBeOnTheScreen();
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByTestId('wallet-form-name').props.value).toBe(
      'Corp Card'
    );
    expect(screen.getByTestId('wallet-form-credit-limit').props.value).toBe(
      '9000'
    );
  });

  test('enforces icon vs image mutual exclusion, unsaved discard on Android back, and hydrated background refresh', async () => {
    let backCallback!: () => boolean;
    const addSpy = jest
      .spyOn(BackHandler, 'addEventListener')
      .mockImplementation((_event, cb) => {
        backCallback = () =>
          cb({ type: 'hardwareBackPress', timeStamp: 1 }) ?? false;
        return { remove: jest.fn() };
      });
    const onClose = jest.fn();

    const { rerender } = await render(
      <ThemeProvider reducedMotion>
        <WalletFormSheet
          scopeKey="acc-1:ws-1"
          visible
          wallet={editableCreditWallet}
          showAmounts
          onSave={jest.fn()}
          onClose={onClose}
        />
      </ThemeProvider>
    );

    // Pick a mobile image -> clears existing icon
    await fireEvent.press(screen.getByTestId('wallet-form-pick-image'));
    await fireEvent.press(screen.getByTestId('wallet-image-tabs-mobile'));
    await fireEvent.press(screen.getByTestId('wallet-image-option-momo'));
    expect(screen.getByTestId('wallet-form-visual-label')).toHaveTextContent(
      'MoMo'
    );

    // Edit name, then receive background refresh updating description
    await fireEvent.changeText(
      screen.getByTestId('wallet-form-name'),
      'Edited Card'
    );
    await rerender(
      <ThemeProvider reducedMotion>
        <WalletFormSheet
          scopeKey="acc-1:ws-1"
          visible
          wallet={{
            ...editableCreditWallet,
            description: 'Updated from server',
          }}
          showAmounts
          onSave={jest.fn()}
          onClose={onClose}
        />
      </ThemeProvider>
    );

    // Touched name stays, untouched description hydrates
    expect(screen.getByTestId('wallet-form-name').props.value).toBe(
      'Edited Card'
    );
    expect(screen.getByTestId('wallet-form-description').props.value).toBe(
      'Updated from server'
    );

    // Android hardware back opens discard confirmation instead of closing immediately
    expect(backCallback).not.toBeNull();
    backCallback();
    expect(
      await screen.findByTestId('wallet-form-discard-dialog')
    ).toBeOnTheScreen();
    expect(onClose).not.toHaveBeenCalled();

    addSpy.mockRestore();
  });

  test('shows only generic title on no-permission and supports loading, error with retry, and offline states', async () => {
    const onRetry = jest.fn();

    const { rerender } = await render(
      <ThemeProvider reducedMotion>
        <WalletFormSheet
          scopeKey="acc-1:ws-1"
          visible
          wallet={editableCreditWallet}
          canEditWallet={false}
          onSave={jest.fn()}
          onClose={jest.fn()}
        />
      </ThemeProvider>
    );

    expect(screen.getByText('Wallet')).toBeOnTheScreen();
    expect(screen.queryByText('Travel Card')).toBeNull();
    expect(screen.queryByTestId('wallet-form-save')).toBeNull();

    await rerender(
      <ThemeProvider reducedMotion>
        <WalletFormSheet
          scopeKey="acc-1:ws-1"
          visible
          status="error"
          errorDescription="Server unavailable"
          onRetry={onRetry}
          onSave={jest.fn()}
          onClose={jest.fn()}
        />
      </ThemeProvider>
    );
    await fireEvent.press(screen.getByText('Retry'));
    expect(onRetry).toHaveBeenCalledTimes(1);

    await rerender(
      <ThemeProvider reducedMotion>
        <WalletFormSheet
          scopeKey="acc-1:ws-1"
          visible
          status="ready"
          offline
          onSave={jest.fn()}
          onClose={jest.fn()}
        />
      </ThemeProvider>
    );
    expect(screen.getByTestId('screen-offline-banner')).toBeOnTheScreen();
  });
});

describe('WalletDeleteDialog', () => {
  test('names the wallet, explains cascades and lost links, and localizes delete refusals', async () => {
    const onConfirmDelete = jest
      .fn()
      .mockRejectedValueOnce({ code: 'WALLET_HAS_TRANSFERS' })
      .mockRejectedValueOnce({ code: 'WALLET_IN_USE' });

    const { rerender } = await render(
      <ThemeProvider reducedMotion>
        <WalletDeleteDialog
          scopeKey="acc-1:ws-1"
          visible
          walletId="w-1"
          walletName="Household Cash"
          locale="en"
          onConfirmDelete={onConfirmDelete}
          onCancel={jest.fn()}
        />
      </ThemeProvider>
    );

    expect(screen.getByText('Delete Household Cash?')).toBeOnTheScreen();
    expect(
      screen.getByText(
        /Linked debts, loans, and inventory records lose their wallet link/i
      )
    ).toBeOnTheScreen();

    await fireEvent.press(screen.getByText('Delete wallet'));
    expect(
      await screen.findByText(/transfers with another wallet/i)
    ).toBeOnTheScreen();

    await rerender(
      <ThemeProvider reducedMotion>
        <WalletDeleteDialog
          scopeKey="acc-1:ws-1"
          visible
          walletId="w-1"
          walletName="Household Cash"
          locale="vi"
          onConfirmDelete={onConfirmDelete}
          onCancel={jest.fn()}
        />
      </ThemeProvider>
    );

    await fireEvent.press(screen.getByText('Xóa ví'));
    expect(await screen.findByText(/vẫn đang được sử dụng/i)).toBeOnTheScreen();
  });
});
