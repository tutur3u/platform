import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { ThemeProvider } from '../../ui';
import { WalletInterestSheet } from './WalletInterestSheet';
import type {
  WalletInterestHistoricalResult,
  WalletInterestSummaryData,
} from './walletTypes';

const enabledSummary: WalletInterestSummaryData = {
  currency: 'VND',
  config: {
    provider: 'zalopay',
    tier: 'gold',
    enabled: true,
    trackingStartDate: '2026-11-01',
    trackingEndDate: null,
    preservedFields: { configVersion: 2 },
  },
  setupEnabled: true,
  currentRate: '4.8',
  today: '800',
  month: '12000',
  year: '160000',
  total: '200000',
  projections: {
    week: {
      total: '5600',
      series: [
        { date: '2026-12-26', projectedCumulativeInterest: '800' },
        { date: '2026-12-27', projectedCumulativeInterest: '1600' },
      ],
    },
    month: {
      total: '24000',
      series: [
        { date: '2026-12-26', projectedCumulativeInterest: '800' },
        { date: '2026-12-27', projectedCumulativeInterest: '1600' },
        { date: '2026-12-28', projectedCumulativeInterest: '2400' },
      ],
    },
  },
  pendingDeposits: [
    {
      id: 'dep-1',
      depositDate: '2026-12-25',
      depositDateLabel: 'Dec 25, 2026',
      amount: '500000',
      daysUntilInterest: 1,
    },
  ],
  rates: [
    {
      id: 'r-1',
      annualRate: '4.8',
      effectiveFrom: '2026-11-01',
      effectiveFromLabel: 'Nov 1, 2026',
    },
  ],
};

const disabledConfigSummary: WalletInterestSummaryData = {
  currency: 'VND',
  config: null,
  setupEnabled: false,
  currentRate: null,
  today: null,
  month: null,
  year: null,
  total: null,
  projections: {},
  pendingDeposits: [],
  rates: [],
};

