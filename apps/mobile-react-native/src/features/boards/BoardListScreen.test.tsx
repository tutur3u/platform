import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { ThemeProvider } from '../../ui';
import { BoardListScreen } from './BoardListScreen';
import type { BoardSummary } from './types';

const sampleBoards: BoardSummary[] = [
  { id: 'b-1', name: 'Product Roadmap', ticketPrefix: 'PROD' },
  { id: 'b-2', name: 'Old Sprint', archived: true },
];

describe('BoardListScreen', () => {
  test('renders active boards, opens board, changes filter, and runs board actions', async () => {
    const onOpenBoard = jest.fn();
    const onFilterChange = jest.fn();
    const onBoardAction = jest.fn();
    const onCreateBoard = jest.fn();

    await render(
      <ThemeProvider reducedMotion>
        <BoardListScreen
          status="ready"
          boards={sampleBoards}
          filter="active"
          onFilterChange={onFilterChange}
          sort="default"
          onSortChange={jest.fn()}
          searchQuery=""
          onSearchQueryChange={jest.fn()}
          onOpenBoard={onOpenBoard}
          onCreateBoard={onCreateBoard}
          onBoardAction={onBoardAction}
        />
      </ThemeProvider>
    );

    expect(screen.getByText('Product Roadmap')).toBeOnTheScreen();
    expect(screen.queryByText('Old Sprint')).toBeNull();

    await fireEvent.press(screen.getByTestId('board-card-b-1'));
    expect(onOpenBoard).toHaveBeenCalledWith(sampleBoards[0]);

    await fireEvent.press(screen.getByText('Archived'));
    expect(onFilterChange).toHaveBeenCalledWith('archived');

    await fireEvent.press(screen.getByTestId('board-menu-b-1'));
    await fireEvent.press(screen.getByText('Archive board'));
    expect(onBoardAction).toHaveBeenCalledWith(sampleBoards[0], 'archive');

    await fireEvent.press(screen.getByTestId('boards-create'));
    expect(onCreateBoard).toHaveBeenCalledTimes(1);
  });

  test('keeps saved boards visible while offline and renders full error/no-permission states', async () => {
    const onRetry = jest.fn();
    const { rerender } = await render(
      <ThemeProvider reducedMotion>
        <BoardListScreen
          status="ready"
          offline
          boards={sampleBoards}
          filter="active"
          onFilterChange={jest.fn()}
          sort="default"
          onSortChange={jest.fn()}
          searchQuery=""
          onSearchQueryChange={jest.fn()}
          onOpenBoard={jest.fn()}
        />
      </ThemeProvider>
    );
    expect(screen.getByTestId('screen-offline-banner')).toBeOnTheScreen();
    expect(screen.getByText('Product Roadmap')).toBeOnTheScreen();

    await rerender(
      <ThemeProvider reducedMotion>
        <BoardListScreen
          status="no-permission"
          boards={[]}
          filter="active"
          onFilterChange={jest.fn()}
          sort="default"
          onSortChange={jest.fn()}
          searchQuery=""
          onSearchQueryChange={jest.fn()}
          onOpenBoard={jest.fn()}
        />
      </ThemeProvider>
    );
    expect(screen.getByText('Access restricted')).toBeOnTheScreen();

    await rerender(
      <ThemeProvider reducedMotion>
        <BoardListScreen
          status="error"
          boards={[]}
          filter="active"
          onFilterChange={jest.fn()}
          sort="default"
          onSortChange={jest.fn()}
          searchQuery=""
          onSearchQueryChange={jest.fn()}
          onOpenBoard={jest.fn()}
          onRetry={onRetry}
        />
      </ThemeProvider>
    );
    expect(
      screen.getByText("Couldn't load boards right now")
    ).toBeOnTheScreen();
    await fireEvent.press(screen.getByText('Retry'));
    expect(onRetry).toHaveBeenCalledTimes(1);

    await rerender(
      <ThemeProvider reducedMotion>
        <BoardListScreen
          status="empty"
          offline
          boards={[]}
          filter="active"
          onFilterChange={jest.fn()}
          sort="default"
          onSortChange={jest.fn()}
          searchQuery=""
          onSearchQueryChange={jest.fn()}
          onOpenBoard={jest.fn()}
        />
      </ThemeProvider>
    );
    expect(screen.getByText('You are offline')).toBeOnTheScreen();
  });
});
