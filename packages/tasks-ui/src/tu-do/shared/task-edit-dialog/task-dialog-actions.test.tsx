/**
 * @vitest-environment jsdom
 */

import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { TaskNavigationShellProvider } from '../task-navigation-shell';
import { TaskDialogActions } from './task-dialog-actions';

vi.mock('next-intl', () => ({
  useTranslations: () => (key: string) => key,
}));

vi.mock('@tuturuuu/ui/sonner', () => ({
  toast: {
    success: vi.fn(),
  },
}));

describe('TaskDialogActions', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('shows the optional archive action in the edit menu', () => {
    const onArchiveTask = vi.fn();
    const onMoreMenuOpenChange = vi.fn();

    render(
      <TaskDialogActions
        boardId="board-1"
        hasDraft={false}
        isCreateMode={false}
        moreMenuOpen
        onArchiveTask={onArchiveTask}
        onClearDraft={vi.fn()}
        onClose={vi.fn()}
        onMoreMenuOpenChange={onMoreMenuOpenChange}
        onShowDeleteDialog={vi.fn()}
        taskId="task-1"
        wsId="workspace-1"
      />
    );

    fireEvent.click(screen.getByText('common.archive'));

    expect(onArchiveTask).toHaveBeenCalledTimes(1);
    expect(onMoreMenuOpenChange).toHaveBeenCalledWith(false);
  });

  it('keeps the full page action on the full task page with the shell off', () => {
    window.history.replaceState(
      null,
      '',
      '/workspace-1/tasks/task-1?task=task-1&taskView=page'
    );
    render(
      <TaskDialogActions
        boardId="board-1"
        hasDraft={false}
        isCreateMode={false}
        moreMenuOpen
        onClearDraft={vi.fn()}
        onClose={vi.fn()}
        onMoreMenuOpenChange={vi.fn()}
        onShowDeleteDialog={vi.fn()}
        taskId="task-1"
        wsId="workspace-1"
      />
    );
    expect(
      screen.getByText('ws-task-boards.actions.open_full_page')
    ).toBeInTheDocument();
    window.history.replaceState(null, '', '/');
  });

  it('offers the full page only outside the full task page with the shell on', () => {
    const props = {
      boardId: 'board-1',
      hasDraft: false,
      isCreateMode: false,
      moreMenuOpen: true,
      onClearDraft: vi.fn(),
      onClose: vi.fn(),
      onMoreMenuOpenChange: vi.fn(),
      onShowDeleteDialog: vi.fn(),
      taskId: 'task-1',
      wsId: 'workspace-1',
    };
    window.history.replaceState(null, '', '/workspace-1/tasks?task=task-1');
    const shellOn = (
      <TaskNavigationShellProvider enabled>
        <TaskDialogActions {...props} />
      </TaskNavigationShellProvider>
    );
    const { unmount } = render(shellOn);
    expect(
      screen.getByText('ws-task-boards.actions.open_full_page')
    ).toBeInTheDocument();
    unmount();

    window.history.replaceState(
      null,
      '',
      '/workspace-1/tasks/task-1?task=task-1&taskView=page'
    );
    render(shellOn);
    expect(
      screen.queryByText('ws-task-boards.actions.open_full_page')
    ).not.toBeInTheDocument();
    window.history.replaceState(null, '', '/');
  });

  it('keeps the archive action hidden when no handler is provided', () => {
    render(
      <TaskDialogActions
        boardId="board-1"
        hasDraft={false}
        isCreateMode={false}
        moreMenuOpen
        onClearDraft={vi.fn()}
        onClose={vi.fn()}
        onMoreMenuOpenChange={vi.fn()}
        onShowDeleteDialog={vi.fn()}
        taskId="task-1"
        wsId="workspace-1"
      />
    );

    expect(screen.queryByText('common.archive')).not.toBeInTheDocument();
  });

  it.each([
    [
      'the Tasks mount on its own board',
      '/tasks/workspace-1/boards/board-1',
      '/workspace-1/boards/board-1',
      '/tasks/workspace-1/boards/board-1',
    ],
    [
      'the Tasks mount on another workspace',
      '/tasks/vi/workspace-2/boards/board-2',
      '/vi/workspace-2/boards/board-2',
      '/tasks/vi/workspace-1/boards/board-1',
    ],
    [
      'the Tasks mount away from a board',
      '/tasks/personal/cycles',
      '/personal/cycles',
      '/tasks/workspace-1/boards/board-1',
    ],
    [
      'another mounted app',
      '/calendar/workspace-1',
      '/workspace-1',
      '/workspace-1/tasks/boards/board-1',
    ],
  ])(
    'copies a reachable task link from %s',
    (_case, browserPathname, routerPathname, expected) => {
      const writeText = vi.fn();
      Object.defineProperty(navigator, 'clipboard', {
        configurable: true,
        value: { writeText },
      });
      window.history.replaceState(null, '', browserPathname);

      render(
        <TaskDialogActions
          boardId="board-1"
          hasDraft={false}
          isCreateMode={false}
          moreMenuOpen
          onClearDraft={vi.fn()}
          onClose={vi.fn()}
          onMoreMenuOpenChange={vi.fn()}
          onShowDeleteDialog={vi.fn()}
          pathname={routerPathname}
          taskId="task-1"
          wsId="workspace-1"
        />
      );

      fireEvent.click(screen.getByText('common.copy_link'));

      expect(writeText).toHaveBeenCalledWith(
        `${window.location.origin}${expected}?task=task-1`
      );
    }
  );
});
