import { ROOT_WORKSPACE_ID } from '@tuturuuu/utils/constants';
import { getPermissions } from '@tuturuuu/utils/workspace-helper';
import { notFound } from 'next/navigation';
import { enforceInfrastructureRootWorkspace } from '../../../enforce-infrastructure-root';

/**
 * Event rooms are platform-admin only: the root workspace admin gate plus the
 * `admin` permission. Anyone else gets the same not-found as an unknown page.
 */
export async function requireEventRoomAdmin(wsId: string) {
  await enforceInfrastructureRootWorkspace(wsId);
  const permissions = await getPermissions({ wsId: ROOT_WORKSPACE_ID });
  if (!permissions || permissions.withoutPermission('admin')) notFound();
}
