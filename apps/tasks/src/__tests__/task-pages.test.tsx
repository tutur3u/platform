import { InternalApiError } from '@tuturuuu/internal-api';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  getSatelliteAppSessionUser: vi.fn(),
  getTranslations: vi.fn(),
  getUserWorkspaceConfig: vi.fn(),
  getWorkspace: vi.fn(),
  headers: vi.fn(),
  createWorkspaceTaskBoard: vi.fn(),
  listWorkspaceTaskBoards: vi.fn(),
  listWorkspaceTaskLists: vi.fn(),
  provisionAuthorizedEntryBoard: vi.fn(),
  renameAuthorizedBoardDefaultLists: vi.fn(),
  myTasksPage: vi.fn(),
  connection: vi.fn(),
  redirect: vi.fn(),
  notFound: vi.fn(),
  taskBoardLoadingState: vi.fn(),
  taskBoardServerPage: vi.fn(),
  taskProgressPage: vi.fn(),
  toWorkspaceSlug: vi.fn(),
  updateWorkspaceTaskList: vi.fn(),
  withForwardedInternalApiAuth: vi.fn(),
  workspaceProjectsPage: vi.fn(),
}));

vi.mock('@/lib/tasks/provision-entry-board.server', () => ({
  provisionAuthorizedEntryBoard: mocks.provisionAuthorizedEntryBoard,
  renameAuthorizedBoardDefaultLists: mocks.renameAuthorizedBoardDefaultLists,
}));

vi.mock('@tuturuuu/internal-api', async (importOriginal) => ({
  InternalApiError: (
    await importOriginal<typeof import('@tuturuuu/internal-api')>()
  ).InternalApiError,
  createWorkspaceTaskBoard: mocks.createWorkspaceTaskBoard,
  getUserWorkspaceConfig: mocks.getUserWorkspaceConfig,
  listWorkspaceTaskBoards: mocks.listWorkspaceTaskBoards,
  listWorkspaceTaskLists: mocks.listWorkspaceTaskLists,
  TASK_DEFAULT_BOARD_ID_CONFIG_ID: 'TASK_DEFAULT_BOARD_ID',
  updateWorkspaceTaskList: mocks.updateWorkspaceTaskList,
  withForwardedInternalApiAuth: mocks.withForwardedInternalApiAuth,
}));

vi.mock('@tuturuuu/satellite/auth', () => ({
  getSatelliteAppSessionUser: (
    ...args: Parameters<typeof mocks.getSatelliteAppSessionUser>
  ) => mocks.getSatelliteAppSessionUser(...args),
}));

vi.mock('@tuturuuu/tasks-ui/tu-do/my-tasks/my-tasks-page', () => ({
  default: mocks.myTasksPage,
}));

vi.mock(
  '@tuturuuu/tasks-ui/tu-do/boards/boardId/task-board-server-page',
  () => ({
    default: mocks.taskBoardServerPage,
  })
);

vi.mock('@tuturuuu/tasks-ui/tu-do/shared/task-board-loading-state', () => ({
  TaskBoardLoadingState: mocks.taskBoardLoadingState,
}));

vi.mock('@tuturuuu/tasks-ui/tu-do/boards/workspace-projects-page', () => ({
  default: mocks.workspaceProjectsPage,
}));

vi.mock('@tuturuuu/tasks-ui/progress/task-progress-page', () => ({
  TaskProgressPage: mocks.taskProgressPage,
}));

vi.mock('@tuturuuu/utils/constants', () => ({
  toWorkspaceSlug: (...args: Parameters<typeof mocks.toWorkspaceSlug>) =>
    mocks.toWorkspaceSlug(...args),
}));

vi.mock('@tuturuuu/utils/workspace-helper', () => ({
  getWorkspace: (...args: Parameters<typeof mocks.getWorkspace>) =>
    mocks.getWorkspace(...args),
}));

vi.mock('next/headers', () => ({
  headers: (...args: Parameters<typeof mocks.headers>) =>
    mocks.headers(...args),
}));

vi.mock('next-intl/server', () => ({
  getTranslations: (...args: Parameters<typeof mocks.getTranslations>) =>
    mocks.getTranslations(...args),
}));

