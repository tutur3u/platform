import React from 'react';
import { act, fireEvent, render } from '@testing-library/react-native';
import { formatMessage, getMessages } from '../../l10n';
import { ThemeProvider } from '../../ui';
import { TaskPortfolioScreen } from './TaskPortfolioScreen';
import type { TaskInitiativeSummary, TaskProjectSummary } from './types';

const wrap = (ui: React.ReactElement) =>
  render(<ThemeProvider mode="light">{ui}</ThemeProvider>);

const PROJECT: TaskProjectSummary = {
  id: 'proj-1',
  name: 'Alpha',
  status: 'active',
  startDate: '2026-05-01',
  endDate: '2026-05-10',
  tasksCount: 4,
  completedTasksCount: 2,
  linkedTasks: [],
};

const INITIATIVE: TaskInitiativeSummary = {
  id: 'init-1',
  name: 'Growth',
  status: 'active',
  projectsCount: 1,
  linkedProjects: [{ id: 'proj-1', name: 'Alpha' }],
};

describe('TaskPortfolioScreen', () => {
  it('shows initiatives empty state when activeTab is initiatives and status is empty', async () => {
    const { getByText, queryByText } = await wrap(
      <TaskPortfolioScreen
        scopeKey="acct-1:ws-1"
        status="empty"
        activeTab="initiatives"
        onTabChange={jest.fn()}
        projects={[]}
        initiatives={[]}
        onSelectProject={jest.fn()}
      />
    );

    expect(getByText('No initiatives yet')).toBeTruthy();
    expect(queryByText('No projects yet')).toBeNull();
  });

  it('formats localized project timeline and uses project remove label on unlink button', async () => {
    const { getByTestId } = await wrap(
      <TaskPortfolioScreen
        scopeKey="acct-1:ws-1"
        status="ready"
        locale="vi"
        activeTab="projects"
        onTabChange={jest.fn()}
        projects={[PROJECT]}
        initiatives={[INITIATIVE]}
        canManage
        onSelectProject={jest.fn()}
        onLinkInitiativeProject={jest.fn()}
        onUnlinkInitiativeProject={jest.fn()}
      />
    );

    expect(
      getByTestId('portfolio-project-timeline-proj-1').props.children
    ).not.toContain('2026-05-01');

    const { getByTestId: getInitTestId } = await wrap(
      <TaskPortfolioScreen
        scopeKey="acct-1:ws-1"
        status="ready"
        activeTab="initiatives"
        onTabChange={jest.fn()}
        projects={[PROJECT]}
        initiatives={[INITIATIVE]}
        canManage
        onSelectProject={jest.fn()}
        onLinkInitiativeProject={jest.fn()}
        onUnlinkInitiativeProject={jest.fn()}
      />
    );

    await fireEvent.press(getInitTestId('portfolio-initiative-manage-init-1'));
    expect(
      getInitTestId('portfolio-unlink-project-proj-1').props.accessibilityLabel
    ).toBe('Remove Alpha');
  });

  it('awaits async project delete, names the project, and displays error in dialog on rejection', async () => {
    const en = getMessages('en');
    const onDeleteProject = jest
      .fn()
      .mockRejectedValue(new Error('Delete denied'));
    const { getByTestId, getAllByText, getByText } = await wrap(
      <TaskPortfolioScreen
        scopeKey="acct-1:ws-1"
        status="ready"
        activeTab="projects"
        onTabChange={jest.fn()}
        projects={[PROJECT]}
        initiatives={[]}
        canManage
        onSelectProject={jest.fn()}
        onDeleteProject={onDeleteProject}
      />
    );

    await fireEvent.press(getByTestId('portfolio-project-delete-proj-1'));
    expect(
      getByText(
        formatMessage(
          en.taskPortfolioDeleteProjectConfirmNamed,
          { name: 'Alpha' },
          'en'
        )
      )
    ).toBeTruthy();

    const buttons = getAllByText('Delete project');
    await fireEvent.press(buttons[buttons.length - 1]!);

    expect(onDeleteProject).toHaveBeenCalledWith(PROJECT);
    expect(getByTestId('portfolio-delete-project-error')).toBeTruthy();
  });

  it('names the initiative in the permanent delete confirmation dialog', async () => {
    const en = getMessages('en');
    const { getByTestId, getByText } = await wrap(
      <TaskPortfolioScreen
        scopeKey="acct-1:ws-1"
        status="ready"
        activeTab="initiatives"
        onTabChange={jest.fn()}
        projects={[PROJECT]}
        initiatives={[INITIATIVE]}
        canManage
        onSelectProject={jest.fn()}
        onDeleteInitiative={jest.fn()}
      />
    );

    await fireEvent.press(getByTestId('portfolio-initiative-delete-init-1'));
    expect(
      getByText(
        formatMessage(
          en.taskPortfolioDeleteInitiativeConfirmNamed,
          { name: 'Growth' },
          'en'
        )
      )
    ).toBeTruthy();
  });

  it('shows only the general area title on no-permission with no buttons, tabs, or records', async () => {
    const en = getMessages('en');
    const { getByText, queryByText, queryByTestId } = await wrap(
      <TaskPortfolioScreen
        scopeKey="acct-1:ws-1"
        status="no-permission"
        activeTab="projects"
        onTabChange={jest.fn()}
        projects={[PROJECT]}
        initiatives={[INITIATIVE]}
        canManage
        onSelectProject={jest.fn()}
        onCreateProject={jest.fn()}
      />
    );

    expect(getByText(en.taskPortfolioTitle)).toBeTruthy();
    expect(getByText(en.taskPortfolioAccessDeniedTitle)).toBeTruthy();
    expect(queryByTestId('portfolio-create-button')).toBeNull();
    expect(queryByTestId('portfolio-tabs')).toBeNull();
    expect(queryByText('Alpha')).toBeNull();
  });

  it('closes sheets and dialogs and ignores late errors when scopeKey changes', async () => {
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
        <TaskPortfolioScreen
          scopeKey="acct-1:ws-1"
          status="ready"
          activeTab="projects"
          onTabChange={jest.fn()}
          projects={[PROJECT]}
          initiatives={[INITIATIVE]}
          canManage
          onSelectProject={jest.fn()}
          onDeleteProject={onDeleteProject}
          onActionError={onActionError}
        />
      );

    await fireEvent.press(getByTestId('portfolio-project-delete-proj-1'));
    const confirmBtns = getAllByText('Delete project');
    await fireEvent.press(confirmBtns[confirmBtns.length - 1]!);

    await rerender(
      <ThemeProvider mode="light">
        <TaskPortfolioScreen
          scopeKey="acct-2:ws-2"
          status="ready"
          activeTab="projects"
          onTabChange={jest.fn()}
          projects={[PROJECT]}
          initiatives={[INITIATIVE]}
          canManage
          onSelectProject={jest.fn()}
          onDeleteProject={onDeleteProject}
          onActionError={onActionError}
        />
      </ThemeProvider>
    );

    expect(queryByTestId('portfolio-delete-project-dialog')).toBeNull();

    await act(async () => {
      rejectDelete?.(new Error('Stale portfolio delete error'));
      await Promise.resolve();
    });

    expect(queryByText('Stale portfolio delete error')).toBeNull();
    expect(onActionError).not.toHaveBeenCalled();
  });
});
