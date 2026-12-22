/**
 * @vitest-environment jsdom
 */

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { CreateListDialog } from './create-list-dialog';

const mocks = vi.hoisted(() => ({ createList: vi.fn() }));

vi.mock('@tuturuuu/internal-api/tasks', () => ({
  createWorkspaceTaskList: mocks.createList,
}));

const composing = [
  { key: 'Enter', isComposing: true },
  { key: 'Enter', keyCode: 229 },
];

it('creates the list on Enter only once the name is composed', async () => {
  mocks.createList.mockReturnValue(new Promise(() => {}));
  render(
    <QueryClientProvider client={new QueryClient()}>
      <CreateListDialog
        boardId="board-1"
        onOpenChange={vi.fn()}
        open
        wsId="ws-1"
      />
    </QueryClientProvider>
  );
  const field = screen.getByLabelText('List Name');
  fireEvent.change(field, { target: { value: 'Việ' } });
  for (const event of composing) {
    expect(fireEvent.keyDown(field, event)).toBe(true);
  }

  // The one request below carries the finished name.
  fireEvent.change(field, { target: { value: 'Việc' } });
  fireEvent.keyDown(field, { key: 'Enter' });
  await waitFor(() => expect(mocks.createList).toHaveBeenCalled());
  expect(mocks.createList).toHaveBeenCalledTimes(1);
  expect(mocks.createList).toHaveBeenCalledWith(
    'ws-1',
    'board-1',
    expect.objectContaining({ name: 'Việc' })
  );
});
