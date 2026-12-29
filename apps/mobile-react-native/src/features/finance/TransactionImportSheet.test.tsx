import React from 'react';
import {
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { ThemeProvider } from '../../ui';
import type {
  FinanceImportOutcome,
  FinancePickedFile,
  MoneyLoverImportRowPayload,
} from './reportTypes';
import { TransactionImportSheet } from './TransactionImportSheet';

const validTsv =
  'id\tdate\tcategory\tamount\tcurrency\tnote\twallet\n' +
  '1\t10/11/2026\tGroceries\t-15,50\tUSD\tApples\tCash\n' +
  '2\t11/11/2026\tSalary\t100.50\tUSD\tBonus\tCash\n';

const mixedTsv =
  'id\tdate\tcategory\tamount\tcurrency\tnote\twallet\n' +
  '1\t10/11/2026\tGroceries\t-15,50\tUSD\tApples\tCash\n' +
  '2\t31/02/2026\tGroceries\t-10\tUSD\tBad date\tCash\n' +
  '3\t12/11/2026\tFood\tabc\tUSD\tBad amount\tCash\n';

const wallets = [{ id: 'w-cash', name: 'Cash', currency: 'USD' }];

describe('TransactionImportSheet', () => {
  test('shows preview with valid count, names every unreadable row with its reason, masks hidden amounts, and saves nothing until every row is readable', async () => {
    const onPickFile = jest
      .fn<Promise<FinancePickedFile | null>, []>()
      .mockResolvedValue({
        name: 'money_lover.tsv',
        content: mixedTsv,
      });
    const onConfirmImport = jest
      .fn<
        Promise<FinanceImportOutcome>,
        [readonly MoneyLoverImportRowPayload[]]
      >()
      .mockResolvedValue({
        imported: 1,
        total: 1,
        errors: 0,
        savedRowNumbers: [2],
      });

    await render(
      <ThemeProvider reducedMotion>
        <TransactionImportSheet
          scopeKey="acc-1:ws-1"
          visible
          onClose={jest.fn()}
          canManageFinance
          wallets={wallets}
          showAmounts={false}
          onPickFile={onPickFile}
          onConfirmImport={onConfirmImport}
        />
      </ThemeProvider>
    );

    await fireEvent.press(screen.getByTestId('finance-import-pick-file'));

    await waitFor(() => {
      expect(
        screen.getByTestId('finance-import-preview-card')
      ).toBeOnTheScreen();
    });

    // Nothing is saved before confirmation.
    expect(onConfirmImport).not.toHaveBeenCalled();

    // Every unreadable row is named with its reason.
    expect(
      screen.getByTestId('finance-import-invalid-row-3')
    ).toHaveTextContent('Row 3: Invalid date (use DD/MM/YYYY)');
    expect(
      screen.getByTestId('finance-import-invalid-row-4')
    ).toHaveTextContent('Row 4: Invalid amount for this currency');

    // Hidden amounts remain masked in preview and accessibility labels.
    expect(
      screen.getByTestId('finance-import-preview-row-2')
    ).toBeOnTheScreen();
    expect(screen.queryByText('−$15.50')).toBeNull();
    expect(screen.getAllByLabelText('Hidden amount').length).toBeGreaterThan(0);

    await fireEvent.press(screen.getByTestId('finance-import-confirm'));
    expect(onConfirmImport).not.toHaveBeenCalled();

    // The corrected file is saved, with exact amounts.
    onPickFile.mockResolvedValue({
      name: 'money_lover.tsv',
      content: validTsv,
    });
    await fireEvent.press(screen.getByTestId('finance-import-pick-file'));
    await waitFor(() => {
      expect(screen.queryByTestId('finance-import-invalid-rows')).toBeNull();
    });
    await fireEvent.press(screen.getByTestId('finance-import-confirm'));
    await waitFor(() => {
      expect(onConfirmImport).toHaveBeenCalledTimes(1);
    });
    expect(
      onConfirmImport.mock.calls[0]?.[0]?.map((row) => row.amount)
    ).toEqual(['-15.5', '100.5']);
    // Payload is clean JSON-serializable server rows with no BigInt or rowNumber.
    const submitted = onConfirmImport.mock.calls[0]?.[0];
    expect(() => JSON.stringify(submitted)).not.toThrow();
    expect(Object.keys(submitted![0]!).sort()).toEqual([
      'amount',
      'category',
      'currency',
      'date',
      'id',
      'note',
      'wallet',
    ]);
  });

  test('second tap never imports twice and partial failure reports exact saved and failed rows', async () => {
    let resolveImport!: (outcome: FinanceImportOutcome) => void;
    const onPickFile = jest.fn().mockResolvedValue({
      name: 'export.tsv',
      content: validTsv,
    });
    const onConfirmImport = jest.fn(
      () =>
        new Promise<FinanceImportOutcome>((resolve) => {
          resolveImport = resolve;
        })
    );

    await render(
      <ThemeProvider reducedMotion>
        <TransactionImportSheet
          scopeKey="acc-1:ws-1"
          visible
          onClose={jest.fn()}
          canManageFinance
          wallets={wallets}
          showAmounts
          onPickFile={onPickFile}
          onConfirmImport={onConfirmImport}
        />
      </ThemeProvider>
    );

    await fireEvent.press(screen.getByTestId('finance-import-pick-file'));
    await waitFor(() => {
      expect(
        screen.getByTestId('finance-import-preview-card')
      ).toBeOnTheScreen();
    });

    // Rapid double tap only submits once.
    await fireEvent.press(screen.getByTestId('finance-import-confirm'));
    await fireEvent.press(screen.getByTestId('finance-import-confirm'));
    expect(onConfirmImport).toHaveBeenCalledTimes(1);

    resolveImport({
      imported: 1,
      total: 2,
      errors: 1,
      savedRowNumbers: [2],
      failedRows: [{ rowNumber: 3, reason: 'Duplicate transaction' }],
    });

    await waitFor(() => {
      expect(
        screen.getByTestId('finance-import-partial-details')
      ).toBeOnTheScreen();
    });
    expect(screen.getByText('Saved rows: 2')).toBeOnTheScreen();
    expect(screen.getByTestId('finance-import-failed-row-3')).toHaveTextContent(
      'Row 3: Duplicate transaction'
    );

    // Confirm stays locked after completion.
    await fireEvent.press(screen.getByTestId('finance-import-confirm'));
    expect(onConfirmImport).toHaveBeenCalledTimes(1);
  });

  test('blocks confirm on wallet currency mismatch, locks confirm on uncertain failure while preserving file', async () => {
    const onConfirmImport = jest
      .fn()
      .mockRejectedValue(new Error('stream timeout'));
    const onPickFile = jest.fn().mockResolvedValue({
      name: 'mismatch.tsv',
      content: validTsv,
    });

    const { rerender } = await render(
      <ThemeProvider reducedMotion>
        <TransactionImportSheet
          scopeKey="acc-1:ws-1"
          visible
          onClose={jest.fn()}
          canManageFinance
          wallets={[{ id: 'w-vnd', name: 'Cash', currency: 'VND' }]}
          onPickFile={onPickFile}
          onConfirmImport={onConfirmImport}
        />
      </ThemeProvider>
    );

    await fireEvent.press(screen.getByTestId('finance-import-pick-file'));
    await waitFor(() => {
      expect(
        screen.getByTestId('finance-import-wallet-mismatch')
      ).toBeOnTheScreen();
    });
    await fireEvent.press(screen.getByTestId('finance-import-confirm'));
    expect(onConfirmImport).not.toHaveBeenCalled();

    // Now test matching wallet with uncertain server timeout.
    await rerender(
      <ThemeProvider reducedMotion>
        <TransactionImportSheet
          scopeKey="acc-1:ws-2"
          visible
          onClose={jest.fn()}
          canManageFinance
          wallets={wallets}
          onPickFile={onPickFile}
          onConfirmImport={onConfirmImport}
        />
      </ThemeProvider>
    );

    await fireEvent.press(screen.getByTestId('finance-import-pick-file'));
    await waitFor(() => {
      expect(
        screen.getByTestId('finance-import-preview-card')
      ).toBeOnTheScreen();
    });

    await fireEvent.press(screen.getByTestId('finance-import-confirm'));
    await waitFor(() => {
      expect(screen.getByTestId('finance-import-uncertain')).toBeOnTheScreen();
    });
    expect(
      screen.getByTestId('finance-import-selected-file')
    ).toHaveTextContent('mismatch.tsv');
    await fireEvent.press(screen.getByTestId('finance-import-confirm'));
    expect(onConfirmImport).toHaveBeenCalledTimes(1);
  });

  test('enforces no-permission, offline disable, and clears chosen file when scopeKey changes', async () => {
    const onClose = jest.fn();
    const onPickFile = jest.fn().mockResolvedValue({
      name: 'export.tsv',
      content: validTsv,
    });

    const { rerender } = await render(
      <ThemeProvider reducedMotion>
        <TransactionImportSheet
          scopeKey="acc-1:ws-1"
          visible
          onClose={onClose}
          canManageFinance={false}
          onPickFile={onPickFile}
          onConfirmImport={jest.fn()}
        />
      </ThemeProvider>
    );

    expect(
      screen.getByTestId('finance-import-no-permission')
    ).toBeOnTheScreen();
    expect(screen.queryByTestId('finance-import-pick-file')).toBeNull();
    expect(screen.queryByTestId('finance-import-confirm')).toBeNull();

    await rerender(
      <ThemeProvider reducedMotion>
        <TransactionImportSheet
          scopeKey="acc-1:ws-1"
          visible
          onClose={onClose}
          canManageFinance
          offline
          wallets={wallets}
          onPickFile={onPickFile}
          onConfirmImport={jest.fn()}
        />
      </ThemeProvider>
    );

    expect(
      screen.getByTestId('finance-import-offline-banner')
    ).toBeOnTheScreen();
    await fireEvent.press(screen.getByTestId('finance-import-pick-file'));
    await waitFor(() => {
      expect(screen.getByText('export.tsv')).toBeOnTheScreen();
    });

    // Switching scopeKey closes sheet and drops the chosen file.
    await rerender(
      <ThemeProvider reducedMotion>
        <TransactionImportSheet
          scopeKey="acc-2:ws-2"
          visible
          onClose={onClose}
          canManageFinance
          wallets={wallets}
          onPickFile={onPickFile}
          onConfirmImport={jest.fn()}
        />
      </ThemeProvider>
    );

    expect(onClose).toHaveBeenCalledTimes(1);
    expect(screen.queryByText('export.tsv')).toBeNull();
  });

  test('partial import without per-row details shows saved count, never says no rows saved, and hides preview', async () => {
    const onPickFile = jest.fn().mockResolvedValue({
      name: 'batch.tsv',
      content: validTsv,
    });
    const onConfirmImport = jest.fn().mockResolvedValue({
      imported: 500,
      total: 1000,
      errors: 1,
    });

    await render(
      <ThemeProvider reducedMotion>
        <TransactionImportSheet
          scopeKey="acc-1:ws-1"
          visible
          onClose={jest.fn()}
          canManageFinance
          wallets={wallets}
          showAmounts
          onPickFile={onPickFile}
          onConfirmImport={onConfirmImport}
        />
      </ThemeProvider>
    );

    await fireEvent.press(screen.getByTestId('finance-import-pick-file'));
    await waitFor(() => {
      expect(
        screen.getByTestId('finance-import-preview-card')
      ).toBeOnTheScreen();
    });

    await fireEvent.press(screen.getByTestId('finance-import-confirm'));
    await waitFor(() => {
      expect(
        screen.getByTestId('finance-import-result-banner')
      ).toBeOnTheScreen();
    });

    expect(
      screen.getByText('500 of 1000 transactions imported')
    ).toBeOnTheScreen();
    expect(screen.queryByText('No rows were saved.')).toBeNull();
    expect(screen.queryByTestId('finance-import-preview-card')).toBeNull();
  });

  test('re-validates wallet matching automatically when wallets load after file pick', async () => {
    const onPickFile = jest.fn().mockResolvedValue({
      name: 'export.tsv',
      content: validTsv,
    });
    const onConfirmImport = jest.fn().mockResolvedValue({
      imported: 2,
      total: 2,
      errors: 0,
    });

    const { rerender } = await render(
      <ThemeProvider reducedMotion>
        <TransactionImportSheet
          scopeKey="acc-1:ws-1"
          visible
          onClose={jest.fn()}
          canManageFinance
          wallets={[]}
          showAmounts
          onPickFile={onPickFile}
          onConfirmImport={onConfirmImport}
        />
      </ThemeProvider>
    );

    await fireEvent.press(screen.getByTestId('finance-import-pick-file'));
    await waitFor(() => {
      expect(
        screen.getByTestId('finance-import-wallet-mismatch')
      ).toBeOnTheScreen();
    });
    await fireEvent.press(screen.getByTestId('finance-import-confirm'));
    expect(onConfirmImport).not.toHaveBeenCalled();

    // Wallets finish loading: mismatch clears and confirm works without re-picking.
    await rerender(
      <ThemeProvider reducedMotion>
        <TransactionImportSheet
          scopeKey="acc-1:ws-1"
          visible
          onClose={jest.fn()}
          canManageFinance
          wallets={wallets}
          showAmounts
          onPickFile={onPickFile}
          onConfirmImport={onConfirmImport}
        />
      </ThemeProvider>
    );

    expect(screen.queryByTestId('finance-import-wallet-mismatch')).toBeNull();
    await fireEvent.press(screen.getByTestId('finance-import-confirm'));
    await waitFor(() => {
      expect(onConfirmImport).toHaveBeenCalledTimes(1);
    });
  });
});
