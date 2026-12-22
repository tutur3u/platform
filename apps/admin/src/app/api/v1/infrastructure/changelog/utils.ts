import { getSatelliteAppSessionUser } from '@tuturuuu/satellite/auth';
import type { TypedSupabaseClient } from '@tuturuuu/supabase/next/client';
import type { SupabaseUser } from '@tuturuuu/supabase/next/user';
import { ROOT_WORKSPACE_ID } from '@tuturuuu/utils/constants';
import {
  getPermissions,
  verifyWorkspaceMembershipType,
} from '@tuturuuu/utils/workspace-helper';
import { NextResponse } from 'next/server';
import {
  carriesClientCredential,
  recordGranteeWriteRefusal,
} from '../../../../../lib/admin-access/gate';
import {
  crossOriginWriteResponse,
  isSameOriginWrite,
} from '../../../../../lib/admin-access/same-origin';
import {
  type AdminAccessMode,
  findAdminAccessGrant,
  isAdminAccessGrantActive,
} from '../../../../../lib/admin-access/sections';
import {
  loadActiveAdminAccessGrants,
  recordAdminAccessEvent,
} from '../../../../../lib/admin-access/store';
import { WORKSPACE_MEMBERSHIP_LOOKUP_FAILED_MESSAGE } from '../../../../../lib/workspace-membership-http';

export type ChangelogPermissionDenial =
  | 'unauthenticated'
  | 'membership_lookup_failed'
  | 'forbidden'
  | 'cross_origin';

export type CheckChangelogPermissionResult =
  | { authorized: true; user: SupabaseUser }
  | {
      authorized: false;
      user: SupabaseUser | null;
      denial: ChangelogPermissionDenial;
    };

/**
 * Check if the current user has the manage_changelog permission.
 *
 * Uses `verifyWorkspaceMembershipType` to distinguish DB lookup errors from
 * real authorization denials, then `getPermissions` for the permission union.
 */
export async function checkChangelogPermission(
  supabase: TypedSupabaseClient
): Promise<CheckChangelogPermissionResult> {
  const user = await getSatelliteAppSessionUser('infra');

  if (!user) {
    return { authorized: false, user: null, denial: 'unauthenticated' };
  }

  const membership = await verifyWorkspaceMembershipType({
    wsId: ROOT_WORKSPACE_ID,
    userId: user.id,
    supabase,
  });

  if (membership.error === 'membership_lookup_failed') {
    return { authorized: false, user, denial: 'membership_lookup_failed' };
  }

  const permissions = await getPermissions({ user, wsId: ROOT_WORKSPACE_ID });

  if (!permissions?.containsPermission('manage_changelog')) {
    return { authorized: false, user, denial: 'forbidden' };
  }

  return { authorized: true, user };
}

export type ChangelogAccessResult = CheckChangelogPermissionResult & {
  /** How access was admitted: the root permission or a changelog grant. */
  via?: 'root' | 'grant';
};

/**
 * `manage_changelog` on the root workspace, or an active grant for the
 * changelog section allowing `mode`. A write by a read-only grantee is
 * refused and audited. Every write must come from Admin's own pages.
 * Publishing and deleting stay on `checkChangelogPermission`.
 */
export async function checkChangelogAccess(
  supabase: TypedSupabaseClient,
  mode: AdminAccessMode,
  request?: Request
): Promise<ChangelogAccessResult> {
  const result = await checkChangelogPermission(supabase);
  const crossOrigin =
    mode === 'write' && !(request && isSameOriginWrite(request));
  if (result.authorized) {
    return crossOrigin
      ? { authorized: false, user: result.user, denial: 'cross_origin' }
      : { ...result, via: 'root' };
  }
  if (result.denial !== 'forbidden' || !result.user) return result;
  if (crossOrigin) {
    return { authorized: false, user: result.user, denial: 'cross_origin' };
  }
  if (request && carriesClientCredential(request)) return result;
  const path = request ? new URL(request.url).pathname : undefined;

  const grants = await loadActiveAdminAccessGrants(result.user.id);
  if (findAdminAccessGrant(grants, 'changelog', mode)) {
    return { authorized: true, user: result.user, via: 'grant' };
  }
  // A refused write cites the changelog grant, or any active grant when the
  // account holds none for this section.
  const cited =
    mode === 'write'
      ? (findAdminAccessGrant(grants, 'changelog', 'read') ??
        grants.find((grant) => isAdminAccessGrantActive(grant)))
      : undefined;
  if (cited) {
    await recordAdminAccessEvent({
      action: 'write_denied',
      actorId: result.user.id,
      details: { role: cited.role },
      grantId: cited.id,
      path: path ?? null,
      section: 'changelog',
    });
  }
  return result;
}

/**
 * When authorization failed, maps `denial` to the correct HTTP status (including
 * 500 for membership DB lookup failures).
 */
/** Call only after `changelogPermissionDeniedResponse` returned null. */
export function authorizedChangelogUser(
  result: CheckChangelogPermissionResult
): SupabaseUser {
  if (!result.authorized) {
    throw new Error('authorizedChangelogUser: permission was not granted');
  }
  return result.user;
}

export function changelogPermissionDeniedResponse(
  result: CheckChangelogPermissionResult
): NextResponse | null {
  if (result.authorized) return null;

  if (result.denial === 'membership_lookup_failed') {
    return NextResponse.json(
      { error: WORKSPACE_MEMBERSHIP_LOOKUP_FAILED_MESSAGE },
      { status: 500 }
    );
  }

  if (result.denial === 'cross_origin') return crossOriginWriteResponse();

  const hasUser = result.user !== null;
  return NextResponse.json(
    { message: hasUser ? 'Forbidden' : 'Unauthorized' },
    { status: hasUser ? 403 : 401 }
  );
}

/**
 * `changelogPermissionDeniedResponse` for root-only actions (publish, delete),
 * auditing the refusal when the account holds a changelog grant. Also refuses
 * a request that does not come from Admin's own pages.
 */
export async function changelogRootOnlyDenial(
  result: CheckChangelogPermissionResult,
  request: Request
): Promise<NextResponse | null> {
  if (result.authorized) {
    return isSameOriginWrite(request) ? null : crossOriginWriteResponse();
  }
  const response = changelogPermissionDeniedResponse(result);
  if (
    response &&
    result.denial === 'forbidden' &&
    result.user &&
    !carriesClientCredential(request)
  ) {
    await recordGranteeWriteRefusal({
      path: new URL(request.url).pathname,
      section: 'changelog',
      userId: result.user.id,
    });
  }
  return response;
}
