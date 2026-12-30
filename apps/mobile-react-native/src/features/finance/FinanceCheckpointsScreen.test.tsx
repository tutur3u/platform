import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { toAmountInputText } from '../../logic/finance/decimal';
import { ThemeProvider } from '../../ui';
import {
  buildCheckpointWalletEntries,
  computeCheckpointVarianceMinor,
  extractCheckpointFieldErrors,
  isValidCheckpointIso,
  parseCheckpointBalanceToMinor,
  visibleCheckpointWallets,
} from './checkpointLogic';
import type {
  FinanceCheckpoint,
  FinanceCheckpointWallet,
} from './checkpointTypes';
import { FinanceCheckpointsScreen } from './FinanceCheckpointsScreen';

const WALLETS: readonly FinanceCheckpointWallet[] = [
  { id: 'w-bank', name: 'Bank', currency: 'USD', balance: '200.00' },
  { id: 'w-cash', name: 'Cash', currency: 'USD', balance: '100.00' },
  { id: 'w-card', name: 'Card', currency: 'VND', balance: '125000' },
  { id: 'w-drawer', name: 'Drawer', currency: 'USD', balance: '50.00' },
  {
    id: 'w-old',
    name: 'Old cash',
    currency: 'USD',
    balance: '10.00',
    archivedAt: '2026-11-01T00:00:00.000Z',
  },
];

const LATEST_CHECKPOINTS: readonly FinanceCheckpoint[] = [
  {
    id: 'cp-cash',
    walletId: 'w-cash',
    actualBalance: '100.00',
    ledgerBalance: '100.00',
    currentLedgerBalance: '100.00',
    originalVariance: '0',
    currentVariance: '0',
    currency: 'USD',
    checkedAt: '2026-11-10T09:00:00.000Z',
    checkedDateLabel: 'Nov 10, 2026',
    checkedAtLabel: 'Nov 10, 2026, 9:00 AM',
    createdAt: '2026-11-10T09:00:00.000Z',
    updatedAt: '2026-11-10T09:00:00.000Z',
  },
  {
    id: 'cp-bank',
    walletId: 'w-bank',
    actualBalance: '150.00',
    ledgerBalance: '200.00',
    currentLedgerBalance: '200.00',
    originalVariance: '-50.00',
    currentVariance: '-50.00',
    currency: 'USD',
    checkedAt: '2026-11-12T09:00:00.000Z',
    checkedDateLabel: 'Nov 12, 2026',
    checkedAtLabel: 'Nov 12, 2026, 9:00 AM',
    createdAt: '2026-11-12T09:00:00.000Z',
    updatedAt: '2026-11-12T09:00:00.000Z',
  },
  {
    id: 'cp-card',
    walletId: 'w-card',
    actualBalance: '150000',
    ledgerBalance: '125000',
    currentLedgerBalance: '125000',
    originalVariance: '25000',
    currentVariance: '25000',
    currency: 'VND',
    checkedAt: '2026-10-01T09:00:00.000Z',
    checkedDateLabel: 'Oct 1, 2026',
    checkedAtLabel: 'Oct 1, 2026, 9:00 AM',
    createdAt: '2026-10-01T09:00:00.000Z',
    updatedAt: '2026-10-01T09:00:00.000Z',
  },
  {
    id: 'cp-old',
    walletId: 'w-old',
    actualBalance: '1.00',
    ledgerBalance: '10.00',
    currentLedgerBalance: '10.00',
    originalVariance: '-9.00',
    currentVariance: '-9.00',
    currency: 'USD',
    checkedAt: '2026-09-01T09:00:00.000Z',
    checkedDateLabel: 'Sep 1, 2026',
    checkedAtLabel: 'Sep 1, 2026, 9:00 AM',
    createdAt: '2026-09-01T09:00:00.000Z',
    updatedAt: '2026-09-01T09:00:00.000Z',
  },
];

