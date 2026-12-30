import React from 'react';
import { BackHandler } from 'react-native';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { ThemeProvider } from '../../ui';
import { BoardSortSheet } from './BoardSortSheet';
import { DEFAULT_BOARD_DETAIL_SORT } from './boardFormTypes';

describe('BoardSortSheet', () => {
  test('applies and closes immediately on option tap, matching Flutter', async () => {
    const onApply = jest.fn();
    const onClose = jest.fn();

    const { rerender } = await render(
      <ThemeProvider reducedMotion>
        <BoardSortSheet
          visible
          scopeKey="acc-1:ws-1"
          boardId="b-1"
          value={DEFAULT_BOARD_DETAIL_SORT}
          onApply={onApply}
          onClose={onClose}
        />
      </ThemeProvider>
    );

    // No Apply/Clear footer buttons: tapping an option applies at once.
    expect(screen.queryByTestId('board-sort-apply')).toBeNull();
    expect(screen.queryByTestId('board-sort-clear')).toBeNull();
    expect(
      screen.getByTestId('board-sort-dir-priority-desc')
    ).toBeOnTheScreen();

    // Tapping a different field selects it ascending and closes immediately.
    await fireEvent.press(screen.getByTestId('board-sort-option-name'));
    expect(onApply).toHaveBeenCalledTimes(1);
    expect(onApply).toHaveBeenCalledWith({ field: 'name', ascending: true });
    expect(onClose).toHaveBeenCalledTimes(1);

    // Reopen with name ascending: tapping name again flips to descending and closes.
    await rerender(
      <ThemeProvider reducedMotion>
        <BoardSortSheet
          visible
          scopeKey="acc-1:ws-1"
          boardId="b-1"
          value={{ field: 'name', ascending: true }}
          onApply={onApply}
          onClose={onClose}
        />
      </ThemeProvider>
    );

    expect(screen.getByTestId('board-sort-dir-name-asc')).toBeOnTheScreen();
    await fireEvent.press(screen.getByTestId('board-sort-option-name'));
    expect(onApply).toHaveBeenCalledTimes(2);
    expect(onApply).toHaveBeenLastCalledWith({
      field: 'name',
      ascending: false,
    });
    expect(onClose).toHaveBeenCalledTimes(2);

    // Closing via header Close applies nothing.
    await fireEvent.press(screen.getAllByLabelText('Close')[0]!);
    expect(onApply).toHaveBeenCalledTimes(2);
    expect(onClose).toHaveBeenCalledTimes(3);
  });

  test('closes without applying on Android back press', async () => {
    const listeners: (() => boolean)[] = [];
    const addListenerSpy = jest
      .spyOn(BackHandler, 'addEventListener')
      .mockImplementation((_event, handler) => {
        const listener = () =>
          handler({ type: 'hardwareBackPress', timeStamp: 1 }) ?? false;
        listeners.push(listener);
        return {
          remove: () => {
            const idx = listeners.indexOf(listener);
            if (idx >= 0) listeners.splice(idx, 1);
          },
        };
      });

    const onApply = jest.fn();
    const onClose = jest.fn();

    await render(
      <ThemeProvider reducedMotion>
        <BoardSortSheet
          visible
          scopeKey="acc-1:ws-1"
          boardId="b-1"
          value={DEFAULT_BOARD_DETAIL_SORT}
          onApply={onApply}
          onClose={onClose}
        />
      </ThemeProvider>
    );

    await act(async () => {
      listeners[listeners.length - 1]?.();
    });

    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onApply).not.toHaveBeenCalled();
    addListenerSpy.mockRestore();
  });

  test('closes when scopeKey or boardId changes', async () => {
    const onClose = jest.fn();

    const { rerender } = await render(
      <ThemeProvider reducedMotion>
        <BoardSortSheet
          visible
          scopeKey="acc-1:ws-1"
          boardId="b-1"
          value={{ field: 'name', ascending: true }}
          onApply={jest.fn()}
          onClose={onClose}
        />
      </ThemeProvider>
    );

    expect(screen.getByTestId('board-sort-dir-name-asc')).toBeOnTheScreen();

    await rerender(
      <ThemeProvider reducedMotion>
        <BoardSortSheet
          visible
          scopeKey="acc-1:ws-2"
          boardId="b-1"
          value={{ field: 'name', ascending: true }}
          onApply={jest.fn()}
          onClose={onClose}
        />
      </ThemeProvider>
    );
    expect(onClose).toHaveBeenCalledTimes(1);

    await rerender(
      <ThemeProvider reducedMotion>
        <BoardSortSheet
          visible
          scopeKey="acc-1:ws-2"
          boardId="b-2"
          value={{ field: 'name', ascending: true }}
          onApply={jest.fn()}
          onClose={onClose}
        />
      </ThemeProvider>
    );
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  test('renders loading, empty, error with retry, offline, no-permission, and Vietnamese locale', async () => {
    const onRetry = jest.fn();

    const { rerender } = await render(
      <ThemeProvider reducedMotion>
        <BoardSortSheet
          visible
          scopeKey="acc-1:ws-1"
          boardId="b-1"
          value={DEFAULT_BOARD_DETAIL_SORT}
          status="loading"
          onApply={jest.fn()}
          onClose={jest.fn()}
        />
      </ThemeProvider>
    );
    expect(screen.queryByTestId('board-sort-option-name')).toBeNull();

    await rerender(
      <ThemeProvider reducedMotion>
        <BoardSortSheet
          visible
          scopeKey="acc-1:ws-1"
          boardId="b-1"
          value={DEFAULT_BOARD_DETAIL_SORT}
          status="error"
          onRetry={onRetry}
          onApply={jest.fn()}
          onClose={jest.fn()}
        />
      </ThemeProvider>
    );
    await fireEvent.press(screen.getByText('Retry'));
    expect(onRetry).toHaveBeenCalledTimes(1);

    await rerender(
      <ThemeProvider reducedMotion>
        <BoardSortSheet
          visible
          scopeKey="acc-1:ws-1"
          boardId="b-1"
          value={DEFAULT_BOARD_DETAIL_SORT}
          status="empty"
          onApply={jest.fn()}
          onClose={jest.fn()}
        />
      </ThemeProvider>
    );
    expect(screen.getByTestId('board-sort-empty')).toBeOnTheScreen();

    await rerender(
      <ThemeProvider reducedMotion>
        <BoardSortSheet
          visible
          scopeKey="acc-1:ws-1"
          boardId="b-1"
          value={DEFAULT_BOARD_DETAIL_SORT}
          status="ready"
          offline
          onApply={jest.fn()}
          onClose={jest.fn()}
        />
      </ThemeProvider>
    );
    expect(screen.getByTestId('board-sort-offline-banner')).toBeOnTheScreen();

    await rerender(
      <ThemeProvider reducedMotion>
        <BoardSortSheet
          visible
          scopeKey="acc-1:ws-1"
          boardId="b-1"
          value={DEFAULT_BOARD_DETAIL_SORT}
          canView={false}
          onApply={jest.fn()}
          onClose={jest.fn()}
        />
      </ThemeProvider>
    );
    expect(screen.getByText('Boards')).toBeOnTheScreen();
    expect(screen.getByText('Access restricted')).toBeOnTheScreen();
    expect(screen.queryByTestId('board-sort-option-name')).toBeNull();

    await rerender(
      <ThemeProvider reducedMotion>
        <BoardSortSheet
          visible
          scopeKey="acc-1:ws-1"
          boardId="b-1"
          value={DEFAULT_BOARD_DETAIL_SORT}
          canView
          locale="vi"
          onApply={jest.fn()}
          onClose={jest.fn()}
        />
      </ThemeProvider>
    );
    expect(screen.getByText('Sắp xếp theo')).toBeOnTheScreen();
    expect(screen.getByText('Tiêu đề')).toBeOnTheScreen();
  });
});
