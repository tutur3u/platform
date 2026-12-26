import React from 'react';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { ThemeProvider } from '../../ui';
import type {
  FinanceCheckpoint,
  FinanceCheckpointWallet,
} from './checkpointTypes';
import { WalletReconciliationPanel } from './WalletReconciliationPanel';

const WALLET_KWD: FinanceCheckpointWallet = {
  id: 'w-kwd',
  name: 'Kuwait Account',
  currency: 'KWD',
  balance: '1.250',
};

const CHECKPOINT_KWD: FinanceCheckpoint = {
  id: 'cp-kwd-1',
  walletId: 'w-kwd',
  actualBalance: '1.250',
  ledgerBalance: '1.250',
  currentLedgerBalance: '1.250',
  originalVariance: '0',
  currentVariance: '0',
  currency: 'KWD',
  checkedAt: '2026-12-25T14:30:00.000Z',
  checkedAtLabel: 'Dec 25, 2026, 2:30 PM',
  createdAt: '2026-12-25T14:30:00.000Z',
  updatedAt: '2026-12-25T14:35:00.000Z',
  note: 'Initial count',
};

const WALLET_USD: FinanceCheckpointWallet = {
  id: 'w-usd',
  name: 'Everyday',
  currency: 'USD',
  balance: '125.00',
};

const CHECKPOINT_USD: FinanceCheckpoint = {
  id: 'cp-usd-1',
  walletId: 'w-usd',
  actualBalance: '100.00',
  ledgerBalance: '125.00',
  currentLedgerBalance: '125.00',
  originalVariance: '-25.00',
  currentVariance: '-25.00',
  currency: 'USD',
  checkedAt: '2026-12-25T14:30:00.000Z',
  checkedAtLabel: 'Dec 25, 2026, 2:30 PM',
  createdAt: '2026-12-25T14:30:00.000Z',
  updatedAt: '2026-12-25T14:35:00.000Z',
  note: 'Counted wallet cash',
};