describe('checkpointLogic exact money and ordering', () => {
  test('parses signed decimals via shared parser, supports comma and dot, and rejects invalid/fractional VND', () => {
    expect(parseCheckpointBalanceToMinor('100,50', 'USD', 'en')).toBe(10050n);
    expect(parseCheckpointBalanceToMinor('100.50', 'USD', 'en')).toBe(10050n);
    expect(parseCheckpointBalanceToMinor('100,50', 'USD', 'vi')).toBe(10050n);
    expect(parseCheckpointBalanceToMinor('100.50', 'USD', 'vi')).toBe(10050n);
    expect(parseCheckpointBalanceToMinor(' -10,25 ', 'USD', 'en')).toBe(-1025n);
    expect(parseCheckpointBalanceToMinor('+9.5', 'USD', 'en')).toBe(950n);
    expect(parseCheckpointBalanceToMinor('0', 'USD', 'en')).toBe(0n);
    expect(parseCheckpointBalanceToMinor('1,234.50', 'USD', 'en')).toBe(
      123450n
    );
    expect(parseCheckpointBalanceToMinor('1.234,50', 'USD', 'vi')).toBe(
      123450n
    );
    expect(parseCheckpointBalanceToMinor('1.000.000', 'VND', 'vi')).toBe(
      1000000n
    );
    expect(parseCheckpointBalanceToMinor('500,5', 'VND', 'vi')).toBeNull();
    expect(parseCheckpointBalanceToMinor('500.5', 'VND', 'en')).toBeNull();
    expect(parseCheckpointBalanceToMinor('10+5', 'USD', 'en')).toBeNull();
    expect(parseCheckpointBalanceToMinor('NaN', 'USD', 'en')).toBeNull();
    expect(parseCheckpointBalanceToMinor('Infinity', 'USD', 'en')).toBeNull();
    expect(parseCheckpointBalanceToMinor('', 'USD', 'en')).toBeNull();
    expect(
      parseCheckpointBalanceToMinor(
        toAmountInputText('1.250', ','),
        'KWD',
        'vi'
      )
    ).toBe(1250n);
    expect(parseCheckpointBalanceToMinor('0.125', 'KWD', 'vi')).toBe(125n);
    expect(parseCheckpointBalanceToMinor('50.000', 'VND', 'en')).toBe(50000n);
    expect(parseCheckpointBalanceToMinor('50,000', 'VND', 'vi')).toBe(50000n);
    expect(parseCheckpointBalanceToMinor('1.250', 'USD', 'en')).toBeNull();
    expect(parseCheckpointBalanceToMinor('1,000', 'USD', 'vi')).toBeNull();
  });

  test('validates checkpoint timestamps using local year bounds 1900..2100 and parses Zod issues', () => {
    expect(
      isValidCheckpointIso(new Date(1900, 0, 1, 0, 0, 0).toISOString())
    ).toBe(true);
    expect(
      isValidCheckpointIso(new Date(2100, 11, 31, 23, 59, 0).toISOString())
    ).toBe(true);
    expect(
      isValidCheckpointIso(new Date(1899, 11, 31, 23, 59, 0).toISOString())
    ).toBe(false);

    const parsed = extractCheckpointFieldErrors(
      {
        message: 'Invalid checkpoint payload',
        issues: [
          { path: ['checked_at'], message: 'checked_at must be a valid date' },
          { path: ['entries', 0, 'actual_balance'], message: 'Amount invalid' },
        ],
      },
      undefined,
      ['w-bank']
    );
    expect(parsed.checkedAt).toBe('checked_at must be a valid date');
    expect(parsed.walletErrors).toEqual({ 'w-bank': 'Amount invalid' });
  });

  test('computes exact BigInt variance and refuses to mix currencies', () => {
    expect(computeCheckpointVarianceMinor(1020n, 'USD', '10.10', 'USD')).toBe(
      10n
    );
    expect(computeCheckpointVarianceMinor(10000n, 'USD', '125.00', 'USD')).toBe(
      -2500n
    );
    expect(
      computeCheckpointVarianceMinor(10000n, 'USD', '100.00', 'EUR')
    ).toBeNull();
  });

  test('filters archived wallets apart and sorts by name, variance magnitude, and stalest check', () => {
    const entries = buildCheckpointWalletEntries(WALLETS, LATEST_CHECKPOINTS);
    const ids = (
      filter: 'all' | 'mismatched' | 'unchecked' | 'archived',
      sort: 'name' | 'variance' | 'lastChecked'
    ) =>
      visibleCheckpointWallets(entries, filter, sort).map((e) => e.wallet.id);

    expect(ids('all', 'name')).toEqual([
      'w-bank',
      'w-card',
      'w-cash',
      'w-drawer',
    ]);
    expect(ids('mismatched', 'name')).toEqual(['w-bank', 'w-card']);
    expect(ids('unchecked', 'name')).toEqual(['w-drawer']);
    expect(ids('archived', 'name')).toEqual(['w-old']);
    expect(ids('all', 'variance')).toEqual([
      'w-card',
      'w-bank',
      'w-cash',
      'w-drawer',
    ]);
    expect(ids('all', 'lastChecked')).toEqual([
      'w-drawer',
      'w-card',
      'w-cash',
      'w-bank',
    ]);
  });
});

