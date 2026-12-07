import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  getSatelliteAppSessionUser: vi.fn(),
  getUserWorkspaceConfig: vi.fn(),
  getWorkspace: vi.fn(),
  headers: vi.fn(),
  listWorkspaceTaskBoards: vi.fn(),
  provisionAuthorizedEntryBoard: vi.fn(),
  redirect: vi.fn(),
  renameAuthorizedBoardDefaultLists: vi.fn(),
  toWorkspaceSlug: vi.fn(),
  withForwardedInternalApiAuth: vi.fn(),
}));

vi.mock('@/lib/tasks/provision-entry-board.server', () => ({
  provisionAuthorizedEntryBoard: (
    ...args: Parameters<typeof mocks.provisionAuthorizedEntryBoard>
  ) => mocks.provisionAuthorizedEntryBoard(...args),
  renameAuthorizedBoardDefaultLists: (
    ...args: Parameters<typeof mocks.renameAuthorizedBoardDefaultLists>
  ) => mocks.renameAuthorizedBoardDefaultLists(...args),
}));

vi.mock('@tuturuuu/internal-api', () => ({
  getUserWorkspaceConfig: (
    ...args: Parameters<typeof mocks.getUserWorkspaceConfig>
  ) => mocks.getUserWorkspaceConfig(...args),
  listWorkspaceTaskBoards: (
    ...args: Parameters<typeof mocks.listWorkspaceTaskBoards>
  ) => mocks.listWorkspaceTaskBoards(...args),
  TASK_DEFAULT_BOARD_ID_CONFIG_ID: 'TASK_DEFAULT_BOARD_ID',
  withForwardedInternalApiAuth: (
    ...args: Parameters<typeof mocks.withForwardedInternalApiAuth>
  ) => mocks.withForwardedInternalApiAuth(...args),
}));

vi.mock('@tuturuuu/satellite/auth', () => ({
  getSatelliteAppSessionUser: (
    ...args: Parameters<typeof mocks.getSatelliteAppSessionUser>
  ) => mocks.getSatelliteAppSessionUser(...args),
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
  getTranslations: async (options?: { locale?: string }) => {
    if (!options?.locale) throw new Error('No request locale available');
    return (key: string) => key;
  },
}));

vi.mock('next/navigation', () => ({
  notFound: () => {
    throw new Error('not found');
  },
  redirect: (...args: Parameters<typeof mocks.redirect>) =>
    mocks.redirect(...args),
}));

vi.mock('next/server', () => ({
  connection: async () => undefined,
}));

async function openEntrypoint(
  load: () => Promise<{
    default: (props: {
      params: Promise<{ locale: string; wsId: string }>;
    }) => Promise<unknown>;
  }>
) {
  const { default: Page } = await load();
  return Page({
    params: Promise.resolve({ locale: 'en', wsId: 'workspace-1' }),
  });
}

describe('zero-board task entrypoints', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getSatelliteAppSessionUser.mockResolvedValue({ id: 'user-1' });
    mocks.getUserWorkspaceConfig.mockResolvedValue(null);
    mocks.getWorkspace.mockResolvedValue({
      id: 'workspace-1',
      joined: true,
      personal: false,
    });
    mocks.headers.mockResolvedValue(new Headers({ cookie: 'session=1' }));
    mocks.provisionAuthorizedEntryBoard.mockResolvedValue({
      board: { id: 'board-created', name: 'Created' },
      created: true,
    });
    mocks.renameAuthorizedBoardDefaultLists.mockResolvedValue(undefined);
    mocks.listWorkspaceTaskBoards.mockResolvedValue({ boards: [], count: 0 });
    mocks.redirect.mockImplementation((href: string) => {
      const error = new Error('NEXT_REDIRECT') as Error & { href: string };
      error.href = href;
      throw error;
    });
    mocks.toWorkspaceSlug.mockImplementation(
      (workspaceId: string) => workspaceId
    );
    mocks.withForwardedInternalApiAuth.mockReturnValue({ auth: 'forwarded' });
  });

  it.each([
    ['boards', () => import('@/app/[locale]/(dashboard)/[wsId]/boards/page')],
    ['tasks', () => import('@/app/[locale]/(dashboard)/[wsId]/tasks/page')],
  ] as const)(
    'bootstraps the first board from /%s when the request has no ambient locale',
    async (_route, load) => {
      await expect(openEntrypoint(load)).rejects.toMatchObject({
        href: '/workspace-1/boards/board-created',
      });
      expect(mocks.provisionAuthorizedEntryBoard).toHaveBeenCalledWith(
        'workspace-1',
        'ws-tasks.default_board_name',
        expect.any(Headers)
      );
    }
  );
});
