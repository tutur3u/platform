/**
 * @vitest-environment jsdom
 */

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { toast } from '@tuturuuu/ui/sonner';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { TaskBoardForm } from '../form';

const mutateAsync =
  vi.fn<
    (input: {
      name: string;
      templateId?: string;
      icon?: string | null;
    }) => Promise<{ id: string }>
  >();

vi.mock('next-intl', () => ({
  useTranslations: () => (key: string) => key,
}));

vi.mock('@tuturuuu/ui/sonner', () => ({
  toast: {
    success: vi.fn(),
    error: vi.fn(),
  },
}));

vi.mock('@tuturuuu/utils/task-helper', () => ({
  useCreateBoardWithTemplate: () => ({
    mutateAsync,
    isPending: false,
  }),
  useUpdateBoardWithTemplate: () => ({
    mutateAsync,
    isPending: false,
  }),
}));

describe('TaskBoardForm', () => {
  let queryClient: QueryClient;

  beforeEach(() => {
    mutateAsync.mockReset();

    queryClient = new QueryClient({
      defaultOptions: {
        queries: { retry: false },
        mutations: { retry: false },
      },
    });
  });

  it('creates a board with default name when blank', async () => {
    mutateAsync.mockResolvedValue({ id: 'board-1' });

    const invalidateSpy = vi.spyOn(queryClient, 'invalidateQueries');

    render(
      <QueryClientProvider client={queryClient}>
        <TaskBoardForm wsId="ws-1" onFinish={vi.fn()} />
      </QueryClientProvider>
    );

    // Submit without typing a name
    fireEvent.click(screen.getByRole('button', { name: 'common.create' }));

    await waitFor(() => {
      expect(mutateAsync).toHaveBeenCalledWith({
        name: 'ws-task-boards.unnamed_board',
        icon: null,
      });
    });

    await waitFor(() => {
      expect(invalidateSpy).toHaveBeenCalledWith({
        queryKey: ['boards', 'ws-1'],
      });
      expect(invalidateSpy).toHaveBeenCalledWith({
        queryKey: ['accessible-task-boards'],
      });
    });
  });

  it('trims the provided name before creating', async () => {
    mutateAsync.mockResolvedValue({ id: 'board-2' });

    render(
      <QueryClientProvider client={queryClient}>
        <TaskBoardForm wsId="ws-1" onFinish={vi.fn()} />
      </QueryClientProvider>
    );

    fireEvent.change(screen.getByLabelText('ws-task-boards.name'), {
      target: { value: '  My Board  ' },
    });

    fireEvent.click(screen.getByRole('button', { name: 'common.create' }));

    await waitFor(() => {
      expect(mutateAsync).toHaveBeenCalledWith({
        name: 'My Board',
        icon: null,
      });
    });
  });

  it('uses the surface background for the board name input', () => {
    render(
      <QueryClientProvider client={queryClient}>
        <TaskBoardForm wsId="ws-1" onFinish={vi.fn()} />
      </QueryClientProvider>
    );

    expect(screen.getByLabelText('ws-task-boards.name')).toHaveClass(
      'bg-background'
    );
  });

  it('shows the localized duplicate-name message when the API rejects a duplicate board name', async () => {
    mutateAsync.mockRejectedValueOnce({
      code: 'TASK_BOARD_NAME_EXISTS',
      message: 'Internal API request failed: 409',
    });

    render(
      <QueryClientProvider client={queryClient}>
        <TaskBoardForm wsId="ws-1" onFinish={vi.fn()} />
      </QueryClientProvider>
    );

    fireEvent.change(screen.getByLabelText('ws-task-boards.name'), {
      target: { value: 'Roadmap' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'common.create' }));

    await waitFor(() => {
      expect(toast.error).toHaveBeenCalledWith(
        'ws-task-boards.errors.name_exists'
      );
    });
  });
});
