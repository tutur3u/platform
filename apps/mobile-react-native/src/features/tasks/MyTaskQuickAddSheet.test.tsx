import React from 'react';
import { BackHandler } from 'react-native';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { ThemeProvider } from '../../ui';
import type {
  QuickAddBoardOption,
  QuickAddListOption,
  QuickAddTaskEditable,
} from '../boards/boardTrashTypes';
import { MyTaskQuickAddSheet } from './MyTaskQuickAddSheet';

const workspaceBoards: QuickAddBoardOption[] = [
  { id: 'b-1', name: 'Studio Launch', wsId: 'ws-1' },
  { id: 'b-2', name: 'Mobile App', wsId: 'ws-1' },
  { id: 'b-archived', name: 'Archived Board', wsId: 'ws-1', archived: true },
  { id: 'b-other-ws', name: 'Other Workspace', wsId: 'ws-2' },
];

const board1Lists: QuickAddListOption[] = [
  { id: 'l-1', boardId: 'b-1', name: 'To do', status: 'not_started' },
  { id: 'l-2', boardId: 'b-1', name: 'In progress', status: 'active' },
  { id: 'l-done', boardId: 'b-1', name: 'Done', status: 'done' },
  { id: 'l-wrong', boardId: 'b-2', name: 'Wrong board list', status: 'active' },
];

const board2SingleList: QuickAddListOption[] = [
  { id: 'l-b2', boardId: 'b-2', name: 'Queue', status: 'active' },
];

