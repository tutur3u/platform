// @vitest-environment jsdom
import {
  focusManager,
  QueryClient,
  QueryClientProvider,
} from '@tanstack/react-query';
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { InternalApiError } from '@tuturuuu/internal-api/client';
import type { ReactNode } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { MindRecovery } from './mind-recovery';

const api = vi.hoisted(() => ({
  auth: vi.fn(),
  flow: vi.fn(),
  listMindBoards: vi.fn(),
  getMindBoardGraphSnapshot: vi.fn(),
}));
vi.mock('@tuturuuu/supabase/next/client', () => ({
  createClient: () => ({
    auth: {
      onAuthStateChange: (callback: unknown) => {
        api.auth(callback);
        return { data: { subscription: { unsubscribe: vi.fn() } } };
      },
    },
  }),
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
  ReactFlow: (props: {
    nodes: { id: string; data: { label: ReactNode } }[];
  }) => {
    api.flow(props);
    return props.nodes.map((node) => (
      <div key={node.id}>{node.data.label}</div>
    ));
  },
}));

const wsId = '11111111-1111-4111-8111-111111111111';
const other = '22222222-2222-4222-8222-222222222222';
const boardId = '33333333-3333-4333-8333-333333333333';
const recoveryScope = { actorId: 'member', workspaceId: wsId };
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
  focusManager.setFocused(undefined);
  vi.restoreAllMocks();
  vi.resetAllMocks();
  vi.unstubAllGlobals();
});

it('lists existing boards and clears them immediately when switching workspaces', async () => {
  api.listMindBoards
    .mockResolvedValueOnce({ recoveryScope, boards: [board] })
    .mockResolvedValueOnce({
      recoveryScope: { ...recoveryScope, workspaceId: other },
      boards: [],
    });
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
    recoveryScope,
    patches: ['excluded'],
  });
  open(wsId, boardId);
  await screen.findByText('First note');
  expect(api.flow).toHaveBeenCalledWith(
    expect.objectContaining({
      nodesDraggable: false,
      nodesConnectable: false,
      edgesReconnectable: false,
      elementsSelectable: false,
      nodesFocusable: false,
      edgesFocusable: false,
      deleteKeyCode: null,
      disableKeyboardA11y: true,
    })
  );
  fireEvent.click(screen.getByRole('button', { name: 'Finish' }));
  await screen.findByText('Second note');
  expect(screen.queryByText('First note')).toBeNull();
  expect(api.getMindBoardGraphSnapshot).toHaveBeenCalledExactlyOnceWith(
    wsId,
    boardId,
    expect.objectContaining({
      maxRetries: 0,
      defaultHeaders: { 'X-Mind-Recovery-Actor': 'member' },
    })
  );
  expect(api.listMindBoards).not.toHaveBeenCalled();
  expect(create).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText('recovery.download'));
  await waitFor(() => expect(click).toHaveBeenCalledTimes(1));
  expect(api.getMindBoardGraphSnapshot).toHaveBeenCalledTimes(2);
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
  api.getMindBoardGraphSnapshot.mockResolvedValue({
    ...graph,
    recoveryScope,
    board: wrong,
  });
  open(wsId, boardId);
  await screen.findByText('recovery.unavailable');
  expect(screen.queryByText(board.title)).toBeNull();
  expect(screen.queryByText('recovery.download')).toBeNull();
});

it('hides access errors and allows retry into an empty graph', async () => {
  api.getMindBoardGraphSnapshot
    .mockRejectedValueOnce(new InternalApiError('private', 403))
    .mockResolvedValueOnce({ ...graph, recoveryScope, nodes: [] });
  open(wsId, boardId);
  await screen.findByText('recovery.unavailable');
  expect(screen.queryByText('private')).toBeNull();
  fireEvent.click(screen.getByText('actions.retry'));
  await screen.findByText('recovery.empty');
});

async function returnToTab() {
  await act(async () => {
    focusManager.setFocused(false);
    focusManager.setFocused(true);
  });
}

it('removes graph, notes and export while a second GET is pending and after a 403', async () => {
  const pending = Promise.withResolvers<never>();
  api.getMindBoardGraphSnapshot
    .mockResolvedValueOnce({ ...graph, recoveryScope })
    .mockReturnValueOnce(pending.promise);
  open('personal', boardId);
  await screen.findByText('First note');
  expect(screen.getByText('recovery.download')).toBeTruthy();
  await returnToTab();
  await screen.findByText('loadingBoard');
  expect(api.getMindBoardGraphSnapshot).toHaveBeenCalledTimes(2);
  expect(screen.queryByText(board.title)).toBeNull();
  expect(screen.queryByText('First note')).toBeNull();
  expect(screen.queryByText('recovery.download')).toBeNull();
  pending.reject(new InternalApiError('private', 403));
  await screen.findByText('recovery.unavailable');
  expect(screen.queryByText('First note')).toBeNull();
  expect(screen.queryByText('recovery.download')).toBeNull();
});

