import 'server-only';

import { getSatelliteAppSessionUser } from '@tuturuuu/satellite/auth';
import { resolveSatelliteRequestActor } from '@tuturuuu/satellite/workspace-access';
import { verifyAppSessionRequest } from '@tuturuuu/auth/app-session';
import { NextResponse } from 'next/server';
import {
  type AdminAccessGrant,
  type AdminAccessMode,
  type AdminAccessSectionId,
  findAdminAccessGrant,
  isAdminAccessGrantActive,
} from './sections';
import { loadActiveAdminAccessGrants, recordAdminAccessEvent } from './store';

/**
 * Grants are for signed-in browser sessions. The proxy forwards those with a
 * signed Admin app-session bearer; any other `Authorization` value (a
 * provider JWT, an API key, or a token that does not verify) never falls back
 * to a grant.
 */
export function carriesClientCredential(request: Request) {
  const authorization = request.headers.get('authorization');
  if (authorization === null) return false;
  return !verifyAppSessionRequest(
    { headers: new Headers({ authorization }) },
    { targetApp: 'infra' }
  ).ok;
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

  if (mode !== 'write' || grants.length === 0) return denial;
  const readGrant = findAdminAccessGrant(grants, section, 'read');
  const cited =
    readGrant ??
    grants.find((candidate) => isAdminAccessGrantActive(candidate));
  if (!cited) return denial;
  await recordAdminAccessEvent({
    action: 'write_denied',
    actorId: userId,
    details: { role: cited.role },
    grantId: cited.id,
    path: path ?? null,
    section,
  });
  if (readGrant) {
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
 * Records a root-only write refused to an account holding any active grant,
 * citing its grant for `section` when it has one. Actions gated by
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
  const grant =
    (section && findAdminAccessGrant(grants, section, 'read')) ||
    grants.find((candidate) => isAdminAccessGrantActive(candidate));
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
