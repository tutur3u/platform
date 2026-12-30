import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { ThemeProvider } from '../../ui';
import type {
  FinanceCheckpoint,
  FinanceCheckpointCategoryOption,
  FinanceCheckpointInterval,
  FinanceCheckpointWallet,
} from './checkpointTypes';
import { WalletReconciliationPanel } from './WalletReconciliationPanel';

const WALLET_USD: FinanceCheckpointWallet = {
  id: 'w-everyday',
  name: 'Everyday',
  currency: 'USD',
  balance: '125.00',
};

const WALLET_EUR: FinanceCheckpointWallet = {
  id: 'w-travel',
  name: 'Travel',
  currency: 'EUR',
  balance: '80.00',
};

const CHECKPOINT_1: FinanceCheckpoint = {
  id: 'cp-1',
  walletId: 'w-everyday',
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
  createdBy: 'user-owner',
  note: 'Counted wallet cash',
  reviewAvailable: true,
  reviewedAt: null,
};

const INTERVAL_1: FinanceCheckpointInterval = {
  startCheckpointId: 'cp-0',
  endCheckpointId: 'cp-1',
  startCheckedAt: '2026-12-10T09:00:00.000Z',
  endCheckedAt: '2026-12-25T14:30:00.000Z',
  startCheckedAtLabel: 'Dec 10, 2026, 9:00 AM',
  endCheckedAtLabel: 'Dec 25, 2026, 2:30 PM',
  startActualBalance: '150.00',
  endActualBalance: '100.00',
  actualDelta: '-50.00',
  ledgerDelta: '-35.00',
  intervalVariance: '-15.00',
  currency: 'USD',
  transactionCount: 4,
  isClean: false,
};

const CATEGORIES: readonly FinanceCheckpointCategoryOption[] = [
  { id: 'cat-food', name: 'Food', isExpense: true },
  { id: 'cat-salary', name: 'Salary', isExpense: false },
  { id: 'cat-misc', name: 'General', isExpense: null },
];

