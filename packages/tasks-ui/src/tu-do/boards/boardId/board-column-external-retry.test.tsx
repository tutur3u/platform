/**
 * @vitest-environment jsdom
 */

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import type { Task } from '@tuturuuu/types/primitives/Task';
import type { TaskList } from '@tuturuuu/types/primitives/TaskList';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ListPaginationState } from '../../shared/progressive-loader-context';
import { BoardColumn } from './board-column';

const mocks = vi.hoisted(() => ({
  createTask: vi.fn(),
  loadListPage: vi.fn(),
  pagination: {} as Record<string, ListPaginationState>,
}));

vi.mock('@dnd-kit/core', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@dnd-kit/core')>()),
  useDndMonitor: vi.fn(),
}));

vi.mock('@dnd-kit/sortable', () => ({
  useSortable: () => ({
    attributes: {},
    isDragging: false,
    listeners: {},
    setNodeRef: vi.fn(),
    transform: null,
    transition: null,
  }),
}));

vi.mock('@dnd-kit/utilities', () => ({
  CSS: {
    Transform: {
      toString: () => '',
    },
  },
}));

vi.mock('next-intl', () => ({
  useLocale: () => 'en',
  useTranslations: () => (key: string, values?: Record<string, string>) =>
    values?.name ? `${key}:${values.name}` : key,
}));

vi.mock('../../hooks/useTaskDialog', () => ({
  useTaskDialog: () => ({
    createTask: mocks.createTask,
  }),
}));

vi.mock('../../shared/progressive-loader-context', () => ({
  useProgressiveLoader: () => ({
    loadListPage: mocks.loadListPage,
    pagination: mocks.pagination,
    revalidateLoadedLists: vi.fn(),
  }),
}));

vi.mock('./list-actions', () => ({
  ListActions: () => <div data-testid="list-actions" />,
}));

vi.mock('./task-list', () => ({
  VirtualizedTaskList: () => <div data-testid="task-list" />,
}));

const externalColumn: TaskList = {
  archived: false,
  board_id: 'board-1',
  color: 'CYAN',
  created_at: '2026-06-16T00:00:00.000Z',
  creator_id: 'user-1',
  deleted: false,
  id: 'personal-external-staging:board-1',
  is_external_staging: true,
  name: 'External tasks',
  position: 0,
  status: 'active',
};

const loadedExternalState: ListPaginationState = {
  hasMore: true,
  isInitialLoad: false,
  isLoading: false,
  page: 0,
  totalCount: 0,
};

const regularColumn: TaskList = {
  ...externalColumn,
  color: 'BLUE',
  id: 'list-1',
  is_external_staging: false,
  name: 'In progress',
};

const regularTasks = [
  { id: 'task-1', list_id: regularColumn.id, name: 'First task' },
  { id: 'task-2', list_id: regularColumn.id, name: 'Second task' },
] as Task[];

function renderExternalColumn() {
  return (
    <BoardColumn
      boardId="board-1"
      column={externalColumn}
      tasks={[]}
      wsId="personal"
    />
  );
}

function renderWithQueryClient(ui: ReactNode) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(ui, {
    wrapper: ({ children }) => (
      <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    ),
  });
}