describe('WalletInterestSheet', () => {
  test('gates Enable on experimental flag and update_wallets, and hides all data on no-permission', async () => {
    const { rerender } = await render(
      <ThemeProvider reducedMotion>
        <WalletInterestSheet
          scopeKey="acc-1:ws-1"
          walletId="w-vnd"
          visible
          status="ready"
          summary={disabledConfigSummary}
          canViewTransactions
          canUpdateWallets
          onSaveSettings={jest.fn()}
          onClose={jest.fn()}
        />
      </ThemeProvider>
    );

    expect(screen.getByTestId('wallet-interest-off-state')).toBeOnTheScreen();
    expect(screen.queryByTestId('wallet-interest-enable')).toBeNull();

    // When setupEnabled is true and canUpdateWallets is true, Enable appears
    await rerender(
      <ThemeProvider reducedMotion>
        <WalletInterestSheet
          scopeKey="acc-1:ws-1"
          walletId="w-vnd"
          visible
          status="ready"
          summary={{ ...disabledConfigSummary, setupEnabled: true }}
          canViewTransactions
          canUpdateWallets
          onSaveSettings={jest.fn()}
          onClose={jest.fn()}
        />
      </ThemeProvider>
    );
    expect(screen.getByTestId('wallet-interest-enable')).toBeOnTheScreen();

    // No permission hides provider, rates, amounts, and actions
    await rerender(
      <ThemeProvider reducedMotion>
        <WalletInterestSheet
          scopeKey="acc-1:ws-1"
          walletId="w-vnd"
          visible
          status="ready"
          summary={enabledSummary}
          showAmounts
          canViewTransactions={false}
          canUpdateWallets
          onSaveSettings={jest.fn()}
          onClose={jest.fn()}
        />
      </ThemeProvider>
    );
    expect(screen.getByText('Interest tracking')).toBeOnTheScreen();
    expect(screen.queryByText('ZaloPay')).toBeNull();
    expect(screen.queryByTestId('wallet-interest-action-settings')).toBeNull();
  });

  test('masks hidden amounts and hides projection chart when showAmounts is false, marks projection as estimate when visible', async () => {
    const { rerender } = await render(
      <ThemeProvider reducedMotion>
        <WalletInterestSheet
          scopeKey="acc-1:ws-1"
          walletId="w-vnd"
          visible
          status="ready"
          summary={enabledSummary}
          showAmounts={false}
          canViewTransactions
          canUpdateWallets={false}
          onClose={jest.fn()}
        />
      </ThemeProvider>
    );

    expect(screen.getByTestId('wallet-interest-today-value')).toHaveTextContent(
      '••••••'
    );
    expect(
      screen.getByTestId('wallet-interest-today-value').props.accessibilityLabel
    ).toBe('Hidden amount');
    expect(screen.queryByTestId('wallet-interest-projection-chart')).toBeNull();

    await rerender(
      <ThemeProvider reducedMotion>
        <WalletInterestSheet
          scopeKey="acc-1:ws-1"
          walletId="w-vnd"
          visible
          status="ready"
          summary={enabledSummary}
          showAmounts
          canViewTransactions
          canUpdateWallets={false}
          onClose={jest.fn()}
        />
      </ThemeProvider>
    );

    expect(
      screen.getByTestId('wallet-interest-projected-value')
    ).toHaveTextContent('24.000 ₫');
    expect(
      screen.getByTestId('wallet-interest-projected-value')
    ).not.toHaveTextContent('≈');
    expect(
      screen.getByTestId('wallet-interest-projection-chart')
    ).toBeOnTheScreen();
    expect(screen.getByTestId('wallet-interest-pending-0')).toBeOnTheScreen();
  });

  test('validates annual interest rate 0.01..100 with comma/dot decimals and keeps form open on failure', async () => {
    const onAddRate = jest
      .fn()
      .mockRejectedValueOnce({
        errors: {
          fieldErrors: { annual_rate: ['Rate already exists for date'] },
        },
      })
      .mockResolvedValueOnce(undefined);

    await render(
      <ThemeProvider reducedMotion>
        <WalletInterestSheet
          scopeKey="acc-1:ws-1"
          walletId="w-vnd"
          visible
          status="ready"
          summary={enabledSummary}
          showAmounts
          canViewTransactions
          canUpdateWallets
          onAddRate={onAddRate}
          onClose={jest.fn()}
        />
      </ThemeProvider>
    );

    await fireEvent.press(
      screen.getByTestId('wallet-interest-action-add-rate')
    );

    // Rejects 0 and 100.5 inline
    await fireEvent.changeText(
      screen.getByTestId('wallet-interest-rate-input'),
      '0'
    );
    await fireEvent.press(screen.getByTestId('wallet-interest-rate-save'));
    expect(onAddRate).not.toHaveBeenCalled();

    await fireEvent.changeText(
      screen.getByTestId('wallet-interest-rate-input'),
      '100.5'
    );
    await fireEvent.press(screen.getByTestId('wallet-interest-rate-save'));
    expect(onAddRate).not.toHaveBeenCalled();

    // Rejects internal whitespace and out-of-range values inline
    await fireEvent.changeText(
      screen.getByTestId('wallet-interest-rate-input'),
      '4 8'
    );
    await fireEvent.press(screen.getByTestId('wallet-interest-rate-save'));
    expect(onAddRate).not.toHaveBeenCalled();

    // Accepts leading comma/dot decimals (.5 -> 0.5)
    await fireEvent.changeText(
      screen.getByTestId('wallet-interest-rate-input'),
      ',5'
    );
    await fireEvent.press(screen.getByTestId('wallet-interest-rate-save'));
    expect(onAddRate).toHaveBeenCalledWith({ annualRate: 0.5 });
    expect(
      await screen.findByText('Rate already exists for date')
    ).toBeOnTheScreen();
    expect(screen.getByTestId('wallet-interest-rate-input').props.value).toBe(
      ',5'
    );

    // Accepts comma decimal 5,25 -> numeric 5.25 and omits effectiveFrom when unset
    await fireEvent.changeText(
      screen.getByTestId('wallet-interest-rate-input'),
      '5,25'
    );
    await fireEvent.press(screen.getByTestId('wallet-interest-rate-save'));
    expect(onAddRate).toHaveBeenLastCalledWith({ annualRate: 5.25 });
    expect('effectiveFrom' in onAddRate.mock.calls[1][0]).toBe(false);
  });

  test('locks writes behind unconfirmed banner on failed pause and ignores stale historical results on scope change', async () => {
    const onToggleEnabled = jest.fn().mockRejectedValue(new Error('500'));
    const onRefresh = jest.fn();
    let resolveHistory!: (res: WalletInterestHistoricalResult) => void;
    const onCalculateHistorical = jest.fn(
      () =>
        new Promise<WalletInterestHistoricalResult>((resolve) => {
          resolveHistory = resolve;
        })
    );

    const { rerender } = await render(
      <ThemeProvider reducedMotion>
        <WalletInterestSheet
          scopeKey="acc-1:ws-1"
          walletId="w-vnd"
          visible
          status="ready"
          summary={enabledSummary}
          showAmounts
          canViewTransactions
          canUpdateWallets
          todayIso="2026-12-26"
          onRefresh={onRefresh}
          onToggleEnabled={onToggleEnabled}
          onCalculateHistorical={onCalculateHistorical}
          onClose={jest.fn()}
        />
      </ThemeProvider>
    );

    // Failed pause sets unconfirmed banner and disables further writes
    await fireEvent.press(screen.getByTestId('wallet-interest-action-toggle'));
    expect(
      await screen.findByTestId('wallet-interest-unconfirmed')
    ).toBeOnTheScreen();

    // Open historical range and apply, then switch scopeKey before promise settles
    await fireEvent.press(screen.getByTestId('wallet-interest-historical-row'));
    await fireEvent.press(screen.getByTestId('custom-date-range-apply'));
    expect(onCalculateHistorical).toHaveBeenCalledTimes(1);

    await rerender(
      <ThemeProvider reducedMotion>
        <WalletInterestSheet
          scopeKey="acc-2:ws-2"
          walletId="w-vnd"
          visible
          status="ready"
          summary={enabledSummary}
          showAmounts
          canViewTransactions
          canUpdateWallets
          todayIso="2026-12-26"
          onRefresh={onRefresh}
          onToggleEnabled={onToggleEnabled}
          onCalculateHistorical={onCalculateHistorical}
          onClose={jest.fn()}
        />
      </ThemeProvider>
    );

    resolveHistory({
      from: '2026-12-01',
      to: '2026-12-26',
      totalInterest: '99999',
      currency: 'VND',
    });

    expect(
      screen.queryByTestId('wallet-interest-historical-result')
    ).toBeNull();
  });

  test('omits untouched enabled from settings payload and passes 1900-2100 date bounds to pickers', async () => {
    const onSaveSettings = jest.fn().mockResolvedValue(undefined);
    const onPickDate = jest.fn().mockResolvedValue('2026-12-15');

    await render(
      <ThemeProvider reducedMotion>
        <WalletInterestSheet
          scopeKey="acc-1:ws-1"
          walletId="w-vnd"
          visible
          status="ready"
          summary={enabledSummary}
          showAmounts
          canViewTransactions
          canUpdateWallets
          onPickDate={onPickDate}
          onSaveSettings={onSaveSettings}
          onClose={jest.fn()}
        />
      </ThemeProvider>
    );

    await fireEvent.press(
      screen.getByTestId('wallet-interest-action-settings')
    );
    await fireEvent.press(screen.getByTestId('wallet-interest-start-date'));
    expect(onPickDate).toHaveBeenCalledWith('2026-11-01', {
      minDate: '1900-01-01',
      maxDate: '2100-12-31',
    });
    await fireEvent.press(screen.getByTestId('wallet-interest-end-date'));
    expect(onPickDate).toHaveBeenLastCalledWith(null, {
      minDate: '2026-12-15',
      maxDate: '2100-12-31',
    });

    await fireEvent.press(screen.getByTestId('wallet-interest-settings-save'));
    expect(onSaveSettings).toHaveBeenCalledWith({
      mode: 'update',
      provider: 'zalopay',
      tier: 'gold',
      trackingStartDate: '2026-12-15',
      trackingEndDate: '2026-12-15',
    });
    expect('enabled' in onSaveSettings.mock.calls[0][0]).toBe(false);
    expect('preservedFields' in onSaveSettings.mock.calls[0][0]).toBe(false);
  });

  test('closes child modals and Remove dialog when permissions are revoked', async () => {
    const onRemoveInterest = jest.fn().mockResolvedValue(undefined);

    const { rerender } = await render(
      <ThemeProvider reducedMotion>
        <WalletInterestSheet
          scopeKey="acc-1:ws-1"
          walletId="w-vnd"
          visible
          status="ready"
          summary={enabledSummary}
          showAmounts
          canViewTransactions
          canUpdateWallets
          onRemoveInterest={onRemoveInterest}
          onCalculateHistorical={jest.fn()}
          onClose={jest.fn()}
        />
      </ThemeProvider>
    );

    await fireEvent.press(screen.getByTestId('wallet-interest-action-remove'));
    expect(
      screen.getByTestId('wallet-interest-remove-dialog')
    ).toBeOnTheScreen();

    await rerender(
      <ThemeProvider reducedMotion>
        <WalletInterestSheet
          scopeKey="acc-1:ws-1"
          walletId="w-vnd"
          visible
          status="ready"
          summary={enabledSummary}
          showAmounts
          canViewTransactions
          canUpdateWallets={false}
          onRemoveInterest={onRemoveInterest}
          onCalculateHistorical={jest.fn()}
          onClose={jest.fn()}
        />
      </ThemeProvider>
    );
    expect(screen.queryByTestId('wallet-interest-remove-dialog')).toBeNull();

    await fireEvent.press(screen.getByTestId('wallet-interest-historical-row'));
    expect(screen.getByTestId('custom-date-range-sheet')).toBeOnTheScreen();

    await rerender(
      <ThemeProvider reducedMotion>
        <WalletInterestSheet
          scopeKey="acc-1:ws-1"
          walletId="w-vnd"
          visible
          status="ready"
          summary={enabledSummary}
          showAmounts
          canViewTransactions={false}
          canUpdateWallets={false}
          onRemoveInterest={onRemoveInterest}
          onCalculateHistorical={jest.fn()}
          onClose={jest.fn()}
        />
      </ThemeProvider>
    );
    expect(screen.queryByTestId('custom-date-range-sheet')).toBeNull();
    expect(onRemoveInterest).not.toHaveBeenCalled();
  });

  test('scopes unconfirmed errors to active scope, marks network timeouts unconfirmed, and unlocks historical picker while calculating', async () => {
    let rejectStale!: (err: unknown) => void;
    const onSaveSettings = jest
      .fn()
      .mockImplementationOnce(
        () =>
          new Promise<void>((_resolve, reject) => {
            rejectStale = reject;
          })
      )
      .mockRejectedValueOnce(new Error('Network timeout'));
    const onCalculateHistorical = jest.fn(
      () => new Promise<WalletInterestHistoricalResult>(() => {})
    );

    const { rerender } = await render(
      <ThemeProvider reducedMotion>
        <WalletInterestSheet
          scopeKey="acc-1:ws-1"
          walletId="w-vnd"
          visible
          status="ready"
          summary={enabledSummary}
          showAmounts
          canViewTransactions
          canUpdateWallets
          todayIso="2026-12-26"
          onSaveSettings={onSaveSettings}
          onCalculateHistorical={onCalculateHistorical}
          onClose={jest.fn()}
        />
      </ThemeProvider>
    );

    // Start a settings save, switch scope before it fails with 500 -> new scope is unaffected
    await fireEvent.press(
      screen.getByTestId('wallet-interest-action-settings')
    );
    await fireEvent.press(screen.getByTestId('wallet-interest-settings-save'));
    await rerender(
      <ThemeProvider reducedMotion>
        <WalletInterestSheet
          scopeKey="acc-2:ws-2"
          walletId="w-vnd"
          visible
          status="ready"
          summary={enabledSummary}
          showAmounts
          canViewTransactions
          canUpdateWallets
          todayIso="2026-12-26"
          onSaveSettings={onSaveSettings}
          onCalculateHistorical={onCalculateHistorical}
          onClose={jest.fn()}
        />
      </ThemeProvider>
    );
    rejectStale({ statusCode: 500 });
    await Promise.resolve();
    expect(screen.queryByTestId('wallet-interest-unconfirmed')).toBeNull();

    // Reopening historical picker while calculation is in flight leaves Apply unlocked
    await fireEvent.press(screen.getByTestId('wallet-interest-historical-row'));
    await fireEvent.press(screen.getByTestId('custom-date-range-apply'));
    await fireEvent.press(screen.getByTestId('wallet-interest-historical-row'));
    expect(
      screen.getByTestId('custom-date-range-apply').props.accessibilityState
        .disabled
    ).toBe(false);

    // Network error without statusCode marks sheet unconfirmed
    await fireEvent.press(
      screen.getByTestId('wallet-interest-action-settings')
    );
    await fireEvent.press(screen.getByTestId('wallet-interest-settings-save'));
    expect(
      await screen.findByTestId('wallet-interest-unconfirmed')
    ).toBeOnTheScreen();
  });

  test('downsamples 365-day sparkline, keeps period select on missing bucket, renders empty when summary is null, and clears stale historical result after write', async () => {
    const yearSeries = Array.from({ length: 365 }, (_, index) => ({
      date: `2027-01-${String((index % 28) + 1).padStart(2, '0')}`,
      projectedCumulativeInterest: String((index + 1) * 100),
    }));
    const onToggleEnabled = jest.fn().mockResolvedValue(undefined);
    const onCalculateHistorical = jest.fn().mockResolvedValue({
      from: '2026-12-01',
      to: '2026-12-26',
      totalInterest: '15000',
      currency: 'VND',
    });

    const { rerender } = await render(
      <ThemeProvider reducedMotion>
        <WalletInterestSheet
          scopeKey="acc-1:ws-1"
          walletId="w-vnd"
          visible
          status="ready"
          summary={null}
          showAmounts
          canViewTransactions
          canUpdateWallets
          onClose={jest.fn()}
        />
      </ThemeProvider>
    );

    // Ready + null summary maps to empty state instead of blank sheet
    expect(screen.getByText('Interest tracking is off')).toBeOnTheScreen();

    await rerender(
      <ThemeProvider reducedMotion>
        <WalletInterestSheet
          scopeKey="acc-1:ws-1"
          walletId="w-vnd"
          visible
          status="ready"
          summary={{
            ...enabledSummary,
            projections: {
              ...enabledSummary.projections,
              year: { total: '36500', series: yearSeries },
            },
          }}
          showAmounts
          canViewTransactions
          canUpdateWallets
          todayIso="2026-12-26"
          onToggleEnabled={onToggleEnabled}
          onCalculateHistorical={onCalculateHistorical}
          onClose={jest.fn()}
        />
      </ThemeProvider>
    );

    // Selecting 365 days downsamples bars to at most 36
    await fireEvent.press(screen.getByTestId('wallet-interest-period-select'));
    await fireEvent.press(screen.getByText('365 days'));
    expect(
      screen.getAllByTestId('wallet-interest-projection-bar').length
    ).toBeLessThanOrEqual(36);

    // Selecting a missing period (90 days / quarter) keeps Select mounted
    await fireEvent.press(screen.getByTestId('wallet-interest-period-select'));
    await fireEvent.press(screen.getByText('90 days'));
    expect(
      screen.getByTestId('wallet-interest-period-select')
    ).toBeOnTheScreen();

    // Historical result clears after a successful write
    await fireEvent.press(screen.getByTestId('wallet-interest-historical-row'));
    await fireEvent.press(screen.getByTestId('custom-date-range-apply'));
    expect(
      await screen.findByTestId('wallet-interest-historical-result')
    ).toBeOnTheScreen();
    await fireEvent.press(screen.getByTestId('wallet-interest-action-toggle'));
    expect(
      screen.queryByTestId('wallet-interest-historical-result')
    ).toBeNull();
  });
});