it('rejects a second account’s personal list when the dashboard actor has not changed', async () => {
  const pending = Promise.withResolvers<unknown>();
  api.listMindBoards
    .mockResolvedValueOnce({ recoveryScope, boards: [board] })
    .mockReturnValueOnce(pending.promise);
  open('personal');
  await screen.findByText(board.title);
  await returnToTab();
  await screen.findByText('loadingBoards');
  expect(api.listMindBoards).toHaveBeenCalledTimes(2);
  expect(api.listMindBoards).toHaveBeenLastCalledWith(
    expect.objectContaining({
      workspaceId: 'personal',
      defaultHeaders: { 'X-Mind-Recovery-Actor': 'member' },
    })
  );
  expect(screen.queryByText(board.title)).toBeNull();
  pending.resolve({
    recoveryScope: { actorId: 'other', workspaceId: other },
    boards: [{ ...board, wsId: other, title: 'Other account' }],
  });
  await screen.findByText('recovery.unavailable');
  expect(screen.queryByText('Other account')).toBeNull();
  expect(screen.queryByRole('link')).toBeNull();
});

it.each([
  { boards: [board] },
  { recoveryScope, boards: [{ ...board, wsId: other }] },
])(
  'fails closed without a matching server workspace for a handle',
  async (response) => {
    api.listMindBoards.mockResolvedValue(response);
    open('personal');
    await screen.findByText('recovery.unavailable');
    expect(screen.queryByRole('link')).toBeNull();
  }
);

function changeSession(id: string | null) {
  const notify = api.auth.mock.calls.at(-1)?.[0];
  notify(id ? 'SIGNED_IN' : 'SIGNED_OUT', id ? { user: { id } } : null);
}

it.each([null, 'other'])(
  'retires a visible graph immediately on session change to %s',
  async (id) => {
    api.getMindBoardGraphSnapshot.mockResolvedValue({
      ...graph,
      recoveryScope,
    });
    open(wsId, boardId);
    await screen.findByText('First note');
    const button = screen.getByText('recovery.download');
    act(() => {
      changeSession(id);
      fireEvent.click(button);
    });
    expect(api.getMindBoardGraphSnapshot).toHaveBeenCalledTimes(1);
    expect(screen.getByText('recovery.unavailable')).toBeTruthy();
    expect(screen.queryByText('First note')).toBeNull();
    expect(screen.queryByText(board.title)).toBeNull();
    expect(screen.queryByRole('link')).toBeNull();
    expect(screen.queryByText('recovery.download')).toBeNull();
  }
);

it.each([null, 'other'])(
  'discards an outstanding list on session change to %s',
  async (id) => {
    const pending = Promise.withResolvers<unknown>();
    api.listMindBoards.mockReturnValueOnce(pending.promise);
    open(wsId);
    await waitFor(() => expect(api.listMindBoards).toHaveBeenCalledTimes(1));
    await act(async () => {
      changeSession(id);
      pending.resolve({ recoveryScope, boards: [board] });
      await pending.promise;
    });
    await returnToTab();
    expect(screen.getByText('recovery.unavailable')).toBeTruthy();
    expect(screen.queryByRole('link')).toBeNull();
    expect(api.listMindBoards).toHaveBeenCalledTimes(1);
  }
);

it('refuses export when the server account changed without a browser event', async () => {
  const create = vi.fn();
  vi.stubGlobal(
    'URL',
    class extends URL {
      static createObjectURL = create;
    }
  );
  api.getMindBoardGraphSnapshot
    .mockResolvedValueOnce({ ...graph, recoveryScope })
    .mockRejectedValueOnce(new InternalApiError('Account changed', 403));
  open(wsId, boardId);
  fireEvent.click(await screen.findByText('recovery.download'));
  await screen.findByText('recovery.unavailable');
  expect(create).not.toHaveBeenCalled();
  expect(screen.queryByText(board.title)).toBeNull();
});

it('drops a late export response after local session retirement', async () => {
  const create = vi.fn();
  vi.stubGlobal(
    'URL',
    class extends URL {
      static createObjectURL = create;
    }
  );
  const pending = Promise.withResolvers<unknown>();
  api.getMindBoardGraphSnapshot
    .mockResolvedValueOnce({ ...graph, recoveryScope })
    .mockReturnValueOnce(pending.promise);
  open(wsId, boardId);
  fireEvent.click(await screen.findByText('recovery.download'));
  await screen.findByText('loadingBoard');
  await act(async () => {
    window.dispatchEvent(new Event('tuturuuu:session-ending'));
    pending.resolve({ ...graph, recoveryScope });
    await pending.promise;
  });
  expect(screen.getByText('recovery.unavailable')).toBeTruthy();
  expect(create).not.toHaveBeenCalled();
});
