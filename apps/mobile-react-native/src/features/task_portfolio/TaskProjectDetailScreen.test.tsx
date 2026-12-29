import React from 'react';
import { act, fireEvent, render } from '@testing-library/react-native';
import { formatMessage, getMessages } from '../../l10n';
import { ThemeProvider } from '../../ui';
import { TaskProjectDetailScreen } from './TaskProjectDetailScreen';
import type { TaskProjectSummary, TaskProjectUpdate } from './types';

const wrap = (ui: React.ReactElement) =>
  render(<ThemeProvider mode="light">{ui}</ThemeProvider>);

const PROJECT: TaskProjectSummary = {
  id: 'proj-1',
  name: 'Alpha',
  status: 'active',
  lead: {
    id: 'u-1',
    displayName: 'Alice',
    avatarUrl: 'https://example.com/a.png',
  },
  startDate: '2026-05-01',
  endDate: '2026-05-10',
  tasksCount: 2,
  completedTasksCount: 1,
  linkedTasks: [{ id: 't-1', name: 'Ship build' }],
};

const UPDATE: TaskProjectUpdate = {
  id: 'upd-1',
  creatorId: 'u-1',
  creatorName: 'Alice',
  content: 'Initial note',
  createdAtLabel: 'Just now',
};

describe('TaskProjectDetailScreen', () => {
  it('supports posting, editing, and awaiting delete on project updates and clears draft on scopeKey change', async () => {
    const onPostUpdate = jest.fn().mockResolvedValue(undefined);
    const onEditUpdate = jest.fn().mockResolvedValue(undefined);
    const onDeleteUpdate = jest
      .fn()
      .mockRejectedValue(new Error('Update delete failed'));

    const { getByTestId, getAllByText, rerender } = await wrap(
      <TaskProjectDetailScreen
        status="ready"
        scopeKey="acct-1:ws-1"
        project={PROJECT}
        availableTasks={[]}
        updates={[UPDATE]}
        currentUserId="u-1"
        canManage
        onPostUpdate={onPostUpdate}
        onEditUpdate={onEditUpdate}
        onDeleteUpdate={onDeleteUpdate}
      />
    );

    await fireEvent.changeText(
      getByTestId('project-update-composer'),
      'New status'
    );
    await fireEvent.press(getByTestId('project-update-post'));
    expect(onPostUpdate).toHaveBeenCalledWith('New status');

    await fireEvent.press(getByTestId('project-update-edit-upd-1'));
    await fireEvent.changeText(
      getByTestId('project-update-edit-input-upd-1'),
      'Edited note'
    );
    await fireEvent.press(getByTestId('project-update-save-upd-1'));
    expect(onEditUpdate).toHaveBeenCalledWith('upd-1', 'Edited note');

    await fireEvent.press(getByTestId('project-update-delete-upd-1'));
    const confirmBtns = getAllByText('Delete update');
    await fireEvent.press(confirmBtns[confirmBtns.length - 1]!);
    expect(onDeleteUpdate).toHaveBeenCalledWith('upd-1');
    expect(getByTestId('project-update-delete-error')).toBeTruthy();

    await rerender(
      <ThemeProvider mode="light">
        <TaskProjectDetailScreen
          status="ready"
          scopeKey="acct-2:ws-2"
          project={PROJECT}
          availableTasks={[]}
          updates={[UPDATE]}
          currentUserId="u-1"
          canManage
          onPostUpdate={onPostUpdate}
        />
      </ThemeProvider>
    );
    expect(getByTestId('project-update-composer').props.value).toBe('');
  });

  it('shows only the general area title on no-permission with no record name, status, or action buttons', async () => {
    const en = getMessages('en');
    const { getByText, queryByText, queryByTestId } = await wrap(
      <TaskProjectDetailScreen
        status="no-permission"
        scopeKey="acct-1:ws-1"
        project={PROJECT}
        availableTasks={[{ id: 't-2', name: 'Hidden task' }]}
        updates={[UPDATE]}
        currentUserId="u-1"
        canManage
        onEditProject={jest.fn()}
        onDeleteProject={jest.fn()}
        onLinkTask={jest.fn()}
      />
    );

    expect(getByText(en.taskPortfolioTitle)).toBeTruthy();
    expect(getByText(en.taskPortfolioAccessDeniedTitle)).toBeTruthy();
    expect(queryByText('Alpha')).toBeNull();
    expect(queryByText(en.taskPortfolioProjectStatusActive)).toBeNull();
    expect(queryByTestId('project-detail-edit')).toBeNull();
    expect(queryByTestId('project-detail-delete')).toBeNull();
    expect(queryByTestId('project-detail-link-task')).toBeNull();
  });

  it('names the project in the permanent delete confirmation dialog', async () => {
    const en = getMessages('en');
    const { getByTestId, getByText } = await wrap(
      <TaskProjectDetailScreen
        status="ready"
        scopeKey="acct-1:ws-1"
        project={PROJECT}
        availableTasks={[]}
        canManage
        onDeleteProject={jest.fn()}
      />
    );

    await fireEvent.press(getByTestId('project-detail-delete'));
    expect(
      getByText(
        formatMessage(
          en.taskPortfolioDeleteProjectConfirmNamed,
          { name: 'Alpha' },
          'en'
        )
      )
    ).toBeTruthy();
  });

  it('closes open sheets and dialogs, drops search draft, and ignores late errors when scopeKey changes', async () => {
    let rejectDelete: ((error: Error) => void) | null = null;
    const onDeleteProject = jest.fn(
      () =>
        new Promise<void>((_resolve, reject) => {
          rejectDelete = reject;
        })
    );
    const onActionError = jest.fn();

    const { getByTestId, getAllByText, queryByTestId, queryByText, rerender } =
      await wrap(
        <TaskProjectDetailScreen
          status="ready"
          scopeKey="acct-1:ws-1"
          project={PROJECT}
          availableTasks={[{ id: 't-2', name: 'Prepare release' }]}
          canManage
          onLinkTask={jest.fn()}
          onDeleteProject={onDeleteProject}
          onActionError={onActionError}
        />
      );

    await fireEvent.press(getByTestId('project-detail-link-task'));
    await fireEvent.changeText(
      getByTestId('project-detail-link-task-search'),
      'Prepare'
    );
    expect(getByTestId('project-detail-link-task-sheet')).toBeTruthy();

    await rerender(
      <ThemeProvider mode="light">
        <TaskProjectDetailScreen
          status="ready"
          scopeKey="acct-2:ws-2"
          project={PROJECT}
          availableTasks={[{ id: 't-2', name: 'Prepare release' }]}
          canManage
          onLinkTask={jest.fn()}
          onDeleteProject={onDeleteProject}
          onActionError={onActionError}
        />
      </ThemeProvider>
    );
    expect(queryByTestId('project-detail-link-task-sheet')).toBeNull();

    await fireEvent.press(getByTestId('project-detail-delete'));
    const confirmBtns = getAllByText('Delete project');
    await fireEvent.press(confirmBtns[confirmBtns.length - 1]!);

    await rerender(
      <ThemeProvider mode="light">
        <TaskProjectDetailScreen
          status="ready"
          scopeKey="acct-3:ws-3"
          project={PROJECT}
          availableTasks={[]}
          canManage
          onDeleteProject={onDeleteProject}
          onActionError={onActionError}
        />
      </ThemeProvider>
    );
    expect(queryByTestId('project-detail-delete-dialog')).toBeNull();

    await act(async () => {
      rejectDelete?.(new Error('Stale delete failure'));
      await Promise.resolve();
    });

    expect(queryByText('Stale delete failure')).toBeNull();
    expect(onActionError).not.toHaveBeenCalled();
  });
});
