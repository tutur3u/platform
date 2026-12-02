import '@tanstack/react-start/server-only';
import { withForwardedInternalApiAuth } from '@tuturuuu/internal-api';
import { headers } from '@tuturuuu/start-bridge/next/headers';
import { notFound, redirect } from '@tuturuuu/start-bridge/next/navigation';
import { createAdminClient } from '@tuturuuu/supabase/next/server';
import { loadSmartSchedulingTasks } from '@tuturuuu/tasks-ui/calendar/components/load-smart-scheduling-tasks';
import { schedulingTaskTransport } from '@tuturuuu/tasks-ui/calendar/scheduling-task-transport';
import type { TaskProgressView } from '@tuturuuu/tasks-ui/progress/task-progress-page';
import { loadTaskBoardPageModel } from '@tuturuuu/tasks-ui/tu-do/boards/boardId/task-board-page-model';
import { loadTaskCycles } from '@tuturuuu/tasks-ui/tu-do/cycles/task-cycles-page-model';
import { fetchUserWorkspaceCalendarGoogleTokenForClient } from '@tuturuuu/utils/calendar-auth-token';
import { resolveCoMemberNames } from '@tuturuuu/utils/co-member-names';
import { getLettinNotebookReferenceUrl } from '@tuturuuu/utils/lettin-task-reference';
import { getPermissions, getWorkspace } from '@tuturuuu/utils/workspace-helper';
import { resolveTaskBoardEntrypoint } from '../lib/tasks/task-board-entrypoint';
import { type BoardSnapshot, loadBoardSnapshot } from './board-snapshot.server';
import type { TasksWorkspaceModel } from './workspace-model.server';

type Scope = TasksWorkspaceModel;

const PROGRESS_VIEWS = new Set<TaskProgressView>([
  'progress',
  'goals',
  'stats',
  'leaderboards',
  'import',
]);
const FIRST_CLASS_PROGRESS: Partial<Record<TaskProgressView, string>> = {
  goals: 'goals',
  leaderboards: 'leaderboard',
  progress: 'progress',
  stats: 'analytics',
};

export function progressModel(routeWsId: string, view: TaskProgressView) {
  return { kind: 'progress' as const, routeWsId, view };
}

/** `/[wsId]/progress/[view]`: first-class views redirect to their route. */
export function progressViewModel(routeWsId: string, view: string) {
  if (!PROGRESS_VIEWS.has(view as TaskProgressView)) notFound();
  const route = FIRST_CLASS_PROGRESS[view as TaskProgressView];
  if (route) redirect(`/${routeWsId}/${route}`);
  return progressModel(routeWsId, view as TaskProgressView);
}

/** Open the workspace's entry board, retaining the requested locale and query. */
export async function entrypointRedirect(
  scope: Scope,
  { locale, search }: { locale: 'en' | 'vi' | null; search: string }
): Promise<never> {
  const boardId = await resolveTaskBoardEntrypoint(
    scope.workspace.id,
    withForwardedInternalApiAuth(await headers())
  );
  if (!boardId)
    throw new Error('Unable to prepare a task board for this workspace');
  const localePrefix = locale ? `/${locale}` : '';
  redirect(`${localePrefix}/${scope.slug}/boards/${boardId}${search}`);
}

/**
 * `/[wsId]/boards/[boardId]`: the board and each list's first task page, read
 * in-process. `snapshot` may start before the workspace guard settles; it is
 * only used once that guard admitted the same actor.
 */
export async function boardModel(
  scope: Scope,
  boardId: string,
  snapshot: Promise<BoardSnapshot | null> = loadBoardSnapshot({
    user: scope.user,
    wsId: scope.workspace.id,
    boardId,
  })
) {
  const loaded = await snapshot;
  const model = await loadTaskBoardPageModel({
    boardId,
    user: scope.user,
    getBoard: async () => loaded?.board ?? null,
    // The layout guard already loaded and membership-checked this workspace
    // for the same actor; only a board from another workspace needs a read.
    getWorkspace: (id, actor) =>
      id === scope.workspace.id && actor.id === scope.user.id
        ? Promise.resolve(scope.workspace)
        : getWorkspace(id, { useAdmin: true, user: actor }),
  });
  if (!model || !loaded) notFound();
  const workspace =
    model.access === 'guest'
      ? { ...model.workspace, joined: false }
      : model.workspace;
  return {
    kind: 'board' as const,
    boardId,
    board: model.board,
    listPages: loaded.listPages,
    preferences: loaded.preferences,
    workspace,
    currentUserId: model.currentUserId,
  };
}

export async function calendarModel(scope: Scope) {
  const { workspace, user } = scope;
  const permissions = await getPermissions({ user, wsId: workspace.id });
  if (!permissions || permissions.withoutPermission('manage_calendar'))
    notFound();
  const admin = await createAdminClient({ noCookie: true });
  const [googleToken, smartSchedulingTasks, connections] = await Promise.all([
    fetchUserWorkspaceCalendarGoogleTokenForClient(admin, {
      wsId: workspace.id,
      userId: user.id,
    }),
    loadSmartSchedulingTasks({ resolvedWsId: workspace.id, userId: user.id }),
    admin
      .from('calendar_connections')
      .select('*')
      .eq('ws_id', workspace.id)
      .order('created_at', { ascending: true }),
  ]);
  return {
    kind: 'calendar' as const,
    calendarConnections: connections.data ?? [],
    googleToken,
    smartSchedulingTasks: smartSchedulingTasks.map(schedulingTaskTransport),
    userId: user.id,
    workspace,
  };
}

export async function cyclesModel(scope: Scope) {
  const wsId = scope.workspace.id;
  const permissions = await getPermissions({ user: scope.user, wsId });
  if (!permissions) notFound();
  if (permissions.withoutPermission('manage_projects')) redirect(`/${wsId}`);
  const admin = await createAdminClient({ noCookie: true });
  const cycles = await loadTaskCycles(admin, wsId, {
    resolveNames: (users) =>
      resolveCoMemberNames({
        admin,
        wsId,
        viewerUserId: scope.user.id,
        users,
      }),
  });
  if (!cycles) notFound();
  return { kind: 'cycles' as const, wsId, cycles };
}

export async function cyclePlanningModel(scope: Scope) {
  const { wsId, cycles } = await cyclesModel(scope);
  return {
    kind: 'cycle-planning' as const,
    wsId,
    userId: scope.user.id,
    cycles,
  };
}

export function newTaskModel(
  scope: Scope,
  routeWsId: string,
  locale: string,
  search: URLSearchParams
) {
  const world = search.getAll('lettinWorld');
  const entry = search.getAll('lettinEntry');
  let sourceUrl: string | undefined;
  if (world.length > 0 || entry.length > 0) {
    if (world.length !== 1 || entry.length > 1) notFound();
    const url = getLettinNotebookReferenceUrl({
      workspaceId: scope.workspace.id,
      locale,
      worldId: world[0] as string,
      entryId: entry[0],
    });
    if (!url) notFound();
    sourceUrl = url;
  }
  return {
    kind: 'new-task' as const,
    wsId: scope.workspace.id,
    routeWsId,
    sourceUrl,
  };
}

/** `/[wsId]/tasks/boards/[boardId]` keeps its query on the canonical board. */
export function legacyBoardRedirect(
  routeWsId: string,
  boardId: string,
  search: URLSearchParams
): never {
  const query = search.toString();
  redirect(`/${routeWsId}/boards/${boardId}${query ? `?${query}` : ''}`);
}