vi.mock('next/navigation', () => ({
  notFound: (...args: Parameters<typeof mocks.notFound>) =>
    mocks.notFound(...args),
  redirect: (...args: Parameters<typeof mocks.redirect>) =>
    mocks.redirect(...args),
}));

vi.mock('next/server', () => ({
  connection: (...args: Parameters<typeof mocks.connection>) =>
    mocks.connection(...args),
}));

const forwardedAuth = expect.objectContaining({ auth: 'forwarded' });
describe('tasks app task pages', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getSatelliteAppSessionUser.mockResolvedValue({ id: 'user-1' });
    mocks.getTranslations.mockResolvedValue((key: string) => key);
    mocks.getUserWorkspaceConfig.mockResolvedValue({ value: 'board-default' });
    mocks.getWorkspace.mockResolvedValue({
      id: 'workspace-1',
      joined: true,
      personal: false,
    });
    mocks.headers.mockResolvedValue(new Headers({ cookie: 'session=1' }));
    mocks.createWorkspaceTaskBoard.mockResolvedValue({
      board: { id: 'board-created', name: 'Created' },
    });
    mocks.provisionAuthorizedEntryBoard.mockResolvedValue({
      board: { id: 'board-created', name: 'Created' },
      created: true,
    });
    mocks.renameAuthorizedBoardDefaultLists.mockResolvedValue(undefined);
    mocks.listWorkspaceTaskBoards.mockResolvedValue({
      boards: [
        {
          archived_at: null,
          deleted_at: null,
          id: 'board-first',
          name: 'First',
        },
        {
          archived_at: null,
          deleted_at: null,
          id: 'board-default',
          name: 'Default',
        },
      ],
    });
    mocks.listWorkspaceTaskLists.mockResolvedValue({
      lists: [
        { id: 'list-todo', name: 'To Do' },
        { id: 'list-progress', name: 'In Progress' },
        { id: 'list-done', name: 'Done' },
        { id: 'list-closed', name: 'Closed' },
      ],
    });
    mocks.notFound.mockImplementation(() => {
      const error = new Error('NEXT_HTTP_ERROR_FALLBACK;404') as Error & {
        digest: string;
      };
      error.digest = 'NEXT_HTTP_ERROR_FALLBACK;404';
      throw error;
    });
    mocks.redirect.mockImplementation((href: string) => {
      const error = new Error('NEXT_REDIRECT') as Error & { href: string };
      error.href = href;
      throw error;
    });
    mocks.toWorkspaceSlug.mockImplementation(
      (workspaceId: string, options?: { personal?: boolean }) =>
        options?.personal ? 'personal' : workspaceId
    );
    mocks.withForwardedInternalApiAuth.mockReturnValue({ auth: 'forwarded' });
    mocks.updateWorkspaceTaskList.mockResolvedValue({ list: null });
    mocks.connection.mockResolvedValue(undefined);
  });

  it('redirects /tasks to the configured default board', async () => {
    const { default: Page } =
      await import('@/app/[locale]/(dashboard)/[wsId]/tasks/page');

    await expect(
      Page({ params: Promise.resolve({ locale: 'en', wsId: 'workspace-1' }) })
    ).rejects.toMatchObject({
      href: '/workspace-1/boards/board-default',
    });
    expect(mocks.connection).toHaveBeenCalledTimes(1);
    expect(mocks.getUserWorkspaceConfig).toHaveBeenCalledWith(
      'workspace-1',
      'TASK_DEFAULT_BOARD_ID',
      forwardedAuth
    );
  });

  it('falls back to the first accessible board when the configured board is missing', async () => {
    mocks.getUserWorkspaceConfig.mockResolvedValue({ value: 'missing-board' });

    const { default: Page } =
      await import('@/app/[locale]/(dashboard)/[wsId]/tasks/page');

    await expect(
      Page({ params: Promise.resolve({ locale: 'en', wsId: 'workspace-1' }) })
    ).rejects.toMatchObject({
      href: '/workspace-1/boards/board-first',
    });
  });

  it('creates a board with translated default list names when no board exists', async () => {
    mocks.listWorkspaceTaskBoards.mockResolvedValue({ boards: [], count: 0 });

    const { default: Page } =
      await import('@/app/[locale]/(dashboard)/[wsId]/tasks/page');

    await expect(
      Page({ params: Promise.resolve({ locale: 'en', wsId: 'workspace-1' }) })
    ).rejects.toMatchObject({
      href: '/workspace-1/boards/board-created',
    });
    expect(mocks.provisionAuthorizedEntryBoard).toHaveBeenCalledWith(
      'workspace-1',
      'ws-tasks.default_board_name',
      expect.any(Headers)
    );
    expect(mocks.renameAuthorizedBoardDefaultLists).toHaveBeenCalledWith(
      'workspace-1',
      'board-created',
      {
        'To Do': 'ws-tasks.default_list_todo',
        'In Progress': 'ws-tasks.default_list_in_progress',
        Done: 'ws-tasks.default_list_done',
        Closed: 'ws-tasks.default_list_closed',
      },
      expect.any(Headers)
    );
  });

  it('opens a new active board when a later archive page contains the default name', async () => {
    mocks.getTranslations.mockResolvedValue((key: string) =>
      key === 'ws-tasks.default_board_name' ? 'Tasks' : key
    );
    mocks.listWorkspaceTaskBoards.mockImplementation(
      async (_wsId: string, options: { status: string; page?: number }) =>
        options.status === 'archived'
          ? {
              boards:
                options.page === 1
                  ? [{ id: 'archived-2', name: 'Tasks (2)' }]
                  : [{ id: 'archived-default', name: ' tasks ' }],
              count: 201,
            }
          : { boards: [], count: 0 }
    );
    mocks.provisionAuthorizedEntryBoard.mockRejectedValueOnce(
      new InternalApiError('Name already exists', 409, 'TASK_BOARD_NAME_EXISTS')
    );

    const { default: Page } =
      await import('@/app/[locale]/(dashboard)/[wsId]/tasks/page');

    await expect(
      Page({ params: Promise.resolve({ locale: 'en', wsId: 'workspace-1' }) })
    ).rejects.toMatchObject({
      href: '/workspace-1/boards/board-created',
    });
    expect(mocks.provisionAuthorizedEntryBoard.mock.calls).toEqual([
      ['workspace-1', 'Tasks', expect.any(Headers)],
      ['workspace-1', 'Tasks (3)', expect.any(Headers)],
    ]);
    expect(mocks.renameAuthorizedBoardDefaultLists).toHaveBeenCalledWith(
      'workspace-1',
      'board-created',
      expect.objectContaining({ 'To Do': 'ws-tasks.default_list_todo' }),
      expect.any(Headers)
    );
  });

  it('refetches boards after an auto-create race and redirects to the winner', async () => {
    mocks.listWorkspaceTaskBoards
      .mockResolvedValueOnce({ boards: [], count: 0 })
      .mockResolvedValueOnce({
        boards: [
          {
            archived_at: null,
            deleted_at: null,
            id: 'board-race-winner',
            name: 'Race winner',
          },
        ],
        count: 1,
      });
    mocks.provisionAuthorizedEntryBoard.mockRejectedValueOnce(
      new Error('conflict')
    );

    const { default: Page } =
      await import('@/app/[locale]/(dashboard)/[wsId]/tasks/page');

    await expect(
      Page({ params: Promise.resolve({ locale: 'en', wsId: 'workspace-1' }) })
    ).rejects.toMatchObject({
      href: '/workspace-1/boards/board-race-winner',
    });
    expect(mocks.listWorkspaceTaskBoards).toHaveBeenCalledTimes(2);
  });

  it('refetches boards when an auto-create conflict returns no board', async () => {
    mocks.listWorkspaceTaskBoards
      .mockResolvedValueOnce({ boards: [], count: 0 })
      .mockResolvedValueOnce({
        boards: [
          {
            archived_at: null,
            deleted_at: null,
            id: 'board-payload-race-winner',
            name: 'Race winner',
          },
        ],
        count: 1,
      });
    mocks.provisionAuthorizedEntryBoard.mockResolvedValueOnce({
      board: null,
      created: false,
    });

    const { default: Page } =
      await import('@/app/[locale]/(dashboard)/[wsId]/tasks/page');

    await expect(
      Page({ params: Promise.resolve({ locale: 'en', wsId: 'workspace-1' }) })
    ).rejects.toMatchObject({
      href: '/workspace-1/boards/board-payload-race-winner',
    });
    expect(mocks.listWorkspaceTaskBoards).toHaveBeenCalledTimes(2);
  });

  it('resolves concurrent members of one workspace with their own credentials and preferences', async () => {
    mocks.listWorkspaceTaskBoards.mockResolvedValue({
      boards: [
        { id: 'board-a', name: 'A' },
        { id: 'board-b', name: 'B' },
      ],
      count: 2,
    });
    mocks.getUserWorkspaceConfig.mockImplementation(
      async (
        _workspaceId: string,
        _configId: string,
        options?: { defaultHeaders?: HeadersInit }
      ) => ({
        value:
          new Headers(options?.defaultHeaders).get('authorization') ===
          'Bearer member-b'
            ? 'board-b'
            : 'board-a',
      })
    );
    const { resolveTaskBoardEntrypoint } =
      await import('@/lib/tasks/task-board-entrypoint');

    const memberA = resolveTaskBoardEntrypoint('workspace-shared', {
      defaultHeaders: { authorization: 'Bearer member-a' },
    });
    const memberB = resolveTaskBoardEntrypoint('workspace-shared', {
      defaultHeaders: { authorization: 'Bearer member-b' },
    });

    await expect(Promise.all([memberA, memberB])).resolves.toEqual([
      'board-a',
      'board-b',
    ]);
    expect(mocks.listWorkspaceTaskBoards).toHaveBeenCalledTimes(2);
    expect(mocks.listWorkspaceTaskBoards).toHaveBeenNthCalledWith(
      2,
      'workspace-shared',
      expect.anything(),
      expect.objectContaining({
        defaultHeaders: { authorization: 'Bearer member-b' },
      })
    );
  });

  it("keeps one member's failure out of a concurrent member's resolution", async () => {
    mocks.listWorkspaceTaskBoards
      .mockRejectedValueOnce(new Error('member-a is not allowed'))
      .mockResolvedValueOnce({
        boards: [{ id: 'board-b', name: 'B' }],
        count: 1,
      });
    const { resolveTaskBoardEntrypoint } =
      await import('@/lib/tasks/task-board-entrypoint');

    const memberA = resolveTaskBoardEntrypoint('workspace-shared', {
      defaultHeaders: { authorization: 'Bearer member-a' },
    });
    const memberB = resolveTaskBoardEntrypoint('workspace-shared', {
      defaultHeaders: { authorization: 'Bearer member-b' },
    });

    await expect(memberA).rejects.toThrow('member-a is not allowed');
    await expect(memberB).resolves.toBe('board-b');
  });

  it('never shares a per-user workspace alias resolution across requests', async () => {
    let finishFirst:
      | ((value: {
          boards: { id: string; name: string }[];
          count: number;
        }) => void)
      | undefined;
    mocks.listWorkspaceTaskBoards
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            finishFirst = resolve;
          })
      )
      .mockResolvedValueOnce({
        boards: [{ id: 'user-b-board', name: 'Tasks' }],
        count: 1,
      });
    const { resolveTaskBoardEntrypoint } =
      await import('@/lib/tasks/task-board-entrypoint');

    const userA = resolveTaskBoardEntrypoint('personal', {
      defaultHeaders: { authorization: 'Bearer user-a' },
    });
    const userB = resolveTaskBoardEntrypoint('personal', {
      defaultHeaders: { authorization: 'Bearer user-b' },
    });
    await vi.waitFor(() =>
      expect(mocks.listWorkspaceTaskBoards).toHaveBeenCalledTimes(2)
    );
    finishFirst?.({
      boards: [{ id: 'user-a-board', name: 'Tasks' }],
      count: 1,
    });

    await expect(userA).resolves.toBe('user-a-board');
    await expect(userB).resolves.toBe('user-b-board');
    expect(mocks.listWorkspaceTaskBoards).toHaveBeenNthCalledWith(
      2,
      'personal',
      expect.anything(),
      expect.objectContaining({
        defaultHeaders: { authorization: 'Bearer user-b' },
      })
    );
  });

  it('uses an explicit proxy locale when creating a default board', async () => {
    mocks.listWorkspaceTaskBoards.mockResolvedValue({ boards: [], count: 0 });
    mocks.listWorkspaceTaskLists.mockResolvedValue({ lists: [] });
    const { resolveTaskBoardEntrypoint } =
      await import('@/lib/tasks/task-board-entrypoint');

    await expect(
      resolveTaskBoardEntrypoint(
        'workspace-vietnamese',
        { defaultHeaders: { authorization: 'Bearer satellite-session' } },
        { locale: 'vi' }
      )
    ).resolves.toBe('board-created');

    expect(mocks.getTranslations).toHaveBeenCalledWith({ locale: 'vi' });
  });

  it('uses the repairing task-board endpoint for new personal accounts', async () => {
    mocks.listWorkspaceTaskBoards.mockResolvedValue({
      boards: [{ id: 'personal-default', name: 'Tasks' }],
      count: 1,
    });
    mocks.getWorkspace.mockResolvedValue({
      id: 'personal-workspace',
      joined: true,
      personal: true,
    });

    const { default: Page } =
      await import('@/app/[locale]/(dashboard)/[wsId]/tasks/page');

    await expect(
      Page({ params: Promise.resolve({ locale: 'en', wsId: 'personal' }) })
    ).rejects.toMatchObject({ href: '/personal/boards/personal-default' });
    expect(mocks.listWorkspaceTaskBoards).toHaveBeenCalledWith(
      'personal-workspace',
      { status: 'active' },
      forwardedAuth
    );
    expect(mocks.createWorkspaceTaskBoard).not.toHaveBeenCalled();
  });

  it('forces the board detail route to open kanban by default', async () => {
    const { default: Page } =
      await import('@/app/[locale]/(dashboard)/[wsId]/boards/[boardId]/page');

    const params = Promise.resolve({ boardId: 'board-1', wsId: 'workspace-1' });
    const result = await Page({ params });

    expect(result).toMatchObject({
      props: {
        defaultView: 'kanban',
        params,
        routePrefix: '',
        rootLoading: true,
        sessionUser: { id: 'user-1' },
      },
      type: mocks.taskBoardServerPage,
    });
  });

  it('uses the shared full-bleed board loading state for board route loading', async () => {
    const { default: Loading } =
      await import('@/app/[locale]/(dashboard)/[wsId]/boards/[boardId]/loading');

    const result = Loading();

    expect(result).toMatchObject({
      props: {
        root: true,
        showHeader: true,
      },
      type: mocks.taskBoardLoadingState,
    });
  });

  it('redirects /boards through the same task board entrypoint', async () => {
    const { default: Page } =
      await import('@/app/[locale]/(dashboard)/[wsId]/boards/page');

    await expect(
      Page({ params: Promise.resolve({ locale: 'en', wsId: 'workspace-1' }) })
    ).rejects.toMatchObject({
      href: '/workspace-1/boards/board-default',
    });

    expect(mocks.connection).toHaveBeenCalledTimes(1);
  });

  it('uses the shared full-bleed board loading state for entrypoint loading routes', async () => {
    const [{ default: TasksLoading }, { default: BoardsLoading }] =
      await Promise.all([
        import('@/app/[locale]/(dashboard)/[wsId]/tasks/loading'),
        import('@/app/[locale]/(dashboard)/[wsId]/boards/loading'),
      ]);

    const taskResult = TasksLoading();
    const boardResult = BoardsLoading();

    for (const result of [taskResult, boardResult]) {
      expect(result).toMatchObject({
        props: {
          root: true,
          showHeader: true,
        },
        type: mocks.taskBoardLoadingState,
      });
    }
  });

  it('exposes autonomous task intelligence as first-class destinations', async () => {
    const { getNavigationLinks } =
      await import('@/app/[locale]/(dashboard)/[wsId]/navigation');

    const links = await getNavigationLinks({ personalOrWsId: 'workspace-1' });

    expect(links).toHaveLength(7);
    expect(links[0]).toMatchObject({
      href: '/workspace-1/tasks',
      aliases: [
        '/workspace-1/tasks/*',
        '/workspace-1/boards',
        '/workspace-1/boards/*',
        '/workspace-1/cycles',
        '/workspace-1/cycles/*',
      ],
      children: [
        { href: '/workspace-1/tasks/new' },
        { href: '/workspace-1/cycles', matchExact: true, disabled: true },
        {
          href: '/workspace-1/cycles/planning',
          aliases: ['/workspace-1/cycles/planning/*'],
          disabled: true,
        },
      ],
    });
    expect(links[1]).toMatchObject({
      href: '/workspace-1/calendar',
      aliases: ['/workspace-1/calendar/*'],
    });
    expect(links[2]).toBeNull();
    for (const [index, route] of [
      [3, 'progress'],
      [4, 'goals'],
      [5, 'analytics'],
      [6, 'leaderboard'],
    ] as const) {
      expect(links[index]).toMatchObject({
        href: `/workspace-1/${route}`,
        aliases: [`/workspace-1/${route}/*`],
      });
    }
    expect(links).toHaveLength(7);
    expect(
      links.some(
        (link) =>
          typeof link?.openSettingsDialog === 'object' &&
          link.openSettingsDialog.tab === 'workspace_members'
      )
    ).toBe(false);
  });

  it('enables Cycles only for members who can manage projects', async () => {
    const { getNavigationLinks } =
      await import('@/app/[locale]/(dashboard)/[wsId]/navigation');

    const links = await getNavigationLinks({
      personalOrWsId: 'workspace-1',
      access: { canManageCycles: true },
    });

    expect(links[0]?.children?.[1]).toMatchObject({
      href: '/workspace-1/cycles',
      disabled: false,
    });
    expect(links[0]?.children?.[2]).toMatchObject({
      href: '/workspace-1/cycles/planning',
      disabled: false,
    });
  });

  it('renders each task intelligence route with the matching view', async () => {
    const [
      { default: Goals },
      { default: Analytics },
      { default: Leaderboard },
    ] = await Promise.all([
      import('@/app/[locale]/(dashboard)/[wsId]/goals/page'),
      import('@/app/[locale]/(dashboard)/[wsId]/analytics/page'),
      import('@/app/[locale]/(dashboard)/[wsId]/leaderboard/page'),
    ]);

    const params = Promise.resolve({ wsId: 'workspace-1' });
    const results = await Promise.all([
      Goals({ params }),
      Analytics({ params }),
      Leaderboard({ params }),
    ]);

    expect(results.map((result) => result.props.view)).toEqual([
      'goals',
      'stats',
      'leaderboards',
    ]);
    expect(
      results.every((result) => result.type === mocks.taskProgressPage)
    ).toBe(true);
  });

  it('redirects unauthenticated entrypoint users to login', async () => {
    mocks.getSatelliteAppSessionUser.mockResolvedValue(null);

    const { default: Page } =
      await import('@/app/[locale]/(dashboard)/[wsId]/tasks/page');

    await expect(
      Page({ params: Promise.resolve({ locale: 'en', wsId: 'workspace-1' }) })
    ).rejects.toMatchObject({
      href: '/login',
    });
  });

  it('returns notFound for a missing workspace before resolving boards', async () => {
    mocks.getWorkspace.mockResolvedValue(null);

    const { default: Page } =
      await import('@/app/[locale]/(dashboard)/[wsId]/tasks/page');

    await expect(
      Page({ params: Promise.resolve({ locale: 'en', wsId: 'workspace-1' }) })
    ).rejects.toMatchObject({
      digest: 'NEXT_HTTP_ERROR_FALLBACK;404',
    });
    expect(mocks.notFound).toHaveBeenCalledTimes(1);
    expect(mocks.redirect).not.toHaveBeenCalled();
    expect(mocks.listWorkspaceTaskBoards).not.toHaveBeenCalled();
  });
  it('redirects an existing unjoined workspace without resolving boards', async () => {
    mocks.getWorkspace.mockResolvedValue({
      id: 'workspace-1',
      joined: false,
      personal: false,
    });
    const { default: Page } =
      await import('@/app/[locale]/(dashboard)/[wsId]/tasks/page');
    await expect(
      Page({ params: Promise.resolve({ locale: 'en', wsId: 'workspace-1' }) })
    ).rejects.toMatchObject({ href: '/' });
    expect(mocks.notFound).not.toHaveBeenCalled();
    expect(mocks.redirect).toHaveBeenCalledExactlyOnceWith('/');
    expect(mocks.listWorkspaceTaskBoards).not.toHaveBeenCalled();
  });
});
