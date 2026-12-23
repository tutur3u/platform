import { renderHook, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { useMyTasksState } from '../use-my-tasks-state';

const mocks = vi.hoisted(() => ({
  createBoard: vi.fn(async () => ({ board: { id: 'board-new' } })),
  invalidateQueries: vi.fn(),
  t: (key: string) => key,
}));

vi.mock('@tanstack/react-query', () => ({
  keepPreviousData: Symbol('keepPreviousData'),
  useInfiniteQuery: () => ({ data: { pages: [] }, isLoading: false }),
  useMutation: () => ({ isPending: false, mutate: vi.fn() }),
  // An empty workspace: it has no boards yet.
  useQuery: ({ queryKey }: { queryKey: unknown[] }) => ({
    data: queryKey[2] === 'board-count' ? 0 : undefined,
    isLoading: false,
  }),
  useQueryClient: () => ({ invalidateQueries: mocks.invalidateQueries }),
}));
vi.mock('@tuturuuu/internal-api', () => ({
  InternalApiError: class extends Error {},
  createWorkspaceLabel: vi.fn(),
  createWorkspaceTaskBoard: mocks.createBoard,
  createWorkspaceTaskProject: vi.fn(),
  listWorkspaceBoardsWithLists: vi.fn(),
  listWorkspaceLabels: vi.fn(),
  listWorkspaceMembers: vi.fn(),
  listWorkspaces: vi.fn(),
  listWorkspaceTaskBoards: vi.fn(),
  listWorkspaceTaskLists: async () => ({ lists: [] }),
  listWorkspaceTaskProjects: vi.fn(),
  updateWorkspaceTaskList: vi.fn(),
}));
vi.mock('@tuturuuu/ui/hooks/use-workspace-visibility', () => ({
  useWorkspaceActor: () => ({ actorId: 'user-1', assertActive: () => {} }),
}));
vi.mock('@tuturuuu/ui/hooks/use-visible-workspaces', () => ({
  useVisibleWorkspaces: () => ({ data: undefined, isLoading: false }),
}));
vi.mock('next-intl', () => ({ useTranslations: () => mocks.t }));
vi.mock('@tuturuuu/ui/sonner', () => ({
  toast: { error: vi.fn(), info: vi.fn(), success: vi.fn() },
}));
vi.mock('@tuturuuu/tasks-ui/tu-do/hooks/useTaskDialog', () => ({
  useTaskDialog: () => ({ onUpdate: () => () => {}, openTaskById: vi.fn() }),
}));
vi.mock('@tuturuuu/utils/task-helper', () => ({
  createTask: vi.fn(),
  useBoardConfig: () => ({ data: null }),
}));

it('shows the board it creates for an empty workspace in every board list', async () => {
  renderHook(() =>
    useMyTasksState({ isPersonal: false, userId: 'user-1', wsId: 'ws-1' })
  );
  await waitFor(() =>
    expect(mocks.invalidateQueries.mock.calls.map(([call]) => call)).toEqual([
      { queryKey: ['workspace', 'ws-1', 'board-count'] },
      { queryKey: ['workspace', 'ws-1', 'boards-with-lists'] },
      { queryKey: ['all-user-boards'] },
      { queryKey: ['accessible-task-boards'] },
    ])
  );
  expect(mocks.createBoard).toHaveBeenCalledOnce();
});
