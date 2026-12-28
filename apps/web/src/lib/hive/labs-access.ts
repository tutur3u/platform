import { hasAppLogoutFence } from '@tuturuuu/auth/app-session-core';
import { createAdminClient } from '@tuturuuu/supabase/next/server';
import { type NextRequest, NextResponse } from 'next/server';
import { RequestActorError, resolveRequestActor } from '../app-session-actor';

export function labsJson(body: unknown, status = 200) {
  return NextResponse.json(body, {
    status,
    headers: { 'Cache-Control': 'private, no-store' },
  });
}

const failure = (error: string, status: number) => ({
  ok: false as const,
  response: labsJson({ error }, status),
});

/** Check the current platform role on every read, regardless of Labs membership. */
export async function requireLabsAccess(request: NextRequest) {
  if (hasAppLogoutFence(request)) return failure('Unauthorized', 401);
  try {
    const { user } = await resolveRequestActor(request, {
      appTargets: ['worlds'],
      failClosedSupabaseSuspension: true,
      rateLimitKeyPrefix: 'labs',
      routeParams: { wsId: '' },
    });
    if (!user) return failure('Unauthorized', 401);

    const sbAdmin = await createAdminClient({ noCookie: true });
    const { data: role, error } = await sbAdmin
      .from('platform_user_roles')
      .select('enabled, allow_role_management')
      .eq('user_id', user.id)
      .maybeSingle();
    if (error) throw error;
    if (role?.enabled !== true || role.allow_role_management !== true) {
      return failure('Hive access required', 403);
    }
    return { access: { isAdmin: true }, ok: true as const };
  } catch (error) {
    if (error instanceof RequestActorError) {
      return failure(
        error.status === 401 ? 'Unauthorized' : 'Request refused',
        error.status
      );
    }
    console.error('Failed to resolve Labs access');
    return failure('Failed to resolve Hive access', 500);
  }
}
