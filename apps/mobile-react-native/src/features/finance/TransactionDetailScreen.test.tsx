import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { ThemeProvider } from '../../ui';
import { TransactionDetailScreen } from './TransactionDetailScreen';
import type { FinanceTransaction } from './types';

const tx: FinanceTransaction = {
  id: 'tx-9',
  walletId: 'w-1',
  walletName: 'Checking',
  currency: 'USD',
  amount: '-48.75',
  kind: 'expense',
  categoryName: 'Dinner',
  description: 'Team noodles',
  takenAtLabel: 'Dec 25, 2026',
  dateGroupKey: '2026-12-25',
  dateGroupLabel: 'Dec 25, 2026',
  reportOptIn: true,
  tags: [{ id: 'tag-1', name: 'Work Travel', tone: 'blue' }],
};

describe('TransactionDetailScreen', () => {
  test('renders details, toggles report opt-in, edits, and confirms delete', async () => {
    const onEdit = jest.fn();
    const onDelete = jest.fn();
    const onToggleReportOptIn = jest.fn();

    await render(
      <ThemeProvider reducedMotion>
        <TransactionDetailScreen
          status="ready"
          transaction={tx}
          showAmounts
          onToggleAmounts={jest.fn()}
          onEdit={onEdit}
          onToggleReportOptIn={onToggleReportOptIn}
          onDelete={onDelete}
        />
      </ThemeProvider>
    );

    expect(screen.getByText('\u2212$48.75')).toBeOnTheScreen();
    expect(screen.getByText('Team noodles')).toBeOnTheScreen();
    expect(screen.getByText('Work Travel')).toBeOnTheScreen();

    await fireEvent.press(screen.getByTestId('tx-detail-edit'));
    expect(onEdit).toHaveBeenCalledTimes(1);

    await fireEvent.press(screen.getByTestId('tx-detail-report-opt-in'));
    expect(onToggleReportOptIn).toHaveBeenCalledWith(false);

    await fireEvent.press(screen.getByTestId('tx-detail-delete'));
    expect(onDelete).not.toHaveBeenCalled();
    await fireEvent.press(screen.getByText('Delete'));
    expect(onDelete).toHaveBeenCalledTimes(1);
  });

  test('keeps saved transaction visible while offline', async () => {
    await render(
      <ThemeProvider reducedMotion>
        <TransactionDetailScreen
          status="ready"
          offline
          transaction={tx}
          showAmounts
          onToggleAmounts={jest.fn()}
        />
      </ThemeProvider>
    );

    expect(screen.getByTestId('screen-offline-banner')).toBeOnTheScreen();
    expect(screen.getByText('Team noodles')).toBeOnTheScreen();
  });

  test('locks async transaction delete against double confirmation', async () => {
    let resolveDelete!: () => void;
    const onDelete = jest.fn(
      () =>
        new Promise<void>((resolve) => {
          resolveDelete = resolve;
        })
    );

    await render(
      <ThemeProvider reducedMotion>
        <TransactionDetailScreen
          status="ready"
          transaction={tx}
          showAmounts
          onToggleAmounts={jest.fn()}
          onDelete={onDelete}
        />
      </ThemeProvider>
    );

    await fireEvent.press(screen.getByTestId('tx-detail-delete'));
    await fireEvent.press(screen.getByText('Delete'));
    await fireEvent.press(screen.getByText('Delete'));
    expect(onDelete).toHaveBeenCalledTimes(1);

    await act(async () => {
      resolveDelete();
      await Promise.resolve();
    });
  });
});
