import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { ThemeProvider } from '../../ui';
import { MyTasksScreen } from './MyTasksScreen';
import type { MyTaskItem } from './types';

const tasks: MyTaskItem[] = [
  {
    id: 't-1',
    title: 'Review release notes',
    section: 'overdue',
    boardId: 'b-1',
    boardName: 'Mobile',
    dueDateLabel: 'Yesterday',
    priority: 'critical',
  },
  {
    id: 't-2',
    title: 'Ship calendar tests',
    section: 'today',
    boardId: 'b-1',
    boardName: 'Mobile',
    dueDateLabel: 'Today',
    priority: 'high',
  },
];

async function renderScreen(
  props: Partial<React.ComponentProps<typeof MyTasksScreen>> = {}
) {
  return await render(
    <ThemeProvider reducedMotion>
      <MyTasksScreen
        status="ready"
        tasks={tasks}
        searchQuery=""
        onSearchQueryChange={jest.fn()}
        selectedPriority={null}
        onSelectPriority={jest.fn()}
        selectedBoardId={null}
        onSelectBoardId={jest.fn()}
        collapsedSections={[]}
        onToggleSection={jest.fn()}
        onOpenTask={jest.fn()}
        onCompleteTask={jest.fn()}
        onSnoozeTask={jest.fn()}
        onCreateTask={jest.fn()}
        {...props}
      />
    </ThemeProvider>
  );
}

