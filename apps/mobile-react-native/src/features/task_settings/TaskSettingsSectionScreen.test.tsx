import React from 'react';
import { act, fireEvent, render } from '@testing-library/react-native';
import { formatMessage, getMessages } from '../../l10n';
import { ThemeProvider } from '../../ui';
import type {
  TaskInitiativeSummary,
  TaskProjectSummary,
} from '../task_portfolio/types';
import { TaskSettingsSectionScreen } from './TaskSettingsSectionScreen';

const wrap = (ui: React.ReactElement) =>
  render(<ThemeProvider mode="light">{ui}</ThemeProvider>);

const PROJECT: TaskProjectSummary = {
  id: 'p-1',
  name: 'Alpha',
  status: 'active',
  tasksCount: 3,
  completedTasksCount: 1,
  linkedTasks: [],
};

const INITIATIVE: TaskInitiativeSummary = {
  id: 'i-1',
  name: 'Growth',
  status: 'active',
  projectsCount: 1,
  linkedProjects: [],
};

describe('TaskSettingsSectionScreen', () => {
  it('renders section-specific empty states for initiatives and labels', async () => {
    const vi = getMessages('vi');
    const { getByText, queryByText } = await wrap(
      <TaskSettingsSectionScreen
        scopeKey="acct-1:ws-1"
        section="initiatives"
        status="empty"
      />
    );
    expect(getByText('No initiatives yet')).toBeTruthy();
    expect(queryByText('No projects yet')).toBeNull();

    const { getByText: getLabelText, queryByText: queryLabelText } = await wrap(
      <TaskSettingsSectionScreen
        scopeKey="acct-1:ws-1"
        section="labels"
        status="empty"
        locale="vi"
      />
    );
    expect(getLabelText(vi.taskLabelsEmptyTitle)).toBeTruthy();
    expect(queryLabelText('No projects yet')).toBeNull();
  });

  it('keeps project cards non-interactive when onSelectProject is undefined', async () => {
    const { getByTestId } = await wrap(
      <TaskSettingsSectionScreen
        scopeKey="acct-1:ws-1"
        section="projects"
        status="ready"
        projects={[PROJECT]}
      />
    );

    expect(
      getByTestId('portfolio-project-card-p-1').props.accessibilityRole
    ).not.toBe('button');
  });

  it('awaits onDeleteLabel, names the label, and displays error inside dialog on rejection', async () => {
    const en = getMessages('en');
    const onDeleteLabel = jest.fn().mockRejectedValue(new Error('Refused'));
    const { getByTestId, getAllByText, getByText } = await wrap(
      <TaskSettingsSectionScreen
        scopeKey="acct-1:ws-1"
        section="labels"
        status="ready"
        labels={[{ id: 'l-1', name: 'Bug', color: '#FF0000' }]}
        canManage
        onDeleteLabel={onDeleteLabel}
      />
    );

    await fireEvent.press(getByTestId('task-settings-label-delete-l-1'));
    expect(
      getByText(
        formatMessage(en.taskLabelsDeleteConfirmNamed, { name: 'Bug' }, 'en')
      )
    ).toBeTruthy();

    const deleteBtns = getAllByText('Delete label');
    await fireEvent.press(deleteBtns[deleteBtns.length - 1]!);

    expect(onDeleteLabel).toHaveBeenCalledWith({
      id: 'l-1',
      name: 'Bug',
      color: '#FF0000',
    });
    expect(getByTestId('task-settings-label-delete-error')).toBeTruthy();
  });

  it('names projects and initiatives in permanent delete confirmation dialogs', async () => {
    const en = getMessages('en');
    const onDeleteProject = jest.fn().mockResolvedValue(undefined);
    const { getByTestId, getByText, getAllByText } = await wrap(
      <TaskSettingsSectionScreen
        scopeKey="acct-1:ws-1"
        section="projects"
        status="ready"
        projects={[PROJECT]}
        canManage
        onDeleteProject={onDeleteProject}
      />
    );

    await fireEvent.press(getByTestId('portfolio-project-delete-p-1'));
    expect(
      getByText(
        formatMessage(
          en.taskPortfolioDeleteProjectConfirmNamed,
          { name: 'Alpha' },
          'en'
        )
      )
    ).toBeTruthy();
    expect(onDeleteProject).not.toHaveBeenCalled();

    const projectConfirmBtns = getAllByText(en.taskPortfolioDeleteProject);
    await fireEvent.press(projectConfirmBtns[projectConfirmBtns.length - 1]!);
    expect(onDeleteProject).toHaveBeenCalledWith(PROJECT);

    const onDeleteInitiative = jest.fn().mockResolvedValue(undefined);
    const {
      getByTestId: getInitTestId,
      getByText: getInitText,
      getAllByText: getAllInitText,
    } = await wrap(
      <TaskSettingsSectionScreen
        scopeKey="acct-1:ws-1"
        section="initiatives"
        status="ready"
        initiatives={[INITIATIVE]}
        canManage
        onDeleteInitiative={onDeleteInitiative}
      />
    );

    await fireEvent.press(getInitTestId('portfolio-initiative-delete-i-1'));
    expect(
      getInitText(
        formatMessage(
          en.taskPortfolioDeleteInitiativeConfirmNamed,
          { name: 'Growth' },
          'en'
        )
      )
    ).toBeTruthy();
    expect(onDeleteInitiative).not.toHaveBeenCalled();

    const initConfirmBtns = getAllInitText(en.taskPortfolioDeleteInitiative);
    await fireEvent.press(initConfirmBtns[initConfirmBtns.length - 1]!);
    expect(onDeleteInitiative).toHaveBeenCalledWith(INITIATIVE);
  });

  it('shows only the general area title on no-permission with no create button or records', async () => {
    const en = getMessages('en');
    const { getByText, queryByText, queryByTestId } = await wrap(
      <TaskSettingsSectionScreen
        scopeKey="acct-1:ws-1"
        section="projects"
        status="no-permission"
        projects={[PROJECT]}
        canManage
        onCreateProject={jest.fn()}
      />
    );

    expect(getByText(en.taskPortfolioProjectsTab)).toBeTruthy();
    expect(getByText(en.taskPortfolioAccessDeniedTitle)).toBeTruthy();
    expect(queryByTestId('task-settings-section-create')).toBeNull();
    expect(queryByText('Alpha')).toBeNull();
  });

  it('closes dialogs and ignores late delete errors when scopeKey changes', async () => {
    let rejectDelete: ((error: Error) => void) | null = null;
    const onDeleteLabel = jest.fn(
      () =>
        new Promise<void>((_resolve, reject) => {
          rejectDelete = reject;
        })
    );
    const onActionError = jest.fn();

    const { getByTestId, getAllByText, queryByTestId, queryByText, rerender } =
      await wrap(
        <TaskSettingsSectionScreen
          scopeKey="acct-1:ws-1"
          section="labels"
          status="ready"
          labels={[{ id: 'l-1', name: 'Bug', color: '#FF0000' }]}
          canManage
          onDeleteLabel={onDeleteLabel}
          onActionError={onActionError}
        />
      );

    await fireEvent.press(getByTestId('task-settings-label-delete-l-1'));
    const deleteBtns = getAllByText('Delete label');
    await fireEvent.press(deleteBtns[deleteBtns.length - 1]!);

    await rerender(
      <ThemeProvider mode="light">
        <TaskSettingsSectionScreen
          scopeKey="acct-2:ws-2"
          section="labels"
          status="ready"
          labels={[{ id: 'l-1', name: 'Bug', color: '#FF0000' }]}
          canManage
          onDeleteLabel={onDeleteLabel}
          onActionError={onActionError}
        />
      </ThemeProvider>
    );

    expect(queryByTestId('task-settings-label-delete-dialog')).toBeNull();

    await act(async () => {
      rejectDelete?.(new Error('Stale section delete error'));
      await Promise.resolve();
    });

    expect(queryByText('Stale section delete error')).toBeNull();
    expect(onActionError).not.toHaveBeenCalled();
  });
});
