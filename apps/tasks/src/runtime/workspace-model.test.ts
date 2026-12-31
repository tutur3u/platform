import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  cookies: vi.fn(),
  getPendingWorkspaceInvitation: vi.fn(),
  getPermissions: vi.fn(),
  getRequestWorkspace: vi.fn(),
  getSatelliteAppSessionUser: vi.fn(),
  getWorkspace: vi.fn(),
  isNavigationShellEnabled: vi.fn(),
  loadBoardSnapshot: vi.fn(),
  readShellProfile: vi.fn(),
  readWorkspaceUserConfigs: vi.fn(),
  resolveTaskBoardEntrypoint: vi.fn(),
  headers: vi.fn(),
  notFound: vi.fn(),
  redirect: vi.fn(),
}));

vi.mock('@tanstack/react-start/server-only', () => ({}));
vi.mock('@tuturuuu/satellite/auth', () => ({
  getSatelliteAppSessionUser: mocks.getSatelliteAppSessionUser,
}));
vi.mock('../lib/navigation-shell/access', () => ({
  isNavigationShellEnabled: mocks.isNavigationShellEnabled,
}));
vi.mock('./shell-profile.server', () => ({
  minimalShellProfile: (actor: { id: string; email?: string | null }) => ({
    id: actor.id,
    email: actor.email ?? undefined,
  }),
  readShellProfile: mocks.readShellProfile,
}));
vi.mock('./user-config-values.server', () => ({
  readWorkspaceUserConfigs: mocks.readWorkspaceUserConfigs,
}));
vi.mock('./board-snapshot.server', () => ({
  loadBoardSnapshot: mocks.loadBoardSnapshot,
}));
vi.mock('@tuturuuu/satellite/workspace-invitation', () => ({
  getPendingWorkspaceInvitation: mocks.getPendingWorkspaceInvitation,
}));
vi.mock('@tuturuuu/satellite/workspace-layout-helpers', () => ({
  getSidebarBehaviorUpdatedAt: () => null,
  getSidebarCollapsedState: () => false,
  parseSidebarBehavior: () => 'expanded',
}));
vi.mock('@tuturuuu/start-bridge/next/headers', () => ({
  cookies: mocks.cookies,
  headers: mocks.headers,
}));
vi.mock('@tuturuuu/start-bridge/next/navigation', () => ({
  notFound: mocks.notFound,
  redirect: mocks.redirect,
}));
vi.mock('@tuturuuu/utils/constants', () => ({
  toWorkspaceSlug: (id: string, { personal }: { personal: boolean }) =>
    personal ? 'personal' : id,
}));
vi.mock('@tuturuuu/utils/request-workspace', () => ({
  getRequestWorkspace: mocks.getRequestWorkspace,
}));
vi.mock('@tuturuuu/utils/workspace-helper', () => ({
  getPermissions: mocks.getPermissions,
  getWorkspace: mocks.getWorkspace,
}));
vi.mock('@tuturuuu/internal-api', () => ({
  withForwardedInternalApiAuth: () => ({}),
}));
vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: vi.fn(),
}));
vi.mock(
  '@tuturuuu/tasks-ui/calendar/components/load-smart-scheduling-tasks',
  () => ({ loadSmartSchedulingTasks: vi.fn() })
);
vi.mock('@tuturuuu/tasks-ui/calendar/scheduling-task-transport', () => ({
  schedulingTaskTransport: {},
}));
vi.mock('@tuturuuu/tasks-ui/tu-do/cycles/task-cycles-page-model', () => ({
  loadTaskCycles: vi.fn(),
}));
vi.mock('@tuturuuu/utils/calendar-auth-token', () => ({
  fetchUserWorkspaceCalendarGoogleTokenForClient: vi.fn(),
}));
vi.mock('@tuturuuu/utils/co-member-names', () => ({
  resolveCoMemberNames: vi.fn(),
}));
vi.mock('@tuturuuu/utils/lettin-task-reference', () => ({
  getLettinNotebookReferenceUrl: vi.fn(),
}));
vi.mock('../lib/tasks/task-board-entrypoint', () => ({
  resolveTaskBoardEntrypoint: mocks.resolveTaskBoardEntrypoint,
}));

const { workspaceModel } = await import('./workspace-model.server');
const { entrypointRedirect } = await import('./workspace-entry.server');
const { boardModel } = await import('./workspace-page-model.server');

const user = { id: 'user-1', email: 'member@example.com' };
const workspace = {
  id: 'ws-1',
  joined: true,
  personal: true,
  tier: null,
};

