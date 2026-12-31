import { withForwardedInternalApiAuth } from '@tuturuuu/internal-api';
import { getSatelliteAppSessionUser } from '@tuturuuu/satellite/auth';
import { toWorkspaceSlug } from '@tuturuuu/utils/constants';
import { getPermissions, getWorkspace } from '@tuturuuu/utils/workspace-helper';
import { headers } from 'next/headers';
import { notFound, redirect } from 'next/navigation';
import { connection } from 'next/server';
import { TasksBoardEmpty } from '@/components/tasks-board-empty';
import { isLoadedAhead } from '@/lib/tasks/loaded-ahead';
import { resolveTaskBoardEntrypoint } from '@/lib/tasks/task-board-entrypoint';

interface Props {
  params: Promise<{
    locale: string;
    wsId: string;
  }>;
}

export default async function ProjectsPage({ params }: Props) {
  await connection();

  const { locale, wsId: id } = await params;
  const user = await getSatelliteAppSessionUser('tasks');

  if (!user?.id) redirect('/login');

  const workspace = await getWorkspace(id, { useAdmin: true, user });

  if (!workspace) notFound();
  if (!workspace.joined) redirect('/');

  const requestHeaders = await headers();
  const boardId = await resolveTaskBoardEntrypoint(
    workspace.id,
    withForwardedInternalApiAuth(requestHeaders),
    { locale, requestHeaders }
  );

  if (!boardId) {
    const permissions = await getPermissions({ wsId: workspace.id, user });
    return (
      <TasksBoardEmpty
        loadedAhead={isLoadedAhead(requestHeaders)}
        mayCreate={permissions?.containsPermission('manage_projects')}
        wsId={workspace.id}
      />
    );
  }

  const workspaceSlug = toWorkspaceSlug(workspace.id, {
    personal: workspace.personal,
  });

  redirect(`/${workspaceSlug}/boards/${boardId}`);
}