describe('WalletBalanceReviewSheet & WalletReconciliationPanel regressions', () => {
  test('shows unambiguous KWD in vi and preserves the original three decimals when saving', async () => {
    const onSaveCheckpoint = jest.fn().mockResolvedValue(undefined);

    await render(
      <ThemeProvider reducedMotion>
        <WalletReconciliationPanel
          scopeKey="acc-1:ws-vi"
          status="ready"
          locale="vi"
          wallet={WALLET_KWD}
          currency="KWD"
          checkpoints={[CHECKPOINT_KWD]}
          showAmounts
          canUpdateWallets
          onSaveCheckpoint={onSaveCheckpoint}
        />
      </ThemeProvider>
    );

    await fireEvent.press(screen.getByTestId('checkpoint-timeline-toggle'));
    await fireEvent.press(screen.getByTestId('checkpoint-row-cp-kwd-1'));
    await fireEvent.press(screen.getByTestId('checkpoint-detail-edit'));

    expect(screen.getByTestId('checkpoint-balance-input').props.value).toBe(
      '1,25'
    );
    await fireEvent.changeText(
      screen.getByTestId('checkpoint-balance-note'),
      'Verified'
    );
    await fireEvent.press(screen.getByTestId('checkpoint-balance-save'));

    expect(onSaveCheckpoint).toHaveBeenCalledWith(
      expect.objectContaining({
        id: 'cp-kwd-1',
        actualBalance: '1.250',
        note: 'Verified',
      })
    );
  });

  test('closes review sheet after save even if a background refresh updates an untouched field mid-save', async () => {
    let resolveSave!: () => void;
    const onSaveCheckpoint = jest.fn(
      () =>
        new Promise<void>((resolve) => {
          resolveSave = resolve;
        })
    );

    const { rerender } = await render(
      <ThemeProvider reducedMotion>
        <WalletReconciliationPanel
          scopeKey="acc-1:ws-1"
          status="ready"
          wallet={WALLET_USD}
          currency="USD"
          checkpoints={[CHECKPOINT_USD]}
          defaultCheckedAtIso="2026-12-25T14:30:00.000Z"
          showAmounts
          canUpdateWallets
          onSaveCheckpoint={onSaveCheckpoint}
        />
      </ThemeProvider>
    );

    await fireEvent.press(screen.getByTestId('checkpoint-timeline-toggle'));
    await fireEvent.press(screen.getByTestId('checkpoint-row-cp-usd-1'));
    await fireEvent.press(screen.getByTestId('checkpoint-detail-edit'));
    await fireEvent.changeText(
      screen.getByTestId('checkpoint-balance-note'),
      'Edited note'
    );
    await fireEvent.press(screen.getByTestId('checkpoint-balance-save'));

    // Background refresh updates untouched actualBalance while save is in flight
    await rerender(
      <ThemeProvider reducedMotion>
        <WalletReconciliationPanel
          scopeKey="acc-1:ws-1"
          status="ready"
          wallet={WALLET_USD}
          currency="USD"
          checkpoints={[{ ...CHECKPOINT_USD, actualBalance: '102.00' }]}
          defaultCheckedAtIso="2026-12-25T14:30:00.000Z"
          showAmounts
          canUpdateWallets
          onSaveCheckpoint={onSaveCheckpoint}
        />
      </ThemeProvider>
    );

    await act(async () => {
      resolveSave();
    });
    expect(screen.queryByTestId('checkpoint-balance-sheet')).toBeNull();
  });

  test('maps Zod issues inline, captures fresh timestamps on repeated opens, and shows error banner with Retry when cached checkpoints exist', async () => {
    const isoSpy = jest
      .spyOn(Date.prototype, 'toISOString')
      .mockReturnValue('2026-12-26T08:00:00.000Z');

    const onRetry = jest.fn();
    const onSaveCheckpoint = jest
      .fn()
      .mockRejectedValueOnce({
        message: 'Invalid checkpoint payload',
        issues: [
          { path: ['checked_at'], message: 'checked_at must be a valid date' },
        ],
      })
      .mockResolvedValueOnce(undefined)
      .mockResolvedValueOnce(undefined);

    await render(
      <ThemeProvider reducedMotion>
        <WalletReconciliationPanel
          scopeKey="acc-1:ws-1"
          status="error"
          errorDescription="Reload failed"
          wallet={WALLET_USD}
          currency="USD"
          checkpoints={[CHECKPOINT_USD]}
          showAmounts
          canUpdateWallets
          onSaveCheckpoint={onSaveCheckpoint}
          onRetry={onRetry}
        />
      </ThemeProvider>
    );

    // Status error with cached checkpoints renders error banner + Retry
    expect(screen.getByTestId('reconciliation-error-banner')).toBeOnTheScreen();
    expect(screen.getByText('Reload failed')).toBeOnTheScreen();
    await fireEvent.press(screen.getByText('Retry'));
    expect(onRetry).toHaveBeenCalledTimes(1);

    // First create hits Zod issues error on checked_at, then succeeds
    await fireEvent.press(screen.getByTestId('checkpoint-reconcile-button'));
    await fireEvent.changeText(
      screen.getByTestId('checkpoint-balance-input'),
      '120.00'
    );
    await fireEvent.press(screen.getByTestId('checkpoint-balance-save'));
    expect(
      screen.getByText('checked_at must be a valid date')
    ).toBeOnTheScreen();
    await fireEvent.press(screen.getByTestId('checkpoint-balance-save'));

    isoSpy.mockReturnValue('2026-12-26T09:30:00.000Z');
    await fireEvent.press(screen.getByTestId('checkpoint-reconcile-button'));
    await fireEvent.changeText(
      screen.getByTestId('checkpoint-balance-input'),
      '130.00'
    );
    await fireEvent.press(screen.getByTestId('checkpoint-balance-save'));

    expect(onSaveCheckpoint.mock.calls[1][0].checkedAt).not.toBe(
      onSaveCheckpoint.mock.calls[2][0].checkedAt
    );
    isoSpy.mockRestore();
  });

  test('resets submit lock across scope switches and ignores late timestamp picker answers after scope change', async () => {
    let resolveDatePick!: (picked: string) => void;
    const onPickCheckedDate = jest.fn(
      () =>
        new Promise<string>((resolve) => {
          resolveDatePick = resolve;
        })
    );
    const hangingSave = jest.fn(() => new Promise<void>(() => {}));
    const nextSave = jest.fn().mockResolvedValue(undefined);

    const { rerender } = await render(
      <ThemeProvider reducedMotion>
        <WalletReconciliationPanel
          scopeKey="acc-1:ws-1"
          status="ready"
          wallet={WALLET_USD}
          currency="USD"
          checkpoints={[CHECKPOINT_USD]}
          defaultCheckedAtIso="2026-12-25T14:30:00.000Z"
          showAmounts
          canUpdateWallets
          onPickCheckedDate={onPickCheckedDate}
          onSaveCheckpoint={hangingSave}
        />
      </ThemeProvider>
    );

    // Start async date picker and hanging save in workspace 1
    await fireEvent.press(screen.getByTestId('checkpoint-reconcile-button'));
    const picker = fireEvent.press(
      screen.getByTestId('checkpoint-balance-time-date')
    );
    await waitFor(() => expect(onPickCheckedDate).toHaveBeenCalledTimes(1));
    await fireEvent.changeText(
      screen.getByTestId('checkpoint-balance-input'),
      '125.00'
    );
    await fireEvent.press(screen.getByTestId('checkpoint-balance-save'));
    expect(hangingSave).toHaveBeenCalledTimes(1);

    // Switch scopeKey before picker or save settles
    await rerender(
      <ThemeProvider reducedMotion>
        <WalletReconciliationPanel
          scopeKey="acc-2:ws-2"
          status="ready"
          wallet={WALLET_USD}
          currency="USD"
          checkpoints={[]}
          defaultCheckedAtIso="2026-12-26T10:00:00.000Z"
          showAmounts
          canUpdateWallets
          onPickCheckedDate={onPickCheckedDate}
          onSaveCheckpoint={nextSave}
        />
      </ThemeProvider>
    );

    // Resolve stale picker from scope 1
    resolveDatePick('2025-01-01');
    await picker;

    // Open in workspace 2: submit lock is unlocked and timestamp is NOT overwritten by stale picker
    await fireEvent.press(screen.getByTestId('checkpoint-reconcile-button'));
    await fireEvent.changeText(
      screen.getByTestId('checkpoint-balance-input'),
      '125.00'
    );
    await fireEvent.press(screen.getByTestId('checkpoint-balance-save'));
    expect(nextSave).toHaveBeenCalledWith(
      expect.objectContaining({
        checkedAt: '2026-12-26T10:00:00.000Z',
      })
    );
  });
});
