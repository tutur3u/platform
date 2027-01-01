import { cleanup, render, screen } from '@testing-library/react';
import type { WorkspaceTaskBoardDetail } from '@tuturuuu/internal-api/tasks';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TaskBoardLifecycleSettings } from './task-board-lifecycle-settings';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: vi.fn() }),
}));
vi.mock('next-intl', () => ({ useTranslations: () => (key: string) => key }));
vi.mock('@tuturuuu/tasks-ui/tu-do/boards/row-actions', () => ({
  BoardActions: () => <button type="button">board actions</button>,
}));

const show = (can_manage_lifecycle?: boolean) =>
  render(
    <TaskBoardLifecycleSettings
      board={
        {
          can_manage_lifecycle,
          id: 'b1',
        } as unknown as WorkspaceTaskBoardDetail
      }
      wsId="ws"
    />
  );

describe('TaskBoardLifecycleSettings', () => {
  afterEach(cleanup);

  it('says who can archive or delete the board when the viewer cannot', () => {
    show(false);
    expect(
      screen.getByText('ws-task-boards.row_actions.restricted_description')
    ).toBeTruthy();
    expect(screen.queryByRole('button')).toBeNull();
  });

  it.each([true, undefined])(
    'offers the actions when allowed: %s',
    (allowed) => {
      show(allowed);
      expect(
        screen.getByRole('button', { name: 'board actions' })
      ).toBeTruthy();
      expect(
        screen.queryByText('ws-task-boards.row_actions.restricted_description')
      ).toBeNull();
    }
  );
});
