import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { ThemeProvider } from '../../ui';
import { TaskDetailScreen } from './TaskDetailScreen';
import type { BoardListColumn, BoardTaskItem, RelatedTaskLink } from './types';

const lists: BoardListColumn[] = [
  { id: 'l-1', name: 'Backlog' },
  { id: 'l-2', name: 'In Progress' },
];

const task: BoardTaskItem = {
  id: 't-10',
  listId: 'l-1',
  title: 'Build task details',
  description: 'Include dates and priority.',
  priority: 'normal',
  startDateLabel: 'Dec 26, 2026',
  endDateLabel: 'Dec 30, 2026',
  assignees: [{ id: 'u-1', name: 'Minh Tran' }],
  labels: [{ id: 'lb-1', name: 'Mobile', tone: 'blue' }],
};

const relationships: RelatedTaskLink[] = [
  { id: 't-11', title: 'Wire navigation', relationLabel: 'Blocks' },
];

describe('TaskDetailScreen', () => {
  test('edits fields, picks list/priority, taps dates, and confirms delete', async () => {
    const onChangeTitle = jest.fn();
    const onChangeDescription = jest.fn();
    const onChangeList = jest.fn();
    const onChangePriority = jest.fn();
    const onPressStartDate = jest.fn();
    const onPressEndDate = jest.fn();
    const onOpenRelatedTask = jest.fn();
    const onDeleteTask = jest.fn();

    await render(
      <ThemeProvider reducedMotion>
        <TaskDetailScreen
          status="ready"
          task={task}
          lists={lists}
          relationships={relationships}
          onChangeTitle={onChangeTitle}
          onChangeDescription={onChangeDescription}
          onChangeList={onChangeList}
          onChangePriority={onChangePriority}
          onPressStartDate={onPressStartDate}
          onPressEndDate={onPressEndDate}
          onOpenRelatedTask={onOpenRelatedTask}
          onDeleteTask={onDeleteTask}
        />
      </ThemeProvider>
    );

    await fireEvent.changeText(
      screen.getByTestId('task-detail-title'),
      'Build RN details'
    );
    expect(onChangeTitle).toHaveBeenCalledWith('Build RN details');

    await fireEvent.changeText(
      screen.getByTestId('task-detail-description'),
      'Updated copy'
    );
    expect(onChangeDescription).toHaveBeenCalledWith('Updated copy');

    await fireEvent.press(screen.getByTestId('task-detail-list'));
    await fireEvent.press(screen.getByText('In Progress'));
    expect(onChangeList).toHaveBeenCalledWith('l-2');

    await fireEvent.press(screen.getByTestId('task-detail-priority'));
    await fireEvent.press(screen.getByText('Urgent'));
    expect(onChangePriority).toHaveBeenCalledWith('critical');

    await fireEvent.press(screen.getByTestId('task-detail-start-date'));
    expect(onPressStartDate).toHaveBeenCalledTimes(1);

    await fireEvent.press(screen.getByTestId('task-detail-end-date'));
    expect(onPressEndDate).toHaveBeenCalledTimes(1);

    await fireEvent.press(screen.getByTestId('related-task-t-11'));
    expect(onOpenRelatedTask).toHaveBeenCalledWith(relationships[0]);

    await fireEvent.press(screen.getByTestId('task-detail-delete-button'));
    expect(screen.getByText('Delete task?')).toBeOnTheScreen();
    expect(onDeleteTask).not.toHaveBeenCalled();

    const deleteButtons = screen.getAllByText('Delete task');
    const confirmButton = deleteButtons[deleteButtons.length - 1];
    if (!confirmButton) throw new Error('Missing confirm button');
    await fireEvent.press(confirmButton);
    expect(onDeleteTask).toHaveBeenCalledTimes(1);
  });

  test('keeps saved task details visible while offline and renders empty/no-permission states', async () => {
    const { rerender } = await render(
      <ThemeProvider reducedMotion>
        <TaskDetailScreen
          status="ready"
          offline
          task={task}
          lists={lists}
          onChangeTitle={jest.fn()}
          onChangeDescription={jest.fn()}
          onChangeList={jest.fn()}
          onChangePriority={jest.fn()}
          onPressStartDate={jest.fn()}
          onPressEndDate={jest.fn()}
        />
      </ThemeProvider>
    );
    expect(screen.getByTestId('screen-offline-banner')).toBeOnTheScreen();
    expect(screen.getByDisplayValue('Build task details')).toBeOnTheScreen();

    await rerender(
      <ThemeProvider reducedMotion>
        <TaskDetailScreen
          status="ready"
          task={null}
          lists={lists}
          onChangeTitle={jest.fn()}
          onChangeDescription={jest.fn()}
          onChangeList={jest.fn()}
          onChangePriority={jest.fn()}
          onPressStartDate={jest.fn()}
          onPressEndDate={jest.fn()}
        />
      </ThemeProvider>
    );
    expect(screen.getByText('Task not found')).toBeOnTheScreen();

    await rerender(
      <ThemeProvider reducedMotion>
        <TaskDetailScreen
          status="empty"
          offline
          task={null}
          lists={lists}
          onChangeTitle={jest.fn()}
          onChangeDescription={jest.fn()}
          onChangeList={jest.fn()}
          onChangePriority={jest.fn()}
          onPressStartDate={jest.fn()}
          onPressEndDate={jest.fn()}
        />
      </ThemeProvider>
    );
    expect(screen.getByText('You are offline')).toBeOnTheScreen();

    await rerender(
      <ThemeProvider reducedMotion>
        <TaskDetailScreen
          status="no-permission"
          task={null}
          lists={lists}
          onChangeTitle={jest.fn()}
          onChangeDescription={jest.fn()}
          onChangeList={jest.fn()}
          onChangePriority={jest.fn()}
          onPressStartDate={jest.fn()}
          onPressEndDate={jest.fn()}
        />
      </ThemeProvider>
    );
    expect(screen.getByText('No permission')).toBeOnTheScreen();
  });

  test('locks async task deletion against double confirmation', async () => {
    let resolveDelete!: () => void;
    const onDeleteTask = jest.fn(
      () =>
        new Promise<void>((resolve) => {
          resolveDelete = resolve;
        })
    );

    await render(
      <ThemeProvider reducedMotion>
        <TaskDetailScreen
          status="ready"
          task={task}
          lists={lists}
          onChangeTitle={jest.fn()}
          onChangeDescription={jest.fn()}
          onChangeList={jest.fn()}
          onChangePriority={jest.fn()}
          onPressStartDate={jest.fn()}
          onPressEndDate={jest.fn()}
          onDeleteTask={onDeleteTask}
        />
      </ThemeProvider>
    );

    await fireEvent.press(screen.getByTestId('task-detail-delete-button'));
    const deleteButtons = screen.getAllByText('Delete task');
    const confirmButton = deleteButtons[deleteButtons.length - 1];
    if (!confirmButton) throw new Error('Missing confirm button');
    await fireEvent.press(confirmButton);
    await fireEvent.press(confirmButton);
    expect(onDeleteTask).toHaveBeenCalledTimes(1);

    await act(async () => {
      resolveDelete();
      await Promise.resolve();
    });
  });
});
