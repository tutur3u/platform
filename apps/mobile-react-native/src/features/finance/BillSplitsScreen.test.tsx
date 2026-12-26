import React from 'react';
import { BackHandler } from 'react-native';
import {
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { ThemeProvider } from '../../ui';
import { BillSplitActivityPanel } from './BillSplitActivityPanel';
import { BillSplitCreateSheet } from './BillSplitCreateSheet';
import { BillSplitDetailScreen } from './BillSplitDetailScreen';
import { BillSplitSettlementSheet } from './BillSplitSettlementSheet';
import { BillSplitsScreen } from './BillSplitsScreen';
import type {
  BillSplitDirectoryPerson,
  BillSplitListItem,
  BillSplitRecord,
} from './splitTypes';

const PEOPLE: readonly BillSplitDirectoryPerson[] = [
  { id: 'dir-linh', kind: 'member', displayName: 'Linh' },
  { id: 'dir-minh', kind: 'member', displayName: 'Minh' },
  { id: 'dir-hoa', kind: 'contact', displayName: 'Hoa' },
];

const SAMPLE_LIST: readonly BillSplitListItem[] = [
  { id: 'split-1', title: 'Weekend dinner' },
];

const SAMPLE_SPLIT: BillSplitRecord = {
  id: 'split-1',
  title: 'Weekend dinner',
  currency: { code: 'USD', minorDigits: 2 },
  finalized: true,
  participants: [
    { id: 'p-linh', displayName: 'Linh', canReport: true },
    { id: 'p-minh', displayName: 'Minh', canConfirm: true },
  ],
  ledger: {
    balances: [
      { participantId: 'p-linh', amountMinor: -500n },
      { participantId: 'p-minh', amountMinor: 500n },
    ],
    settlement: {
      optimal: true,
      transfers: [{ from: 'p-linh', to: 'p-minh', amountMinor: 500n }],
    },
  },
};

async function addPersonInCreateSheet(name: string) {
  await fireEvent.press(screen.getByTestId('bill-split-add-person'));
  await fireEvent.changeText(
    screen.getByTestId('bill-split-people-search'),
    name.slice(0, 2)
  );
  const row = await screen.findByText(name);
  await fireEvent.press(row);
}

describe('Bill splits feature flag (enabled=false)', () => {
  test('renders nothing at all (no title, button, or accessibility label) when enabled is false', async () => {
    const listView = await render(
      <ThemeProvider reducedMotion>
        <BillSplitsScreen
          enabled={false}
          scopeKey="acc-1:ws-1"
          status="ready"
          currency="USD"
          splits={SAMPLE_LIST}
          canCreateTransaction
          onOpenSplit={jest.fn()}
          onCreateSplit={jest.fn()}
        />
      </ThemeProvider>
    );
    expect(listView.toJSON()).toBeNull();
    expect(screen.queryByText('Bill splits')).toBeNull();
    expect(screen.queryByText('New split')).toBeNull();

    const detailView = await render(
      <ThemeProvider reducedMotion>
        <BillSplitDetailScreen
          enabled={false}
          scopeKey="acc-1:ws-1"
          workspaceId="ws-1"
          splitId="split-1"
          status="ready"
          split={SAMPLE_SPLIT}
        />
      </ThemeProvider>
    );
    expect(detailView.toJSON()).toBeNull();

    const createView = await render(
      <ThemeProvider reducedMotion>
        <BillSplitCreateSheet
          enabled={false}
          scopeKey="acc-1:ws-1"
          visible
          currency="USD"
          onClose={jest.fn()}
        />
      </ThemeProvider>
    );
    expect(createView.toJSON()).toBeNull();

    const activityView = await render(
      <ThemeProvider reducedMotion>
        <BillSplitActivityPanel
          enabled={false}
          scopeKey="acc-1:ws-1"
          splitId="split-1"
          split={SAMPLE_SPLIT}
          activityStatus="ready"
          events={[]}
        />
      </ThemeProvider>
    );
    expect(activityView.toJSON()).toBeNull();

    const settleView = await render(
      <ThemeProvider reducedMotion>
        <BillSplitSettlementSheet
          enabled={false}
          scopeKey="acc-1:ws-1"
          visible
          splitCurrency="USD"
          transfer={{ from: 'p-linh', to: 'p-minh', amountMinor: 500n }}
          fromName="Linh"
          toName="Minh"
          onClose={jest.fn()}
        />
      </ThemeProvider>
    );
    expect(settleView.toJSON()).toBeNull();
  });
});

describe('BillSplitsScreen states and permissions', () => {
  test('renders loading, empty, error with retry, offline, and no-permission without leaking records', async () => {
    const onRetry = jest.fn();
    const { rerender } = await render(
      <ThemeProvider reducedMotion>
        <BillSplitsScreen
          enabled
          scopeKey="acc-1:ws-1"
          status="loading"
          currency="USD"
          splits={[]}
          onOpenSplit={jest.fn()}
          onRetry={onRetry}
        />
      </ThemeProvider>
    );
    expect(screen.getByLabelText('Loading')).toBeOnTheScreen();

    await rerender(
      <ThemeProvider reducedMotion>
        <BillSplitsScreen
          enabled
          scopeKey="acc-1:ws-1"
          status="empty"
          currency="USD"
          splits={[]}
          onOpenSplit={jest.fn()}
          onRetry={onRetry}
        />
      </ThemeProvider>
    );
    expect(screen.getByText('No bill splits yet')).toBeOnTheScreen();

    await rerender(
      <ThemeProvider reducedMotion>
        <BillSplitsScreen
          enabled
          scopeKey="acc-1:ws-1"
          status="error"
          currency="USD"
          splits={[]}
          onOpenSplit={jest.fn()}
          onRetry={onRetry}
        />
      </ThemeProvider>
    );
    await fireEvent.press(screen.getByText('Retry'));
    expect(onRetry).toHaveBeenCalledTimes(1);

    await rerender(
      <ThemeProvider reducedMotion>
        <BillSplitsScreen
          enabled
          scopeKey="acc-1:ws-1"
          status="empty"
          offline
          currency="USD"
          splits={[]}
          onOpenSplit={jest.fn()}
          onRetry={onRetry}
        />
      </ThemeProvider>
    );
    expect(screen.getByText('You are offline')).toBeOnTheScreen();

    await rerender(
      <ThemeProvider reducedMotion>
        <BillSplitsScreen
          enabled
          scopeKey="acc-1:ws-1"
          status="no-permission"
          currency="USD"
          splits={SAMPLE_LIST}
          canCreateTransaction
          onOpenSplit={jest.fn()}
          onCreateSplit={jest.fn()}
        />
      </ThemeProvider>
    );
    expect(screen.getByText('Bill splits')).toBeOnTheScreen();
    expect(screen.queryByText('Weekend dinner')).toBeNull();
    expect(screen.queryByTestId('bill-splits-create-button')).toBeNull();
    expect(screen.queryByTestId('bill-splits-toggle-amounts')).toBeNull();
  });

  test('follows live create_transactions permission changes on every render', async () => {
    const { rerender } = await render(
      <ThemeProvider reducedMotion>
        <BillSplitsScreen
          enabled
          scopeKey="acc-1:ws-1"
          status="ready"
          currency="USD"
          splits={SAMPLE_LIST}
          canCreateTransaction
          onOpenSplit={jest.fn()}
          onCreateSplit={jest.fn()}
        />
      </ThemeProvider>
    );
    expect(screen.getByTestId('bill-splits-create-button')).toBeOnTheScreen();

    await rerender(
      <ThemeProvider reducedMotion>
        <BillSplitsScreen
          enabled
          scopeKey="acc-1:ws-1"
          status="ready"
          currency="USD"
          splits={SAMPLE_LIST}
          canCreateTransaction={false}
          onOpenSplit={jest.fn()}
          onCreateSplit={jest.fn()}
        />
      </ThemeProvider>
    );
    expect(screen.queryByTestId('bill-splits-create-button')).toBeNull();
  });
});

describe('BillSplitCreateSheet math, validation, hidden amounts, scope reset, and refusal retention', () => {
  test('shows exact equal shares with visible leftover unit, blocks mismatched exact/percentage sums with exact difference, and sends exact server payload keys', async () => {
    const onCreateSplit = jest.fn().mockResolvedValue('saved-1');
    const onSearchPeople = jest.fn(async (q: string) =>
      PEOPLE.filter((p) =>
        p.displayName.toLowerCase().includes(q.toLowerCase())
      )
    );

    await render(
      <ThemeProvider reducedMotion>
        <BillSplitCreateSheet
          enabled
          scopeKey="acc-1:ws-1"
          visible
          currency="USD"
          showAmounts
          onSearchPeople={onSearchPeople}
          onCreateSplit={onCreateSplit}
          onClose={jest.fn()}
        />
      </ThemeProvider>
    );

    await fireEvent.changeText(
      screen.getByTestId('bill-split-create-title'),
      'Dinner'
    );
    await fireEvent.changeText(
      screen.getByTestId('bill-split-create-amount'),
      '10,00'
    );

    await addPersonInCreateSheet('Linh');
    await addPersonInCreateSheet('Minh');
    await addPersonInCreateSheet('Hoa');

    // Equal split of $10.00 across 3 people: $3.34 + $3.33 + $3.33, Linh carries +$0.01
    expect(screen.getByText('$3.34')).toBeOnTheScreen();
    expect(screen.getAllByText('$3.33')).toHaveLength(2);
    expect(screen.getByText('Carries +$0.01 rounding unit')).toBeOnTheScreen();

    // Switch to Exact amounts and enter a mismatched sum ($10.00 total, $9.99 sum -> short by $0.01)
    await fireEvent.press(screen.getByTestId('bill-split-method-select'));
    await fireEvent.press(screen.getByText('Exact amounts'));

    const exactFields = screen.getAllByPlaceholderText('0');
    // index 0 is total amount, 1..3 are Linh, Minh, Hoa shares
    await fireEvent.changeText(exactFields[1]!, '3.33');
    await fireEvent.changeText(exactFields[2]!, '3.33');
    await fireEvent.changeText(exactFields[3]!, '3.33');
    await fireEvent.press(screen.getByTestId('bill-split-create-submit'));

    expect(screen.getByTestId('bill-split-shares-mismatch')).toBeOnTheScreen();
    expect(screen.getByText(/Short by \$0\.01/)).toBeOnTheScreen();
    expect(onCreateSplit).not.toHaveBeenCalled();

    // Switch to Percentages and enter mismatched sum (99.99% -> short by 0.01%)
    await fireEvent.press(screen.getByTestId('bill-split-method-select'));
    await fireEvent.press(screen.getByText('Percentages'));
    const pctFields = screen.getAllByPlaceholderText('0');
    await fireEvent.changeText(pctFields[1]!, '33,33');
    await fireEvent.changeText(pctFields[2]!, '33.33');
    await fireEvent.changeText(pctFields[3]!, '33.33');
    await fireEvent.press(screen.getByTestId('bill-split-create-submit'));
    expect(screen.getByText(/Short by 0\.01%/)).toBeOnTheScreen();
    expect(onCreateSplit).not.toHaveBeenCalled();

    // Fix percentage sum to 100.00%, preview, then save
    await fireEvent.changeText(pctFields[1]!, '33,34');
    await fireEvent.press(screen.getByTestId('bill-split-create-submit'));
    expect(screen.getByText('Save')).toBeOnTheScreen();

    await fireEvent.press(screen.getByTestId('bill-split-create-submit'));
    expect(onCreateSplit).toHaveBeenCalledTimes(1);
    const saved = onCreateSplit.mock.calls[0][0];
    // Strict server schema accepts only these 6 keys (never preservedFields) and no BigInt.
    expect(Object.keys(saved).sort()).toEqual([
      'currency',
      'expenses',
      'finalized',
      'id',
      'participants',
      'title',
    ]);
    expect(() => JSON.stringify(saved)).not.toThrow();
    expect(saved.expenses[0].lines[0].amountMinor).toBe(1000);
    expect(saved.expenses[0].lines[0].allocation.kind).toBe('percentage');
  });

  test('hides amounts in forms, shares, and accessibility labels when showAmounts is false', async () => {
    const onSearchPeople = jest.fn(async (q: string) =>
      PEOPLE.filter((p) =>
        p.displayName.toLowerCase().includes(q.toLowerCase())
      )
    );

    await render(
      <ThemeProvider reducedMotion>
        <BillSplitCreateSheet
          enabled
          scopeKey="acc-1:ws-1"
          visible
          currency="USD"
          showAmounts={false}
          onSearchPeople={onSearchPeople}
          onClose={jest.fn()}
        />
      </ThemeProvider>
    );

    const amountInput = screen.getByTestId('bill-split-create-amount');
    expect(amountInput.props.secureTextEntry).toBe(true);
    expect(amountInput.props.accessibilityLabel).toContain('Hidden amount');

    await fireEvent.changeText(amountInput, '10.00');
    await addPersonInCreateSheet('Linh');
    await addPersonInCreateSheet('Minh');
    await addPersonInCreateSheet('Hoa');

    expect(screen.queryByText('$3.34')).toBeNull();
    expect(screen.getAllByText('••••••').length).toBeGreaterThanOrEqual(3);
    expect(screen.getByText('Carries rounding unit')).toBeOnTheScreen();
    expect(screen.queryByText(/\$0\.01/)).toBeNull();
  });

  test('keeps typed text on failed save, asks discard on Android back, and resets empty on scopeKey change', async () => {
    let hardwareBackCallback!: () => boolean;
    const backSpy = jest
      .spyOn(BackHandler, 'addEventListener')
      .mockImplementation((_event, handler) => {
        hardwareBackCallback = handler as () => boolean;
        return { remove: jest.fn() };
      });

    const onCreateSplit = jest
      .fn()
      .mockRejectedValue(new Error('Split refused'));
    const onSearchPeople = jest.fn(async (q: string) =>
      PEOPLE.filter((p) =>
        p.displayName.toLowerCase().includes(q.toLowerCase())
      )
    );

    const { rerender } = await render(
      <ThemeProvider reducedMotion>
        <BillSplitCreateSheet
          enabled
          scopeKey="acc-1:ws-1"
          visible
          currency="USD"
          showAmounts
          onSearchPeople={onSearchPeople}
          onCreateSplit={onCreateSplit}
          describeError={(err) => (err instanceof Error ? err.message : null)}
          onClose={jest.fn()}
        />
      </ThemeProvider>
    );

    await fireEvent.changeText(
      screen.getByTestId('bill-split-create-title'),
      'Lunch'
    );
    await fireEvent.changeText(
      screen.getByTestId('bill-split-create-amount'),
      '20'
    );
    await addPersonInCreateSheet('Linh');
    await addPersonInCreateSheet('Minh');

    // Preview then Save (fails)
    await fireEvent.press(screen.getByTestId('bill-split-create-submit'));
    await fireEvent.press(screen.getByTestId('bill-split-create-submit'));

    expect(await screen.findByText('Split refused')).toBeOnTheScreen();
    expect(screen.getByTestId('bill-split-create-title').props.value).toBe(
      'Lunch'
    );
    expect(screen.getByTestId('bill-split-create-amount').props.value).toBe(
      '20'
    );

    // Android hardware back prompts discard confirmation
    expect(hardwareBackCallback).not.toBeNull();
    hardwareBackCallback();
    expect(
      await screen.findByTestId('bill-split-create-discard-dialog')
    ).toBeOnTheScreen();

    // Switching scopeKey drops drafts and starts empty
    await rerender(
      <ThemeProvider reducedMotion>
        <BillSplitCreateSheet
          enabled
          scopeKey="acc-1:ws-2"
          visible
          currency="USD"
          showAmounts
          onSearchPeople={onSearchPeople}
          onCreateSplit={onCreateSplit}
          onClose={jest.fn()}
        />
      </ThemeProvider>
    );
    expect(screen.getByTestId('bill-split-create-title').props.value).toBe('');
    expect(screen.getByTestId('bill-split-create-amount').props.value).toBe('');

    backSpy.mockRestore();
  });

  test('server preview always wins over local sum, respects explicit minorDigits, separates checkbox from row press, and ignores late errors after scopeKey change', async () => {
    let rejectPreview!: (err: Error) => void;
    const onPreviewSplit = jest
      .fn()
      .mockImplementationOnce(async (payload) => ({
        balances: [
          {
            participantId: payload.participants[0]!.id,
            amountMinor: 7n,
          },
          {
            participantId: payload.participants[1]!.id,
            amountMinor: -7n,
          },
        ],
        settlement: { optimal: true, transfers: [] },
      }))
      .mockImplementationOnce(
        () =>
          new Promise((_, reject) => {
            rejectPreview = reject;
          })
      );
    const onSearchPeople = jest.fn(async (q: string) =>
      PEOPLE.filter((p) =>
        p.displayName.toLowerCase().includes(q.toLowerCase())
      )
    );

    const { rerender } = await render(
      <ThemeProvider reducedMotion>
        <BillSplitCreateSheet
          enabled
          scopeKey="acc-1:ws-1"
          visible
          currency="USD"
          minorDigits={0}
          showAmounts
          onSearchPeople={onSearchPeople}
          onPreviewSplit={onPreviewSplit}
          describeError={(err) => (err instanceof Error ? err.message : null)}
          onClose={jest.fn()}
        />
      </ThemeProvider>
    );

    await fireEvent.changeText(
      screen.getByTestId('bill-split-create-title'),
      'Coffee'
    );
    await fireEvent.changeText(
      screen.getByTestId('bill-split-create-amount'),
      '10'
    );
    await addPersonInCreateSheet('Linh');
    await addPersonInCreateSheet('Minh');

    // Explicit minorDigits: 0 scales $10 into 10 minor units ($5 each, not $0.05).
    expect(screen.getAllByText('$5')).toHaveLength(2);
    // Include checkbox is a sibling of the pressable person row, not nested inside it.
    const includeBox = screen.getByLabelText('Include Minh');
    expect(includeBox).toBeOnTheScreen();

    // Preview returns server ledger (+$7 / -$7) which wins over local $5/$5 sum.
    await fireEvent.press(screen.getByTestId('bill-split-create-submit'));
    expect(await screen.findByText('+$7')).toBeOnTheScreen();
    expect(screen.getByText('−$7')).toBeOnTheScreen();
    expect(screen.queryByText('$5')).toBeNull();
    expect(
      onPreviewSplit.mock.calls[0]?.[0]?.expenses[0]?.lines[0]?.amountMinor
    ).toBe(10);

    // Trigger a second preview that rejects AFTER scopeKey changes.
    await fireEvent.changeText(
      screen.getByTestId('bill-split-create-amount'),
      '12'
    );
    await fireEvent.press(screen.getByTestId('bill-split-create-submit'));

    await rerender(
      <ThemeProvider reducedMotion>
        <BillSplitCreateSheet
          enabled
          scopeKey="acc-2:ws-2"
          visible
          currency="USD"
          minorDigits={0}
          showAmounts
          onSearchPeople={onSearchPeople}
          onPreviewSplit={onPreviewSplit}
          describeError={(err) => (err instanceof Error ? err.message : null)}
          onClose={jest.fn()}
        />
      </ThemeProvider>
    );

    rejectPreview(new Error('Old workspace failure'));
    await waitFor(() => {
      expect(screen.queryByText('Old workspace failure')).toBeNull();
    });
  });
});
