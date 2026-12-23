import {
  focusManager,
  QueryClient,
  QueryClientProvider,
} from '@tanstack/react-query';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import type { NavLink } from '@tuturuuu/ui/custom/navigation';
import { TooltipProvider } from '@tuturuuu/ui/tooltip';
import type { ReactNode } from 'react';
import { beforeEach, expect, it, vi } from 'vitest';
import { TasksRouteProvider } from '../../tasks-route-context';
import { getTaskBoardSwitchTransition } from '../board-switch-transition';
import { DesktopTasksNavigation } from '../desktop-tasks-navigation';

const state = vi.hoisted(() => ({
  boards: vi.fn(),
  pathname: '/team/tasks',
  remember: 'true',
  save: vi.fn(),
}));

vi.mock('next/navigation', () => ({
  usePathname: () => state.pathname,
  useRouter: () => ({ prefetch: vi.fn(), push: vi.fn() }),
}));
vi.mock('next-intl', () => ({
  useTranslations: (scope?: string) => (key: string) =>
    scope ? `${scope}.${key}` : key,
}));
vi.mock('@tuturuuu/internal-api/tasks', () => ({
  listCurrentUserTaskBoards: () => state.boards(),
}));
vi.mock('@tuturuuu/ui/hooks/use-user-workspace-config', () => ({
  useUpdateUserWorkspaceConfig: () => ({ mutate: state.save }),
  useUserWorkspaceConfig: () => ({ data: state.remember }),
}));
vi.mock('../../boards/create-board-anywhere-dialog', () => ({
  CreateBoardAnywhereDialog: ({
    children,
    currentWorkspaceId,
  }: {
    children: ReactNode;
    currentWorkspaceId: string;
  }) => <div data-testid={`create-in-${currentWorkspaceId}`}>{children}</div>,
}));

const page = (path: string, more: Partial<NavLink> = {}): NavLink => ({
  aliases: [`/team${path}/*`],
  href: `/team${path}`,
  title: path,
  ...more,
});
const links: (NavLink | null)[] = [
  page('/tasks', {
    aliases: ['/team/tasks/*', '/team/boards', '/team/boards/*'],
    excludePaths: ['/team/tasks/new'],
  }),
  page('/tasks/new', { matchExact: true }),
  page('/cycles', { matchExact: true }),
  page('/cycles/planning'),
  page('/calendar'),
  null,
  page('/progress'),
  page('/goals'),
  page('/analytics'),
  page('/leaderboard'),
];
const board = (id: string, more: object = {}) => ({
  archived_at: null,
  deleted_at: null,
  icon: null,
  id,
  name: id,
  ws_id: 'ws',
  ...more,
});

const onNavigate = vi.fn();
async function open(
  props: { isCollapsed?: boolean; links?: typeof links } = {}
) {
  const client = new QueryClient({
    defaultOptions: { queries: { refetchOnWindowFocus: false, retry: false } },
  });
  render(
    <QueryClientProvider client={client}>
      <TooltipProvider>
        <TasksRouteProvider prefix="">
          <DesktopTasksNavigation
            isCollapsed={false}
            links={links}
            onNavigate={onNavigate}
            workspaceSlug="team"
            wsId="ws"
            {...props}
          />
        </TasksRouteProvider>
      </TooltipProvider>
    </QueryClientProvider>
  );
  if (!props.isCollapsed)
    await screen.findByRole('navigation', { name: 'sidebar_tabs.boards' });
  // The answer reaches the page one timer after the request has ended.
  await waitFor(() => expect(client.isFetching()).toBe(0));
  await act(() => new Promise((done) => setTimeout(done, 0)));
}
const names = (scope: HTMLElement = document.body) =>
  within(scope)
    .queryAllByRole('link')
    .map((link) => link.getAttribute('href'));
const boardList = () =>
  screen.getByRole('navigation', { name: 'sidebar_tabs.boards' });

beforeEach(() => {
  vi.clearAllMocks();
  state.pathname = '/team/tasks';
  state.remember = 'true';
  state.boards.mockResolvedValue({ boards: [board('b1'), board('a1')] });
});

it('lists the everyday pages and keeps every other one under "More"', async () => {
  await open();
  expect(names().slice(0, 4)).toEqual([
    '/team/tasks',
    '/team/cycles',
    '/team/progress',
    '/team/goals',
  ]);
  expect(screen.getByText('sidebar_tabs.my_tasks')).toBeInTheDocument();

  fireEvent.keyDown(screen.getByRole('button', { name: /more/ }), {
    key: 'Enter',
  });
  const items = await screen.findAllByRole('menuitem');
  expect(items.map((item) => item.getAttribute('href'))).toEqual([
    '/team/tasks/new',
    '/team/cycles/planning',
    '/team/calendar',
    '/team/analytics',
    '/team/leaderboard',
  ]);
});

