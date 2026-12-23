import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen } from '@testing-library/react';
import type { WorkspaceTaskBoardDetail } from '@tuturuuu/internal-api/tasks';
import { DesktopTaskBoards } from '@tuturuuu/tasks-ui/tu-do/shared/desktop-task-boards';
import { expect, it, vi } from 'vitest';
import { BoardDetailsSettings } from './board-details-settings';

const server = vi.hoisted(() => ({ name: 'Launch' }));

vi.mock('next/navigation', () => ({
  usePathname: () => '/team/boards/b1',
  useRouter: () => ({ prefetch: vi.fn(), push: vi.fn() }),
}));
vi.mock('next-intl', () => ({ useTranslations: () => (key: string) => key }));
vi.mock('@tuturuuu/internal-api/tasks', () => ({
  listCurrentUserTaskBoards: async () => ({
    boards: [{ icon: null, id: 'b1', name: server.name, ws_id: 'ws' }],
  }),
  updateWorkspaceTaskBoard: async (
    _wsId: string,
    _boardId: string,
    { name }: { name: string }
  ) => {
    server.name = name;
  },
}));
vi.mock('@tuturuuu/tasks-ui/tu-do/boards/create-board-anywhere-dialog', () => ({
  CreateBoardAnywhereDialog: () => null,
}));
vi.mock('@tuturuuu/ui/custom/icon-picker', () => ({
  default: () => null,
  getIconComponentByKey: () => null,
}));
vi.mock('@tuturuuu/ui/custom/combobox', () => ({ Combobox: () => null }));
vi.mock('@tuturuuu/ui/hooks/use-user-workspace-config', () => ({
  useUpdateUserWorkspaceConfig: () => ({ mutate: vi.fn() }),
  useUserWorkspaceConfig: () => ({ data: 'true' }),
}));

it('renames the board in the sidebar of the desktop app at once', async () => {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <DesktopTaskBoards workspaceSlug="team" wsId="ws" />
      <BoardDetailsSettings
        board={
          { id: 'b1', name: 'Launch' } as unknown as WorkspaceTaskBoardDetail
        }
        onRefresh={vi.fn()}
        wsId="ws"
      />
    </QueryClientProvider>
  );
  await screen.findByRole('link', { name: 'Launch' });
  fireEvent.change(screen.getByLabelText('ws-task-boards.name'), {
    target: { value: 'Launch 2027' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'common.save_changes' }));
  expect(await screen.findByRole('link', { name: 'Launch 2027' })).toBeTruthy();
});
