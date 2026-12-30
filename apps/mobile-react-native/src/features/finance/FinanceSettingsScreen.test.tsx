import React from 'react';
import {
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { ThemeProvider } from '../../ui';
import { FinanceSettingsScreen } from './FinanceSettingsScreen';

describe('FinanceSettingsScreen', () => {
  test('defaults to amounts hidden, opens choice sheet, and updates visibility once on double-tap', async () => {
    let resolveSave!: () => void;
    const onChangeShowAmounts = jest.fn(
      () =>
        new Promise<void>((resolve) => {
          resolveSave = resolve;
        })
    );
    const onOpenOfflineData = jest.fn();

    await render(
      <ThemeProvider reducedMotion>
        <FinanceSettingsScreen
          scopeKey="acc-1:ws-1"
          status="ready"
          onChangeShowAmounts={onChangeShowAmounts}
          onOpenOfflineData={onOpenOfflineData}
        />
      </ThemeProvider>
    );

    expect(screen.getByText('Finance settings')).toBeOnTheScreen();
    expect(screen.getByText('Amounts hidden')).toBeOnTheScreen();

    await fireEvent.press(screen.getByTestId('finance-settings-amounts-row'));
    expect(
      screen.getByTestId('finance-settings-amounts-sheet')
    ).toBeOnTheScreen();

    // Double-tap submits only once.
    await fireEvent.press(screen.getByTestId('finance-settings-option-show'));
    await fireEvent.press(screen.getByTestId('finance-settings-option-show'));
    expect(onChangeShowAmounts).toHaveBeenCalledTimes(1);
    expect(onChangeShowAmounts).toHaveBeenCalledWith(true);

    resolveSave();
    await waitFor(() => {
      expect(screen.queryByTestId('finance-settings-amounts-sheet')).toBeNull();
    });

    await fireEvent.press(screen.getByTestId('finance-settings-offline-row'));
    expect(onOpenOfflineData).toHaveBeenCalledTimes(1);
  });

  test('keeps choice sheet open and shows inline error when saving fails', async () => {
    const onChangeShowAmounts = jest
      .fn()
      .mockRejectedValue(new Error('storage full'));

    await render(
      <ThemeProvider reducedMotion>
        <FinanceSettingsScreen
          scopeKey="acc-1:ws-1"
          status="ready"
          showAmounts={false}
          onChangeShowAmounts={onChangeShowAmounts}
        />
      </ThemeProvider>
    );

    await fireEvent.press(screen.getByTestId('finance-settings-amounts-row'));
    await fireEvent.press(screen.getByTestId('finance-settings-option-show'));

    await waitFor(() => {
      expect(
        screen.getByTestId('finance-settings-save-error')
      ).toBeOnTheScreen();
    });
    expect(
      screen.getByTestId('finance-settings-amounts-sheet')
    ).toBeOnTheScreen();
    // Checkmark stays on the actual saved setting (hidden), not the failed option.
    expect(
      screen.getByTestId('finance-settings-option-hide').props
        .accessibilityState.selected
    ).toBe(true);
    expect(
      screen.getByTestId('finance-settings-option-show').props
        .accessibilityState.selected
    ).toBe(false);
  });

  test('covers loading, empty, error with retry, offline banner, and no-permission states', async () => {
    const onRetry = jest.fn();
    const { rerender } = await render(
      <ThemeProvider reducedMotion>
        <FinanceSettingsScreen
          scopeKey="acc-1:ws-1"
          status="loading"
          onRetry={onRetry}
        />
      </ThemeProvider>
    );
    expect(screen.getByLabelText('Loading')).toBeOnTheScreen();

    await rerender(
      <ThemeProvider reducedMotion>
        <FinanceSettingsScreen
          scopeKey="acc-1:ws-1"
          status="empty"
          onRetry={onRetry}
        />
      </ThemeProvider>
    );
    expect(screen.getByText('No finance settings available')).toBeOnTheScreen();

    await rerender(
      <ThemeProvider reducedMotion>
        <FinanceSettingsScreen
          scopeKey="acc-1:ws-1"
          status="error"
          onRetry={onRetry}
        />
      </ThemeProvider>
    );
    await fireEvent.press(screen.getByText('Retry'));
    expect(onRetry).toHaveBeenCalledTimes(1);

    await rerender(
      <ThemeProvider reducedMotion>
        <FinanceSettingsScreen
          scopeKey="acc-1:ws-1"
          status="ready"
          offline
          onChangeShowAmounts={jest.fn()}
        />
      </ThemeProvider>
    );
    expect(screen.getByTestId('screen-offline-banner')).toBeOnTheScreen();
    expect(
      screen.getByTestId('finance-settings-amounts-row')
    ).toBeOnTheScreen();

    await rerender(
      <ThemeProvider reducedMotion>
        <FinanceSettingsScreen
          scopeKey="acc-1:ws-1"
          status="no-permission"
          onChangeShowAmounts={jest.fn()}
          onOpenOfflineData={jest.fn()}
        />
      </ThemeProvider>
    );
    expect(screen.getByText('Finance settings')).toBeOnTheScreen();
    expect(screen.getByText('Finance access required')).toBeOnTheScreen();
    expect(screen.queryByTestId('finance-settings-amounts-row')).toBeNull();
    expect(screen.queryByTestId('finance-settings-offline-row')).toBeNull();
  });

  test('closes open sheet and clears errors when scopeKey changes', async () => {
    const onChangeShowAmounts = jest.fn().mockRejectedValue(new Error('fail'));

    const { rerender } = await render(
      <ThemeProvider reducedMotion>
        <FinanceSettingsScreen
          scopeKey="acc-1:ws-1"
          status="ready"
          onChangeShowAmounts={onChangeShowAmounts}
        />
      </ThemeProvider>
    );

    await fireEvent.press(screen.getByTestId('finance-settings-amounts-row'));
    await fireEvent.press(screen.getByTestId('finance-settings-option-show'));
    await waitFor(() => {
      expect(
        screen.getByTestId('finance-settings-save-error')
      ).toBeOnTheScreen();
    });

    await rerender(
      <ThemeProvider reducedMotion>
        <FinanceSettingsScreen
          scopeKey="acc-2:ws-2"
          status="ready"
          onChangeShowAmounts={onChangeShowAmounts}
        />
      </ThemeProvider>
    );

    expect(screen.queryByTestId('finance-settings-amounts-sheet')).toBeNull();
    expect(screen.queryByTestId('finance-settings-save-error')).toBeNull();
  });
});
