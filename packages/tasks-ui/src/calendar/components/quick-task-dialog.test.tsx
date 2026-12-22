/**
 * @vitest-environment jsdom
 */

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { QuickTaskDialog } from './quick-task-dialog';

const mocks = vi.hoisted(() => ({ createTask: vi.fn() }));

vi.mock('next-intl', () => ({ useTranslations: () => (key: string) => key }));
vi.mock('@tuturuuu/internal-api', () => ({
  listWorkspaceBoardsWithLists: vi.fn(async () => ({
    boards: [
      {
        id: 'board-1',
        name: 'Board',
        task_lists: [{ id: 'list-1', name: 'List', status: 'active' }],
      },
    ],
  })),
}));
vi.mock('@tuturuuu/utils/task-helper', () => ({
  createTask: mocks.createTask,
}));
vi.mock('../../tu-do/boards/form', () => ({ TaskBoardForm: () => null }));

const composing = [
  { key: 'Enter', isComposing: true },
  { key: 'Enter', keyCode: 229 },
];

it('creates the task on Enter only once the name is composed', async () => {
  mocks.createTask.mockResolvedValue({ id: 'task-1' });
  const onOpenChange = vi.fn();
  render(
    <QueryClientProvider client={new QueryClient()}>
      <QuickTaskDialog onOpenChange={onOpenChange} open wsId="ws-1" />
    </QueryClientProvider>
  );
  const field = await screen.findByLabelText('Task Name');
  fireEvent.change(field, { target: { value: 'Việc' } });
  for (const event of composing) fireEvent.keyDown(field, event);
  expect(mocks.createTask).not.toHaveBeenCalled();

  fireEvent.keyDown(field, { key: 'Enter' });
  await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
  expect(mocks.createTask).toHaveBeenCalledTimes(1);
  expect(mocks.createTask).toHaveBeenCalledWith(
    'ws-1',
    'list-1',
    expect.objectContaining({ name: 'Việc' })
  );
});