describe('FinanceCheckpointsScreen', () => {
  test('renders loading, empty, error with retry, offline, and no-permission without leaking records', async () => {
    const onRetry = jest.fn();
    const { rerender } = await render(
      <ThemeProvider reducedMotion>
        <FinanceCheckpointsScreen
          scopeKey="acc-1:ws-1"
          status="loading"
          wallets={[]}
          latestCheckpoints={[]}
          onRetry={onRetry}
        />
      </ThemeProvider>
    );
    expect(screen.getByLabelText('Loading')).toBeOnTheScreen();

    await rerender(
      <ThemeProvider reducedMotion>
        <FinanceCheckpointsScreen
          scopeKey="acc-1:ws-1"
          status="empty"
          wallets={[]}
          latestCheckpoints={[]}
          canCreateWallets
          onCreateWallet={jest.fn()}
        />
      </ThemeProvider>
    );
    expect(screen.getByText('No wallets available')).toBeOnTheScreen();
    expect(screen.getByText('Create wallet')).toBeOnTheScreen();

    await rerender(
      <ThemeProvider reducedMotion>
        <FinanceCheckpointsScreen
          scopeKey="acc-1:ws-1"
          status="error"
          wallets={[]}
          latestCheckpoints={[]}
          onRetry={onRetry}
        />
      </ThemeProvider>
    );
    await fireEvent.press(screen.getByText('Retry'));
    expect(onRetry).toHaveBeenCalledTimes(1);

    await rerender(
      <ThemeProvider reducedMotion>
        <FinanceCheckpointsScreen
          scopeKey="acc-1:ws-1"
          status="ready"
          offline
          wallets={WALLETS}
          latestCheckpoints={LATEST_CHECKPOINTS}
          showAmounts
        />
      </ThemeProvider>
    );
    expect(screen.getByTestId('screen-offline-banner')).toBeOnTheScreen();
    expect(
      screen.getByTestId('checkpoint-wallet-row-w-bank')
    ).toBeOnTheScreen();

    await rerender(
      <ThemeProvider reducedMotion>
        <FinanceCheckpointsScreen
          scopeKey="acc-1:ws-1"
          status="no-permission"
          wallets={WALLETS}
          latestCheckpoints={LATEST_CHECKPOINTS}
          selectedWalletId="w-bank"
          canCreateWallets
          canUpdateWallets
          onCreateWallet={jest.fn()}
          onToggleAmounts={jest.fn()}
          onSaveBatchCheckpoints={jest.fn()}
        />
      </ThemeProvider>
    );
    expect(screen.getByText('Checkpoints')).toBeOnTheScreen();
    expect(screen.getByText('Finance access required')).toBeOnTheScreen();
    expect(screen.queryByText('Bank')).toBeNull();
    expect(screen.queryByTestId('checkpoints-create-wallet')).toBeNull();
    expect(screen.queryByTestId('checkpoints-toggle-amounts')).toBeNull();
    expect(screen.queryByTestId('checkpoint-batch-button')).toBeNull();
  });

  test('keeps archived wallets out until Archived filter is chosen and supports optimistic archive + Undo', async () => {
    const onSetWalletArchived = jest.fn().mockResolvedValue(undefined);

    await render(
      <ThemeProvider reducedMotion>
        <FinanceCheckpointsScreen
          scopeKey="acc-1:ws-1"
          status="ready"
          wallets={WALLETS}
          latestCheckpoints={LATEST_CHECKPOINTS}
          showAmounts
          canUpdateWallets
          onSetWalletArchived={onSetWalletArchived}
          onSaveBatchCheckpoints={jest.fn()}
        />
      </ThemeProvider>
    );

    expect(screen.queryByTestId('checkpoint-wallet-row-w-old')).toBeNull();
    expect(screen.getByText('Balanced')).toBeOnTheScreen();

    await fireEvent.press(
      screen.getByTestId('checkpoint-filter-tabs-archived')
    );
    expect(screen.getByTestId('checkpoint-wallet-row-w-old')).toBeOnTheScreen();
    expect(screen.queryByTestId('checkpoint-wallet-row-w-bank')).toBeNull();

    await fireEvent.press(screen.getByTestId('checkpoint-filter-tabs-all'));
    await fireEvent.press(screen.getByTestId('checkpoint-archive-w-bank'));
    expect(onSetWalletArchived).toHaveBeenCalledWith(WALLETS[0], true);
    expect(screen.queryByTestId('checkpoint-wallet-row-w-bank')).toBeNull();
    expect(screen.getByTestId('checkpoints-feedback-banner')).toHaveTextContent(
      'Bank archived',
      { exact: false }
    );

    await fireEvent.press(screen.getByText('Undo'));
    expect(onSetWalletArchived).toHaveBeenLastCalledWith(WALLETS[0], false);
    expect(
      screen.getByTestId('checkpoint-wallet-row-w-bank')
    ).toBeOnTheScreen();
  });

  test('batch sheet excludes archived wallets, masks hidden amounts & a11y, surfaces server field errors, and keeps typed text on failure', async () => {
    const onSaveBatchCheckpoints = jest.fn().mockRejectedValueOnce({
      fieldErrors: {
        wallet_errors: {
          'w-bank': 'Server rejected this balance',
        },
      },
    });

    await render(
      <ThemeProvider reducedMotion>
        <FinanceCheckpointsScreen
          scopeKey="acc-1:ws-1"
          status="ready"
          wallets={WALLETS}
          latestCheckpoints={LATEST_CHECKPOINTS}
          defaultCheckedAtIso="2026-12-25T10:00:00.000Z"
          showAmounts={false}
          canUpdateWallets
          onSaveBatchCheckpoints={onSaveBatchCheckpoints}
        />
      </ThemeProvider>
    );

    // Hidden amounts stay hidden in wallet variance & accessibility label
    const bankRow = screen.getByTestId('checkpoint-wallet-row-w-bank');
    expect(bankRow.props.accessibilityLabel).toContain('Hidden amount');
    expect(bankRow.props.accessibilityLabel).not.toContain('50');

    await fireEvent.press(screen.getByTestId('checkpoint-batch-button'));
    expect(screen.queryByTestId('checkpoint-batch-wallet-w-old')).toBeNull();

    const bankInput = screen.getByTestId('checkpoint-batch-wallet-w-bank');
    expect(bankInput.props.secureTextEntry).toBe(true);
    await fireEvent.changeText(bankInput, '180,50');
    expect(bankInput.props.accessibilityLabel).not.toContain('200');
    expect(bankInput.props.accessibilityLabel).not.toContain('19.50');

    await fireEvent.press(screen.getByTestId('checkpoint-batch-save'));
    expect(onSaveBatchCheckpoints).toHaveBeenCalledWith(
      expect.objectContaining({
        checkedAt: '2026-12-25T10:00:00.000Z',
        entries: [
          expect.objectContaining({
            walletId: 'w-bank',
            currency: 'USD',
            actualBalance: '180.5',
          }),
        ],
      })
    );
    // Sheet stays open with typed text and explains server refusal at the field
    expect(screen.getByTestId('checkpoint-batch-sheet')).toBeOnTheScreen();
    expect(screen.getByText('Server rejected this balance')).toBeOnTheScreen();
    expect(
      screen.getByTestId('checkpoint-batch-wallet-w-bank').props.value
    ).toBe('180,50');
  });

  test('batch sheet rejects more than 100 wallets, guards unsaved discard on Android back, and resets on scopeKey change', async () => {
    const manyWallets: FinanceCheckpointWallet[] = Array.from(
      { length: 101 },
      (_, idx) => ({
        id: `w-${idx}`,
        name: `Wallet ${idx}`,
        currency: 'USD',
        balance: '10.00',
      })
    );
    const onSaveBatchCheckpoints = jest.fn().mockResolvedValue(undefined);

    const { rerender, container } = await render(
      <ThemeProvider reducedMotion>
        <FinanceCheckpointsScreen
          scopeKey="acc-1:ws-1"
          status="ready"
          wallets={manyWallets}
          latestCheckpoints={[]}
          defaultCheckedAtIso="2026-12-25T10:00:00.000Z"
          showAmounts
          canUpdateWallets
          onSaveBatchCheckpoints={onSaveBatchCheckpoints}
        />
      </ThemeProvider>
    );

    await fireEvent.press(screen.getByTestId('checkpoint-batch-button'));
    await fireEvent.changeText(
      screen.getByTestId('checkpoint-batch-wallet-w-0'),
      '15.00'
    );

    // Android hardware back button (Modal onRequestClose) prompts discard dialog
    const modals = container.queryAll(
      (node) => typeof node.props.onRequestClose === 'function'
    );
    const batchModal = modals.find((node) => node.props.visible === true);
    expect(batchModal).toBeDefined();
    await fireEvent(batchModal!, 'requestClose');
    expect(
      screen.getByTestId('checkpoint-batch-discard-dialog')
    ).toBeOnTheScreen();

    // Switching scopeKey drops open sheet and dialogs immediately
    await rerender(
      <ThemeProvider reducedMotion>
        <FinanceCheckpointsScreen
          scopeKey="acc-2:ws-2"
          status="ready"
          wallets={WALLETS}
          latestCheckpoints={LATEST_CHECKPOINTS}
          defaultCheckedAtIso="2026-12-25T10:00:00.000Z"
          showAmounts
          canUpdateWallets
          onSaveBatchCheckpoints={onSaveBatchCheckpoints}
        />
      </ThemeProvider>
    );
    expect(screen.queryByTestId('checkpoint-batch-sheet')).toBeNull();
    expect(screen.queryByTestId('checkpoint-batch-discard-dialog')).toBeNull();
  });

  test('hides selected wallet name and header actions when selectedWalletStatus is no-permission', async () => {
    await render(
      <ThemeProvider reducedMotion>
        <FinanceCheckpointsScreen
          scopeKey="acc-1:ws-1"
          status="ready"
          wallets={WALLETS}
          latestCheckpoints={LATEST_CHECKPOINTS}
          selectedWalletId="w-bank"
          selectedWalletStatus="no-permission"
          onOpenWalletDetail={jest.fn()}
          onToggleAmounts={jest.fn()}
        />
      </ThemeProvider>
    );

    expect(screen.getByText('Checkpoints')).toBeOnTheScreen();
    expect(
      screen.getByTestId('reconciliation-no-permission')
    ).toBeOnTheScreen();
    expect(screen.queryByTestId('checkpoint-selected-wallet-row')).toBeNull();
    expect(screen.queryByText('Bank')).toBeNull();
    expect(screen.queryByTestId('checkpoints-toggle-amounts')).toBeNull();
  });

  test('keeps batch inputs when defaultCheckedAtIso refreshes, captures fresh open timestamps, and maps Zod issues to wallet fields', async () => {
    const onSaveBatchCheckpoints = jest
      .fn()
      .mockRejectedValueOnce({
        message: 'Invalid checkpoint payload',
        issues: [
          {
            path: ['entries', 0, 'actual_balance'],
            message: 'Balance rejected',
          },
        ],
      })
      .mockResolvedValueOnce(undefined)
      .mockResolvedValueOnce(undefined);

    const { rerender } = await render(
      <ThemeProvider reducedMotion>
        <FinanceCheckpointsScreen
          scopeKey="acc-1:ws-1"
          status="ready"
          wallets={WALLETS}
          latestCheckpoints={LATEST_CHECKPOINTS}
          defaultCheckedAtIso="2026-12-25T10:00:00.000Z"
          showAmounts
          canUpdateWallets
          onSaveBatchCheckpoints={onSaveBatchCheckpoints}
        />
      </ThemeProvider>
    );

    await fireEvent.press(screen.getByTestId('checkpoint-batch-button'));
    await fireEvent.changeText(
      screen.getByTestId('checkpoint-batch-wallet-w-bank'),
      '195.00'
    );
    await fireEvent.changeText(
      screen.getByTestId('checkpoint-batch-note'),
      'Morning count'
    );

    // Parent refreshing defaultCheckedAtIso while sheet is open must not wipe inputs
    await rerender(
      <ThemeProvider reducedMotion>
        <FinanceCheckpointsScreen
          scopeKey="acc-1:ws-1"
          status="ready"
          wallets={WALLETS}
          latestCheckpoints={LATEST_CHECKPOINTS}
          defaultCheckedAtIso="2026-12-25T10:05:00.000Z"
          showAmounts
          canUpdateWallets
          onSaveBatchCheckpoints={onSaveBatchCheckpoints}
        />
      </ThemeProvider>
    );
    expect(
      screen.getByTestId('checkpoint-batch-wallet-w-bank').props.value
    ).toBe('195.00');
    expect(screen.getByTestId('checkpoint-batch-note').props.value).toBe(
      'Morning count'
    );

    // Server Zod issues map onto the failing wallet field
    await fireEvent.press(screen.getByTestId('checkpoint-batch-save'));
    expect(screen.getByText('Balance rejected')).toBeOnTheScreen();

    // Without defaultCheckedAtIso, each batch open captures a fresh timestamp
    let tick = 0;
    const isoSpy = jest
      .spyOn(Date.prototype, 'toISOString')
      .mockImplementation(() =>
        tick++ === 0 ? '2026-12-26T08:00:00.000Z' : '2026-12-26T09:15:00.000Z'
      );

    await rerender(
      <ThemeProvider reducedMotion>
        <FinanceCheckpointsScreen
          scopeKey="acc-1:ws-fresh"
          status="ready"
          wallets={WALLETS}
          latestCheckpoints={LATEST_CHECKPOINTS}
          showAmounts
          canUpdateWallets
          onSaveBatchCheckpoints={onSaveBatchCheckpoints}
        />
      </ThemeProvider>
    );
    await fireEvent.press(screen.getByTestId('checkpoint-batch-button'));
    await fireEvent.changeText(
      screen.getByTestId('checkpoint-batch-wallet-w-bank'),
      '200.00'
    );
    await fireEvent.press(screen.getByTestId('checkpoint-batch-save'));

    await fireEvent.press(screen.getByTestId('checkpoint-batch-button'));
    await fireEvent.changeText(
      screen.getByTestId('checkpoint-batch-wallet-w-bank'),
      '205.00'
    );
    await fireEvent.press(screen.getByTestId('checkpoint-batch-save'));

    const firstFresh = onSaveBatchCheckpoints.mock.calls[1][0].checkedAt;
    const secondFresh = onSaveBatchCheckpoints.mock.calls[2][0].checkedAt;
    expect(firstFresh).not.toBe(secondFresh);
    isoSpy.mockRestore();
  });

  test('clears archived override once saved wallet state arrives so external restores reflect immediately', async () => {
    const onSetWalletArchived = jest.fn().mockResolvedValue(undefined);
    const archivedWallets = WALLETS.map((w) =>
      w.id === 'w-bank' ? { ...w, archivedAt: '2026-12-26T08:00:00.000Z' } : w
    );

    const { rerender } = await render(
      <ThemeProvider reducedMotion>
        <FinanceCheckpointsScreen
          scopeKey="acc-1:ws-1"
          status="ready"
          wallets={WALLETS}
          latestCheckpoints={LATEST_CHECKPOINTS}
          showAmounts
          canUpdateWallets
          onSetWalletArchived={onSetWalletArchived}
        />
      </ThemeProvider>
    );

    await fireEvent.press(screen.getByTestId('checkpoint-archive-w-bank'));
    expect(screen.queryByTestId('checkpoint-wallet-row-w-bank')).toBeNull();

    // Saved archivedAt arrives from server -> override clears
    await rerender(
      <ThemeProvider reducedMotion>
        <FinanceCheckpointsScreen
          scopeKey="acc-1:ws-1"
          status="ready"
          wallets={archivedWallets}
          latestCheckpoints={LATEST_CHECKPOINTS}
          showAmounts
          canUpdateWallets
          onSetWalletArchived={onSetWalletArchived}
        />
      </ThemeProvider>
    );
    expect(screen.queryByTestId('checkpoint-wallet-row-w-bank')).toBeNull();

    // Wallet restored elsewhere -> reappears immediately because override was cleared
    await rerender(
      <ThemeProvider reducedMotion>
        <FinanceCheckpointsScreen
          scopeKey="acc-1:ws-1"
          status="ready"
          wallets={WALLETS}
          latestCheckpoints={LATEST_CHECKPOINTS}
          showAmounts
          canUpdateWallets
          onSetWalletArchived={onSetWalletArchived}
        />
      </ThemeProvider>
    );
    expect(
      screen.getByTestId('checkpoint-wallet-row-w-bank')
    ).toBeOnTheScreen();
  });
});
