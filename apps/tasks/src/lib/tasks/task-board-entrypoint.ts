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

const DEFAULT_LIST_NAME_KEYS: Record<string, string> = {
  'To Do': 'ws-tasks.default_list_todo',
  'In Progress': 'ws-tasks.default_list_in_progress',
  Done: 'ws-tasks.default_list_done',
  Closed: 'ws-tasks.default_list_closed',
};

interface ResolveTaskBoardEntrypointOptions {
  locale?: string;
}

function getTaskTranslations(locale?: string) {
  return locale ? getTranslations({ locale }) : getTranslations();
}

async function resolveExistingBoardId(
  workspaceId: string,
  internalApiOptions: InternalApiClientOptions
) {
  // The preferred-board read does not depend on the board list, so both run
  // together. An unreadable preference falls back to the first board.
  const preferredBoardId = getUserWorkspaceConfig(
    workspaceId,
    TASK_DEFAULT_BOARD_ID_CONFIG_ID,
    internalApiOptions
  )
    .then((config) => config?.value ?? null)
    .catch(() => null);
  // The task-boards endpoint repairs a missing personal default board before
  // returning. New accounts therefore get a usable board in the same request
  // instead of bouncing between `/personal/tasks` and the app root.
  const { boards } = await listWorkspaceTaskBoards(
    workspaceId,
    { status: 'active' },
    internalApiOptions
  );
  const firstBoardId = boards[0]?.id ?? null;

  if (!firstBoardId) return null;

  const value = await preferredBoardId;
  return value && boards.some((board) => board.id === value)
    ? value
    : firstBoardId;
}

async function resolveBoardAfterCreateRace(
  workspaceId: string,
  internalApiOptions: InternalApiClientOptions
) {
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const boardId = await resolveExistingBoardId(
      workspaceId,
      internalApiOptions
    );
    if (boardId) return boardId;

    if (attempt < 3) {
      await new Promise((resolve) => setTimeout(resolve, 50 * 2 ** attempt));
    }
  }

  return null;
}

async function renameDefaultLists(
  workspaceId: string,
  boardId: string,
  internalApiOptions: InternalApiClientOptions,
  locale?: string
) {
  const t = await getTaskTranslations(locale);
  const { lists } = await listWorkspaceTaskLists(
    workspaceId,
    boardId,
    internalApiOptions
  );

  await Promise.all(
    (lists ?? [])
      .filter((list) => list.name && DEFAULT_LIST_NAME_KEYS[list.name])
      .map((list) =>
        updateWorkspaceTaskList(
          workspaceId,
          boardId,
          list.id,
          {
            name: t(DEFAULT_LIST_NAME_KEYS[list.name!]!),
          },
          internalApiOptions
        )
      )
  );
}

async function createEntryBoard(
  workspaceId: string,
  name: string,
  internalApiOptions: InternalApiClientOptions,
  locale?: string
) {
  const { board } = await createWorkspaceTaskBoard(
    workspaceId,
    { name },
    internalApiOptions
  );
  if (!board?.id) return null;
  await renameDefaultLists(workspaceId, board.id, internalApiOptions, locale);
  return board.id;
}

async function recoverArchivedNameConflict(
  workspaceId: string,
  name: string,
  internalApiOptions: InternalApiClientOptions,
  locale?: string
) {
  const existingBoardId = await resolveExistingBoardId(
    workspaceId,
    internalApiOptions
  );
  if (existingBoardId) return existingBoardId;

  const archiveQuery = { status: 'archived' as const, q: name, pageSize: 200 };
  const { boards, count } = await listWorkspaceTaskBoards(
    workspaceId,
    { ...archiveQuery, page: 1 },
    internalApiOptions
  );
  const normalize = (value: string | null) => value?.trim().toLowerCase();
  const occupiedNames = new Set(boards.map((board) => normalize(board.name)));
  const pages = Math.ceil(count / archiveQuery.pageSize);
  for (let page = 2; page <= pages; page += 1) {
    const result = await listWorkspaceTaskBoards(
      workspaceId,
      { ...archiveQuery, page },
      internalApiOptions
    );
    for (const board of result.boards) occupiedNames.add(normalize(board.name));
  }
  if (!occupiedNames.has(normalize(name))) return null;

  // Archived names still participate in the workspace's unique-name index.
  // The same archive snapshot gives concurrent requests the same next name.
  let suffix = 2;
  while (occupiedNames.has(normalize(`${name} (${suffix})`))) suffix += 1;
  return createEntryBoard(
    workspaceId,
    `${name} (${suffix})`,
    internalApiOptions,
    locale
  );
}

async function resolveTaskBoardEntrypointOnce(
  workspaceId: string,
  internalApiOptions: InternalApiClientOptions,
  options: ResolveTaskBoardEntrypointOptions
) {
  const existingBoardId = await resolveExistingBoardId(
    workspaceId,
    internalApiOptions
  );

  if (existingBoardId) return existingBoardId;

  let name: string | undefined;
  let boardId: string | null = null;
  try {
    const t = await getTaskTranslations(options.locale);
    name = t('ws-tasks.default_board_name');
    boardId = await createEntryBoard(
      workspaceId,
      name,
      internalApiOptions,
      options.locale
    );
  } catch (error) {
    if (
      name !== undefined &&
      error instanceof InternalApiError &&
      error.status === 409 &&
      error.code === 'TASK_BOARD_NAME_EXISTS'
    ) {
      // A collision can come from a concurrent create or an archived board.
      // Recover from another race on the replacement name in the same way.
      boardId = await recoverArchivedNameConflict(
        workspaceId,
        name,
        internalApiOptions,
        options.locale
      ).catch(() => null);
    }
  }
  return (
    boardId ?? resolveBoardAfterCreateRace(workspaceId, internalApiOptions)
  );
}

/**
 * Resolves the board a Tasks entry route should open for the calling user.
 *
 * Every step is scoped to the caller: the forwarded credentials, the user's
 * default-board preference and the locale used to name a new default board.
 * Resolutions are therefore never shared between concurrent requests. When
 * two requests race to create an entry board, the per-workspace unique board
 * name lets one create win and the other recovers it.
 */
export function resolveTaskBoardEntrypoint(
  workspaceId: string,
  internalApiOptions: InternalApiClientOptions,
  options: ResolveTaskBoardEntrypointOptions = {}
) {
  return resolveTaskBoardEntrypointOnce(
    workspaceId,
    internalApiOptions,
    options
  );
}
