import React from 'react';
import {
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { ThemeProvider } from '../../ui';
import type { FinanceExportFile, FinanceExportRow } from './reportTypes';
import { TransactionExportSheet } from './TransactionExportSheet';

const sampleRows: FinanceExportRow[] = [
  {
    taken_at: '2026-11-10',
    amount: '-42.5',
    transaction_type: 'expense',
    description: '=SUM(A1:A2)',
    wallet: 'Cash',
    category: 'Food',
    currency: 'USD',
  },
];

describe('TransactionExportSheet', () => {
  test('asks for confirmation when amounts are hidden, states file contents, and shares BOM-prefixed CSV', async () => {
    const onExportRows = jest.fn().mockResolvedValue(sampleRows);
    const onShareFile = jest.fn().mockResolvedValue(undefined);

    await render(
      <ThemeProvider reducedMotion>
        <TransactionExportSheet
          scopeKey="acc-1:ws-1"
          visible
          onClose={jest.fn()}
          canExport
          showAmounts={false}
          onExportRows={onExportRows}
          onShareFile={onShareFile}
        />
      </ThemeProvider>
    );

    expect(
      screen.getByTestId('finance-export-contents-notice')
    ).toBeOnTheScreen();

    await fireEvent.press(screen.getByTestId('finance-export-start'));
    expect(onExportRows).not.toHaveBeenCalled();
    expect(
      screen.getByTestId('finance-export-hidden-confirm-dialog')
    ).toBeOnTheScreen();

    // Confirm inside the dialog triggers export.
    const buttons = screen.getAllByText('Export transactions');
    await fireEvent.press(buttons[buttons.length - 1]!);

    await waitFor(() => {
      expect(screen.getByTestId('finance-export-ready')).toBeOnTheScreen();
    });
    expect(onExportRows).toHaveBeenCalledTimes(1);

    await fireEvent.press(screen.getByTestId('finance-export-share'));
    await waitFor(() => {
      expect(onShareFile).toHaveBeenCalledTimes(1);
    });
    const sharedFile = onShareFile.mock.calls[0]?.[0] as FinanceExportFile;
    expect(sharedFile.fileName).toBe('transactions.csv');
    expect(sharedFile.contentWithBom.startsWith('\uFEFF')).toBe(true);
    expect(sharedFile.content).toContain('"-42.5"');
    expect(sharedFile.content).toContain(`"'=SUM(A1:A2)"`);
  });

  test('exports directly without extra dialog when amounts are visible and prevents double-tap', async () => {
    let resolveRows!: (rows: readonly FinanceExportRow[]) => void;
    const onExportRows = jest.fn(
      () =>
        new Promise<readonly FinanceExportRow[]>((resolve) => {
          resolveRows = resolve;
        })
    );

    await render(
      <ThemeProvider reducedMotion>
        <TransactionExportSheet
          scopeKey="acc-1:ws-1"
          visible
          onClose={jest.fn()}
          canExport
          showAmounts
          onExportRows={onExportRows}
          onShareFile={jest.fn().mockResolvedValue(undefined)}
        />
      </ThemeProvider>
    );

    await fireEvent.press(screen.getByTestId('finance-export-start'));
    expect(screen.queryByTestId('finance-export-start')).toBeNull();
    expect(
      screen.queryByTestId('finance-export-hidden-confirm-dialog')
    ).toBeNull();
    expect(onExportRows).toHaveBeenCalledTimes(1);

    resolveRows(sampleRows);
    await waitFor(() => {
      expect(screen.getByTestId('finance-export-ready')).toBeOnTheScreen();
    });
  });

  test('refuses transfer-only filter, handles no-permission, offline, empty, and retry on error', async () => {
    const onExportRows = jest
      .fn()
      .mockRejectedValueOnce(new Error('network'))
      .mockResolvedValueOnce([]);

    const { rerender } = await render(
      <ThemeProvider reducedMotion>
        <TransactionExportSheet
          scopeKey="acc-1:ws-1"
          visible
          onClose={jest.fn()}
          canExport={false}
          showAmounts
          onExportRows={onExportRows}
          onShareFile={jest.fn().mockResolvedValue(undefined)}
        />
      </ThemeProvider>
    );
    expect(
      screen.getByTestId('finance-export-no-permission')
    ).toBeOnTheScreen();
    expect(screen.queryByTestId('finance-export-start')).toBeNull();

    await rerender(
      <ThemeProvider reducedMotion>
        <TransactionExportSheet
          scopeKey="acc-1:ws-1"
          visible
          onClose={jest.fn()}
          canExport
          filterKind="transfer"
          showAmounts
          onExportRows={onExportRows}
          onShareFile={jest.fn().mockResolvedValue(undefined)}
        />
      </ThemeProvider>
    );
    expect(screen.getByTestId('finance-export-refused')).toBeOnTheScreen();
    expect(screen.queryByTestId('finance-export-start')).toBeNull();

    await rerender(
      <ThemeProvider reducedMotion>
        <TransactionExportSheet
          scopeKey="acc-1:ws-1"
          visible
          onClose={jest.fn()}
          canExport
          offline
          showAmounts
          onExportRows={onExportRows}
          onShareFile={jest.fn().mockResolvedValue(undefined)}
        />
      </ThemeProvider>
    );
    expect(screen.getByTestId('finance-export-offline')).toBeOnTheScreen();

    await rerender(
      <ThemeProvider reducedMotion>
        <TransactionExportSheet
          scopeKey="acc-1:ws-1"
          visible
          onClose={jest.fn()}
          canExport
          showAmounts
          onExportRows={onExportRows}
          onShareFile={jest.fn().mockResolvedValue(undefined)}
        />
      </ThemeProvider>
    );

    await fireEvent.press(screen.getByTestId('finance-export-start'));
    await waitFor(() => {
      expect(screen.getByTestId('finance-export-error')).toBeOnTheScreen();
    });

    await fireEvent.press(screen.getByTestId('finance-export-start'));
    await waitFor(() => {
      expect(screen.getByTestId('finance-export-empty')).toBeOnTheScreen();
    });
  });

  test('resets exported file, closes sheet, and ignores late export result on scopeKey change', async () => {
    let resolveRows!: (rows: readonly FinanceExportRow[]) => void;
    const onExportRows = jest.fn(
      () =>
        new Promise<readonly FinanceExportRow[]>((resolve) => {
          resolveRows = resolve;
        })
    );
    const onClose = jest.fn();

    const { rerender } = await render(
      <ThemeProvider reducedMotion>
        <TransactionExportSheet
          scopeKey="acc-1:ws-1"
          visible
          onClose={onClose}
          canExport
          showAmounts
          onExportRows={onExportRows}
          onShareFile={jest.fn().mockResolvedValue(undefined)}
        />
      </ThemeProvider>
    );

    await fireEvent.press(screen.getByTestId('finance-export-start'));

    await rerender(
      <ThemeProvider reducedMotion>
        <TransactionExportSheet
          scopeKey="acc-2:ws-2"
          visible
          onClose={onClose}
          canExport
          showAmounts
          onExportRows={onExportRows}
          onShareFile={jest.fn().mockResolvedValue(undefined)}
        />
      </ThemeProvider>
    );

    expect(onClose).toHaveBeenCalledTimes(1);
    resolveRows(sampleRows);
    await waitFor(() => {
      expect(screen.queryByTestId('finance-export-ready')).toBeNull();
    });
  });

  test('closes hidden-amount confirm dialog when going offline or becoming refused', async () => {
    const onExportRows = jest.fn().mockResolvedValue(sampleRows);

    const { rerender } = await render(
      <ThemeProvider reducedMotion>
        <TransactionExportSheet
          scopeKey="acc-1:ws-1"
          visible
          onClose={jest.fn()}
          canExport
          showAmounts={false}
          onExportRows={onExportRows}
          onShareFile={jest.fn().mockResolvedValue(undefined)}
        />
      </ThemeProvider>
    );

    await fireEvent.press(screen.getByTestId('finance-export-start'));
    expect(
      screen.getByTestId('finance-export-hidden-confirm-dialog')
    ).toBeOnTheScreen();

    await rerender(
      <ThemeProvider reducedMotion>
        <TransactionExportSheet
          scopeKey="acc-1:ws-1"
          visible
          onClose={jest.fn()}
          canExport
          showAmounts={false}
          offline
          onExportRows={onExportRows}
          onShareFile={jest.fn().mockResolvedValue(undefined)}
        />
      </ThemeProvider>
    );

    expect(
      screen.queryByTestId('finance-export-hidden-confirm-dialog')
    ).toBeNull();
  });
});
