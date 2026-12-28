// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { InternalApiError } from '@tuturuuu/internal-api/client';
import type { ReactNode } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { MindRecovery } from './mind-recovery';

const api = vi.hoisted(() => ({
  listMindBoards: vi.fn(),
  getMindBoardGraphSnapshot: vi.fn(),
}));
vi.mock('@tuturuuu/internal-api/mind', () => api);
vi.mock('@tuturuuu/ui/hooks/use-workspace-visibility', () => ({
  useWorkspaceActor: () => ({ actorId: 'member', assertActive: vi.fn() }),
}));
vi.mock('next-intl', () => ({ useTranslations: () => (key: string) => key }));
vi.mock('@xyflow/react', () => ({
  ReactFlowProvider: ({ children }: { children: ReactNode }) => children,
  Background: () => null,
  MarkerType: { ArrowClosed: 'arrowclosed' },
  useReactFlow: () => ({}),
  ReactFlow: ({
    nodes,
  }: {
    nodes: { id: string; data: { label: ReactNode } }[];
  }) => nodes.map((node) => <div key={node.id}>{node.data.label}</div>),
}));

const wsId = '11111111-1111-4111-8111-111111111111';
const other = '22222222-2222-4222-8222-222222222222';
const boardId = '33333333-3333-4333-8333-333333333333';
const board = {
  id: boardId,
  wsId,
  title: 'Reading plan',
  nodeCount: 2,
  edgeCount: 0,
};
const graph = {
  board,
  nodes: [
    { id: 'idea', title: 'Start', body: 'First note' },
    { id: 'goal', title: 'Finish', body: 'Second note' },
  ],
  edges: [],
  groups: [],
  links: [],
  tags: [],
};

function open(id: string, selected?: string) {
  const client = new QueryClient();
  const view = (workspace: string) => (
    <QueryClientProvider client={client}>
      <MindRecovery wsId={workspace} boardId={selected} />
    </QueryClientProvider>
  );
  const { rerender } = render(view(id));
  return (workspace: string) => rerender(view(workspace));
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.resetAllMocks();
  vi.unstubAllGlobals();
});

it('lists existing boards and clears them immediately when switching workspaces', async () => {
  api.listMindBoards
    .mockResolvedValueOnce({ boards: [board] })
    .mockResolvedValueOnce({ boards: [] });
  const change = open(wsId);
  expect((await screen.findByRole('link')).getAttribute('href')).toBe(
    `/${wsId}/mind/boards/${boardId}`
  );
  expect(api.listMindBoards).toHaveBeenCalledWith(
    expect.objectContaining({ workspaceId: wsId })
  );
  change(other);
  expect(screen.queryByText(board.title)).toBeNull();
  await screen.findByText('emptyBoards');
  expect(api.getMindBoardGraphSnapshot).not.toHaveBeenCalled();
});

it('loads the graph alone and exports only graph fields on explicit action', async () => {
  const create = vi.fn(() => 'blob:graph');
  vi.stubGlobal(
    'URL',
    class extends URL {
      static createObjectURL = create;
      static revokeObjectURL = vi.fn();
    }
  );
  const click = vi
    .spyOn(HTMLAnchorElement.prototype, 'click')
    .mockImplementation(() => {});
  api.getMindBoardGraphSnapshot.mockResolvedValue({
    ...graph,
    patches: ['excluded'],
  });
  open(wsId, boardId);
  await screen.findByText('First note');
  fireEvent.click(screen.getByRole('button', { name: 'Finish' }));
  await screen.findByText('Second note');
  expect(screen.queryByText('First note')).toBeNull();
  expect(api.getMindBoardGraphSnapshot).toHaveBeenCalledExactlyOnceWith(
    wsId,
    boardId,
    expect.objectContaining({ maxRetries: 0 })
  );
  expect(api.listMindBoards).not.toHaveBeenCalled();
  expect(create).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText('recovery.download'));
  expect(click).toHaveBeenCalledTimes(1);
  const blob = vi.mocked(URL.createObjectURL).mock.calls[0]?.[0] as Blob;
  const reader = new FileReader();
  const text = new Promise((resolve) => {
    reader.onload = () => resolve(reader.result);
  });
  reader.readAsText(blob);
  expect(JSON.parse(String(await text))).toEqual(graph);
});

it.each([
  { ...board, wsId: other },
  { ...board, id: other },
])('rejects an out-of-scope graph', async (wrong) => {
  api.getMindBoardGraphSnapshot.mockResolvedValue({ ...graph, board: wrong });
  open(wsId, boardId);
  await screen.findByText('recovery.unavailable');
  expect(screen.queryByText(board.title)).toBeNull();
  expect(screen.queryByText('recovery.download')).toBeNull();
});

it('hides access errors and allows retry into an empty graph', async () => {
  api.getMindBoardGraphSnapshot
    .mockRejectedValueOnce(new InternalApiError('private', 403))
    .mockResolvedValueOnce({ ...graph, nodes: [] });
  open(wsId, boardId);
  await screen.findByText('recovery.unavailable');
  expect(screen.queryByText('private')).toBeNull();
  fireEvent.click(screen.getByText('actions.retry'));
  await screen.findByText('recovery.empty');
});
