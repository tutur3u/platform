import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  createWorkspaceTaskBoard: vi.fn(),
  getUserWorkspaceConfig: vi.fn(),
  listWorkspaceTaskBoards: vi.fn(),
  listWorkspaceTaskLists: vi.fn(),
  updateWorkspaceTaskList: vi.fn(),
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
}));

// Outside a Next request there is no ambient locale, so a lookup without an
// explicit locale rejects.
vi.mock('next-intl/server', () => ({
  getTranslations: async (options?: { locale?: string }) => {
    if (!options?.locale) throw new Error('No request locale available');
    return (key: string) => key;
  },
}));

const { resolveTaskBoardEntrypoint } = await import('./task-board-entrypoint');

const auth = { defaultHeaders: { authorization: 'Bearer member' } };

describe('resolveTaskBoardEntrypoint', () => {
  beforeEach(() => {
    vi.resetAllMocks();
  });

  it('reads the preferred board while the board list loads', async () => {
    let finishBoards:
      | ((value: { boards: { id: string }[]; count: number }) => void)
      | undefined;
    mocks.listWorkspaceTaskBoards.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finishBoards = resolve;
        })
    );
    mocks.getUserWorkspaceConfig.mockResolvedValueOnce({ value: 'board-2' });

    const resolution = resolveTaskBoardEntrypoint('ws-1', auth);

    await vi.waitFor(() =>
      expect(mocks.getUserWorkspaceConfig).toHaveBeenCalledWith(
        'ws-1',
        'TASK_DEFAULT_BOARD_ID',
        expect.objectContaining(auth)
      )
    );
    finishBoards?.({
      boards: [{ id: 'board-1' }, { id: 'board-2' }],
      count: 2,
    });

    await expect(resolution).resolves.toBe('board-2');
  });

  it('opens the first board when the preference is unreadable or stale', async () => {
    mocks.listWorkspaceTaskBoards.mockResolvedValue({
      boards: [{ id: 'board-1' }],
      count: 1,
    });
    mocks.getUserWorkspaceConfig
      .mockRejectedValueOnce(new Error('config unavailable'))
      .mockResolvedValueOnce({ value: 'deleted-board' });

    await expect(resolveTaskBoardEntrypoint('ws-1', auth)).resolves.toBe(
      'board-1'
    );
    await expect(resolveTaskBoardEntrypoint('ws-1', auth)).resolves.toBe(
      'board-1'
    );
  });

  it('uses the first authorized board when the saved preference stalls', async () => {
    vi.useFakeTimers();
    try {
      mocks.getUserWorkspaceConfig.mockImplementationOnce(
        () => new Promise(() => {})
      );
      mocks.listWorkspaceTaskBoards.mockResolvedValueOnce({
        boards: [{ id: 'board-1' }],
        count: 1,
      });
      let selected: string | null | undefined;
      void resolveTaskBoardEntrypoint('ws-1', auth).then((board) => {
        selected = board;
      });
      await vi.advanceTimersByTimeAsync(6_001);
      expect(selected).toBe('board-1');
      expect(mocks.createWorkspaceTaskBoard).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it.each(['default list read', 'default list rename'])(
    'keeps a successfully created board when its %s stalls',
    async (stalledStep) => {
      vi.useFakeTimers();
      try {
        mocks.listWorkspaceTaskBoards
          .mockResolvedValueOnce({ boards: [], count: 0 })
          .mockResolvedValueOnce({ boards: [{ id: 'board-new' }], count: 1 });
        mocks.getUserWorkspaceConfig.mockResolvedValue(null);
        mocks.createWorkspaceTaskBoard.mockResolvedValue({
          board: { id: 'board-new' },
        });
        mocks.listWorkspaceTaskLists.mockImplementationOnce(() =>
          stalledStep === 'default list read'
            ? new Promise(() => {})
            : Promise.resolve({ lists: [{ id: 'list-1', name: 'To Do' }] })
        );
        if (stalledStep === 'default list rename') {
          mocks.updateWorkspaceTaskList.mockImplementationOnce(
            () => new Promise(() => {})
          );
        }
        let selected: string | null | undefined;
        void resolveTaskBoardEntrypoint('ws-1', auth, { locale: 'en' }).then(
          (board) => {
            selected = board;
          }
        );
        await vi.advanceTimersByTimeAsync(6_001);
        expect(selected).toBe('board-new');
        await expect(
          resolveTaskBoardEntrypoint('ws-1', auth, { locale: 'en' })
        ).resolves.toBe('board-new');
        expect(mocks.createWorkspaceTaskBoard).toHaveBeenCalledOnce();
      } finally {
        vi.useRealTimers();
      }
    }
  );

  it('bounds the archived-name lookup and avoids an unverified replacement create', async () => {
    vi.useFakeTimers();
    try {
      const { InternalApiError } = await import('@tuturuuu/internal-api');
      mocks.getUserWorkspaceConfig.mockResolvedValue(null);
      mocks.listWorkspaceTaskBoards.mockImplementation((_id, query) =>
        query.status === 'archived'
          ? new Promise(() => {})
          : Promise.resolve({ boards: [], count: 0 })
      );
      mocks.createWorkspaceTaskBoard.mockRejectedValueOnce(
        new InternalApiError(
          'Name already exists',
          409,
          'TASK_BOARD_NAME_EXISTS'
        )
      );
      let failure: unknown;
      void resolveTaskBoardEntrypoint('ws-1', auth, { locale: 'en' }).catch(
        (error: unknown) => {
          failure = error;
        }
      );
      await vi.advanceTimersByTimeAsync(6_001);
      expect(failure).toMatchObject({ name: 'TimeoutError' });
      expect(mocks.createWorkspaceTaskBoard).toHaveBeenCalledOnce();
    } finally {
      vi.useRealTimers();
    }
  });

  it('bootstraps a first board for a workspace with none when given a locale', async () => {
    mocks.listWorkspaceTaskBoards.mockResolvedValue({ boards: [], count: 0 });
    mocks.getUserWorkspaceConfig.mockResolvedValue(null);
    mocks.createWorkspaceTaskBoard.mockResolvedValue({
      board: { id: 'board-new' },
    });
    mocks.listWorkspaceTaskLists.mockResolvedValue({
      lists: [{ id: 'list-1', name: 'To Do' }],
    });

    await expect(
      resolveTaskBoardEntrypoint('ws-1', auth, { locale: 'en' })
    ).resolves.toBe('board-new');
    expect(mocks.createWorkspaceTaskBoard).toHaveBeenCalledTimes(1);
    expect(mocks.createWorkspaceTaskBoard).toHaveBeenCalledWith(
      'ws-1',
      { name: 'ws-tasks.default_board_name', entry: true },
      expect.objectContaining(auth)
    );
    expect(mocks.updateWorkspaceTaskList).toHaveBeenCalledWith(
      'ws-1',
      'board-new',
      'list-1',
      { name: 'ws-tasks.default_list_todo' },
      expect.objectContaining(auth)
    );
  });
  it('opens the board an earlier create inserted and keeps its list names', async () => {
    mocks.listWorkspaceTaskBoards.mockResolvedValue({ boards: [], count: 0 });
    mocks.getUserWorkspaceConfig.mockResolvedValue(null);
    mocks.createWorkspaceTaskBoard.mockResolvedValue({
      board: { id: 'board-from-earlier-create' },
      created: false,
    });

    await expect(
      resolveTaskBoardEntrypoint('ws-1', auth, { locale: 'vi' })
    ).resolves.toBe('board-from-earlier-create');
    expect(mocks.createWorkspaceTaskBoard).toHaveBeenCalledOnce();
    expect(mocks.listWorkspaceTaskLists).not.toHaveBeenCalled();
    expect(mocks.updateWorkspaceTaskList).not.toHaveBeenCalled();
  });
});
