import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { ThemeProvider } from '../../ui';
import { TaskDetailScreen } from './TaskDetailScreen';

async function show(readOnly = false) {
  const onChange = jest.fn(async () => {});
  const onOpen = jest.fn();
  await render(
    <ThemeProvider reducedMotion>
      <TaskDetailScreen
        status="ready"
        locale={readOnly ? 'vi' : 'en'}
        task={{ id: 'p', title: 'Plan', listId: 'l', priority: null }}
        lists={[]}
        readOnly={readOnly}
        onChangeTitle={jest.fn()}
        onChangeDescription={jest.fn()}
        onChangeList={jest.fn()}
        onChangePriority={jest.fn()}
        onPressStartDate={jest.fn()}
        onPressEndDate={jest.fn()}
        onOpenRelatedTask={onOpen}
        subtasks={{
          taskId: 'p',
          parentTask: { id: 'root', name: 'Launch', board_id: 'other' },
          childTasks: [
            { id: 'c', name: 'Draft', completed: false },
            { id: 'locked', name: 'Review', completed: true },
          ],
          candidates: [{ id: 'next', name: 'Publish' }],
          canEdit: (id) => id !== 'locked',
          onChange,
        }}
      />
    </ThemeProvider>
  );
  return { onChange, onOpen };
}

test('shows progress and dispatches only permitted child actions', async () => {
  const { onChange } = await show();
  expect(screen.getByText('1/2')).toBeOnTheScreen();
  expect(screen.queryByTestId('subtask-toggle-locked')).toBeNull();
  expect(screen.queryByTestId('subtask-detach-locked')).toBeNull();
  await fireEvent.press(screen.getByTestId('subtask-toggle-c'));
  await fireEvent.press(screen.getByTestId('subtask-detach-c'));
  await fireEvent.press(screen.getByTestId('subtask-attach'));
  await fireEvent.press(screen.getByText('Publish'));
  expect(onChange.mock.calls).toEqual([
    [{ action: 'complete', childId: 'c', completed: true }],
    [{ action: 'detach', childId: 'c' }],
    [{ action: 'attach', childId: 'next' }],
  ]);
});

test('read-only users can open the parent across boards', async () => {
  const { onChange, onOpen } = await show(true);
  expect(screen.getByText('Công việc con')).toBeOnTheScreen();
  expect(screen.queryByTestId('subtask-toggle-c')).toBeNull();
  expect(screen.queryByTestId('subtask-detach-c')).toBeNull();
  expect(screen.queryByTestId('subtask-attach')).toBeNull();
  await fireEvent.press(screen.getByTestId('subtask-open-root'));
  expect(onOpen).toHaveBeenCalledWith(
    expect.objectContaining({ id: 'root', boardId: 'other' })
  );
  expect(onChange).not.toHaveBeenCalled();
});
