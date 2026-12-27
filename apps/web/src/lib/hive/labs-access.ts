import { hasAppLogoutFence } from '@tuturuuu/auth/app-session-core';
import { createAdminClient } from '@tuturuuu/supabase/next/server';
import { type NextRequest, NextResponse } from 'next/server';
import { RequestActorError, resolveRequestActor } from '../app-session-actor';
import { getHiveMemberByUserId, type HiveMemberRow } from './labs-db';

export type LabsAccess = {
  hasAccess: boolean;
  isAdmin: boolean;
  member: HiveMemberRow | null;
  user: { email?: string | null; id: string };
};

const failure = (error: string, status: number) => ({
  ok: false as const,
  response: NextResponse.json({ error }, { status }),
});

/** The website's own sign-in: its session, or the Worlds app session. */
async function resolveLabsUser(request: NextRequest) {
  if (hasAppLogoutFence(request)) return null;
  const actor = await resolveRequestActor(request, {
    appTargets: ['worlds'],
    failClosedSupabaseSuspension: true,
    rateLimitKeyPrefix: 'labs',
    routeParams: { wsId: '' },
  });
  return actor.user
    ? { email: actor.user.email ?? null, id: actor.user.id }
    : null;
}

/**
 * Identifies the caller and whether they may use Labs: an enabled
 * `worlds_labs_members` row or platform role management.
 */
export async function resolveLabsAccess(request: NextRequest) {
  let user: LabsAccess['user'] | null;
  try {
    user = await resolveLabsUser(request);
  } catch (error) {
    if (error instanceof RequestActorError) {
      return failure(
        error.status === 401 ? 'Unauthorized' : 'Request refused',
        error.status
      );
    }
    console.error('Failed to resolve the Labs session');
    return failure('Failed to resolve Hive access', 500);
  }
  if (!user) return failure('Unauthorized', 401);

  try {
    const sbAdmin = await createAdminClient({ noCookie: true });
    const [member, { data: role, error: roleError }] = await Promise.all([
      getHiveMemberByUserId(user.id),
      sbAdmin
        .from('platform_user_roles')
        .select('enabled, allow_role_management')
        .eq('user_id', user.id)
        .maybeSingle(),
    ]);
    if (roleError) throw new Error(roleError.message);

    const isAdmin = !!role?.enabled && !!role.allow_role_management;
    const access: LabsAccess = {
      hasAccess: isAdmin || member?.enabled === true,
      isAdmin,
      member,
      user,
    };
    return { access, ok: true as const };
  } catch {
    console.error('Failed to resolve Labs access', { userId: user.id });
    return failure('Failed to resolve Hive access', 500);
  }
}

export async function requireLabsAccess(request: NextRequest) {
  const result = await resolveLabsAccess(request);
  if (result.ok && !result.access.hasAccess) {
    return failure('Hive access required', 403);
  }
  return result;
}
