import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { ThemeProvider } from '../../ui';
import { TaskFormScreen, type TaskFormValues } from './TaskFormScreen';
import type { BoardAssignee, BoardListColumn } from './types';

const lists: BoardListColumn[] = [
  { id: 'l-1', name: 'To do' },
  { id: 'l-2', name: 'Doing' },
];
const members: BoardAssignee[] = [
  { id: 'u-1', name: 'An Le' },
  { id: 'u-2', name: 'Binh Tran' },
];

const values: TaskFormValues = {
  title: 'Ship finance screens',
  description: 'Include formatter tests',
  listId: 'l-1',
  priority: 'normal',
  startDateLabel: 'Dec 25, 2026',
  endDateLabel: 'Dec 28, 2026',
  assigneeIds: ['u-1'],
};

describe('TaskFormScreen', () => {
  test('changes list, priority, dates, and people, and locks save while promise is open', async () => {
    const onChange = jest.fn();
    const onPressStartDate = jest.fn();
    const onPressEndDate = jest.fn();
    let resolveSave!: () => void;
    const onSave = jest.fn(
      () =>
        new Promise<void>((resolve) => {
          resolveSave = resolve;
        })
    );

    await render(
      <ThemeProvider reducedMotion>
        <TaskFormScreen
          status="ready"
          mode="create"
          values={values}
          lists={lists}
          members={members}
          onChange={onChange}
          onPressStartDate={onPressStartDate}
          onPressEndDate={onPressEndDate}
          onSave={onSave}
        />
      </ThemeProvider>
    );

    await fireEvent.press(screen.getByTestId('task-form-list'));
    await fireEvent.press(screen.getByText('Doing'));
    expect(onChange).toHaveBeenCalledWith({ ...values, listId: 'l-2' });

    await fireEvent.press(screen.getByTestId('task-form-priority'));
    await fireEvent.press(screen.getByText('Urgent'));
    expect(onChange).toHaveBeenCalledWith({ ...values, priority: 'critical' });

    await fireEvent.press(screen.getByTestId('task-form-assignee-u-2'));
    expect(onChange).toHaveBeenCalledWith({
      ...values,
      assigneeIds: ['u-1', 'u-2'],
    });

    await fireEvent.press(screen.getByTestId('task-form-start-date'));
    expect(onPressStartDate).toHaveBeenCalledTimes(1);

    await fireEvent.press(screen.getByTestId('task-form-end-date'));
    expect(onPressEndDate).toHaveBeenCalledTimes(1);

    const saveBtn = screen.getByTestId('task-form-save');
    await fireEvent.press(saveBtn);
    await fireEvent.press(saveBtn);
    expect(onSave).toHaveBeenCalledTimes(1);

    await act(async () => {
      resolveSave();
      await Promise.resolve();
    });
    await fireEvent.press(screen.getByTestId('task-form-save'));
    expect(onSave).toHaveBeenCalledTimes(2);
  });

  test('prompts discard confirmation when dirty on back and stays usable offline', async () => {
    const onBack = jest.fn();
    await render(
      <ThemeProvider reducedMotion>
        <TaskFormScreen
          status="ready"
          offline
          mode="edit"
          isDirty
          values={values}
          lists={lists}
          members={members}
          onChange={jest.fn()}
          onPressStartDate={jest.fn()}
          onPressEndDate={jest.fn()}
          onSave={jest.fn()}
          onBack={onBack}
        />
      </ThemeProvider>
    );

    expect(screen.getByTestId('screen-offline-banner')).toBeOnTheScreen();
    await fireEvent.press(screen.getByLabelText('Back'));
    expect(screen.getByText('Discard changes?')).toBeOnTheScreen();
    expect(onBack).not.toHaveBeenCalled();

    await fireEvent.press(screen.getByText('Discard'));
    expect(onBack).toHaveBeenCalledTimes(1);
  });

  test('blocks saving without a listId, maps No priority to null, and locks inputs/back while saving', async () => {
    const onChange = jest.fn();
    const onBack = jest.fn();
    let resolveSave!: () => void;
    const onSave = jest.fn(
      () =>
        new Promise<void>((resolve) => {
          resolveSave = resolve;
        })
    );

    const { rerender } = await render(
      <ThemeProvider reducedMotion>
        <TaskFormScreen
          status="ready"
          mode="create"
          values={{ ...values, listId: null }}
          lists={lists}
          members={members}
          onChange={onChange}
          onPressStartDate={jest.fn()}
          onPressEndDate={jest.fn()}
          onSave={onSave}
          onBack={onBack}
        />
      </ThemeProvider>
    );

    await fireEvent.press(screen.getByTestId('task-form-save'));
    expect(screen.getByText('Select a list.')).toBeOnTheScreen();
    expect(onSave).not.toHaveBeenCalled();

    await fireEvent.press(screen.getByTestId('task-form-priority'));
    await fireEvent.press(screen.getByText('No priority'));
    expect(onChange).toHaveBeenCalledWith({
      ...values,
      listId: null,
      priority: null,
    });

    await rerender(
      <ThemeProvider reducedMotion>
        <TaskFormScreen
          status="ready"
          mode="create"
          values={values}
          lists={lists}
          members={members}
          onChange={onChange}
          onPressStartDate={jest.fn()}
          onPressEndDate={jest.fn()}
          onSave={onSave}
          onBack={onBack}
        />
      </ThemeProvider>
    );

    await fireEvent.press(screen.getByTestId('task-form-save'));
    expect(screen.getByTestId('task-form-title').props.editable).toBe(false);
    await fireEvent.press(screen.getByLabelText('Back'));
    expect(onBack).not.toHaveBeenCalled();

    await act(async () => {
      resolveSave();
      await Promise.resolve();
    });
  });
});
