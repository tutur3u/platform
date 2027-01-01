import { notFound } from '@tuturuuu/start-bridge/next/navigation';
import { connection } from '@tuturuuu/start-bridge/next/server';
import {
  getDriveWorkspace,
  getDriveWorkspacePermissions,
} from '@/lib/workspace';
import DriveExplorerClient from './drive/drive-explorer-client';

interface WorkspaceDrivePageProps {
  params: Promise<{
    wsId: string;
  }>;
}

export default async function WorkspaceDrivePage({
  params,
}: WorkspaceDrivePageProps) {
  await connection();

  const { wsId: id } = await params;
  const workspace = await getDriveWorkspace(id);

  if (!workspace) {
    notFound();
  }

  const permissions = await getDriveWorkspacePermissions(workspace.id);

  if (!permissions) {
    notFound();
  }

  // This page is the workspace root, so a redirect would loop; the explorer
  // explains the missing permission instead.
  return (
    <DriveExplorerClient
      access={
        permissions.withoutPermission('manage_drive') ? 'denied' : 'manage'
      }
      wsId={workspace.id}
    />
  );
}
