import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { ThemeProvider } from '../../ui';
import { TaskRevertSheet } from './TaskRevertSheet';
import type { TaskRevertCurrentState, TaskSnapshot } from './taskHistoryTypes';

const currentTask: TaskRevertCurrentState = {
  id: 't-1',
  name: 'Ship onboarding',
  priority: 'high',
  listId: 'l-2',
  listName: 'In Progress',
  assignees: [{ id: 'u1', name: 'Minh Tran' }],
};

const snapshot: TaskSnapshot = {
  name: 'Onboarding draft',
  priority: 'low',
  listId: 'l-2',
  listName: 'In Progress',
  assignees: [{ id: 'u2', name: 'Linh Nguyen' }],
};

describe('TaskRevertSheet', () => {
  test('shows exact changed fields from -> to, asks first before reverting, and sends only selected fields', async () => {
    const onRevert = jest.fn().mockResolvedValue({ ok: true });
    const onReverted = jest.fn();
    const onClose = jest.fn();

    await render(
      <ThemeProvider reducedMotion>
        <TaskRevertSheet
          scopeKey="acct-1:ws-1"
          taskId="t-1"
          visible
          historyId="h-1"
          snapshotHistoryId="h-1"
          status="ready"
          currentTask={currentTask}
          snapshot={snapshot}
          canRevert
          onRevert={onRevert}
          onReverted={onReverted}
          onClose={onClose}
        />
      </ThemeProvider>
    );

    expect(screen.getByText('3 fields different')).toBeOnTheScreen();
    expect(screen.getByText('Current: Ship onboarding')).toBeOnTheScreen();
    expect(screen.getByText('Restore to: Onboarding draft')).toBeOnTheScreen();
    expect(screen.getByText('Current: High')).toBeOnTheScreen();
    expect(screen.getByText('Restore to: Low')).toBeOnTheScreen();
    expect(screen.getByText('Current: Minh Tran')).toBeOnTheScreen();
    expect(screen.getByText('Restore to: Linh Nguyen')).toBeOnTheScreen();

    // Deselect priority so only name and assignees revert.
    await fireEvent.press(screen.getByTestId('task-revert-field-priority'));
    await fireEvent.press(screen.getByTestId('task-revert-submit'));

    // Confirmation dialog must ask first with the exact chosen changes.
    expect(onRevert).not.toHaveBeenCalled();
    expect(screen.getByTestId('task-revert-confirm-dialog')).toBeOnTheScreen();
    expect(
      screen.getByText('Name: Ship onboarding → Onboarding draft')
    ).toBeOnTheScreen();
    expect(
      screen.getByText('Assignees: Minh Tran → Linh Nguyen')
    ).toBeOnTheScreen();
    expect(screen.queryByTestId('task-revert-confirm-priority')).toBeNull();

    const confirmButtons = screen.getAllByText('Revert 2 fields');
    await fireEvent.press(confirmButtons[confirmButtons.length - 1]!);

    expect(onRevert).toHaveBeenCalledWith('h-1', ['name', 'assignees']);
    expect(onReverted).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  test('after a refusal nothing looks reverted and sheet stays open with refusal message', async () => {
    let resolveRevert!: () => void;
    const onRevert = jest.fn(
      () =>
        new Promise<{ ok: false; reason: 'forbidden' }>((resolve) => {
          resolveRevert = () => resolve({ ok: false, reason: 'forbidden' });
        })
    );
    const onReverted = jest.fn();
    const onClose = jest.fn();

    await render(
      <ThemeProvider reducedMotion>
        <TaskRevertSheet
          scopeKey="acct-1:ws-1"
          taskId="t-1"
          visible
          historyId="h-1"
          snapshotHistoryId="h-1"
          status="ready"
          currentTask={currentTask}
          snapshot={snapshot}
          canRevert
          onRevert={onRevert}
          onReverted={onReverted}
          onClose={onClose}
        />
      </ThemeProvider>
    );

    await fireEvent.press(screen.getByTestId('task-revert-submit'));
    const confirmButtons = screen.getAllByText('Revert 3 fields');
    const confirmButton = confirmButtons[confirmButtons.length - 1]!;
    await fireEvent.press(confirmButton);
    await fireEvent.press(confirmButton);
    expect(onRevert).toHaveBeenCalledTimes(1);

    await act(async () => {
      resolveRevert();
      await Promise.resolve();
    });

    expect(onReverted).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByTestId('task-revert-error')).toBeOnTheScreen();
    expect(
      screen.getByText("You don't have permission to do this.")
    ).toBeOnTheScreen();
    expect(screen.getByText('Current: Ship onboarding')).toBeOnTheScreen();
    expect(screen.getByText('Restore to: Onboarding draft')).toBeOnTheScreen();
  });

  test('renders loading, empty, error, offline, and no-permission without leaking task title or people', async () => {
    const onRetry = jest.fn();
    const { rerender } = await render(
      <ThemeProvider reducedMotion>
        <TaskRevertSheet
          scopeKey="acct-1:ws-1"
          taskId="t-1"
          visible
          historyId="h-1"
          snapshotHistoryId={null}
          status="loading"
          currentTask={currentTask}
          snapshot={null}
          canRevert
          onClose={jest.fn()}
        />
      </ThemeProvider>
    );
    expect(screen.getByTestId('task-revert-loading')).toBeOnTheScreen();

    await rerender(
      <ThemeProvider reducedMotion>
        <TaskRevertSheet
          scopeKey="acct-1:ws-1"
          taskId="t-1"
          visible
          historyId="h-1"
          snapshotHistoryId="h-1"
          status="ready"
          currentTask={currentTask}
          snapshot={{
            name: currentTask.name,
            priority: currentTask.priority,
            listId: currentTask.listId,
            assignees: currentTask.assignees,
          }}
          canRevert
          onClose={jest.fn()}
        />
      </ThemeProvider>
    );
    expect(screen.getByText('No changes from current')).toBeOnTheScreen();

    await rerender(
      <ThemeProvider reducedMotion>
        <TaskRevertSheet
          scopeKey="acct-1:ws-1"
          taskId="t-1"
          visible
          historyId="h-1"
          snapshotHistoryId="h-1"
          status="error"
          currentTask={currentTask}
          snapshot={null}
          canRevert
          onRetry={onRetry}
          onClose={jest.fn()}
        />
      </ThemeProvider>
    );
    await fireEvent.press(screen.getByText('Retry'));
    expect(onRetry).toHaveBeenCalledTimes(1);

    await rerender(
      <ThemeProvider reducedMotion>
        <TaskRevertSheet
          scopeKey="acct-1:ws-1"
          taskId="t-1"
          visible
          historyId="h-1"
          snapshotHistoryId="h-1"
          status="no-permission"
          offline
          currentTask={currentTask}
          snapshot={snapshot}
          canRevert
          onRevert={jest.fn()}
          onClose={jest.fn()}
        />
      </ThemeProvider>
    );
    expect(screen.getByText('Task Snapshot')).toBeOnTheScreen();
    expect(screen.getByTestId('task-revert-no-permission')).toBeOnTheScreen();
    expect(screen.queryByText(/Ship onboarding/)).toBeNull();
    expect(screen.queryByText(/Minh Tran/)).toBeNull();
    expect(screen.queryByTestId('task-revert-submit')).toBeNull();
  });

  test('hides revert actions when canRevert is false and closes on scopeKey change', async () => {
    const onClose = jest.fn();
    const { rerender } = await render(
      <ThemeProvider reducedMotion>
        <TaskRevertSheet
          scopeKey="acct-1:ws-1"
          taskId="t-1"
          visible
          historyId="h-1"
          snapshotHistoryId="h-1"
          status="ready"
          currentTask={currentTask}
          snapshot={snapshot}
          canRevert={false}
          onRevert={jest.fn()}
          onClose={onClose}
        />
      </ThemeProvider>
    );

    expect(screen.queryByTestId('task-revert-submit')).toBeNull();
    expect(screen.queryByTestId('task-revert-toggle-all')).toBeNull();

    await rerender(
      <ThemeProvider reducedMotion>
        <TaskRevertSheet
          scopeKey="acct-2:ws-2"
          taskId="t-1"
          visible
          historyId="h-1"
          snapshotHistoryId="h-1"
          status="ready"
          currentTask={currentTask}
          snapshot={snapshot}
          canRevert={false}
          onRevert={jest.fn()}
          onClose={onClose}
        />
      </ThemeProvider>
    );
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  test('does not show or preselect a stale snapshot from another history entry until this entry arrives', async () => {
    const onRevert = jest.fn().mockResolvedValue({ ok: true });
    const snapshotB: TaskSnapshot = {
      name: currentTask.name,
      priority: 'low',
      listId: currentTask.listId,
      assignees: currentTask.assignees,
    };

    const { rerender } = await render(
      <ThemeProvider reducedMotion>
        <TaskRevertSheet
          scopeKey="acct-1:ws-1"
          taskId="t-1"
          visible
          historyId="h-2"
          snapshotHistoryId="h-1"
          status="ready"
          currentTask={currentTask}
          snapshot={snapshot}
          canRevert
          onRevert={onRevert}
          onClose={jest.fn()}
        />
      </ThemeProvider>
    );

    // Stale snapshot from h-1 must not render or lock preselection for h-2.
    expect(screen.getByTestId('task-revert-loading')).toBeOnTheScreen();
    expect(screen.queryByText('Restore to: Onboarding draft')).toBeNull();
    expect(screen.queryByTestId('task-revert-submit')).toBeNull();

    // Once h-2's own snapshot arrives, only h-2's differing loaded fields preselect.
    await rerender(
      <ThemeProvider reducedMotion>
        <TaskRevertSheet
          scopeKey="acct-1:ws-1"
          taskId="t-1"
          visible
          historyId="h-2"
          snapshotHistoryId="h-2"
          status="ready"
          currentTask={currentTask}
          snapshot={snapshotB}
          canRevert
          onRevert={onRevert}
          onClose={jest.fn()}
        />
      </ThemeProvider>
    );

    expect(screen.getByText('1 field different')).toBeOnTheScreen();
    await fireEvent.press(screen.getByTestId('task-revert-submit'));
    const confirmButtons = screen.getAllByText('Revert 1 field');
    await fireEvent.press(confirmButtons[confirmButtons.length - 1]!);
    expect(onRevert).toHaveBeenCalledWith('h-2', ['priority']);
  });

  test('closes revert confirmation dialog if status becomes no-permission while canRevert stays true', async () => {
    const { rerender } = await render(
      <ThemeProvider reducedMotion>
        <TaskRevertSheet
          scopeKey="acct-1:ws-1"
          taskId="t-1"
          visible
          historyId="h-1"
          snapshotHistoryId="h-1"
          status="ready"
          currentTask={currentTask}
          snapshot={snapshot}
          canRevert
          onRevert={jest.fn()}
          onClose={jest.fn()}
        />
      </ThemeProvider>
    );

    await fireEvent.press(screen.getByTestId('task-revert-submit'));
    expect(screen.getByTestId('task-revert-confirm-dialog')).toBeOnTheScreen();

    await rerender(
      <ThemeProvider reducedMotion>
        <TaskRevertSheet
          scopeKey="acct-1:ws-1"
          taskId="t-1"
          visible
          historyId="h-1"
          snapshotHistoryId="h-1"
          status="no-permission"
          currentTask={currentTask}
          snapshot={snapshot}
          canRevert
          onRevert={jest.fn()}
          onClose={jest.fn()}
        />
      </ThemeProvider>
    );

    expect(screen.getByTestId('task-revert-no-permission')).toBeOnTheScreen();
    expect(screen.queryByTestId('task-revert-confirm-dialog')).toBeNull();
  });
});
