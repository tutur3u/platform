import { resolveHiveRequestUser } from '@tuturuuu/auth/hive-access';
import { createAdminClient } from '@tuturuuu/supabase/next/server';
import { type NextRequest, NextResponse } from 'next/server';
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

/**
 * Identifies the caller and whether they may use Labs: an enabled
 * `worlds_labs_members` row or platform role management.
 */
export async function resolveLabsAccess(request: NextRequest) {
  const { error, user } = await resolveHiveRequestUser(request);
  if (error || !user?.id) return failure('Unauthorized', 401);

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
