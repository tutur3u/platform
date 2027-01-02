import '@tanstack/react-start/server-only';
import { withForwardedInternalApiAuth } from '@tuturuuu/internal-api';
import { headers } from '@tuturuuu/start-bridge/next/headers';
import { redirect } from '@tuturuuu/start-bridge/next/navigation';
import { maybeBridgeRequest } from '@tuturuuu/start-bridge/request-context/reader';
import { isLoadedAhead } from '../lib/tasks/loaded-ahead';
import { resolveTaskBoardEntrypoint } from '../lib/tasks/task-board-entrypoint';
import type { TasksWorkspaceModel } from './workspace-model.server';

/**
 * Open the workspace's entry board, retaining the requested locale and query.
 * The resolved locale names a first board's default lists whether or not the
 * public URL carries a locale prefix; only the prefix is echoed back.
 */
export async function entrypointRedirect(
  scope: TasksWorkspaceModel,
  {
    locale,
    localePrefixed,
    search,
  }: { locale: 'en' | 'vi'; localePrefixed: boolean; search: string }
) {
  const requestSignal = maybeBridgeRequest()?.request.signal;
  const requestHeaders = await headers();
  const boardId = await resolveTaskBoardEntrypoint(
    scope.workspace.id,
    withForwardedInternalApiAuth(requestHeaders),
    { locale, requestHeaders, ...(requestSignal && { requestSignal }) }
  );
  if (!boardId)
    return {
      kind: 'board-empty' as const,
      wsId: scope.workspace.id,
      ...(isLoadedAhead(requestHeaders) && { loadedAhead: true }),
      // The same permission lets somebody create boards.
      ...(!scope.canManageCycles && { mayCreate: false }),
    };
  const localePrefix = localePrefixed ? `/${locale}` : '';
  redirect(`${localePrefix}/${scope.slug}/boards/${boardId}${search}`);
}
