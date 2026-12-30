import React from 'react';
import { StyleSheet } from 'react-native';
import { act, fireEvent, render, within } from '@testing-library/react-native';
import { getMessages } from '../../l10n';
import { ThemeProvider } from '../../ui';
import { GuestProductListScreen } from './GuestProductListScreen';
import type { GuestEntryRecord } from './types';

function renderWithTheme(ui: React.ReactElement) {
  return render(<ThemeProvider>{ui}</ThemeProvider>);
}

const FINANCE_ENTRIES: readonly GuestEntryRecord[] = [
  {
    id: 'f-1',
    product: 'finance',
    title: 'Coffee',
    details: 'Morning espresso',
    amountMinor: -45000n,
    currency: 'VND',
    dateLabel: 'Dec 25',
  },
];

const TASK_ENTRIES: readonly GuestEntryRecord[] = [
  {
    id: 'tk-1',
    product: 'tasks',
    title: 'Pack bags',
    details: '',
    done: true,
  },
  {
    id: 'tk-2',
    product: 'tasks',
    title: 'Book tickets',
    details: '',
    done: false,
  },
];

describe('GuestProductListScreen', () => {
  it('renders formatted finance balances, hides start when timer runs, and confirms delete', async () => {
    const en = getMessages('en');
    const onDeleteEntry = jest.fn();
    const screen = await renderWithTheme(
      <GuestProductListScreen
        scopeKey="guest:default"
        product="finance"
        entries={FINANCE_ENTRIES}
        financeBalances={[{ currency: 'VND', minorTotal: -45000n }]}
        onCreateEntry={jest.fn()}
        onOpenEntry={jest.fn()}
        onDeleteEntry={onDeleteEntry}
      />
    );

    expect(screen.getByTestId('guest-balance-VND')).toBeTruthy();
    await fireEvent.press(screen.getByTestId('guest-entry-delete-f-1'));
    expect(onDeleteEntry).not.toHaveBeenCalled();
    expect(
      within(screen.getByTestId('guest-entry-delete-dialog')).getByText(
        'Coffee'
      )
    ).toBeTruthy();
    await fireEvent.press(
      within(screen.getByTestId('guest-entry-delete-dialog')).getByText(
        en.commonDelete
      )
    );
    expect(onDeleteEntry).toHaveBeenCalledWith('f-1');

    await screen.rerender(
      <ThemeProvider>
        <GuestProductListScreen
          scopeKey="guest:default"
          product="timer"
          entries={[
            {
              id: 't-1',
              product: 'timer',
              title: 'Focus',
              details: '',
              elapsedLabel: '00:12:04',
              isRunning: true,
            },
          ]}
          onCreateEntry={jest.fn()}
          onOpenEntry={jest.fn()}
          onStopTimer={jest.fn()}
        />
      </ThemeProvider>
    );
    expect(screen.queryByTestId('guest-product-create')).toBeNull();
    expect(screen.getByTestId('guest-timer-stop-t-1')).toBeTruthy();
  });

  it('renders completed tasks with strikethrough and open tasks without strikethrough', async () => {
    const screen = await renderWithTheme(
      <GuestProductListScreen
        scopeKey="guest:default"
        product="tasks"
        entries={TASK_ENTRIES}
        onCreateEntry={jest.fn()}
        onOpenEntry={jest.fn()}
        onToggleEntry={jest.fn()}
      />
    );

    const doneStyle = StyleSheet.flatten(
      screen.getByText('Pack bags').props.style
    );
    const openStyle = StyleSheet.flatten(
      screen.getByText('Book tickets').props.style
    );

    expect(doneStyle?.textDecorationLine).toBe('line-through');
    expect(openStyle?.textDecorationLine).toBeUndefined();
  });

  it('locks list actions during in-flight delete and shows storage error on failure without losing records', async () => {
    const en = getMessages('en');
    let rejectDelete!: (reason: Error) => void;
    const onCreateEntry = jest.fn();
    const onOpenEntry = jest.fn();
    const onDeleteEntry = jest.fn(
      () =>
        new Promise<void>((_, reject) => {
          rejectDelete = reject;
        })
    );

    const screen = await renderWithTheme(
      <GuestProductListScreen
        scopeKey="guest:default"
        product="finance"
        entries={FINANCE_ENTRIES}
        onCreateEntry={onCreateEntry}
        onOpenEntry={onOpenEntry}
        onDeleteEntry={onDeleteEntry}
      />
    );

    await fireEvent.press(screen.getByTestId('guest-entry-delete-f-1'));
    const dialog = screen.getByTestId('guest-entry-delete-dialog');
    await fireEvent.press(within(dialog).getByText(en.commonDelete));
    expect(onDeleteEntry).toHaveBeenCalledTimes(1);

    // While delete is in flight, create, row open, and cancel are locked
    expect(
      screen.getByTestId('guest-product-create').props.accessibilityState
        ?.disabled
    ).toBe(true);
    expect(
      screen.getByTestId('guest-entry-f-1').props.accessibilityState?.disabled
    ).toBe(true);
    await fireEvent.press(within(dialog).getByText(en.commonCancel));
    expect(screen.getByTestId('guest-entry-delete-dialog')).toBeTruthy();

    await act(async () => {
      rejectDelete(new Error('disk full'));
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(screen.getByTestId('guest-entry-delete-error')).toBeTruthy();
    expect(screen.getByText(en.guestStorageError)).toBeTruthy();
    expect(screen.getByTestId('guest-entry-f-1')).toBeTruthy();
  });

  it('resets search text and open delete dialog when scopeKey changes', async () => {
    const screen = await renderWithTheme(
      <GuestProductListScreen
        scopeKey="guest:1"
        product="finance"
        entries={FINANCE_ENTRIES}
        onCreateEntry={jest.fn()}
        onOpenEntry={jest.fn()}
        onDeleteEntry={jest.fn()}
      />
    );

    await fireEvent.changeText(
      screen.getByTestId('guest-product-search'),
      'Coffee'
    );
    await fireEvent.press(screen.getByTestId('guest-entry-delete-f-1'));
    expect(screen.getByTestId('guest-entry-delete-dialog')).toBeTruthy();

    await screen.rerender(
      <ThemeProvider>
        <GuestProductListScreen
          scopeKey="guest:2"
          product="finance"
          entries={FINANCE_ENTRIES}
          onCreateEntry={jest.fn()}
          onOpenEntry={jest.fn()}
          onDeleteEntry={jest.fn()}
        />
      </ThemeProvider>
    );

    expect(screen.getByTestId('guest-product-search').props.value).toBe('');
    expect(screen.queryByTestId('guest-entry-delete-dialog')).toBeNull();
  });
});
