import '@tanstack/react-start/server-only';
import { withForwardedInternalApiAuth } from '@tuturuuu/internal-api';
import { headers } from '@tuturuuu/start-bridge/next/headers';
import { redirect } from '@tuturuuu/start-bridge/next/navigation';
import { resolveTaskBoardEntrypoint } from '../lib/tasks/task-board-entrypoint';
import type { TasksWorkspaceModel } from './workspace-model.server';

/** Open the workspace's entry board, retaining the requested locale and query. */
export async function entrypointRedirect(
  scope: TasksWorkspaceModel,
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