describe('MyTaskQuickAddSheet', () => {
  test('validates with 1024-char cap, serializes due date in viewer timeZone, and creates a task', async () => {
    const onCreateTask = jest.fn(() => Promise.resolve(true));
    const onLoadBoardLists = jest.fn(async (boardId: string) =>
      boardId === 'b-1' ? board1Lists : board2SingleList
    );
    const onPickDueDate = jest.fn(async () => ({
      iso: '2026-11-20',
      label: 'Nov 20, 2026',
    }));
    const onClose = jest.fn();

    await render(
      <ThemeProvider reducedMotion>
        <MyTaskQuickAddSheet
          scopeKey="u1::ws-1"
          workspaceId="ws-1"
          timeZone="America/New_York"
          visible
          canCreate
          boards={workspaceBoards}
          onLoadBoardLists={onLoadBoardLists}
          onPickDueDate={onPickDueDate}
          onCreateTask={onCreateTask}
          onClose={onClose}
        />
      </ThemeProvider>
    );

    expect(screen.getByTestId('my-task-title').props.maxLength).toBe(1024);
    expect(screen.getByTestId('my-task-save')).toBeDisabled();
    await fireEvent(screen.getByTestId('my-task-title'), 'submitEditing');
    expect(screen.getByText('Task title is required')).toBeOnTheScreen();

    await fireEvent.changeText(
      screen.getByTestId('my-task-title'),
      'Draft release summary'
    );
    await fireEvent.press(screen.getByTestId('my-task-board'));

    expect(screen.getByText('Studio Launch')).toBeOnTheScreen();
    expect(screen.queryByText('Archived Board')).toBeNull();
    expect(screen.queryByText('Other Workspace')).toBeNull();

    await fireEvent.press(screen.getByTestId('board-picker-item-b-1'));
    await act(async () => {
      await Promise.resolve();
    });

    await fireEvent.press(screen.getByTestId('my-task-list'));
    expect(screen.getByText('To do')).toBeOnTheScreen();
    expect(screen.queryByText('Done')).toBeNull();
    expect(screen.queryByText('Wrong board list')).toBeNull();
    await fireEvent.press(screen.getByText('To do'));

    await fireEvent.press(screen.getByTestId('my-task-priority'));
    await fireEvent.press(screen.getByText('High'));

    await fireEvent.press(screen.getByTestId('my-task-due'));
    await act(async () => {
      await Promise.resolve();
    });
    expect(screen.getByText('Nov 20, 2026')).toBeOnTheScreen();

    await fireEvent.press(screen.getByTestId('my-task-save'));
    // 2026-11-20 23:59:59.999 EST (UTC-5) === 2026-11-21T04:59:59.999Z.
    expect(onCreateTask).toHaveBeenCalledWith({
      name: 'Draft release summary',
      boardId: 'b-1',
      boardWsId: 'ws-1',
      listId: 'l-1',
      priority: 'high',
      end_date: '2026-11-21T04:59:59.999Z',
    });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  test('never puts a task into another board than the one shown when list loading races', async () => {
    let resolveBoard1!: (lists: readonly QuickAddListOption[]) => void;
    const onLoadBoardLists = jest.fn((boardId: string) => {
      if (boardId === 'b-1') {
        return new Promise<readonly QuickAddListOption[]>((resolve) => {
          resolveBoard1 = resolve;
        });
      }
      return Promise.resolve(board2SingleList);
    });
    const onCreateTask = jest.fn(() => Promise.resolve(true));

    await render(
      <ThemeProvider reducedMotion>
        <MyTaskQuickAddSheet
          scopeKey="u1::ws-1"
          workspaceId="ws-1"
          timeZone="UTC"
          visible
          canCreate
          boards={workspaceBoards}
          onLoadBoardLists={onLoadBoardLists}
          onCreateTask={onCreateTask}
          onClose={jest.fn()}
        />
      </ThemeProvider>
    );

    await fireEvent.changeText(
      screen.getByTestId('my-task-title'),
      'Verify target board'
    );
    await fireEvent.press(screen.getByTestId('my-task-board'));
    await fireEvent.press(screen.getByTestId('board-picker-item-b-1'));
    expect(screen.getByTestId('quick-add-lists-loading')).toBeOnTheScreen();
    expect(screen.getByTestId('my-task-board')).toBeDisabled();

    await act(async () => {
      resolveBoard1([]);
      await Promise.resolve();
    });
    expect(screen.getByTestId('quick-add-lists-empty')).toBeOnTheScreen();
    expect(screen.getByTestId('my-task-save')).toBeDisabled();

    await fireEvent.press(screen.getByTestId('my-task-board'));
    await fireEvent.press(screen.getByTestId('board-picker-item-b-2'));
    await act(async () => {
      await Promise.resolve();
    });

    await fireEvent.press(screen.getByTestId('my-task-save'));
    expect(onCreateTask).toHaveBeenCalledWith(
      expect.objectContaining({
        boardId: 'b-2',
        listId: 'l-b2',
      })
    );
  });

  test('keeps typed text after a failed save and prompts discard on leave including after Done and Android back', async () => {
    const addSpy = jest.spyOn(BackHandler, 'addEventListener');
    const onCreateTask = jest
      .fn()
      .mockRejectedValueOnce(new Error('Network timeout'));
    const onClose = jest.fn();

    await render(
      <ThemeProvider reducedMotion>
        <MyTaskQuickAddSheet
          scopeKey="u1::ws-1"
          workspaceId="ws-1"
          timeZone="UTC"
          visible
          canCreate
          boards={workspaceBoards}
          onLoadBoardLists={async () => board2SingleList}
          onCreateTask={onCreateTask}
          onClose={onClose}
        />
      </ThemeProvider>
    );

    await fireEvent.changeText(
      screen.getByTestId('my-task-title'),
      'Keep my typed text'
    );
    await fireEvent.press(screen.getByTestId('my-task-board'));
    await fireEvent.press(screen.getByTestId('board-picker-item-b-2'));
    await act(async () => {
      await Promise.resolve();
    });

    await fireEvent(screen.getByTestId('my-task-title'), 'submitEditing');
    await act(async () => {
      await Promise.resolve();
    });

    expect(screen.getByTestId('quick-add-save-error')).toBeOnTheScreen();
    expect(screen.getByText('Network timeout')).toBeOnTheScreen();
    expect(screen.getByTestId('my-task-title').props.value).toBe(
      'Keep my typed text'
    );
    expect(onClose).not.toHaveBeenCalled();

    const backHandler = addSpy.mock.calls.at(-1)?.[1];
    await act(async () => {
      backHandler?.({ type: 'hardwareBackPress', timeStamp: 1 });
    });
    expect(screen.getByTestId('quick-add-discard-dialog')).toBeOnTheScreen();
    expect(onClose).not.toHaveBeenCalled();

    await fireEvent.press(screen.getByText('Discard'));
    expect(onClose).toHaveBeenCalledTimes(1);
    addSpy.mockRestore();
  });

  test('sends only changed fields on edit, formats fallback due label, clamps start_date to start-of-day only when due changes, and keeps saved baseline', async () => {
    // Postgres timestamptz with space separator; endDateLabel intentionally omitted.
    const initialTask: QuickAddTaskEditable = {
      id: 't-edit',
      wsId: 'ws-1',
      boardId: 'b-1',
      listId: 'l-1',
      name: 'Old title',
      priority: 'low',
      startDateIso: '2026-12-20 08:00:00+00',
      endDateIso: '2026-12-26 07:59:59+00',
    };
    const onEditTask = jest.fn(() => Promise.resolve(true));

    const { rerender } = await render(
      <ThemeProvider reducedMotion>
        <MyTaskQuickAddSheet
          scopeKey="u1::ws-1"
          workspaceId="ws-1"
          timeZone="America/Los_Angeles"
          visible
          task={initialTask}
          canEdit
          onPickDueDate={async () => ({
            iso: '2026-12-10',
            label: 'Dec 10, 2026',
          })}
          onEditTask={onEditTask}
          onClose={jest.fn()}
        />
      </ThemeProvider>
    );

    // Fallback formatted due date is shown next to Clear button instead of placeholder.
    expect(screen.getByTestId('my-task-due-clear')).toBeOnTheScreen();
    expect(screen.queryByText('Set due date')).toBeNull();
    expect(screen.getByText('Dec 25, 2026')).toBeOnTheScreen();

    // Renaming alone sends ONLY { taskId, name } — untouched due date and start_date are omitted.
    await fireEvent.changeText(
      screen.getByTestId('my-task-title'),
      'User edited title'
    );
    await fireEvent.press(screen.getByTestId('my-task-save'));
    expect(onEditTask).toHaveBeenCalledWith({
      taskId: 't-edit',
      name: 'User edited title',
    });
    // Saved values stay as the new baseline rather than snapping back to "Old title".
    expect(screen.getByTestId('my-task-title').props.value).toBe(
      'User edited title'
    );

    // Live refresh updates untouched priority while keeping touched fields.
    await rerender(
      <ThemeProvider reducedMotion>
        <MyTaskQuickAddSheet
          scopeKey="u1::ws-1"
          workspaceId="ws-1"
          timeZone="America/Los_Angeles"
          visible
          task={{
            ...initialTask,
            name: 'Server background rename',
            priority: 'critical',
          }}
          canEdit
          onPickDueDate={async () => ({
            iso: '2026-12-10',
            label: 'Dec 10, 2026',
          })}
          onEditTask={onEditTask}
          onClose={jest.fn()}
        />
      </ThemeProvider>
    );
    expect(screen.getByText('Urgent')).toBeOnTheScreen();

    // Changing due date earlier than startDateIso clamps start_date to start-of-day in Los Angeles (UTC-8).
    await fireEvent.press(screen.getByTestId('my-task-due'));
    await act(async () => {
      await Promise.resolve();
    });
    await fireEvent.press(screen.getByTestId('my-task-save'));

    expect(onEditTask).toHaveBeenLastCalledWith({
      taskId: 't-edit',
      start_date: '2026-12-10T08:00:00.000Z',
      end_date: '2026-12-11T07:59:59.999Z',
    });
  });

  test('preserves typed edit and leave prompt during transient empty loading reload, and closes when task id changes', async () => {
    const taskA: QuickAddTaskEditable = {
      id: 't-a',
      wsId: 'ws-1',
      boardId: 'b-1',
      listId: 'l-1',
      name: 'Task A',
      priority: 'normal',
    };
    const taskB: QuickAddTaskEditable = {
      id: 't-b',
      wsId: 'ws-1',
      boardId: 'b-1',
      listId: 'l-1',
      name: 'Task B',
      priority: 'high',
    };
    const onClose = jest.fn();

    const { rerender } = await render(
      <ThemeProvider reducedMotion>
        <MyTaskQuickAddSheet
          scopeKey="u1::ws-1"
          workspaceId="ws-1"
          timeZone="UTC"
          visible
          status="ready"
          task={taskA}
          canEdit
          onEditTask={jest.fn()}
          onClose={onClose}
        />
      </ThemeProvider>
    );

    await fireEvent.changeText(
      screen.getByTestId('my-task-title'),
      'Typed before loading'
    );

    // Transient loading reload passing task={null} keeps typed text and asks on leave.
    await rerender(
      <ThemeProvider reducedMotion>
        <MyTaskQuickAddSheet
          scopeKey="u1::ws-1"
          workspaceId="ws-1"
          timeZone="UTC"
          visible
          status="loading"
          task={null}
          canEdit
          onEditTask={jest.fn()}
          onClose={onClose}
        />
      </ThemeProvider>
    );
    expect(onClose).not.toHaveBeenCalled();

    await fireEvent.press(screen.getAllByLabelText('Close')[0]!);
    expect(screen.getByTestId('quick-add-discard-dialog')).toBeOnTheScreen();
    await fireEvent.press(screen.getByText('Keep editing'));

    // Same task returns: typed text survives.
    await rerender(
      <ThemeProvider reducedMotion>
        <MyTaskQuickAddSheet
          scopeKey="u1::ws-1"
          workspaceId="ws-1"
          timeZone="UTC"
          visible
          status="ready"
          task={taskA}
          canEdit
          onEditTask={jest.fn()}
          onClose={onClose}
        />
      </ThemeProvider>
    );
    expect(screen.getByTestId('my-task-title').props.value).toBe(
      'Typed before loading'
    );

    // Switching to another task id closes the sheet and resets the draft.
    await rerender(
      <ThemeProvider reducedMotion>
        <MyTaskQuickAddSheet
          scopeKey="u1::ws-1"
          workspaceId="ws-1"
          timeZone="UTC"
          visible
          status="ready"
          task={taskB}
          canEdit
          onEditTask={jest.fn()}
          onClose={onClose}
        />
      </ThemeProvider>
    );
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('my-task-title').props.value).toBe('Task B');
  });

  test('uses general My Tasks title and closes discard dialog on no-permission, enforces edit refusal, and resets on scopeKey change', async () => {
    const onClose = jest.fn();
    const secretTask: QuickAddTaskEditable = {
      id: 't-secret',
      wsId: 'ws-1',
      boardId: 'b-1',
      listId: 'l-1',
      name: 'Confidential Title',
      priority: 'high',
    };

    const { rerender } = await render(
      <ThemeProvider reducedMotion>
        <MyTaskQuickAddSheet
          scopeKey="u1::ws-1"
          workspaceId="ws-1"
          timeZone="UTC"
          visible
          task={secretTask}
          canEdit
          onEditTask={jest.fn()}
          onClose={onClose}
        />
      </ThemeProvider>
    );

    // Open discard dialog, then revoke edit permission mid-edit.
    await fireEvent.changeText(
      screen.getByTestId('my-task-title'),
      'Unsaved secret edit'
    );
    await fireEvent.press(screen.getAllByLabelText('Close')[0]!);
    expect(screen.getByTestId('quick-add-discard-dialog')).toBeOnTheScreen();

    await rerender(
      <ThemeProvider reducedMotion>
        <MyTaskQuickAddSheet
          scopeKey="u1::ws-1"
          workspaceId="ws-1"
          timeZone="UTC"
          visible
          task={secretTask}
          canEdit={false}
          onClose={onClose}
        />
      </ThemeProvider>
    );

    expect(screen.getByText('My Tasks')).toBeOnTheScreen();
    expect(screen.queryByText('Edit task')).toBeNull();
    expect(screen.getByTestId('quick-add-no-permission')).toBeOnTheScreen();
    expect(screen.queryByTestId('quick-add-discard-dialog')).toBeNull();
    expect(screen.queryByText('Confidential Title')).toBeNull();
    expect(screen.queryByTestId('my-task-save')).toBeNull();

    await rerender(
      <ThemeProvider reducedMotion>
        <MyTaskQuickAddSheet
          scopeKey="u1::ws-1"
          workspaceId="ws-1"
          timeZone="UTC"
          visible
          task={{
            id: 't-closed',
            wsId: 'ws-1',
            boardId: 'b-1',
            listId: 'l-1',
            name: 'Closed task',
            priority: 'low',
            closedAt: '2026-12-20T00:00:00Z',
          }}
          canEdit
          onClose={onClose}
        />
      </ThemeProvider>
    );
    expect(screen.getByTestId('quick-add-edit-refused')).toBeOnTheScreen();
    expect(screen.queryByTestId('my-task-save')).toBeNull();

    const closeCountBeforeScope = onClose.mock.calls.length;
    await rerender(
      <ThemeProvider reducedMotion>
        <MyTaskQuickAddSheet
          scopeKey="u1::ws-2"
          workspaceId="ws-2"
          timeZone="UTC"
          visible
          canCreate
          boards={workspaceBoards}
          onLoadBoardLists={async () => board2SingleList}
          onCreateTask={jest.fn()}
          onClose={onClose}
        />
      </ThemeProvider>
    );

    expect(onClose).toHaveBeenCalledTimes(closeCountBeforeScope + 1);
    expect(screen.getByTestId('my-task-title').props.value).toBe('');
  });

  test('retries failed board list load, locks duplicate submits, and renders loading/error/offline states', async () => {
    let resolveSave!: () => void;
    const onLoadBoardLists = jest
      .fn<Promise<readonly QuickAddListOption[]>, [string]>()
      .mockRejectedValueOnce(new Error('Lists unavailable'))
      .mockResolvedValueOnce(board2SingleList);
    const onCreateTask = jest.fn(
      () =>
        new Promise<void>((resolve) => {
          resolveSave = resolve;
        })
    );
    const onRetry = jest.fn();

    const { rerender } = await render(
      <ThemeProvider reducedMotion>
        <MyTaskQuickAddSheet
          scopeKey="u1::ws-1"
          workspaceId="ws-1"
          timeZone="UTC"
          visible
          status="loading"
          canCreate
          onClose={jest.fn()}
        />
      </ThemeProvider>
    );
    expect(screen.getByTestId('quick-add-loading')).toBeOnTheScreen();

    await rerender(
      <ThemeProvider reducedMotion>
        <MyTaskQuickAddSheet
          scopeKey="u1::ws-1"
          workspaceId="ws-1"
          timeZone="UTC"
          visible
          status="error"
          canCreate
          onRetry={onRetry}
          onClose={jest.fn()}
        />
      </ThemeProvider>
    );
    await fireEvent.press(screen.getByText('Retry'));
    expect(onRetry).toHaveBeenCalledTimes(1);

    await rerender(
      <ThemeProvider reducedMotion>
        <MyTaskQuickAddSheet
          scopeKey="u1::ws-1"
          workspaceId="ws-1"
          timeZone="UTC"
          visible
          status="ready"
          offline
          canCreate
          boards={workspaceBoards}
          onLoadBoardLists={onLoadBoardLists}
          onCreateTask={onCreateTask}
          onClose={jest.fn()}
        />
      </ThemeProvider>
    );

    expect(screen.getByTestId('quick-add-offline-banner')).toBeOnTheScreen();
    await fireEvent.changeText(
      screen.getByTestId('my-task-title'),
      'Double submit test'
    );
    await fireEvent.press(screen.getByTestId('my-task-board'));
    await fireEvent.press(screen.getByTestId('board-picker-item-b-2'));
    await act(async () => {
      await Promise.resolve();
    });

    expect(screen.getByTestId('quick-add-lists-error')).toBeOnTheScreen();
    await fireEvent.press(screen.getByText('Retry'));
    await act(async () => {
      await Promise.resolve();
    });

    await fireEvent.press(screen.getByTestId('my-task-save'));
    await fireEvent.press(screen.getByTestId('my-task-save'));
    expect(onCreateTask).toHaveBeenCalledTimes(1);

    await act(async () => {
      resolveSave();
      await Promise.resolve();
    });
  });
});
