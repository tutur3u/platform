import {
  createWorkspaceTaskBoard,
  getUserWorkspaceConfig,
  type InternalApiClientOptions,
  InternalApiError,
  listWorkspaceTaskBoards,
  listWorkspaceTaskLists,
  TASK_DEFAULT_BOARD_ID_CONFIG_ID,
  updateWorkspaceTaskList,
} from '@tuturuuu/internal-api';
import { getTranslations } from 'next-intl/server';
import {
  readWithinBoardBudget,
  withBoardReadBudget,
} from './board-read-budget';

const DEFAULT_LIST_NAME_KEYS: Record<string, string> = {
  'To Do': 'ws-tasks.default_list_todo',
  'In Progress': 'ws-tasks.default_list_in_progress',
  Done: 'ws-tasks.default_list_done',
  Closed: 'ws-tasks.default_list_closed',
};

interface ResolveTaskBoardEntrypointOptions {
  locale?: string;
  requestSignal?: AbortSignal;
}

interface BoardEntryScope {
  workspaceId: string;
  api: InternalApiClientOptions;
  signal: AbortSignal;
  locale?: string;
}

function getTaskTranslations(locale?: string) {
  return locale ? getTranslations({ locale }) : getTranslations();
}

async function resolveExistingBoardId({
  workspaceId,
  api,
  signal,
}: BoardEntryScope) {
  const preferredBoardId = readWithinBoardBudget(signal, () =>
    getUserWorkspaceConfig(workspaceId, TASK_DEFAULT_BOARD_ID_CONFIG_ID, api)
  )
    .then((config) => config?.value ?? null)
    .catch(() => null);

  // The listing also repairs a missing personal default board.
  const { boards } = await readWithinBoardBudget(signal, () =>
    listWorkspaceTaskBoards(workspaceId, { status: 'active' }, api)
  );
  const firstBoardId = boards[0]?.id ?? null;
  if (!firstBoardId) return null;

  const value = await preferredBoardId;
  return value && boards.some((board) => board.id === value)
    ? value
    : firstBoardId;
}

async function resolveBoardAfterCreateRace(scope: BoardEntryScope) {
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const boardId = await resolveExistingBoardId(scope);
    if (boardId) return boardId;

    if (attempt < 3) {
      await readWithinBoardBudget(
        scope.signal,
        () => new Promise((resolve) => setTimeout(resolve, 50 * 2 ** attempt))
      );
    }
  }

  return null;
}

async function renameDefaultLists(
  { workspaceId, api, signal, locale }: BoardEntryScope,
  boardId: string
) {
  const t = await readWithinBoardBudget(signal, () =>
    getTaskTranslations(locale)
  );
  const { lists } = await readWithinBoardBudget(signal, () =>
    listWorkspaceTaskLists(workspaceId, boardId, api)
  );
  await readWithinBoardBudget(signal, () =>
    Promise.all(
      (lists ?? [])
        .filter((list) => list.name && DEFAULT_LIST_NAME_KEYS[list.name])
        .map((list) =>
          updateWorkspaceTaskList(
            workspaceId,
            boardId,
            list.id,
            { name: t(DEFAULT_LIST_NAME_KEYS[list.name!]!) },
            api
          )
        )
    )
  );
}

async function createEntryBoard(scope: BoardEntryScope, name: string) {
  const { workspaceId, api, signal } = scope;
  // The entry board's identity is the workspace, not this locale's name, so
  // a retry after a timed-out create reuses the board that create inserted.
  const { board, created } = await readWithinBoardBudget(signal, () =>
    createWorkspaceTaskBoard(workspaceId, { name, entry: true }, api)
  );
  if (!board?.id) return null;
  // Lists of a board another request created keep that request's names.
  if (created === false) return board.id;

  try {
    await renameDefaultLists(scope, board.id);
  } catch (error) {
    if (!signal.aborted) {
      console.warn('Failed to localize default task board lists', {
        boardId: board.id,
        error,
      });
    }
  }
  return board.id;
}

async function recoverArchivedNameConflict(
  scope: BoardEntryScope,
  name: string
) {
  const existingBoardId = await resolveExistingBoardId(scope);
  if (existingBoardId) return existingBoardId;

  const { workspaceId, api, signal } = scope;
  const archiveQuery = { status: 'archived' as const, q: name, pageSize: 200 };
  const readArchivePage = (page: number) =>
    readWithinBoardBudget(signal, () =>
      listWorkspaceTaskBoards(workspaceId, { ...archiveQuery, page }, api)
    );
  const { boards, count } = await readArchivePage(1);
  const normalize = (value: string | null) => value?.trim().toLowerCase();
  const occupiedNames = new Set(boards.map((board) => normalize(board.name)));
  const pages = Math.ceil(count / archiveQuery.pageSize);
  for (let page = 2; page <= pages; page += 1) {
    const result = await readArchivePage(page);
    for (const board of result.boards) occupiedNames.add(normalize(board.name));
  }
  if (!occupiedNames.has(normalize(name))) return null;

  // Archived names still participate in the workspace's unique-name index.
  let suffix = 2;
  while (occupiedNames.has(normalize(`${name} (${suffix})`))) suffix += 1;
  return createEntryBoard(scope, `${name} (${suffix})`);
}

async function resolveTaskBoardEntrypointOnce(scope: BoardEntryScope) {
  const existingBoardId = await resolveExistingBoardId(scope);
  if (existingBoardId) return existingBoardId;

  let name: string | undefined;
  let boardId: string | null = null;
  try {
    const t = await readWithinBoardBudget(scope.signal, () =>
      getTaskTranslations(scope.locale)
    );
    name = t('ws-tasks.default_board_name');
    boardId = await createEntryBoard(scope, name);
  } catch (error) {
    scope.signal.throwIfAborted();
    if (
      name !== undefined &&
      error instanceof InternalApiError &&
      error.status === 409 &&
      error.code === 'TASK_BOARD_NAME_EXISTS'
    ) {
      boardId = await recoverArchivedNameConflict(scope, name).catch(
        () => null
      );
    }
    if (!boardId) {
      const recovered = await resolveBoardAfterCreateRace(scope);
      if (!recovered) throw error;
      return recovered;
    }
  }
  return boardId ?? resolveBoardAfterCreateRace(scope);
}

/**
 * Resolves the entry board on the caller's own request budget. Provisioning
 * is idempotent per workspace, so concurrent or retried creates in any locale
 * open the same board.
 */
export function resolveTaskBoardEntrypoint(
  workspaceId: string,
  internalApiOptions: InternalApiClientOptions,
  { locale, requestSignal }: ResolveTaskBoardEntrypointOptions = {}
) {
  const callerSignal =
    requestSignal && internalApiOptions.signal
      ? AbortSignal.any([requestSignal, internalApiOptions.signal])
      : (requestSignal ?? internalApiOptions.signal);
  return withBoardReadBudget(async (signal) => {
    const api = { ...internalApiOptions, signal };
    const boardId = await resolveTaskBoardEntrypointOnce({
      workspaceId,
      api,
      signal,
      ...(locale && { locale }),
    });
    callerSignal?.throwIfAborted();
    return boardId;
  }, callerSignal);
}