describe('WalletReconciliationPanel', () => {
  test('renders loading, empty, error with retry, offline banner, and strict no-permission', async () => {
    const onRetry = jest.fn();
    const { rerender } = await render(
      <ThemeProvider reducedMotion>
        <WalletReconciliationPanel
          scopeKey="acc-1:ws-1"
          status="loading"
          wallet={WALLET_USD}
          currency="USD"
          checkpoints={[]}
        />
      </ThemeProvider>
    );
    expect(screen.getByTestId('reconciliation-loading')).toBeOnTheScreen();

    await rerender(
      <ThemeProvider reducedMotion>
        <WalletReconciliationPanel
          scopeKey="acc-1:ws-1"
          status="empty"
          wallet={WALLET_USD}
          currency="USD"
          checkpoints={[]}
        />
      </ThemeProvider>
    );
    expect(screen.getByTestId('reconciliation-empty')).toBeOnTheScreen();

    await rerender(
      <ThemeProvider reducedMotion>
        <WalletReconciliationPanel
          scopeKey="acc-1:ws-1"
          status="error"
          wallet={WALLET_USD}
          currency="USD"
          checkpoints={[]}
          onRetry={onRetry}
        />
      </ThemeProvider>
    );
    await fireEvent.press(screen.getByText('Retry'));
    expect(onRetry).toHaveBeenCalledTimes(1);

    await rerender(
      <ThemeProvider reducedMotion>
        <WalletReconciliationPanel
          scopeKey="acc-1:ws-1"
          status="ready"
          offline
          wallet={WALLET_USD}
          currency="USD"
          checkpoints={[CHECKPOINT_1]}
        />
      </ThemeProvider>
    );
    expect(
      screen.getByTestId('reconciliation-offline-banner')
    ).toBeOnTheScreen();

    await rerender(
      <ThemeProvider reducedMotion>
        <WalletReconciliationPanel
          scopeKey="acc-1:ws-1"
          status="no-permission"
          wallet={WALLET_USD}
          currency="USD"
          checkpoints={[CHECKPOINT_1]}
          canUpdateWallets
          canCreateTransactions
          onSaveCheckpoint={jest.fn()}
        />
      </ThemeProvider>
    );
    expect(
      screen.getByTestId('reconciliation-no-permission')
    ).toBeOnTheScreen();
    expect(screen.queryByTestId('checkpoint-reconcile-button')).toBeNull();
    expect(screen.queryByTestId('reconciliation-timeline-card')).toBeNull();
    expect(screen.queryByText('Everyday')).toBeNull();
  });

  test('previews signed variance with covered time, obscures hidden amounts and a11y, and preserves hidden fields on edit', async () => {
    const onSaveCheckpoint = jest.fn().mockResolvedValue(undefined);

    const { rerender } = await render(
      <ThemeProvider reducedMotion>
        <WalletReconciliationPanel
          scopeKey="acc-1:ws-1"
          status="ready"
          wallet={WALLET_USD}
          currency="USD"
          checkpoints={[CHECKPOINT_1]}
          defaultCheckedAtIso="2026-12-25T14:30:00.000Z"
          showAmounts
          canUpdateWallets
          onSaveCheckpoint={onSaveCheckpoint}
        />
      </ThemeProvider>
    );

    await fireEvent.press(screen.getByTestId('checkpoint-reconcile-button'));
    await fireEvent.changeText(
      screen.getByTestId('checkpoint-balance-input'),
      '150,00'
    );
    expect(
      screen.getByTestId('checkpoint-balance-preview-variance-value')
    ).toHaveTextContent('+$25.00');
    expect(
      screen.getByTestId('checkpoint-balance-preview-period')
    ).toBeOnTheScreen();

    await fireEvent.changeText(
      screen.getByTestId('checkpoint-balance-input'),
      '100.00'
    );
    expect(
      screen.getByTestId('checkpoint-balance-preview-variance-value')
    ).toHaveTextContent('\u2212$25.00');

    // Close clean or discard then verify hidden mode masks form, preview & accessibility labels
    await rerender(
      <ThemeProvider reducedMotion>
        <WalletReconciliationPanel
          scopeKey="acc-1:ws-1"
          status="ready"
          wallet={WALLET_USD}
          currency="USD"
          checkpoints={[CHECKPOINT_1]}
          defaultCheckedAtIso="2026-12-25T14:30:00.000Z"
          showAmounts={false}
          canUpdateWallets
          onSaveCheckpoint={onSaveCheckpoint}
        />
      </ThemeProvider>
    );

    const hiddenInput = screen.getByTestId('checkpoint-balance-input');
    expect(hiddenInput.props.secureTextEntry).toBe(true);
    const hiddenVariance = screen.getByTestId(
      'checkpoint-balance-preview-variance-value'
    );
    expect(hiddenVariance.props.accessibilityLabel).toBe('Hidden amount');
    expect(hiddenVariance).toHaveTextContent('••••••');

    // Edit existing checkpoint and confirm hidden server fields are preserved
    await rerender(
      <ThemeProvider reducedMotion>
        <WalletReconciliationPanel
          scopeKey="acc-1:ws-2"
          status="ready"
          wallet={WALLET_USD}
          currency="USD"
          checkpoints={[CHECKPOINT_1]}
          defaultCheckedAtIso="2026-12-25T14:30:00.000Z"
          showAmounts
          canUpdateWallets
          onSaveCheckpoint={onSaveCheckpoint}
        />
      </ThemeProvider>
    );

    await fireEvent.press(screen.getByTestId('checkpoint-timeline-toggle'));
    await fireEvent.press(screen.getByTestId('checkpoint-row-cp-1'));
    await fireEvent.press(screen.getByTestId('checkpoint-detail-edit'));
    await fireEvent.changeText(
      screen.getByTestId('checkpoint-balance-note'),
      'Updated note'
    );
    await fireEvent.press(screen.getByTestId('checkpoint-balance-save'));

    expect(onSaveCheckpoint).toHaveBeenCalledWith(
      expect.objectContaining({
        id: 'cp-1',
        walletId: 'w-everyday',
        currency: 'USD',
        actualBalance: '100.00',
        note: 'Updated note',
        expectedUpdatedAt: '2026-12-25T14:35:00.000Z',
        createdAt: '2026-12-25T14:30:00.000Z',
        createdBy: 'user-owner',
        ledgerBalance: '125.00',
        currentLedgerBalance: '125.00',
        originalVariance: '-25.00',
        currentVariance: '-25.00',
        reviewAvailable: true,
        reviewedAt: null,
      })
    );
  });

  test('creating a correcting entry filters categories by sign, shows amount + wallet + times, and asks before saving', async () => {
    const onReconcileCheckpoint = jest.fn().mockResolvedValue('created');

    await render(
      <ThemeProvider reducedMotion>
        <WalletReconciliationPanel
          scopeKey="acc-1:ws-1"
          status="ready"
          wallet={WALLET_USD}
          currency="USD"
          checkpoints={[CHECKPOINT_1]}
          intervals={[INTERVAL_1]}
          categories={CATEGORIES}
          showAmounts
          canUpdateWallets
          canCreateTransactions
          onReconcileCheckpoint={onReconcileCheckpoint}
        />
      </ThemeProvider>
    );

    await fireEvent.press(screen.getByTestId('checkpoint-timeline-toggle'));
    await fireEvent.press(screen.getByTestId('checkpoint-row-cp-1'));
    // Interval adjustment shows the window start–end times
    await fireEvent.press(
      screen.getByTestId('checkpoint-detail-interval-adjust')
    );

    expect(
      screen.getByTestId('checkpoint-adjustment-wallet')
    ).toBeOnTheScreen();
    expect(
      screen.getByText('Dec 10, 2026, 9:00 AM – Dec 25, 2026, 2:30 PM')
    ).toBeOnTheScreen();

    // Open category select: shortfall (-$15.00) includes Expense (Food) & neutral (General), excludes Income (Salary)
    await fireEvent.press(screen.getByTestId('checkpoint-adjustment-category'));
    expect(screen.getByText('Food')).toBeOnTheScreen();
    expect(screen.getByText('General')).toBeOnTheScreen();
    expect(screen.queryByText('Salary')).toBeNull();
    await fireEvent.press(screen.getByText('Food'));

    // Pressing Create adjustment asks first with signed amount and wallet name
    await fireEvent.press(screen.getByTestId('checkpoint-adjustment-submit'));
    expect(onReconcileCheckpoint).not.toHaveBeenCalled();
    const confirmDialog = screen.getByTestId(
      'checkpoint-adjustment-confirm-dialog'
    );
    expect(confirmDialog).toBeOnTheScreen();
    expect(confirmDialog).toHaveTextContent('\u2212$15.00', { exact: false });
    expect(confirmDialog).toHaveTextContent('Everyday', { exact: false });

    await fireEvent.press(screen.getByText('Create reconciliation'));
    expect(onReconcileCheckpoint).toHaveBeenCalledWith(
      expect.objectContaining({
        walletId: 'w-everyday',
        checkpointId: 'cp-1',
        basis: 'interval',
        currency: 'USD',
        offsetAmount: '-15.00',
        categoryId: 'cat-food',
        intervalStartCheckpointId: 'cp-0',
        intervalEndCheckpointId: 'cp-1',
      })
    );
  });

  test('deleting asks with checkpoint date and wallet name', async () => {
    const onDeleteCheckpoint = jest.fn().mockResolvedValue(undefined);

    await render(
      <ThemeProvider reducedMotion>
        <WalletReconciliationPanel
          scopeKey="acc-1:ws-1"
          status="ready"
          wallet={WALLET_USD}
          currency="USD"
          checkpoints={[CHECKPOINT_1]}
          showAmounts
          canUpdateWallets
          onDeleteCheckpoint={onDeleteCheckpoint}
        />
      </ThemeProvider>
    );

    await fireEvent.press(screen.getByTestId('checkpoint-timeline-toggle'));
    await fireEvent.press(screen.getByTestId('checkpoint-row-cp-1'));
    await fireEvent.press(screen.getByTestId('checkpoint-detail-delete'));

    const deleteDialog = screen.getByTestId('checkpoint-delete-dialog');
    expect(deleteDialog).toHaveTextContent('Dec 25, 2026, 2:30 PM', {
      exact: false,
    });
    expect(deleteDialog).toHaveTextContent('Everyday', { exact: false });
    expect(onDeleteCheckpoint).not.toHaveBeenCalled();

    await fireEvent.press(screen.getByText('Delete'));
    expect(onDeleteCheckpoint).toHaveBeenCalledWith(CHECKPOINT_1);
  });

  test('keeps form open with typed text and explains server-refused fields, guards double-press, and handles 409 review conflict', async () => {
    let resolvePending!: () => void;
    const onSaveCheckpoint = jest
      .fn()
      .mockRejectedValueOnce({
        fieldErrors: {
          checked_at: 'Timestamp cannot be in the future',
          note: 'Note rejected by server',
        },
      })
      .mockImplementationOnce(
        () =>
          new Promise<void>((resolve) => {
            resolvePending = resolve;
          })
      );
    const onToggleReview = jest.fn().mockRejectedValueOnce({ statusCode: 409 });

    await render(
      <ThemeProvider reducedMotion>
        <WalletReconciliationPanel
          scopeKey="acc-1:ws-1"
          status="ready"
          wallet={WALLET_USD}
          currency="USD"
          checkpoints={[CHECKPOINT_1]}
          defaultCheckedAtIso="2026-12-25T14:30:00.000Z"
          showAmounts
          canUpdateWallets
          canViewTransactions
          onSaveCheckpoint={onSaveCheckpoint}
          onToggleReview={onToggleReview}
        />
      </ThemeProvider>
    );

    await fireEvent.press(screen.getByTestId('checkpoint-reconcile-button'));
    await fireEvent.changeText(
      screen.getByTestId('checkpoint-balance-input'),
      '140.00'
    );
    await fireEvent.changeText(
      screen.getByTestId('checkpoint-balance-note'),
      'Keep my note'
    );
    await fireEvent.press(screen.getByTestId('checkpoint-balance-save'));

    expect(screen.getByTestId('checkpoint-balance-sheet')).toBeOnTheScreen();
    expect(
      screen.getByText('Timestamp cannot be in the future')
    ).toBeOnTheScreen();
    expect(screen.getByText('Note rejected by server')).toBeOnTheScreen();
    expect(screen.getByTestId('checkpoint-balance-input').props.value).toBe(
      '140.00'
    );
    expect(screen.getByTestId('checkpoint-balance-note').props.value).toBe(
      'Keep my note'
    );

    // Double-press sends once via useSubmitLock
    await fireEvent.press(screen.getByTestId('checkpoint-balance-save'));
    await fireEvent.press(screen.getByTestId('checkpoint-balance-save'));
    expect(onSaveCheckpoint).toHaveBeenCalledTimes(2);
    await act(async () => resolvePending());

    // Review toggle HTTP 409 shows conflict message
    await fireEvent.press(screen.getByTestId('checkpoint-timeline-toggle'));
    await fireEvent.press(screen.getByTestId('checkpoint-row-cp-1'));
    await fireEvent.press(
      screen.getByTestId('checkpoint-detail-review-toggle')
    );
    expect(onToggleReview).toHaveBeenCalledWith({
      walletId: 'w-everyday',
      checkpointId: 'cp-1',
      reviewed: true,
      expectedUpdatedAt: '2026-12-25T14:35:00.000Z',
    });
    expect(
      screen.getByTestId('reconciliation-feedback-banner')
    ).toHaveTextContent('Checkpoint changed. Review the latest balance.', {
      exact: false,
    });
  });

  test('preserves touched fields while updating untouched fields on fresh data, prompts discard on Android back, and resets on wallet or permission change', async () => {
    const { rerender, container } = await render(
      <ThemeProvider reducedMotion>
        <WalletReconciliationPanel
          scopeKey="acc-1:ws-1"
          status="ready"
          wallet={WALLET_USD}
          currency="USD"
          checkpoints={[CHECKPOINT_1]}
          defaultCheckedAtIso="2026-12-25T14:30:00.000Z"
          showAmounts
          canUpdateWallets
          onSaveCheckpoint={jest.fn()}
        />
      </ThemeProvider>
    );

    await fireEvent.press(screen.getByTestId('checkpoint-timeline-toggle'));
    await fireEvent.press(screen.getByTestId('checkpoint-row-cp-1'));
    await fireEvent.press(screen.getByTestId('checkpoint-detail-edit'));
    await fireEvent.changeText(
      screen.getByTestId('checkpoint-balance-note'),
      'My typed note'
    );

    // Fresh checkpoint arrives while typing: untouched balance updates, touched note stays
    const refreshedCheckpoint: FinanceCheckpoint = {
      ...CHECKPOINT_1,
      actualBalance: '105.00',
    };
    await rerender(
      <ThemeProvider reducedMotion>
        <WalletReconciliationPanel
          scopeKey="acc-1:ws-1"
          status="ready"
          wallet={WALLET_USD}
          currency="USD"
          checkpoints={[refreshedCheckpoint]}
          defaultCheckedAtIso="2026-12-25T14:30:00.000Z"
          showAmounts
          canUpdateWallets
          onSaveCheckpoint={jest.fn()}
        />
      </ThemeProvider>
    );
    expect(screen.getByTestId('checkpoint-balance-input').props.value).toBe(
      '105.00'
    );
    expect(screen.getByTestId('checkpoint-balance-note').props.value).toBe(
      'My typed note'
    );

    // Android back asks before discarding unsaved edits
    const openModal = container
      .queryAll((node) => typeof node.props.onRequestClose === 'function')
      .find((node) => node.props.visible === true);
    expect(openModal).toBeDefined();
    await fireEvent(openModal!, 'requestClose');
    expect(
      screen.getByTestId('checkpoint-balance-discard-dialog')
    ).toBeOnTheScreen();

    // Switching wallet drops open sheet and dialogs immediately
    await rerender(
      <ThemeProvider reducedMotion>
        <WalletReconciliationPanel
          scopeKey="acc-1:ws-1"
          status="ready"
          wallet={WALLET_EUR}
          currency="EUR"
          checkpoints={[]}
          defaultCheckedAtIso="2026-12-25T14:30:00.000Z"
          showAmounts
          canUpdateWallets
          onSaveCheckpoint={jest.fn()}
        />
      </ThemeProvider>
    );
    expect(screen.queryByTestId('checkpoint-balance-sheet')).toBeNull();
    expect(
      screen.queryByTestId('checkpoint-balance-discard-dialog')
    ).toBeNull();
  });

  test('hides variance and review/adjust actions for pending checkpoints, refuses mismatched interval currency, and keeps adjustment form open on server refusal', async () => {
    const pendingCheckpoint: FinanceCheckpoint = {
      ...CHECKPOINT_1,
      id: 'cp-pending',
      syncStatus: 'queued',
    };
    const mismatchedInterval: FinanceCheckpointInterval = {
      ...INTERVAL_1,
      currency: 'EUR',
    };
    const onReconcileCheckpoint = jest.fn().mockRejectedValueOnce({
      fieldErrors: {
        description: 'Description rejected by server',
      },
    });

    const { rerender } = await render(
      <ThemeProvider reducedMotion>
        <WalletReconciliationPanel
          scopeKey="acc-1:ws-1"
          status="ready"
          wallet={WALLET_USD}
          currency="USD"
          checkpoints={[pendingCheckpoint, CHECKPOINT_1]}
          intervals={[mismatchedInterval]}
          categories={CATEGORIES}
          showAmounts
          canUpdateWallets
          canViewTransactions
          canCreateTransactions
          onReconcileCheckpoint={onReconcileCheckpoint}
          onToggleReview={jest.fn()}
        />
      </ThemeProvider>
    );

    await fireEvent.press(screen.getByTestId('checkpoint-timeline-toggle'));
    expect(
      screen.queryByTestId('checkpoint-row-variance-cp-pending')
    ).toBeNull();
    await fireEvent.press(screen.getByTestId('checkpoint-row-cp-pending'));
    expect(screen.queryByTestId('checkpoint-detail-review-toggle')).toBeNull();
    expect(screen.queryByTestId('checkpoint-detail-adjust')).toBeNull();

    // Re-open synced checkpoint with mismatched interval currency
    await rerender(
      <ThemeProvider reducedMotion>
        <WalletReconciliationPanel
          scopeKey="acc-1:ws-2"
          status="ready"
          wallet={WALLET_USD}
          currency="USD"
          checkpoints={[CHECKPOINT_1]}
          intervals={[mismatchedInterval]}
          categories={CATEGORIES}
          showAmounts
          canUpdateWallets
          canViewTransactions
          canCreateTransactions
          onReconcileCheckpoint={onReconcileCheckpoint}
        />
      </ThemeProvider>
    );

    await fireEvent.press(screen.getByTestId('checkpoint-timeline-toggle'));
    await fireEvent.press(screen.getByTestId('checkpoint-row-cp-1'));
    await fireEvent.press(
      screen.getByTestId('checkpoint-detail-interval-adjust')
    );
    expect(
      screen.getByTestId('checkpoint-adjustment-currency-error')
    ).toBeOnTheScreen();
    expect(
      screen.getByTestId('checkpoint-adjustment-submit').props
        .accessibilityState.disabled
    ).toBe(true);

    // Checkpoint adjustment server refusal keeps sheet open with typed text
    await rerender(
      <ThemeProvider reducedMotion>
        <WalletReconciliationPanel
          scopeKey="acc-1:ws-3"
          status="ready"
          wallet={WALLET_USD}
          currency="USD"
          checkpoints={[CHECKPOINT_1]}
          intervals={[]}
          categories={CATEGORIES}
          showAmounts
          canUpdateWallets
          canCreateTransactions
          onReconcileCheckpoint={onReconcileCheckpoint}
        />
      </ThemeProvider>
    );

    await fireEvent.press(screen.getByTestId('checkpoint-timeline-toggle'));
    await fireEvent.press(screen.getByTestId('checkpoint-row-cp-1'));
    await fireEvent.press(screen.getByTestId('checkpoint-detail-adjust'));
    await fireEvent.changeText(
      screen.getByTestId('checkpoint-adjustment-description'),
      'Cash count correction'
    );
    await fireEvent.press(screen.getByTestId('checkpoint-adjustment-submit'));
    await fireEvent.press(screen.getByText('Create reconciliation'));

    expect(screen.getByTestId('checkpoint-adjustment-sheet')).toBeOnTheScreen();
    expect(
      screen.getByText('Description rejected by server')
    ).toBeOnTheScreen();
    expect(
      screen.getByTestId('checkpoint-adjustment-description').props.value
    ).toBe('Cash count correction');

    // Losing create_transactions permission closes the open adjustment sheet immediately
    await rerender(
      <ThemeProvider reducedMotion>
        <WalletReconciliationPanel
          scopeKey="acc-1:ws-3"
          status="ready"
          wallet={WALLET_USD}
          currency="USD"
          checkpoints={[CHECKPOINT_1]}
          intervals={[]}
          categories={CATEGORIES}
          showAmounts
          canUpdateWallets
          canCreateTransactions={false}
          onReconcileCheckpoint={onReconcileCheckpoint}
        />
      </ThemeProvider>
    );
    expect(screen.queryByTestId('checkpoint-adjustment-sheet')).toBeNull();
  });
});