describe('workspaceModel', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getSatelliteAppSessionUser.mockResolvedValue(user);
    mocks.readShellProfile.mockResolvedValue({ id: 'user-1' });
    mocks.readWorkspaceUserConfigs.mockResolvedValue({});
    mocks.getRequestWorkspace.mockResolvedValue(workspace);
    mocks.getPermissions.mockResolvedValue({
      wsId: workspace.id,
      containsPermission: () => true,
    });
    mocks.cookies.mockResolvedValue({ get: () => undefined });
    mocks.headers.mockResolvedValue(new Headers());
    mocks.isNavigationShellEnabled.mockResolvedValue(false);
  });

  it('carries a navigation shell decision that settled with the required reads', async () => {
    let finishProfile: ((value: { id: string }) => void) | undefined;
    mocks.readShellProfile.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finishProfile = resolve;
        })
    );
    mocks.isNavigationShellEnabled.mockResolvedValueOnce(true);
    const model = workspaceModel('personal');
    await vi.waitFor(() =>
      expect(mocks.isNavigationShellEnabled).toHaveBeenCalledWith({
        user,
        workspaceId: workspace.id,
      })
    );
    await vi.waitFor(() => expect(finishProfile).toBeDefined());
    finishProfile?.({ id: 'user-1' });

    await expect(model).resolves.toMatchObject({ navigationShell: true });
  });

  it('carries the preferences read for the verified actor', async () => {
    mocks.readWorkspaceUserConfigs.mockResolvedValueOnce({
      TASK_OPEN_MODE: '',
    });
    await expect(workspaceModel('personal')).resolves.toMatchObject({
      preferences: { TASK_OPEN_MODE: '' },
    });
    expect(mocks.readWorkspaceUserConfigs).toHaveBeenCalledWith(
      user.id,
      expect.any(AbortSignal)
    );
  });

  it.each([
    ['stalls', () => new Promise<never>(() => {})],
    ['fails', () => Promise.reject(new Error('offline'))],
  ])(
    'opens the page without preferences when their read %s',
    async (_n, read) => {
      mocks.readWorkspaceUserConfigs.mockImplementationOnce(read);
      await expect(workspaceModel('personal')).resolves.toMatchObject({
        kind: 'workspace',
        canManageCycles: true,
        preferences: {},
      });
    }
  );

  it('never waits for the navigation shell flag and reports a stalled read as unsettled', async () => {
    mocks.isNavigationShellEnabled.mockImplementationOnce(
      () => new Promise<never>(() => {})
    );
    await expect(workspaceModel('personal')).resolves.toMatchObject({
      kind: 'workspace',
      canManageCycles: true,
      navigationShell: null,
    });
  });

  it('settles the navigation shell off when its flag read fails', async () => {
    let finishProfile: ((value: { id: string }) => void) | undefined;
    mocks.readShellProfile.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finishProfile = resolve;
        })
    );
    mocks.isNavigationShellEnabled.mockRejectedValueOnce(new Error('offline'));
    const model = workspaceModel('personal');
    await vi.waitFor(() =>
      expect(mocks.isNavigationShellEnabled).toHaveBeenCalled()
    );
    await vi.waitFor(() => expect(finishProfile).toBeDefined());
    finishProfile?.({ id: 'user-1' });

    await expect(model).resolves.toMatchObject({
      kind: 'workspace',
      navigationShell: false,
    });
  });

  it('reads the profile while the workspace guard runs', async () => {
    let finishWorkspace: ((value: typeof workspace) => void) | undefined;
    mocks.getRequestWorkspace.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finishWorkspace = resolve;
        })
    );

    const model = workspaceModel('personal');

    await vi.waitFor(() =>
      expect(mocks.readShellProfile).toHaveBeenCalledWith(
        user,
        expect.any(AbortSignal)
      )
    );
    expect(mocks.getPermissions).toHaveBeenCalledWith({
      user,
      wsId: 'personal',
    });
    finishWorkspace?.(workspace);

    await expect(model).resolves.toMatchObject({
      kind: 'workspace',
      slug: 'personal',
      profile: { id: 'user-1' },
      canManageCycles: true,
    });
  });

  it.each([
    [false, '/personal/boards/board-1'],
    [true, '/vi/personal/boards/board-1'],
  ] as const)(
    'keeps the requested locale (prefixed: %s) and raw query on an entry board',
    async (localePrefixed, destination) => {
      const scope = await workspaceModel('personal');
      if (scope.kind !== 'workspace')
        throw new Error('Expected workspace access');
      mocks.resolveTaskBoardEntrypoint.mockResolvedValueOnce('board-1');
      mocks.redirect.mockImplementationOnce(() => {
        throw new Error('REDIRECT');
      });

      const search = '?ref=a%2fb&ref=a+b';
      await expect(
        entrypointRedirect(scope, { locale: 'vi', localePrefixed, search })
      ).rejects.toThrow('REDIRECT');
      expect(mocks.resolveTaskBoardEntrypoint).toHaveBeenCalledWith(
        'ws-1',
        expect.anything(),
        { locale: 'vi', requestHeaders: expect.any(Headers) }
      );
      expect(mocks.redirect).toHaveBeenCalledWith(`${destination}${search}`);
    }
  );

  it('returns an empty board view when provisioning leaves no board to open', async () => {
    const scope = await workspaceModel('personal');
    if (scope.kind !== 'workspace')
      throw new Error('Expected workspace access');
    mocks.resolveTaskBoardEntrypoint.mockResolvedValueOnce(null);

    await expect(
      entrypointRedirect(scope, {
        locale: 'en',
        localePrefixed: false,
        search: '',
      })
    ).resolves.toEqual({ kind: 'board-empty', wsId: 'ws-1' });
    expect(mocks.redirect).not.toHaveBeenCalled();
  });

  it('says when a board is missing only because nobody has seen the page', async () => {
    const scope = await workspaceModel('personal');
    if (scope.kind !== 'workspace')
      throw new Error('Expected workspace access');
    mocks.headers.mockResolvedValue(new Headers({ 'tuturuuu-load': 'ahead' }));
    mocks.resolveTaskBoardEntrypoint.mockResolvedValueOnce(null);

    await expect(
      entrypointRedirect(scope, {
        locale: 'en',
        localePrefixed: false,
        search: '',
      })
    ).resolves.toEqual({
      kind: 'board-empty',
      wsId: 'ws-1',
      loadedAhead: true,
    });
  });

  it('says when the person on an empty page may not create a board', async () => {
    mocks.getPermissions.mockResolvedValue({
      wsId: workspace.id,
      containsPermission: () => false,
    });
    const scope = await workspaceModel(workspace.id);
    if (scope.kind !== 'workspace')
      throw new Error('Expected workspace access');
    mocks.headers.mockResolvedValue(new Headers());
    mocks.resolveTaskBoardEntrypoint.mockResolvedValueOnce(null);

    await expect(
      entrypointRedirect(scope, {
        locale: 'en',
        localePrefixed: false,
        search: '',
      })
    ).resolves.toEqual({
      kind: 'board-empty',
      wsId: 'ws-1',
      mayCreate: false,
    });
  });

  it('falls back to the resolved workspace id for permissions', async () => {
    mocks.getPermissions
      .mockResolvedValueOnce({
        wsId: 'other-workspace',
        containsPermission: () => true,
      })
      .mockResolvedValueOnce({
        wsId: workspace.id,
        containsPermission: () => false,
      });

    await expect(workspaceModel('personal')).resolves.toMatchObject({
      canManageCycles: false,
    });
    expect(mocks.getPermissions).toHaveBeenLastCalledWith({
      user,
      wsId: 'ws-1',
    });
  });

  it('does not use early permissions when the guard rejects', async () => {
    mocks.getPermissions.mockRejectedValueOnce(new Error('offline'));
    mocks.getRequestWorkspace.mockResolvedValueOnce({
      ...workspace,
      joined: false,
    });
    mocks.getPendingWorkspaceInvitation.mockResolvedValueOnce(null);
    mocks.redirect.mockImplementationOnce(() => {
      throw new Error('REDIRECT');
    });

    await expect(workspaceModel('ws-1')).rejects.toThrow('REDIRECT');
  });

  describe('within the request deadline', () => {
    beforeEach(() => {
      vi.useFakeTimers();
    });
    afterEach(() => {
      vi.useRealTimers();
    });

    function settle(model: Promise<unknown>) {
      const state: { value?: unknown; error?: unknown; done: boolean } = {
        done: false,
      };
      void model.then(
        (value) => Object.assign(state, { value, done: true }),
        (error: unknown) => Object.assign(state, { error, done: true })
      );
      return state;
    }

    const stall = () => new Promise<never>(() => {});

    it('renders the verified actor with a minimal profile when the profile stalls', async () => {
      mocks.readShellProfile.mockImplementationOnce(stall);
      const state = settle(workspaceModel('personal'));

      await vi.advanceTimersByTimeAsync(6_001);

      expect(state.done).toBe(true);
      expect(state.value).toMatchObject({
        kind: 'workspace',
        user,
        profile: { id: user.id, email: user.email },
        canManageCycles: true,
      });
    });

    it('omits permission-gated controls when permissions stall', async () => {
      mocks.getPermissions.mockImplementationOnce(stall);
      const state = settle(workspaceModel('personal'));

      await vi.advanceTimersByTimeAsync(6_001);

      expect(state.value).toMatchObject({
        kind: 'workspace',
        canManageCycles: false,
      });
    });

    it.each([
      ['workspace admission', () => mocks.getRequestWorkspace],
      ['invitation lookup', () => mocks.getPendingWorkspaceInvitation],
      ['session', () => mocks.getSatelliteAppSessionUser],
    ])('denies when the %s stalls', async (_name, stalledMock) => {
      if (stalledMock() === mocks.getPendingWorkspaceInvitation) {
        mocks.getRequestWorkspace.mockResolvedValueOnce({
          ...workspace,
          joined: false,
        });
      }
      stalledMock().mockImplementationOnce(stall);
      const state = settle(workspaceModel('ws-1'));

      await vi.advanceTimersByTimeAsync(6_001);

      expect(state.done).toBe(true);
      expect(state.value).toBeUndefined();
      expect(state.error).toMatchObject({ name: 'TimeoutError' });
    });
  });

  it('keeps the guard decision when the early profile read fails', async () => {
    mocks.readShellProfile.mockRejectedValueOnce(new Error('offline'));
    mocks.getRequestWorkspace.mockResolvedValueOnce(null);
    mocks.getPendingWorkspaceInvitation.mockResolvedValueOnce(null);
    mocks.notFound.mockImplementationOnce(() => {
      throw new Error('NOT_FOUND');
    });

    await expect(workspaceModel('missing')).rejects.toThrow('NOT_FOUND');
  });
});

