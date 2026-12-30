import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { ThemeProvider } from '../../ui';
import { BoardRecycleBinSheet } from './BoardRecycleBinSheet';
import {
  formatRecycleBinDeletedTime,
  type BatchActionResult,
  type RecycleBinTask,
} from './boardTrashTypes';

const now = new Date('2026-12-26T12:00:00Z');

const sampleTasks: RecycleBinTask[] = [
  {
    id: 'task-1',
    name: 'Fix login redirect',
    listId: 'list-1',
    priority: 'high',
    estimationPoints: 3,
    labels: [
      { id: 'l-1', name: 'Auth', tone: 'red' },
      { id: 'l-2', name: 'Mobile', tone: 'blue' },
    ],
    projects: [{ id: 'p-1', name: 'Q4 Launch' }],
    deletedAt: '2026-12-24T12:00:00Z',
  },
  {
    id: 'task-2',
    name: 'Archive legacy docs',
    listId: 'list-2',
    priority: 'low',
    projects: [
      { id: 'p-1', name: 'Q4 Launch' },
      { id: 'p-2', name: 'Docs' },
    ],
    deletedAt: '2026-12-26T10:00:00Z',
  },
  {
    id: 'task-3',
    name: null,
    priority: null,
    deletedAt: '2026-12-26T11:59:30Z',
  },
];

