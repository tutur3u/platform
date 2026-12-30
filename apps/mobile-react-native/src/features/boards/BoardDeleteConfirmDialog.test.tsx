import React from 'react';
import { BackHandler } from 'react-native';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { ThemeProvider } from '../../ui';
import { BoardDeleteConfirmDialog } from './BoardDeleteConfirmDialog';
import type { BoardSummary } from './types';

const activeBoard: BoardSummary = {
  id: 'board-1',
  name: 'Release Roadmap',
};

const trashedBoard: BoardSummary = {
  id: 'board-2',
  name: 'Legacy Sprint',
  recentlyDeleted: true,
};

describe('BoardDeleteConfirmDialog', () => {
  test('asks with the board name, offers moving to trash first, and never preselects delete forever', async () => {
    const onMoveToTrash = jest.fn(() => Promise.resolve());
    const onDeleteForever = jest.fn(() => Promise.resolve());
    const onClose = jest.fn();

    await render(
      <ThemeProvider reducedMotion>
        <BoardDeleteConfirmDialog
          scopeKey="user-1::ws-1"
          visible
          mode="permanent"
          board={activeBoard}
          canMoveToTrash
          canDeleteForever
          onMoveToTrash={onMoveToTrash}
          onDeleteForever={onDeleteForever}
          onClose={onClose}
        />
      </ThemeProvider>
    );

    expect(
      screen.getByText('Delete "Release Roadmap" forever?')
    ).toBeOnTheScreen();
    expect(screen.getByTestId('board-delete-move-to-trash')).toBeOnTheScreen();
    expect(screen.getByTestId('board-delete-confirm-forever')).toBeDisabled();

    await fireEvent.press(screen.getByTestId('board-delete-confirm-forever'));
    expect(onDeleteForever).not.toHaveBeenCalled();

    await fireEvent.press(screen.getByTestId('board-delete-move-to-trash'));
    expect(onMoveToTrash).toHaveBeenCalledWith(activeBoard);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  test('requires explicit opt-in, locks double tap, and keeps dialog open with inline error on failure', async () => {
    let rejectDelete!: (error: Error) => void;
    const onDeleteForever = jest
      .fn<Promise<void>, [BoardSummary]>()
      .mockImplementationOnce(
        () =>
          new Promise<void>((_, reject) => {
            rejectDelete = reject;
          })
      )
      .mockResolvedValueOnce(undefined);
    const onClose = jest.fn();

    await render(
      <ThemeProvider reducedMotion>
        <BoardDeleteConfirmDialog
          scopeKey="user-1::ws-1"
          visible
          mode="permanent"
          board={trashedBoard}
          canDeleteForever
          canRestore
          onDeleteForever={onDeleteForever}
          onRestore={jest.fn()}
          onClose={onClose}
        />
      </ThemeProvider>
    );

    expect(
      screen.getByText('Delete "Legacy Sprint" forever?')
    ).toBeOnTheScreen();
    expect(screen.queryByTestId('board-delete-move-to-trash')).toBeNull();
    expect(screen.getByTestId('board-delete-restore')).toBeOnTheScreen();
    expect(screen.getByTestId('board-delete-confirm-forever')).toBeDisabled();

    await fireEvent.press(screen.getByTestId('board-delete-permanent-check'));
    expect(
      screen.getByTestId('board-delete-confirm-forever')
    ).not.toBeDisabled();

    await fireEvent.press(screen.getByTestId('board-delete-confirm-forever'));
    await fireEvent.press(screen.getByTestId('board-delete-confirm-forever'));
    expect(onDeleteForever).toHaveBeenCalledTimes(1);

    await act(async () => {
      rejectDelete(new Error('Server unavailable'));
      await Promise.resolve();
    });

    expect(screen.getByTestId('board-delete-error')).toBeOnTheScreen();
    expect(screen.getByText('Server unavailable')).toBeOnTheScreen();
    expect(onClose).not.toHaveBeenCalled();

    await fireEvent.press(screen.getByTestId('board-delete-confirm-forever'));
    expect(onDeleteForever).toHaveBeenCalledTimes(2);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  test('gates every action by permission and hides board name when no permission is granted', async () => {
    const { rerender } = await render(
      <ThemeProvider reducedMotion>
        <BoardDeleteConfirmDialog
          scopeKey="user-1::ws-1"
          visible
          mode="permanent"
          board={activeBoard}
          canMoveToTrash={false}
          canDeleteForever={false}
          onMoveToTrash={jest.fn()}
          onDeleteForever={jest.fn()}
          onClose={jest.fn()}
        />
      </ThemeProvider>
    );

    expect(screen.getByTestId('board-delete-no-permission')).toBeOnTheScreen();
    expect(screen.getByText('Boards')).toBeOnTheScreen();
    expect(screen.queryByText(/Release Roadmap/)).toBeNull();
    expect(screen.queryByTestId('board-delete-move-to-trash')).toBeNull();
    expect(screen.queryByTestId('board-delete-confirm-forever')).toBeNull();

    await rerender(
      <ThemeProvider reducedMotion>
        <BoardDeleteConfirmDialog
          scopeKey="user-1::ws-1"
          visible
          mode="permanent"
          board={activeBoard}
          offline
          canMoveToTrash
          canRestore
          canDeleteForever={false}
          onMoveToTrash={jest.fn()}
          onRestore={jest.fn()}
          onDeleteForever={jest.fn()}
          onClose={jest.fn()}
        />
      </ThemeProvider>
    );

    // Without permanent-delete permission, shows nothing of the record.
    expect(screen.getByTestId('board-delete-no-permission')).toBeOnTheScreen();
    expect(screen.getByText('Boards')).toBeOnTheScreen();
    expect(screen.queryByText(/Release Roadmap/)).toBeNull();
    expect(screen.queryByTestId('board-delete-permanent-warning')).toBeNull();
    expect(screen.queryByTestId('board-delete-move-to-trash')).toBeNull();
    expect(screen.queryByTestId('board-delete-confirm-forever')).toBeNull();
  });

  test('closes and resets when target board id changes while open', async () => {
    const onClose = jest.fn();
    const { rerender } = await render(
      <ThemeProvider reducedMotion>
        <BoardDeleteConfirmDialog
          scopeKey="user-1::ws-1"
          visible
          mode="permanent"
          board={activeBoard}
          canDeleteForever
          onDeleteForever={jest.fn()}
          onClose={onClose}
        />
      </ThemeProvider>
    );

    await fireEvent.press(screen.getByTestId('board-delete-permanent-check'));
    expect(
      screen.getByTestId('board-delete-confirm-forever')
    ).not.toBeDisabled();

    await rerender(
      <ThemeProvider reducedMotion>
        <BoardDeleteConfirmDialog
          scopeKey="user-1::ws-1"
          visible
          mode="permanent"
          board={trashedBoard}
          canDeleteForever
          onDeleteForever={jest.fn()}
          onClose={onClose}
        />
      </ThemeProvider>
    );

    expect(onClose).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('board-delete-confirm-forever')).toBeDisabled();
  });

  test('resets confirmation, closes, and ignores late responses when scopeKey changes', async () => {
    let resolveDelete!: () => void;
    const onDeleteForever = jest.fn(
      () =>
        new Promise<void>((resolve) => {
          resolveDelete = resolve;
        })
    );
    const onClose = jest.fn();

    const { rerender } = await render(
      <ThemeProvider reducedMotion>
        <BoardDeleteConfirmDialog
          scopeKey="user-1::ws-1"
          visible
          mode="permanent"
          board={trashedBoard}
          canDeleteForever
          onDeleteForever={onDeleteForever}
          onClose={onClose}
        />
      </ThemeProvider>
    );

    await fireEvent.press(screen.getByTestId('board-delete-permanent-check'));
    await fireEvent.press(screen.getByTestId('board-delete-confirm-forever'));
    expect(onDeleteForever).toHaveBeenCalledTimes(1);

    await rerender(
      <ThemeProvider reducedMotion>
        <BoardDeleteConfirmDialog
          scopeKey="user-1::ws-2"
          visible
          mode="permanent"
          board={trashedBoard}
          canDeleteForever
          onDeleteForever={onDeleteForever}
          onClose={onClose}
        />
      </ThemeProvider>
    );

    expect(onClose).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('board-delete-confirm-forever')).toBeDisabled();

    await act(async () => {
      resolveDelete();
      await Promise.resolve();
    });

    expect(onClose).toHaveBeenCalledTimes(1);
  });

  test('supports soft trash confirmation and Android hardware back', async () => {
    const addSpy = jest.spyOn(BackHandler, 'addEventListener');
    const onMoveToTrash = jest.fn(() => Promise.resolve());
    const onClose = jest.fn();

    await render(
      <ThemeProvider reducedMotion>
        <BoardDeleteConfirmDialog
          scopeKey="user-1::ws-1"
          visible
          mode="trash"
          board={{ id: 'board-3', name: null }}
          canMoveToTrash
          onMoveToTrash={onMoveToTrash}
          onClose={onClose}
        />
      </ThemeProvider>
    );

    expect(
      screen.getByText('Move "Untitled board" to trash?')
    ).toBeOnTheScreen();
    expect(addSpy).toHaveBeenCalledWith(
      'hardwareBackPress',
      expect.any(Function)
    );

    const backHandler = addSpy.mock.calls.at(-1)?.[1];
    await act(async () => {
      backHandler?.({ type: 'hardwareBackPress', timeStamp: 1 });
    });
    expect(onClose).toHaveBeenCalledTimes(1);

    addSpy.mockRestore();
  });
});