describe('boardModel', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.headers.mockResolvedValue(new Headers());
    mocks.loadBoardSnapshot.mockImplementation(
      async ({ wsId, boardId }: { wsId: string; boardId: string }) => ({
        board: { id: boardId, ws_id: wsId, access_type: 'member' },
        listPages: { 'list-1': { tasks: [], count: 0 } },
        preferences: { userConfigs: {}, workspaceConfigs: {} },
      })
    );
  });

  it('reuses the layout-verified workspace for a board in the same workspace', async () => {
    const scope = { workspace, user, slug: 'personal' } as Parameters<
      typeof boardModel
    >[0];

    await expect(boardModel(scope, 'board-1')).resolves.toMatchObject({
      kind: 'board',
      boardId: 'board-1',
      listPages: { 'list-1': { tasks: [], count: 0 } },
      workspace,
    });
    expect(mocks.loadBoardSnapshot).toHaveBeenCalledWith({
      user,
      wsId: 'ws-1',
      boardId: 'board-1',
    });
    expect(mocks.getWorkspace).not.toHaveBeenCalled();
  });

  it('reads the board workspace when the board belongs to another workspace', async () => {
    const otherWorkspace = { ...workspace, id: 'ws-2', personal: false };
    mocks.loadBoardSnapshot.mockResolvedValueOnce({
      board: { id: 'board-2', ws_id: 'ws-2', access_type: 'member' },
      listPages: {},
    });
    mocks.getWorkspace.mockResolvedValueOnce(otherWorkspace);
    const scope = { workspace, user, slug: 'personal' } as Parameters<
      typeof boardModel
    >[0];

    await expect(boardModel(scope, 'board-2')).resolves.toMatchObject({
      workspace: otherWorkspace,
    });
    expect(mocks.getWorkspace).toHaveBeenCalledWith('ws-2', {
      useAdmin: true,
      user,
    });
  });

  it('does not render a board the actor may not read', async () => {
    mocks.loadBoardSnapshot.mockResolvedValueOnce(null);
    mocks.notFound.mockImplementationOnce(() => {
      throw new Error('NOT_FOUND');
    });
    const scope = { workspace, user, slug: 'personal' } as Parameters<
      typeof boardModel
    >[0];

    await expect(boardModel(scope, 'board-3')).rejects.toThrow('NOT_FOUND');
  });

  it('uses a snapshot started before the guard settled', async () => {
    const scope = { workspace, user, slug: 'personal' } as Parameters<
      typeof boardModel
    >[0];
    const early = Promise.resolve({
      board: { id: 'board-4', ws_id: 'ws-1', access_type: 'member' as const },
      listPages: {},
    });

    await expect(
      boardModel(scope, 'board-4', early as Parameters<typeof boardModel>[2])
    ).resolves.toMatchObject({ boardId: 'board-4' });
    expect(mocks.loadBoardSnapshot).not.toHaveBeenCalled();
  });
});