describe('BoardColumn external lane retry behavior', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubGlobal(
      'IntersectionObserver',
      class {
        disconnect() {}
        observe() {}
      }
    );
    mocks.pagination = {
      [externalColumn.id]: loadedExternalState,
    };
    mocks.loadListPage.mockRejectedValue(
      new Error('external lane unavailable')
    );
  });

  it('renders task-shaped skeletons instead of a blocking spinner on first load', () => {
    mocks.pagination = {};

    renderWithQueryClient(
      <BoardColumn
        boardId="board-1"
        column={regularColumn}
        tasks={[]}
        wsId="workspace-1"
      />
    );

    expect(
      screen.getByTestId('task-list-loading-skeleton')
    ).toBeInTheDocument();
    expect(screen.queryByTestId('task-list')).not.toBeInTheDocument();
  });

  it('does not immediately retry the same failed external-options signature', async () => {
    const { rerender } = renderWithQueryClient(renderExternalColumn());

    await waitFor(() => {
      expect(mocks.loadListPage).toHaveBeenCalledTimes(1);
    });

    await act(async () => {
      await Promise.resolve();
      rerender(renderExternalColumn());
      await Promise.resolve();
    });

    expect(mocks.loadListPage).toHaveBeenCalledTimes(1);
    expect(mocks.loadListPage).toHaveBeenCalledWith(externalColumn.id, 0, {
      externalIncludeDocuments: false,
      externalIncludeDoneClosed: false,
      externalSortBy: 'created-desc',
    });
  });

  it('replaces the status icon with a stable select-all checkbox in bulk mode', () => {
    mocks.pagination = {
      [regularColumn.id]: {
        ...loadedExternalState,
        hasMore: false,
        totalCount: regularTasks.length,
      },
    };
    const onTaskSelect = vi.fn();

    renderWithQueryClient(
      <BoardColumn
        boardId="board-1"
        column={regularColumn}
        isMultiSelectMode
        onTaskSelect={onTaskSelect}
        selectedTasks={new Set(['task-1'])}
        setIsMultiSelectMode={vi.fn()}
        tasks={regularTasks}
        wsId="workspace-1"
      />
    );

    const checkbox = screen.getByRole('checkbox', {
      name: 'select_all_tasks',
    });
    expect(checkbox).toHaveAttribute('data-state', 'indeterminate');
    expect(checkbox).toHaveClass(
      'border-2',
      'border-dynamic-blue/70',
      'bg-dynamic-blue/5',
      'shadow-sm'
    );
    expect(checkbox.className).toContain(
      'data-[state=checked]:border-dynamic-blue/70'
    );

    fireEvent.click(checkbox);

    expect(onTaskSelect).toHaveBeenCalledTimes(1);
    expect(onTaskSelect).toHaveBeenCalledWith(
      'task-2',
      expect.objectContaining({ shiftKey: false })
    );
  });

  it('keeps the select-all checkbox visible for an empty task list', () => {
    mocks.pagination = {
      [regularColumn.id]: {
        ...loadedExternalState,
        hasMore: false,
        totalCount: 0,
      },
    };
    const onTaskSelect = vi.fn();
    const setIsMultiSelectMode = vi.fn();

    renderWithQueryClient(
      <BoardColumn
        boardId="board-1"
        column={regularColumn}
        isMultiSelectMode
        onTaskSelect={onTaskSelect}
        selectedTasks={new Set()}
        setIsMultiSelectMode={setIsMultiSelectMode}
        tasks={[]}
        wsId="workspace-1"
      />
    );

    const checkbox = screen.getByRole('checkbox', {
      name: 'select_all_tasks',
    });
    expect(checkbox).toHaveAttribute('aria-disabled', 'true');
    expect(checkbox).toHaveAttribute('data-state', 'unchecked');
    expect(checkbox).toHaveAttribute('tabindex', '-1');
    expect(checkbox).toHaveClass(
      'border-2',
      'border-dynamic-blue/70',
      'bg-dynamic-blue/5',
      'shadow-sm'
    );

    fireEvent.click(checkbox);

    expect(onTaskSelect).not.toHaveBeenCalled();
    expect(setIsMultiSelectMode).not.toHaveBeenCalled();
  });

  it('offers collapse controls for regular task lists', () => {
    mocks.pagination = {
      [regularColumn.id]: {
        ...loadedExternalState,
        hasMore: false,
      },
    };
    const onTaskListCollapsedChange = vi.fn();

    renderWithQueryClient(
      <BoardColumn
        boardId="board-1"
        column={regularColumn}
        onTaskListCollapsedChange={onTaskListCollapsedChange}
        tasks={regularTasks}
        wsId="workspace-1"
      />
    );

    fireEvent.click(
      screen.getByRole('button', {
        name: 'collapse_task_list:list_name_in_progress',
      })
    );

    expect(onTaskListCollapsedChange).toHaveBeenCalledWith('list-1', true);
  });

  it('recovers a partially missing list with one cached task out of seven', async () => {
    mocks.pagination = {
      [regularColumn.id]: {
        ...loadedExternalState,
        totalCount: 7,
        hasMore: false,
      },
    };
    mocks.loadListPage.mockResolvedValue({
      tasks: regularTasks,
      totalCount: 7,
      hasMore: false,
    });
    renderWithQueryClient(
      <BoardColumn
        boardId="board-1"
        column={regularColumn}
        tasks={regularTasks.slice(0, 1)}
        wsId="workspace-1"
      />
    );
    await waitFor(() =>
      expect(mocks.loadListPage).toHaveBeenCalledWith('list-1', 0)
    );
    await act(async () => {});
    expect(mocks.loadListPage).toHaveBeenCalledTimes(1);
  });

  it('refreshes only the selected task list', async () => {
    mocks.pagination = {
      [regularColumn.id]: {
        ...loadedExternalState,
        hasMore: false,
      },
    };
    mocks.loadListPage.mockResolvedValue({
      hasMore: false,
      tasks: regularTasks,
      totalCount: regularTasks.length,
    });

    renderWithQueryClient(
      <BoardColumn
        boardId="board-1"
        column={regularColumn}
        tasks={regularTasks}
        wsId="workspace-1"
      />
    );

    fireEvent.click(screen.getByRole('button', { name: 'refresh' }));

    await waitFor(() => {
      expect(mocks.loadListPage).toHaveBeenCalledWith('list-1', 0);
    });
  });
});
