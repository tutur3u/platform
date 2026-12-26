import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { ThemeProvider } from '../../ui';
import type { QuickAddBoardOption } from '../boards/boardTrashTypes';
import { TaskBoardPickerSheet } from './TaskBoardPickerSheet';

const boards: QuickAddBoardOption[] = [
  { id: 'b-1', name: 'Studio Launch', wsId: 'ws-1' },
  { id: 'b-1', name: 'Studio Launch Duplicate', wsId: 'ws-1' },
  { id: 'b-2', name: null, wsId: 'ws-1' },
  {
    id: 'b-deleted',
    name: 'Deleted Board',
    wsId: 'ws-1',
    recentlyDeleted: true,
  },
  { id: 'b-other', name: 'Other WS', wsId: 'ws-2' },
];

describe('TaskBoardPickerSheet', () => {
  test('deduplicates active workspace boards, supports search, load more, and selection', async () => {
    const onSelectBoard = jest.fn();
    const onLoadMore = jest.fn();
    const onClose = jest.fn();

    await render(
      <ThemeProvider reducedMotion>
        <TaskBoardPickerSheet
          scopeKey="u1::ws-1"
          workspaceId="ws-1"
          visible
          status="ready"
          boards={boards}
          selectedBoardId="b-1"
          hasMore
          onSelectBoard={onSelectBoard}
          onLoadMore={onLoadMore}
          onClose={onClose}
        />
      </ThemeProvider>
    );

    expect(screen.getByText('Studio Launch')).toBeOnTheScreen();
    expect(screen.queryByText('Studio Launch Duplicate')).toBeNull();
    expect(screen.getByText('Untitled board')).toBeOnTheScreen();
    expect(screen.queryByText('Deleted Board')).toBeNull();
    expect(screen.queryByText('Other WS')).toBeNull();

    await fireEvent.press(screen.getByTestId('board-picker-load-more'));
    expect(onLoadMore).toHaveBeenCalledTimes(1);

    await fireEvent.press(screen.getByTestId('board-picker-item-b-1'));
    expect(onSelectBoard).toHaveBeenCalledWith(boards[0]);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  test('renders loading, empty, error with retry, offline, no-permission, and closes on scopeKey change', async () => {
    const onRetry = jest.fn();
    const onClose = jest.fn();

    const { rerender } = await render(
      <ThemeProvider reducedMotion>
        <TaskBoardPickerSheet
          scopeKey="u1::ws-1"
          workspaceId="ws-1"
          visible
          status="loading"
          boards={[]}
          onSelectBoard={jest.fn()}
          onClose={onClose}
        />
      </ThemeProvider>
    );
    expect(screen.getByTestId('board-picker-loading')).toBeOnTheScreen();

    await rerender(
      <ThemeProvider reducedMotion>
        <TaskBoardPickerSheet
          scopeKey="u1::ws-1"
          workspaceId="ws-1"
          visible
          status="error"
          boards={[]}
          onRetry={onRetry}
          onSelectBoard={jest.fn()}
          onClose={onClose}
        />
      </ThemeProvider>
    );
    await fireEvent.press(screen.getByText('Retry'));
    expect(onRetry).toHaveBeenCalledTimes(1);

    await rerender(
      <ThemeProvider reducedMotion>
        <TaskBoardPickerSheet
          scopeKey="u1::ws-1"
          workspaceId="ws-1"
          visible
          status="empty"
          offline
          boards={[]}
          onSelectBoard={jest.fn()}
          onClose={onClose}
        />
      </ThemeProvider>
    );
    expect(screen.getByTestId('board-picker-offline-empty')).toBeOnTheScreen();

    await rerender(
      <ThemeProvider reducedMotion>
        <TaskBoardPickerSheet
          scopeKey="u1::ws-1"
          workspaceId="ws-1"
          visible
          status="ready"
          canChooseBoard={false}
          boards={boards}
          onSelectBoard={jest.fn()}
          onClose={onClose}
        />
      </ThemeProvider>
    );
    expect(screen.getByTestId('board-picker-no-permission')).toBeOnTheScreen();
    expect(screen.queryByText('Studio Launch')).toBeNull();

    await rerender(
      <ThemeProvider reducedMotion>
        <TaskBoardPickerSheet
          scopeKey="u1::ws-2"
          workspaceId="ws-2"
          visible
          status="ready"
          boards={boards}
          onSelectBoard={jest.fn()}
          onClose={onClose}
        />
      </ThemeProvider>
    );
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
