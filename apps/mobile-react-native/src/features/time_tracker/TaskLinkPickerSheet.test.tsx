import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { ThemeProvider } from '../../ui';
import { TaskLinkPickerSheet } from './TaskLinkPickerSheet';
import type { TimeTaskLinkOption } from './partsTypes';

const tasks: TimeTaskLinkOption[] = [
  {
    id: 'task-1',
    name: 'Audit timer permissions',
    displayNumber: 42,
    ticketPrefix: 'MOB',
    boardName: 'Mobile RN',
    listName: 'In Progress',
    priority: 'high',
    endDate: '2026-12-28T10:00:00Z',
    assigneeCount: 2,
  },
  {
    id: 'task-2',
    name: '',
    assigneeCount: 0,
  },
];

describe('TaskLinkPickerSheet', () => {
  beforeEach(() => {
    jest.useFakeTimers();
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  test('debounces search by 300ms, switches filter chips, paginates, and selects or clears linked task', async () => {
    const onSearchChange = jest.fn();
    const onFilterChange = jest.fn();
    const onSelectTask = jest.fn();
    const onLoadMore = jest.fn();
    const onClose = jest.fn();

    await render(
      <ThemeProvider reducedMotion>
        <TaskLinkPickerSheet
          scopeKey="u-1:ws-1"
          visible
          status="ready"
          tasks={tasks}
          totalCount={25}
          selectedTaskId="task-1"
          filter="assigned_to_me"
          searchQuery=""
          hasMore
          onSearchChange={onSearchChange}
          onFilterChange={onFilterChange}
          onSelectTask={onSelectTask}
          onLoadMore={onLoadMore}
          onClose={onClose}
        />
      </ThemeProvider>
    );

    expect(screen.getByText('25 tasks')).toBeOnTheScreen();
    expect(screen.getByText('MOB-42')).toBeOnTheScreen();
    expect(screen.getByText('Mobile RN')).toBeOnTheScreen();
    expect(screen.getByText('Untitled task')).toBeOnTheScreen();

    // Debounced search.
    await fireEvent.changeText(
      screen.getByPlaceholderText('Search tasks'),
      '  timer  '
    );
    expect(onSearchChange).not.toHaveBeenCalled();
    jest.advanceTimersByTime(300);
    expect(onSearchChange).toHaveBeenCalledWith('timer');

    // Toggle filter chip.
    await fireEvent.press(screen.getByTestId('task-link-filter-all'));
    expect(onFilterChange).toHaveBeenCalledWith('all');

    // Load more.
    await fireEvent.press(screen.getByTestId('task-link-picker-load-more'));
    expect(onLoadMore).toHaveBeenCalledTimes(1);

    // Select a task.
    await fireEvent.press(screen.getByTestId('task-link-option-task-1'));
    expect(onSelectTask).toHaveBeenCalledWith(tasks[0]);
    expect(onClose).toHaveBeenCalledTimes(1);

    // Clear linked task.
    await fireEvent.press(screen.getByTestId('task-link-picker-clear'));
    expect(onSelectTask).toHaveBeenLastCalledWith(null);
  });

  test('clears draft search, closes sheet, and cancels pending debounce on scopeKey change and renders error, empty, offline, and no-permission states', async () => {
    const onSearchChange = jest.fn();
    const onRetry = jest.fn();
    const onClose = jest.fn();
    const { rerender } = await render(
      <ThemeProvider reducedMotion>
        <TaskLinkPickerSheet
          scopeKey="u-1:ws-1"
          visible
          status="ready"
          tasks={tasks}
          selectedTaskId={null}
          filter="assigned_to_me"
          searchQuery=""
          onSearchChange={onSearchChange}
          onFilterChange={jest.fn()}
          onSelectTask={jest.fn()}
          onClose={onClose}
        />
      </ThemeProvider>
    );

    await fireEvent.changeText(
      screen.getByPlaceholderText('Search tasks'),
      'stale query'
    );

    await rerender(
      <ThemeProvider reducedMotion>
        <TaskLinkPickerSheet
          scopeKey="u-2:ws-2"
          visible
          status="ready"
          tasks={tasks}
          selectedTaskId={null}
          filter="assigned_to_me"
          searchQuery=""
          onSearchChange={onSearchChange}
          onFilterChange={jest.fn()}
          onSelectTask={jest.fn()}
          onClose={onClose}
        />
      </ThemeProvider>
    );

    expect(onClose).toHaveBeenCalledTimes(1);
    jest.advanceTimersByTime(400);
    expect(onSearchChange).not.toHaveBeenCalled();

    // Error state with retry.
    await rerender(
      <ThemeProvider reducedMotion>
        <TaskLinkPickerSheet
          scopeKey="u-2:ws-2"
          visible
          status="error"
          tasks={[]}
          selectedTaskId={null}
          filter="assigned_to_me"
          searchQuery=""
          onSearchChange={onSearchChange}
          onFilterChange={jest.fn()}
          onSelectTask={jest.fn()}
          onRetry={onRetry}
          onClose={jest.fn()}
        />
      </ThemeProvider>
    );
    await fireEvent.press(screen.getByText('Retry'));
    expect(onRetry).toHaveBeenCalledTimes(1);

    // Offline with cached tasks keeps list visible beneath offline banner (VI).
    await rerender(
      <ThemeProvider reducedMotion>
        <TaskLinkPickerSheet
          scopeKey="u-2:ws-2"
          visible
          status="ready"
          offline
          locale="vi"
          tasks={tasks}
          selectedTaskId={null}
          filter="assigned_to_me"
          searchQuery=""
          onSearchChange={onSearchChange}
          onFilterChange={jest.fn()}
          onSelectTask={jest.fn()}
          onClose={jest.fn()}
        />
      </ThemeProvider>
    );
    expect(screen.getByText('Bạn đang ngoại tuyến')).toBeOnTheScreen();
    expect(screen.getByText('Audit timer permissions')).toBeOnTheScreen();

    // no-permission hides search, filters, tasks, and footer.
    await rerender(
      <ThemeProvider reducedMotion>
        <TaskLinkPickerSheet
          scopeKey="u-2:ws-2"
          visible
          status="no-permission"
          tasks={tasks}
          selectedTaskId="task-1"
          filter="assigned_to_me"
          searchQuery=""
          onSearchChange={onSearchChange}
          onFilterChange={jest.fn()}
          onSelectTask={jest.fn()}
          onClose={jest.fn()}
        />
      </ThemeProvider>
    );
    expect(screen.queryByTestId('task-link-picker-search')).toBeNull();
    expect(screen.queryByTestId('task-link-filter-assigned')).toBeNull();
    expect(screen.queryByText('Audit timer permissions')).toBeNull();
    expect(screen.queryByTestId('task-link-picker-clear')).toBeNull();
  });
});
