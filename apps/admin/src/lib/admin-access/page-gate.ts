import { ROOT_WORKSPACE_ID } from '@tuturuuu/utils/constants';
import { getPermissions } from '@tuturuuu/utils/workspace-helper';
import {
  lookupActiveAdminAccessGrants,
  recordAdminAccessEvent,
} from './grant-records';
import { decideGranteePage } from './page-decision';
import { adminAccessSectionForPage, findAdminAccessGrant } from './sections';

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
  | { kind: 'redirect'; to: string }
  | { kind: 'unavailable' };

/**
 * Page gate run by the proxy for every signed-in dashboard page request.
 * Root administrators continue to the existing gates. Grantees are confined to
 * their sections' pages. Accounts with neither continue, and the dashboard
 * layout refuses them. Views by root administrators and grantees are
 * recorded once per request (prefetches excluded), and refused pages are
 * recorded as denials. When grants cannot be read for an account that is
 * not a root administrator, the gate fails closed.
 */
export async function runAdminAccessPageGate({
  pathname,
  prefetch = false,
  userId,
}: {
  pathname: string;
  prefetch?: boolean;
  userId: string;
}): Promise<AdminAccessPageGateResult> {
  const [lookup, root] = await Promise.all([
    lookupActiveAdminAccessGrants(userId),
    isInfrastructureRootAdmin(userId),
  ]);
  const section = adminAccessSectionForPage(pathname);

  if (root) {
    if (!prefetch) {
      await recordAdminAccessEvent({
        action: 'page_view',
        actorId: userId,
        path: pathname,
        section,
      });
    }
    return { kind: 'continue' };
  }
  if (!lookup.ok) return { kind: 'unavailable' };

  const decision = decideGranteePage(pathname, lookup.grants);
  if (!decision) return { kind: 'continue' };

  if (decision.kind === 'allow') {
    if (!prefetch) {
      await recordAdminAccessEvent({
        action: 'page_view',
        actorId: userId,
        grantId: findAdminAccessGrant(lookup.grants, decision.section, 'read')
          ?.id,
        path: pathname,
        section: decision.section,
      });
    }
    return { kind: 'continue' };
  }

  await recordAdminAccessEvent({
    action: 'page_denied',
    actorId: userId,
    path: pathname,
    section: decision.section,
  });
  return { kind: 'redirect', to: decision.to };
}
