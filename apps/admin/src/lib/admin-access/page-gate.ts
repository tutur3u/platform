import { ROOT_WORKSPACE_ID } from '@tuturuuu/utils/constants';
import { getPermissions } from '@tuturuuu/utils/workspace-helper';
import {
  loadActiveAdminAccessGrants,
  recordAdminAccessEvent,
} from './grant-records';
import { decideGranteePage } from './page-decision';

// Runs inside the proxy, which is bundled outside the server-components
// environment: keep this module and its imports free of `server-only`.

/**
 * Whether an account passes the Admin panel's root gate. A failed lookup
 * counts as no, so a grantee stays confined to their sections.
 */
export async function isInfrastructureRootAdmin(userId: string) {
  try {
    const permissions = await getPermissions({
      user: { email: null, id: userId },
      wsId: ROOT_WORKSPACE_ID,
    });
    return Boolean(permissions?.containsPermission('view_infrastructure'));
  } catch (error) {
    console.error('Admin root permission check failed', error);
    return false;
  }
}

export type AdminAccessPageGateResult =
  | { kind: 'continue' }
  | { kind: 'redirect'; to: string };

/**
 * Page gate run by the proxy for every signed-in dashboard page request: it
 * records the page view, and confines grantees to their sections. Root
 * administrators and accounts without grants continue to the existing gates.
 */
export async function runAdminAccessPageGate({
  pathname,
  userId,
}: {
  pathname: string;
  userId: string;
}): Promise<AdminAccessPageGateResult> {
  const grants = await loadActiveAdminAccessGrants(userId, pathname);
  if (grants.length === 0) return { kind: 'continue' };
  if (await isInfrastructureRootAdmin(userId)) return { kind: 'continue' };

  const decision = decideGranteePage(pathname, grants);
  if (!decision || decision.kind === 'allow') return { kind: 'continue' };

  await recordAdminAccessEvent({
    action: 'page_denied',
    actorId: userId,
    path: pathname,
    section: decision.section,
  });
  return { kind: 'redirect', to: decision.to };
}
