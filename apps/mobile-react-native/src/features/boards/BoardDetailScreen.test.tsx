import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { ThemeProvider } from '../../ui';
import { BoardDetailScreen } from './BoardDetailScreen';
import type { BoardListColumn, BoardTaskItem } from './types';

const lists: BoardListColumn[] = [
  { id: 'l-todo', name: 'To do', tone: 'blue' },
  { id: 'l-done', name: 'Done', tone: 'green' },
];

const tasks: BoardTaskItem[] = [
  {
    id: 't-1',
    listId: 'l-todo',
    title: 'Write theme tokens',
    priority: 'high',
  },
  {
    id: 't-2',
    listId: 'l-done',
    title: 'Set up repo',
    priority: 'low',
    completed: true,
  },
];

describe('BoardDetailScreen', () => {
  test('renders kanban columns, opens task, switches view, and creates task in exact list', async () => {
    const onOpenTask = jest.fn();
    const onViewModeChange = jest.fn();
    const onCreateTask = jest.fn();

    await render(
      <ThemeProvider reducedMotion>
        <BoardDetailScreen
          status="ready"
          boardName="Mobile Rewrite"
          lists={lists}
          tasks={tasks}
          viewMode="kanban"
          onViewModeChange={onViewModeChange}
          searchQuery=""
          onSearchQueryChange={jest.fn()}
          onOpenTask={onOpenTask}
          onCreateTask={onCreateTask}
        />
      </ThemeProvider>
    );

    expect(screen.getByText('Mobile Rewrite')).toBeOnTheScreen();
    expect(screen.getByText('To do')).toBeOnTheScreen();
    expect(screen.getByText('Write theme tokens')).toBeOnTheScreen();

    await fireEvent.press(screen.getByTestId('board-task-t-1'));
    expect(onOpenTask).toHaveBeenCalledWith(tasks[0]);

    await fireEvent.press(screen.getByTestId('kanban-add-task-l-todo'));
    expect(onCreateTask).toHaveBeenCalledWith('l-todo');

    await fireEvent.press(screen.getByText('List'));
    expect(onViewModeChange).toHaveBeenCalledWith('list');
  });

  test('renders list mode and toggles task completion', async () => {
    const onToggleTaskComplete = jest.fn();
    await render(
      <ThemeProvider reducedMotion>
        <BoardDetailScreen
          status="ready"
          boardName="Mobile Rewrite"
          lists={lists}
          tasks={tasks}
          viewMode="list"
          onViewModeChange={jest.fn()}
          searchQuery=""
          onSearchQueryChange={jest.fn()}
          onOpenTask={jest.fn()}
          onToggleTaskComplete={onToggleTaskComplete}
        />
      </ThemeProvider>
    );

    await fireEvent.press(screen.getByTestId('board-task-check-t-1'));
    expect(onToggleTaskComplete).toHaveBeenCalledWith(tasks[0]);
  });

  test('keeps saved board lists visible while offline and renders full error/no-permission states', async () => {
    const onRetry = jest.fn();
    const { rerender } = await render(
      <ThemeProvider reducedMotion>
        <BoardDetailScreen
          status="ready"
          offline
          boardName="Mobile Rewrite"
          lists={lists}
          tasks={tasks}
          viewMode="kanban"
          onViewModeChange={jest.fn()}
          searchQuery=""
          onSearchQueryChange={jest.fn()}
          onOpenTask={jest.fn()}
        />
      </ThemeProvider>
    );
    expect(screen.getByTestId('screen-offline-banner')).toBeOnTheScreen();
    expect(screen.getByText('Write theme tokens')).toBeOnTheScreen();

    await rerender(
      <ThemeProvider reducedMotion>
        <BoardDetailScreen
          status="empty"
          boardName="Mobile Rewrite"
          lists={[]}
          tasks={[]}
          viewMode="kanban"
          onViewModeChange={jest.fn()}
          searchQuery=""
          onSearchQueryChange={jest.fn()}
          onOpenTask={jest.fn()}
        />
      </ThemeProvider>
    );
    expect(screen.getByText('No lists yet')).toBeOnTheScreen();

    await rerender(
      <ThemeProvider reducedMotion>
        <BoardDetailScreen
          status="error"
          boardName="Mobile Rewrite"
          lists={[]}
          tasks={[]}
          viewMode="kanban"
          onViewModeChange={jest.fn()}
          searchQuery=""
          onSearchQueryChange={jest.fn()}
          onOpenTask={jest.fn()}
          onRetry={onRetry}
        />
      </ThemeProvider>
    );
    expect(
      screen.getByText("Couldn't load board details right now")
    ).toBeOnTheScreen();
    await fireEvent.press(screen.getByText('Retry'));
    expect(onRetry).toHaveBeenCalledTimes(1);

    await rerender(
      <ThemeProvider reducedMotion>
        <BoardDetailScreen
          status="no-permission"
          boardName="Mobile Rewrite"
          lists={[]}
          tasks={[]}
          viewMode="kanban"
          onViewModeChange={jest.fn()}
          searchQuery=""
          onSearchQueryChange={jest.fn()}
          onOpenTask={jest.fn()}
        />
      </ThemeProvider>
    );
    expect(screen.getByText('Access restricted')).toBeOnTheScreen();
  });
});