describe('MyTasksScreen', () => {
  test('renders sections and invokes task open, complete, snooze, and collapse callbacks', async () => {
    const onOpenTask = jest.fn();
    const onCompleteTask = jest.fn();
    const onSnoozeTask = jest.fn();
    const onToggleSection = jest.fn();
    const onCreateTask = jest.fn();

    await renderScreen({
      onOpenTask,
      onCompleteTask,
      onSnoozeTask,
      onToggleSection,
      onCreateTask,
    });

    expect(screen.getByText('My Tasks')).toBeOnTheScreen();
    expect(screen.getByText('Overdue')).toBeOnTheScreen();
    expect(screen.getByText('Review release notes')).toBeOnTheScreen();

    await fireEvent.press(screen.getByTestId('my-task-card-t-1'));
    expect(onOpenTask).toHaveBeenCalledWith(tasks[0]);

    await fireEvent.press(screen.getByTestId('my-task-check-t-1'));
    expect(onCompleteTask).toHaveBeenCalledWith(tasks[0]);

    await fireEvent.press(screen.getByTestId('my-task-snooze-t-2'));
    expect(onSnoozeTask).toHaveBeenCalledWith(tasks[1]);

    await fireEvent.press(screen.getByTestId('task-section-overdue'));
    expect(onToggleSection).toHaveBeenCalledWith('overdue');

    await fireEvent.press(screen.getByTestId('my-tasks-create'));
    expect(onCreateTask).toHaveBeenCalledTimes(1);
  });

  test('shows no filter matches and clears filters', async () => {
    const onSearchQueryChange = jest.fn();
    const onSelectPriority = jest.fn();
    const onSelectBoardId = jest.fn();

    await renderScreen({
      searchQuery: 'missing-task',
      selectedPriority: 'low',
      onSearchQueryChange,
      onSelectPriority,
      onSelectBoardId,
    });

    expect(screen.getByText('No tasks match these filters')).toBeOnTheScreen();
    await fireEvent.press(screen.getByText('Clear filters'));
    expect(onSearchQueryChange).toHaveBeenCalledWith('');
    expect(onSelectPriority).toHaveBeenCalledWith(null);
    expect(onSelectBoardId).toHaveBeenCalledWith(null);
  });

  test('keeps saved tasks visible while offline and with an inline error banner', async () => {
    const { rerender } = await renderScreen({ status: 'ready', offline: true });
    expect(screen.getByTestId('screen-offline-banner')).toBeOnTheScreen();
    expect(screen.getByText('Review release notes')).toBeOnTheScreen();

    await rerender(
      <ThemeProvider reducedMotion>
        <MyTasksScreen
          status="ready"
          errorBanner="Could not sync tasks"
          tasks={tasks}
          searchQuery=""
          onSearchQueryChange={jest.fn()}
          selectedPriority={null}
          onSelectPriority={jest.fn()}
          selectedBoardId={null}
          onSelectBoardId={jest.fn()}
          collapsedSections={[]}
          onToggleSection={jest.fn()}
          onOpenTask={jest.fn()}
          onCompleteTask={jest.fn()}
        />
      </ThemeProvider>
    );
    expect(screen.getByText('Could not sync tasks')).toBeOnTheScreen();
    expect(screen.getByText('Review release notes')).toBeOnTheScreen();
  });

  test('renders empty, error, full offline, and no-permission states', async () => {
    const onRetry = jest.fn();
    const { rerender } = await renderScreen({ status: 'empty', tasks: [] });
    expect(screen.getByText("You're all caught up!")).toBeOnTheScreen();

    await rerender(
      <ThemeProvider reducedMotion>
        <MyTasksScreen
          status="error"
          tasks={[]}
          searchQuery=""
          onSearchQueryChange={jest.fn()}
          selectedPriority={null}
          onSelectPriority={jest.fn()}
          selectedBoardId={null}
          onSelectBoardId={jest.fn()}
          collapsedSections={[]}
          onToggleSection={jest.fn()}
          onOpenTask={jest.fn()}
          onCompleteTask={jest.fn()}
          onRetry={onRetry}
        />
      </ThemeProvider>
    );
    expect(screen.getByText("Couldn't load tasks right now")).toBeOnTheScreen();
    await fireEvent.press(screen.getByText('Retry'));
    expect(onRetry).toHaveBeenCalledTimes(1);

    await rerender(
      <ThemeProvider reducedMotion>
        <MyTasksScreen
          status="empty"
          offline
          tasks={[]}
          searchQuery=""
          onSearchQueryChange={jest.fn()}
          selectedPriority={null}
          onSelectPriority={jest.fn()}
          selectedBoardId={null}
          onSelectBoardId={jest.fn()}
          collapsedSections={[]}
          onToggleSection={jest.fn()}
          onOpenTask={jest.fn()}
          onCompleteTask={jest.fn()}
        />
      </ThemeProvider>
    );
    expect(screen.getByText('You are offline')).toBeOnTheScreen();

    await rerender(
      <ThemeProvider reducedMotion>
        <MyTasksScreen
          status="no-permission"
          tasks={[]}
          searchQuery=""
          onSearchQueryChange={jest.fn()}
          selectedPriority={null}
          onSelectPriority={jest.fn()}
          selectedBoardId={null}
          onSelectBoardId={jest.fn()}
          collapsedSections={[]}
          onToggleSection={jest.fn()}
          onOpenTask={jest.fn()}
          onCompleteTask={jest.fn()}
        />
      </ThemeProvider>
    );
    expect(screen.getByText('No permission')).toBeOnTheScreen();
  });

  test('filters by canonical critical/normal priority and folds Vietnamese diacritics in search', async () => {
    const onSelectPriority = jest.fn();
    await renderScreen({
      tasks: [
        {
          id: 't-vn',
          title: 'Kiểm tra ví tiền',
          section: 'today',
          priority: 'normal',
        },
        {
          id: 't-crit',
          title: 'Fix crash',
          section: 'overdue',
          priority: 'critical',
        },
      ],
      searchQuery: 'vi tien',
      onSelectPriority,
    });

    expect(screen.getByText('Kiểm tra ví tiền')).toBeOnTheScreen();
    expect(screen.queryByText('Fix crash')).toBeNull();

    await fireEvent.press(screen.getByTestId('my-tasks-priority-filter'));
    await fireEvent.press(screen.getByText('Urgent'));
    expect(onSelectPriority).toHaveBeenCalledWith('critical');
  });
});
