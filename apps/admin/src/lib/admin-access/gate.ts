import 'server-only';

import { getSatelliteAppSessionUser } from '@tuturuuu/satellite/auth';
import { ROOT_WORKSPACE_ID } from '@tuturuuu/utils/constants';
import { getPermissions } from '@tuturuuu/utils/workspace-helper';
import { NextResponse } from 'next/server';
import { decideGranteePage } from './page-decision';
import {
  type AdminAccessGrant,
  type AdminAccessMode,
  type AdminAccessSectionId,
  findAdminAccessGrant,
} from './sections';
import { loadActiveAdminAccessGrants, recordAdminAccessEvent } from './store';

/** Whether an account passes the Admin panel's root gate. */
export async function isInfrastructureRootAdmin(userId: string) {
  const permissions = await getPermissions({
    user: { email: null, id: userId },
    wsId: ROOT_WORKSPACE_ID,
  });
  return Boolean(permissions?.containsPermission('view_infrastructure'));
}

type RootAuthorization =
  | { ok: true }
  | { ok: false; response: Response | NextResponse };

export type AdminSectionAuthorization<Root extends RootAuthorization> =
  | { ok: true; root: Extract<Root, { ok: true }>; via: 'root' }
  | { grant: AdminAccessGrant; ok: true; userId: string; via: 'grant' }
  | { ok: false; response: Response | NextResponse };

/**
 * Admits a request when the section's existing root check passes, or when
 * the signed-in account holds an active grant for `section` that allows
 * `mode`. Everything else keeps the root check's own denial. A write by an
 * account that can only read the section is refused with 403 and audited.
 */
export async function authorizeAdminSection<Root extends RootAuthorization>({
  mode,
  path,
  root,
  section,
}: {
  mode: AdminAccessMode;
  path?: string;
  root: () => Promise<Root>;
  section: AdminAccessSectionId;
}): Promise<AdminSectionAuthorization<Root>> {
  const rootResult = await root();
  if (rootResult.ok) {
    return {
      ok: true,
      root: rootResult as Extract<Root, { ok: true }>,
      via: 'root',
    };
  }
  const denial = rootResult as Extract<Root, { ok: false }>;
  if (denial.response.status === 401) return denial;

  const user = await getSatelliteAppSessionUser('infra');
  if (!user?.id) return denial;

  const grants = await loadActiveAdminAccessGrants(user.id);
  const grant = findAdminAccessGrant(grants, section, mode);
  if (grant) return { grant, ok: true, userId: user.id, via: 'grant' };

  const readGrant =
    mode === 'write' ? findAdminAccessGrant(grants, section, 'read') : null;
  if (readGrant) {
    await recordAdminAccessEvent({
      action: 'write_denied',
      actorId: user.id,
      details: { role: readGrant.role },
      grantId: readGrant.id,
      path: path ?? null,
      section,
    });
    return {
      ok: false,
      response: NextResponse.json(
        { message: 'Your access to this section is read-only' },
        { status: 403 }
      ),
    };
  }
  return denial;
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