describe('BoardRecycleBinSheet', () => {
  test('renders loading, empty, error with retry, offline, and no-permission states', async () => {
    const onRetry = jest.fn();
    const { rerender } = await render(
      <ThemeProvider reducedMotion>
        <BoardRecycleBinSheet
          scopeKey="u1::ws1"
          visible
          status="loading"
          boardId="b-1"
          tasks={[]}
          onClose={jest.fn()}
        />
      </ThemeProvider>
    );
    expect(screen.getByTestId('recycle-bin-loading')).toBeOnTheScreen();

    await rerender(
      <ThemeProvider reducedMotion>
        <BoardRecycleBinSheet
          scopeKey="u1::ws1"
          visible
          status="empty"
          boardId="b-1"
          tasks={[]}
          onClose={jest.fn()}
        />
      </ThemeProvider>
    );
    expect(screen.getByText('No deleted tasks')).toBeOnTheScreen();

    await rerender(
      <ThemeProvider reducedMotion>
        <BoardRecycleBinSheet
          scopeKey="u1::ws1"
          visible
          status="error"
          boardId="b-1"
          tasks={[]}
          onRetry={onRetry}
          onClose={jest.fn()}
        />
      </ThemeProvider>
    );
    expect(screen.getByTestId('recycle-bin-error')).toBeOnTheScreen();
    await fireEvent.press(screen.getByText('Retry'));
    expect(onRetry).toHaveBeenCalledTimes(1);

    await rerender(
      <ThemeProvider reducedMotion>
        <BoardRecycleBinSheet
          scopeKey="u1::ws1"
          visible
          status="empty"
          offline
          boardId="b-1"
          tasks={[]}
          onClose={jest.fn()}
        />
      </ThemeProvider>
    );
    expect(screen.getByTestId('recycle-bin-offline-empty')).toBeOnTheScreen();

    await rerender(
      <ThemeProvider reducedMotion>
        <BoardRecycleBinSheet
          scopeKey="u1::ws1"
          visible
          status="ready"
          offline
          boardId="b-1"
          tasks={sampleTasks}
          now={now}
          onClose={jest.fn()}
        />
      </ThemeProvider>
    );
    expect(screen.getByTestId('recycle-bin-offline-banner')).toBeOnTheScreen();
    expect(screen.getByText('Fix login redirect')).toBeOnTheScreen();

    await rerender(
      <ThemeProvider reducedMotion>
        <BoardRecycleBinSheet
          scopeKey="u1::ws1"
          visible
          status="no-permission"
          boardId="b-1"
          tasks={sampleTasks}
          canRestore
          canDeleteForever
          onRestoreTasks={jest.fn()}
          onDeleteTasksForever={jest.fn()}
          onRefresh={jest.fn()}
          onClose={jest.fn()}
        />
      </ThemeProvider>
    );
    expect(screen.getByTestId('recycle-bin-no-permission')).toBeOnTheScreen();
    expect(screen.getByText('Recycle Bin')).toBeOnTheScreen();
    expect(screen.queryByText('Fix login redirect')).toBeNull();
    expect(screen.queryByTestId('recycle-bin-refresh')).toBeNull();
    expect(screen.queryByTestId('recycle-bin-restore')).toBeNull();
    expect(screen.queryByTestId('recycle-bin-delete')).toBeNull();
  });

  test('shows each bulk action only when its permission prop is granted', async () => {
    const { rerender } = await render(
      <ThemeProvider reducedMotion>
        <BoardRecycleBinSheet
          scopeKey="u1::ws1"
          visible
          status="ready"
          boardId="b-1"
          tasks={sampleTasks}
          now={now}
          canRestore={false}
          canDeleteForever={false}
          onRestoreTasks={jest.fn()}
          onDeleteTasksForever={jest.fn()}
          onClose={jest.fn()}
        />
      </ThemeProvider>
    );

    expect(screen.queryByTestId('recycle-bin-select-all')).toBeNull();
    expect(screen.queryByTestId('recycle-bin-task-check-task-1')).toBeNull();

    await rerender(
      <ThemeProvider reducedMotion>
        <BoardRecycleBinSheet
          scopeKey="u1::ws1"
          visible
          status="ready"
          boardId="b-1"
          tasks={sampleTasks}
          now={now}
          canRestore
          canDeleteForever={false}
          onRestoreTasks={jest.fn()}
          onDeleteTasksForever={jest.fn()}
          onClose={jest.fn()}
        />
      </ThemeProvider>
    );

    await fireEvent.press(screen.getByTestId('recycle-bin-task-check-task-1'));
    expect(screen.getByTestId('recycle-bin-restore')).toBeOnTheScreen();
    expect(screen.queryByTestId('recycle-bin-delete')).toBeNull();
  });

  test('reports exact succeeded count and failed names on bulk restore and keeps failed tasks in the list', async () => {
    const onRestoreTasks = jest.fn<
      Promise<BatchActionResult>,
      [readonly string[]]
    >(async () => ({
      succeededIds: ['task-1', 'task-3'],
      failed: [{ id: 'task-2', message: 'List was archived' }],
    }));

    await render(
      <ThemeProvider reducedMotion>
        <BoardRecycleBinSheet
          scopeKey="u1::ws1"
          visible
          status="ready"
          boardId="b-1"
          tasks={sampleTasks}
          listNameById={{ 'list-1': 'Backlog', 'list-2': 'Archive' }}
          now={now}
          canRestore
          onRestoreTasks={onRestoreTasks}
          onClose={jest.fn()}
        />
      </ThemeProvider>
    );

    expect(screen.getByText('from: Backlog')).toBeOnTheScreen();
    expect(screen.getByText('3 pts')).toBeOnTheScreen();
    expect(screen.getByText('Q4 Launch')).toBeOnTheScreen();
    expect(screen.getByText('2 projects')).toBeOnTheScreen();
    expect(screen.getByText('Untitled task')).toBeOnTheScreen();

    await fireEvent.press(screen.getByTestId('recycle-bin-select-all'));
    await fireEvent.press(screen.getByTestId('recycle-bin-restore'));

    expect(onRestoreTasks).toHaveBeenCalledWith(['task-1', 'task-2', 'task-3']);
    expect(
      screen.getByText('Restored 2 tasks. 1 failed: Archive legacy docs.')
    ).toBeOnTheScreen();
    expect(screen.queryByText('Fix login redirect')).toBeNull();
    expect(screen.queryByText('Untitled task')).toBeNull();
    expect(screen.getByText('Archive legacy docs')).toBeOnTheScreen();
    expect(screen.getByText('List was archived')).toBeOnTheScreen();
  });

  test('confirms bulk permanent delete without preselecting final button and keeps failed tasks', async () => {
    const onDeleteTasksForever = jest.fn<
      Promise<BatchActionResult>,
      [readonly string[]]
    >(async () => ({
      succeededIds: ['task-1'],
      failed: [{ id: 'task-2', message: 'Locked by review' }],
    }));

    await render(
      <ThemeProvider reducedMotion>
        <BoardRecycleBinSheet
          scopeKey="u1::ws1"
          visible
          status="ready"
          boardId="b-1"
          tasks={sampleTasks.slice(0, 2)}
          now={now}
          canDeleteForever
          onDeleteTasksForever={onDeleteTasksForever}
          onClose={jest.fn()}
        />
      </ThemeProvider>
    );

    await fireEvent.press(screen.getByTestId('recycle-bin-select-all'));
    await fireEvent.press(screen.getByTestId('recycle-bin-delete'));

    expect(screen.getByTestId('recycle-bin-delete-confirm')).toBeOnTheScreen();
    expect(
      screen.getByTestId('recycle-bin-delete-confirm-forever')
    ).toBeDisabled();

    await fireEvent.press(
      screen.getByTestId('recycle-bin-delete-permanent-check')
    );
    await fireEvent.press(
      screen.getByTestId('recycle-bin-delete-confirm-forever')
    );

    expect(onDeleteTasksForever).toHaveBeenCalledWith(['task-1', 'task-2']);
    expect(
      screen.getByText('Deleted 1 task forever. 1 failed: Archive legacy docs.')
    ).toBeOnTheScreen();
    expect(screen.queryByText('Fix login redirect')).toBeNull();
    expect(screen.getByText('Archive legacy docs')).toBeOnTheScreen();
  });

  test('clears selection, closes, and ignores late batch responses when scopeKey changes', async () => {
    let resolveRestore!: (value: BatchActionResult) => void;
    const onRestoreTasks = jest.fn(
      () =>
        new Promise<BatchActionResult>((resolve) => {
          resolveRestore = resolve;
        })
    );
    const onClose = jest.fn();

    const { rerender } = await render(
      <ThemeProvider reducedMotion>
        <BoardRecycleBinSheet
          scopeKey="u1::ws1"
          visible
          status="ready"
          boardId="b-1"
          tasks={sampleTasks}
          now={now}
          canRestore
          onRestoreTasks={onRestoreTasks}
          onClose={onClose}
        />
      </ThemeProvider>
    );

    await fireEvent.press(screen.getByTestId('recycle-bin-task-check-task-1'));
    await fireEvent.press(screen.getByTestId('recycle-bin-restore'));
    await fireEvent.press(screen.getByTestId('recycle-bin-restore'));
    expect(onRestoreTasks).toHaveBeenCalledTimes(1);

    await rerender(
      <ThemeProvider reducedMotion>
        <BoardRecycleBinSheet
          scopeKey="u1::ws2"
          visible
          status="ready"
          boardId="b-1"
          tasks={sampleTasks}
          now={now}
          canRestore
          onRestoreTasks={onRestoreTasks}
          onClose={onClose}
        />
      </ThemeProvider>
    );

    expect(onClose).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('recycle-bin-restore')).toBeNull();

    await act(async () => {
      resolveRestore({ succeededIds: ['task-1'], failed: [] });
      await Promise.resolve();
    });

    expect(screen.queryByTestId('recycle-bin-batch-banner')).toBeNull();
  });

  test('disables bulk actions while refreshing, closes on boardId change, parses Postgres deletedAt, and names single task in Vietnamese', async () => {
    expect(
      formatRecycleBinDeletedTime('2026-12-26 10:00:00+00', now, 'en')
    ).toBe('Deleted 2h ago');

    let resolveRefresh!: () => void;
    const onRefresh = jest.fn(
      () =>
        new Promise<void>((resolve) => {
          resolveRefresh = resolve;
        })
    );
    const onClose = jest.fn();

    const { rerender } = await render(
      <ThemeProvider reducedMotion>
        <BoardRecycleBinSheet
          scopeKey="u1::ws1"
          visible
          status="ready"
          boardId="b-1"
          tasks={sampleTasks.slice(0, 2)}
          now={now}
          canRestore
          canDeleteForever
          onRefresh={onRefresh}
          onRestoreTasks={jest.fn()}
          onDeleteTasksForever={jest.fn()}
          onClose={onClose}
        />
      </ThemeProvider>
    );

    await fireEvent.press(screen.getByTestId('recycle-bin-task-check-task-1'));
    await fireEvent.press(screen.getByTestId('recycle-bin-refresh'));
    expect(screen.getByTestId('recycle-bin-restore')).toBeDisabled();
    expect(screen.getByTestId('recycle-bin-delete')).toBeDisabled();

    // Switching boardId while open closes the recycle bin and ignores the late refresh.
    await rerender(
      <ThemeProvider reducedMotion>
        <BoardRecycleBinSheet
          scopeKey="u1::ws1"
          visible
          status="ready"
          boardId="b-2"
          tasks={sampleTasks.slice(0, 2)}
          now={now}
          canRestore
          canDeleteForever
          onRefresh={onRefresh}
          onRestoreTasks={jest.fn()}
          onDeleteTasksForever={jest.fn()}
          onClose={onClose}
        />
      </ThemeProvider>
    );
    expect(onClose).toHaveBeenCalledTimes(1);

    await act(async () => {
      resolveRefresh();
      await Promise.resolve();
    });

    // Vietnamese permanent delete for 1 task uses =1{...} and names the task.
    await rerender(
      <ThemeProvider reducedMotion>
        <BoardRecycleBinSheet
          scopeKey="u1::ws1"
          visible
          status="ready"
          locale="vi"
          boardId="b-2"
          tasks={[sampleTasks[0]!]}
          now={now}
          canDeleteForever
          onDeleteTasksForever={jest.fn()}
          onClose={onClose}
        />
      </ThemeProvider>
    );
    await fireEvent.press(screen.getByTestId('recycle-bin-task-check-task-1'));
    await fireEvent.press(screen.getByTestId('recycle-bin-delete'));
    expect(
      screen.getByText('Xóa vĩnh viễn "Fix login redirect"?')
    ).toBeOnTheScreen();
    expect(
      screen.getByText('Tôi hiểu "Fix login redirect" không thể khôi phục')
    ).toBeOnTheScreen();
  });
});
