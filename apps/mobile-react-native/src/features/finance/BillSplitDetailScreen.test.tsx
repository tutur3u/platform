import React from 'react';
import {
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { ThemeProvider } from '../../ui';
import { BillSplitDetailScreen } from './BillSplitDetailScreen';
import type { BillSplitActivityEvent, BillSplitRecord } from './splitTypes';

const SPLIT: BillSplitRecord = {
  id: 'split-1',
  title: 'Weekend dinner',
  currency: { code: 'USD', minorDigits: 2 },
  finalized: true,
  participants: [
    { id: 'p-anh', displayName: 'Anh', canConfirm: true },
    { id: 'p-linh', displayName: 'Linh', canReport: true },
    { id: 'p-minh', displayName: 'Minh', canReport: false },
  ],
  ledger: {
    balances: [
      { participantId: 'p-anh', amountMinor: 2300n },
      {
        participantId: 'p-linh',
        amountMinor: -1500n,
        carriesRemainder: true,
        remainderMinor: 1n,
      },
      { participantId: 'p-minh', amountMinor: -800n },
    ],
    settlement: {
      optimal: true,
      transfers: [
        { from: 'p-linh', to: 'p-anh', amountMinor: 1500n },
        { from: 'p-minh', to: 'p-anh', amountMinor: 800n },
      ],
    },
  },
};

const EVENTS: readonly BillSplitActivityEvent[] = [
  { id: 'ev-1', kind: 'comment', comment: 'Split looks right' },
  {
    id: 'rep-1',
    kind: 'payment_report',
    from: 'p-linh',
    to: 'p-anh',
    amountMinor: 500n,
    hasProof: true,
  },
];

describe('BillSplitDetailScreen views, privacy, and links', () => {
  test('renders participant filter, unknown participant refusal, no-permission isolation, and https link copy', async () => {
    const onCopyLink = jest.fn().mockResolvedValue(undefined);
    const { rerender } = await render(
      <ThemeProvider reducedMotion>
        <BillSplitDetailScreen
          enabled
          scopeKey="acc-1:ws-1"
          workspaceId="our-workspace"
          splitId="split-1"
          status="ready"
          split={SPLIT}
          participantId="p-linh"
          showAmounts
          onCopyLink={onCopyLink}
        />
      </ThemeProvider>
    );

    expect(screen.getByText('Weekend dinner')).toBeOnTheScreen();
    expect(screen.getByText('Linh pays Anh')).toBeOnTheScreen();
    expect(screen.queryByText('Minh pays Anh')).toBeNull();

    await fireEvent.press(screen.getByTestId('bill-split-copy-link'));
    expect(onCopyLink).toHaveBeenCalledWith(
      'https://tuturuuu.com/en/our-workspace/finance/bill-splits/split-1/participants/p-linh'
    );

    // Unknown participant hides copy button and shows unavailable message
    await rerender(
      <ThemeProvider reducedMotion>
        <BillSplitDetailScreen
          enabled
          scopeKey="acc-1:ws-1"
          workspaceId="our-workspace"
          splitId="split-1"
          status="ready"
          split={SPLIT}
          participantId="unknown-id"
          showAmounts
          onCopyLink={onCopyLink}
        />
      </ThemeProvider>
    );
    expect(screen.getByText('Bill splits are unavailable')).toBeOnTheScreen();
    expect(screen.queryByTestId('bill-split-copy-link')).toBeNull();

    // Non-https origin is refused
    onCopyLink.mockClear();
    await rerender(
      <ThemeProvider reducedMotion>
        <BillSplitDetailScreen
          enabled
          scopeKey="acc-1:ws-1"
          workspaceId="our-workspace"
          splitId="split-1"
          status="ready"
          split={SPLIT}
          shareOrigin="http://insecure.example"
          showAmounts
          onCopyLink={onCopyLink}
        />
      </ThemeProvider>
    );
    await fireEvent.press(screen.getByTestId('bill-split-copy-link'));
    expect(onCopyLink).not.toHaveBeenCalled();

    // no-permission shows only general area title and leaks nothing
    await rerender(
      <ThemeProvider reducedMotion>
        <BillSplitDetailScreen
          enabled
          scopeKey="acc-1:ws-1"
          workspaceId="our-workspace"
          splitId="split-1"
          status="no-permission"
          settlement
          split={SPLIT}
          onCopyLink={onCopyLink}
          onToggleAmounts={jest.fn()}
        />
      </ThemeProvider>
    );
    expect(screen.getByText('Bill splits')).toBeOnTheScreen();
    expect(screen.queryByText('Weekend dinner')).toBeNull();
    expect(screen.queryByText('Linh')).toBeNull();
    expect(screen.queryByTestId('bill-split-detail-toggle-amounts')).toBeNull();
  });

  test('masks balances, transfers, and accessibility labels when showAmounts is false', async () => {
    await render(
      <ThemeProvider reducedMotion>
        <BillSplitDetailScreen
          enabled
          scopeKey="acc-1:ws-1"
          workspaceId="our-workspace"
          splitId="split-1"
          status="ready"
          split={SPLIT}
          showAmounts={false}
        />
      </ThemeProvider>
    );

    expect(screen.queryByText('$15.00')).toBeNull();
    expect(screen.queryByText('+$23.00')).toBeNull();
    expect(screen.getAllByText('••••••').length).toBeGreaterThanOrEqual(4);
    expect(
      screen.getAllByLabelText(/Hidden amount/).length
    ).toBeGreaterThanOrEqual(4);
  });
});

describe('BillSplitDetailScreen settlement recording, double-tap lock, and refusal recovery', () => {
  test('shows who pays whom and the amount before recording, says that no money is moved, and prevents duplicate submission on second tap', async () => {
    let resolveSave!: () => void;
    const onRecordSettlement = jest.fn(
      () =>
        new Promise<void>((resolve) => {
          resolveSave = resolve;
        })
    );

    await render(
      <ThemeProvider reducedMotion>
        <BillSplitDetailScreen
          enabled
          scopeKey="acc-1:ws-1"
          workspaceId="our-workspace"
          splitId="split-1"
          status="ready"
          split={SPLIT}
          events={EVENTS}
          showAmounts
          onRecordSettlement={onRecordSettlement}
          onAddComment={jest.fn().mockResolvedValue(undefined)}
          onConfirmPayment={jest.fn().mockResolvedValue(undefined)}
        />
      </ThemeProvider>
    );

    await fireEvent.press(
      screen.getByTestId('bill-split-paid-button-p-linh-p-anh')
    );

    await fireEvent.changeText(
      screen.getByTestId('bill-split-settlement-amount'),
      '15,00'
    );

    await fireEvent.press(screen.getByTestId('bill-split-settlement-continue'));

    // The question names both people and the amount, and promises no transfer
    expect(
      screen.getByTestId('bill-split-settlement-confirm-dialog')
    ).toBeOnTheScreen();
    expect(screen.getByTestId('bill-split-confirm-parties')).toHaveTextContent(
      'Linh pays Anh'
    );
    expect(screen.getByTestId('bill-split-confirm-amount')).toHaveTextContent(
      'Amount: $15.00'
    );
    expect(screen.getByTestId('bill-split-confirm-note')).toHaveTextContent(
      'This only records the payment here. No money is moved and no wallet changes.'
    );

    // Rapid double tap on confirm only records once
    const confirmBtn = screen.getByText('Record payment');
    await fireEvent.press(confirmBtn);
    await fireEvent.press(confirmBtn);
    expect(onRecordSettlement).toHaveBeenCalledTimes(1);
    // The server refuses any field it does not know.
    expect(onRecordSettlement).toHaveBeenCalledWith({
      eventId: expect.any(String),
      kind: 'payment_report',
      from: 'p-linh',
      to: 'p-anh',
      amountMinor: 1500,
    });

    resolveSave();
  });

  test('after a settlement refusal, keeps form open with typed text, nothing looks settled, and all buttons work again', async () => {
    const onRecordSettlement = jest
      .fn()
      .mockRejectedValueOnce(new Error('This bill was changed'))
      .mockResolvedValueOnce(undefined);
    const onAddComment = jest.fn().mockResolvedValue(undefined);
    const onConfirmPayment = jest.fn().mockResolvedValue(undefined);

    await render(
      <ThemeProvider reducedMotion>
        <BillSplitDetailScreen
          enabled
          scopeKey="acc-1:ws-1"
          workspaceId="our-workspace"
          splitId="split-1"
          status="ready"
          split={SPLIT}
          events={EVENTS}
          showAmounts
          onRecordSettlement={onRecordSettlement}
          onAddComment={onAddComment}
          onConfirmPayment={onConfirmPayment}
          describeError={(err) => (err instanceof Error ? err.message : null)}
        />
      </ThemeProvider>
    );

    await fireEvent.press(
      screen.getByTestId('bill-split-paid-button-p-linh-p-anh')
    );
    await fireEvent.changeText(
      screen.getByTestId('bill-split-settlement-amount'),
      '10.00'
    );
    await fireEvent.press(screen.getByTestId('bill-split-settlement-continue'));
    await fireEvent.press(screen.getByText('Record payment'));

    // Error shown, sheet stays open with typed amount preserved, nothing marked settled
    expect(await screen.findByText('This bill was changed')).toBeOnTheScreen();
    expect(screen.getByTestId('bill-split-settlement-amount').props.value).toBe(
      '10.00'
    );
    expect(screen.queryByText('Confirmed')).toBeNull();

    // Retry works immediately
    await fireEvent.press(screen.getByTestId('bill-split-settlement-continue'));
    await fireEvent.press(screen.getByText('Record payment'));
    expect(onRecordSettlement).toHaveBeenCalledTimes(2);

    // Other activity buttons still work after refusal
    await fireEvent.press(
      screen.getByTestId('bill-split-confirm-payment-rep-1')
    );
    expect(onConfirmPayment).toHaveBeenCalledTimes(1);
    await fireEvent.press(screen.getByTestId('bill-split-add-comment'));
    expect(screen.getByTestId('bill-split-comment-sheet')).toBeOnTheScreen();
  });

  test('resets open sheets and drafts when scopeKey or splitId changes', async () => {
    const { rerender } = await render(
      <ThemeProvider reducedMotion>
        <BillSplitDetailScreen
          enabled
          scopeKey="acc-1:ws-1"
          workspaceId="our-workspace"
          splitId="split-1"
          status="ready"
          split={SPLIT}
          events={EVENTS}
          onAddComment={jest.fn().mockResolvedValue(undefined)}
        />
      </ThemeProvider>
    );

    await fireEvent.press(screen.getByTestId('bill-split-add-comment'));
    await fireEvent.changeText(
      screen.getByTestId('bill-split-comment-input'),
      'Unsaved comment'
    );

    await rerender(
      <ThemeProvider reducedMotion>
        <BillSplitDetailScreen
          enabled
          scopeKey="acc-1:ws-2"
          workspaceId="other-workspace"
          splitId="split-1"
          status="ready"
          split={SPLIT}
          events={EVENTS}
          onAddComment={jest.fn().mockResolvedValue(undefined)}
        />
      </ThemeProvider>
    );

    expect(screen.queryByText('Unsaved comment')).toBeNull();
  });

  test('honors explicit minorDigits, keeps settlement draft when due refreshes, closes sheet on permission revocation, separates confirm button from proof row, and ignores late errors on scope change', async () => {
    const zeroDigitSplit: BillSplitRecord = {
      ...SPLIT,
      currency: { code: 'USD', minorDigits: 0 },
      ledger: {
        balances: [
          { participantId: 'p-anh', amountMinor: 23n },
          { participantId: 'p-linh', amountMinor: -15n },
          { participantId: 'p-minh', amountMinor: -8n },
        ],
        settlement: {
          optimal: true,
          transfers: [
            { from: 'p-linh', to: 'p-anh', amountMinor: 15n },
            { from: 'p-minh', to: 'p-anh', amountMinor: 8n },
          ],
        },
      },
    };

    let rejectConfirm!: (err: Error) => void;
    const onConfirmPayment = jest.fn(
      () =>
        new Promise<void>((_, reject) => {
          rejectConfirm = reject;
        })
    );
    const onLoadProof = jest.fn().mockResolvedValue(null);

    const { rerender } = await render(
      <ThemeProvider reducedMotion>
        <BillSplitDetailScreen
          enabled
          scopeKey="acc-1:ws-1"
          workspaceId="our-workspace"
          splitId="split-1"
          status="ready"
          split={zeroDigitSplit}
          events={EVENTS}
          showAmounts
          onRecordSettlement={jest.fn().mockResolvedValue(undefined)}
          onConfirmPayment={onConfirmPayment}
          onLoadProof={onLoadProof}
          describeError={(err) => (err instanceof Error ? err.message : null)}
        />
      </ThemeProvider>
    );

    // Explicit minorDigits: 0 formats balances/transfers as $23 / $15 (not $0.23 / $0.15).
    expect(screen.getByText('+$23')).toBeOnTheScreen();
    expect(screen.getAllByText('$15').length).toBeGreaterThanOrEqual(1);

    // Open settlement sheet and type an amount; refreshing transfer.amountMinor preserves the draft.
    await fireEvent.press(
      screen.getByTestId('bill-split-paid-button-p-linh-p-anh')
    );
    await fireEvent.changeText(
      screen.getByTestId('bill-split-settlement-amount'),
      '10'
    );

    const refreshedDueSplit: BillSplitRecord = {
      ...zeroDigitSplit,
      ledger: {
        ...zeroDigitSplit.ledger,
        settlement: {
          optimal: true,
          transfers: [
            { from: 'p-linh', to: 'p-anh', amountMinor: 12n },
            { from: 'p-minh', to: 'p-anh', amountMinor: 8n },
          ],
        },
      },
    };
    await rerender(
      <ThemeProvider reducedMotion>
        <BillSplitDetailScreen
          enabled
          scopeKey="acc-1:ws-1"
          workspaceId="our-workspace"
          splitId="split-1"
          status="ready"
          split={refreshedDueSplit}
          events={EVENTS}
          showAmounts
          onRecordSettlement={jest.fn().mockResolvedValue(undefined)}
          onConfirmPayment={onConfirmPayment}
          onLoadProof={onLoadProof}
          describeError={(err) => (err instanceof Error ? err.message : null)}
        />
      </ThemeProvider>
    );
    expect(screen.getByTestId('bill-split-settlement-amount').props.value).toBe(
      '10'
    );

    // Revoking canReport closes the settlement sheet immediately.
    const revokedSplit: BillSplitRecord = {
      ...refreshedDueSplit,
      participants: refreshedDueSplit.participants.map((p) =>
        p.id === 'p-linh' ? { ...p, canReport: false } : p
      ),
    };
    await rerender(
      <ThemeProvider reducedMotion>
        <BillSplitDetailScreen
          enabled
          scopeKey="acc-1:ws-1"
          workspaceId="our-workspace"
          splitId="split-1"
          status="ready"
          split={revokedSplit}
          events={EVENTS}
          showAmounts
          onRecordSettlement={jest.fn().mockResolvedValue(undefined)}
          onConfirmPayment={onConfirmPayment}
          onLoadProof={onLoadProof}
          describeError={(err) => (err instanceof Error ? err.message : null)}
        />
      </ThemeProvider>
    );
    expect(screen.queryByTestId('bill-split-settlement-sheet')).toBeNull();

    // Confirm button and proof row press target work independently.
    await fireEvent.press(
      screen.getByTestId('bill-split-confirm-payment-rep-1')
    );
    expect(onConfirmPayment).toHaveBeenCalledTimes(1);
    expect(onLoadProof).not.toHaveBeenCalled();

    // Switching scopeKey ignores late confirm rejection from old scope.
    await rerender(
      <ThemeProvider reducedMotion>
        <BillSplitDetailScreen
          enabled
          scopeKey="acc-2:ws-2"
          workspaceId="other-workspace"
          splitId="split-2"
          status="ready"
          split={zeroDigitSplit}
          events={EVENTS}
          showAmounts
          onConfirmPayment={onConfirmPayment}
          describeError={(err) => (err instanceof Error ? err.message : null)}
        />
      </ThemeProvider>
    );
    rejectConfirm(new Error('Stale confirm error'));
    await waitFor(() => {
      expect(screen.queryByText('Stale confirm error')).toBeNull();
    });
  });
});