it('leaves out what the user may not open', async () => {
  await open({
    links: links.map((link) =>
      link?.href?.includes('/cycles') ? { ...link, disabled: true } : link
    ),
  });
  expect(names()).not.toContain('/team/cycles');
  fireEvent.keyDown(screen.getByRole('button', { name: /more/ }), {
    key: 'Enter',
  });
  const items = await screen.findAllByRole('menuitem');
  expect(items.map((item) => item.getAttribute('href'))).not.toContain(
    '/team/cycles/planning'
  );
});

it('shows the open page also when it is one of the others', async () => {
  state.pathname = '/team/analytics/week';
  await open();
  expect(names().slice(0, 5)).toContain('/team/analytics');
  expect(names()).not.toContain('/team/calendar');
});

it('lists the boards of this workspace that are in use, by name', async () => {
  state.boards.mockResolvedValue({
    boards: [
      board('b1', { name: 'Zebra' }),
      board('b2', { name: 'apple' }),
      board('b3', { name: 'Tasks' }),
      board('b4', { name: null }),
      board('old', { archived_at: '2026-01-01' }),
      board('gone', { deleted_at: '2026-01-01' }),
      board('elsewhere', { ws_id: 'other' }),
    ],
  });
  await open();
  expect(names(boardList())).toEqual([
    '/team/boards/b2',
    '/team/boards/b3',
    '/team/boards/b4',
    '/team/boards/b1',
  ]);
  expect(within(boardList()).getByText('common.tasks')).toBeInTheDocument();
  expect(within(boardList()).getByText('common.untitled')).toBeInTheDocument();
  expect(screen.getByTestId('create-in-ws')).toContainElement(
    screen.getByRole('button', {
      name: 'ws-task-boards.create_anywhere.action',
    })
  );
});

it('learns about boards from colleagues when the window is used again', async () => {
  const start = Date.now();
  await open();
  state.boards.mockResolvedValue({
    boards: [board('b1', { name: 'New name' })],
  });
  vi.spyOn(Date, 'now').mockReturnValue(start + 120_000);
  act(() => {
    focusManager.setFocused(false);
    focusManager.setFocused(true);
  });
  expect(await within(boardList()).findByText('New name')).toBeInTheDocument();
  focusManager.setFocused(undefined);
  vi.restoreAllMocks();
});

it('marks the open board, and not "My tasks" as well', async () => {
  state.pathname = '/team/boards/a1';
  await open();
  const current = document.querySelectorAll('[aria-current="page"]');
  expect([...current].map((link) => link.getAttribute('href'))).toEqual([
    '/team/boards/a1',
  ]);
  const mine = screen.getByText('sidebar_tabs.my_tasks').closest('a');
  expect(mine?.className.split(' ')).not.toContain('bg-accent');
});

it('remembers the board that is chosen, as the board switcher does', async () => {
  await open();
  const link = within(boardList()).getByText('b1');
  link.addEventListener('click', (event) => event.preventDefault());
  fireEvent.click(link);
  expect(state.save).toHaveBeenCalledWith({
    configId: 'TASK_DEFAULT_BOARD_ID',
    value: 'b1',
    workspaceId: 'ws',
  });
  expect(getTaskBoardSwitchTransition().boardId).toBe('b1');
  expect(onNavigate).toHaveBeenCalledOnce();
});

it.each([
  ['in a new tab', { metaKey: true }, '/team/tasks', 'true'],
  ['that is open already', {}, '/team/boards/b1', 'true'],
  ['with remembering turned off', {}, '/team/tasks', 'false'],
])(
  'remembers nothing for a board opened %s',
  async (_, keys, path, remember) => {
    state.pathname = path;
    state.remember = remember;
    await open();
    const link = within(boardList()).getByText('b1');
    link.addEventListener('click', (event) => event.preventDefault());
    fireEvent.click(link, keys);
    expect(state.save).not.toHaveBeenCalled();
  }
);

it.each(['empty', 'failed'])(
  'leads to the boards page when the list is %s',
  async (how) => {
    if (how === 'empty') state.boards.mockResolvedValue({ boards: [] });
    else state.boards.mockRejectedValue(new Error('offline'));
    await open();
    await within(boardList()).findByText('sidebar_tabs.all_boards');
    expect(names(boardList())).toEqual(['/team/boards']);
  }
);

it('shows only icons with names in the rail, and asks for no boards', async () => {
  state.pathname = '/team/boards/a1';
  await open({ isCollapsed: true });
  expect(names()).toEqual([
    '/team/tasks',
    '/team/cycles',
    '/team/progress',
    '/team/goals',
    '/team/boards',
  ]);
  expect(
    screen.getByRole('button', { name: 'sidebar_tabs.more' })
  ).toBeInTheDocument();
  expect(state.boards).not.toHaveBeenCalled();
});
