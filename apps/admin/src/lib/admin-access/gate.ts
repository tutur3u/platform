import 'server-only';

import { getSatelliteAppSessionUser } from '@tuturuuu/satellite/auth';
import { resolveSatelliteRequestActor } from '@tuturuuu/satellite/workspace-access';
import { isAppCoordinationToken } from '@tuturuuu/utils/app-coordination-token';
import { NextResponse } from 'next/server';
import {
  type AdminAccessGrant,
  type AdminAccessMode,
  type AdminAccessSectionId,
  findAdminAccessGrant,
} from './sections';
import { loadActiveAdminAccessGrants, recordAdminAccessEvent } from './store';

/**
 * Grants are for signed-in browser sessions. The proxy forwards those with an
 * app-session bearer; any other client credential (a provider JWT or API key)
 * never falls back to a grant.
 */
export function carriesClientCredential(request: Request) {
  const authorization = request.headers.get('authorization');
  if (authorization === null) return false;
  const token = /^Bearer (\S+)$/iu.exec(authorization)?.[1];
  return !isAppCoordinationToken(token);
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
  request,
  root,
  section,
}: {
  mode: AdminAccessMode;
  path?: string;
  /** Route handlers pass their request so the grant check resolves the
   * same principal as a request-based root check. */
  request?: Request;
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

  if (request && carriesClientCredential(request)) return denial;
  const userId = request
    ? (await resolveSatelliteRequestActor(request, 'infra'))?.user.id
    : (await getSatelliteAppSessionUser('infra'))?.id;
  if (!userId) return denial;

  const grants = await loadActiveAdminAccessGrants(userId);
  const grant = findAdminAccessGrant(grants, section, mode);
  if (grant) return { grant, ok: true, userId, via: 'grant' };

  const readGrant =
    mode === 'write' ? findAdminAccessGrant(grants, section, 'read') : null;
  if (readGrant) {
    await recordAdminAccessEvent({
      action: 'write_denied',
      actorId: userId,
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

/**
 * Records a root-only write refused to an account holding an active grant:
 * one for `section`, or any grant when `section` is null. Actions gated by
 * `authorizeAdminSection` record their own refusals.
 */
export async function recordGranteeWriteRefusal({
  path,
  request,
  section,
  userId,
}: {
  path: string;
  request?: Request;
  section: AdminAccessSectionId | null;
  userId?: string | null;
}) {
  let actorId = userId ?? null;
  if (!actorId && request && !carriesClientCredential(request)) {
    actorId =
      (await resolveSatelliteRequestActor(request, 'infra'))?.user.id ?? null;
  }
  if (!actorId) return;
  const grants = await loadActiveAdminAccessGrants(actorId);
  const grant = section
    ? findAdminAccessGrant(grants, section, 'read')
    : grants[0];
  if (!grant) return;
  await recordAdminAccessEvent({
    action: 'write_denied',
    actorId,
    details: { role: grant.role },
    grantId: grant.id,
    path,
    section,
  });
}
