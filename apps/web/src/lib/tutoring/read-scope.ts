import type { TypedSupabaseClient } from '@tuturuuu/supabase/types';
import {
  createTutoringRequestClient,
  type resolveTutoringRouteAccess,
} from './route-access';

type TutoringAccess = Awaited<ReturnType<typeof resolveTutoringRouteAccess>>;

/** The caller's own workspace person, or null when unlinked or unreadable. */
async function loadOwnWorkspaceUserId({
  request,
  access,
  sbAdmin,
}: {
  request: Request;
  access: TutoringAccess;
  sbAdmin: TypedSupabaseClient;
}): Promise<string | null> {
  const actor =
    access.user ??
    (
      await (
        await createTutoringRequestClient(request, access.user)
      ).auth.getUser()
    ).data.user;
  if (!actor) return null;
  const { data: linked, error } = await sbAdmin
    .from('workspace_user_linked_users')
    .select('virtual_user_id')
    .eq('ws_id', access.normalizedWsId)
    .eq('platform_user_id', actor.id)
    .maybeSingle();
  return error ? null : (linked?.virtual_user_id ?? null);
}

/** Resolve identity before any admin read of teacher work hours. */
export async function resolveTutoringReadScope({
  request,
  access,
  sbAdmin,
  teacherId,
}: {
  request: Request;
  access: TutoringAccess;
  sbAdmin: TypedSupabaseClient;
  teacherId?: string;
}): Promise<
  { allowed: false } | { allowed: true; teacherId: string | undefined }
> {
  if (!access.permissions) return { allowed: false };
  if (!access.permissions.withoutPermission('view_payroll'))
    return { allowed: true, teacherId };
  const ownId = await loadOwnWorkspaceUserId({ request, access, sbAdmin });
  if (!ownId || (teacherId && teacherId !== ownId)) return { allowed: false };
  return { allowed: true, teacherId: ownId };
}

/**
 * Whose email the caller may see: everyone's with `view_users_private_info`,
 * otherwise only their own. A failed or missing link shows none.
 */
export async function resolveTutoringEmailAccess({
  request,
  access,
  sbAdmin,
}: {
  request: Request;
  access: TutoringAccess;
  sbAdmin: TypedSupabaseClient;
}): Promise<(workspaceUserId: string) => boolean> {
  if (
    access.permissions &&
    !access.permissions.withoutPermission('view_users_private_info')
  )
    return () => true;
  const ownId = access.permissions
    ? await loadOwnWorkspaceUserId({ request, access, sbAdmin })
    : null;
  return (workspaceUserId) => workspaceUserId === ownId;
}

/** Writes follow the read scope: managers act on any session, others on their own. */
export function resolveTutoringWriteScope(
  args: Omit<Parameters<typeof resolveTutoringReadScope>[0], 'teacherId'>
) {
  return resolveTutoringReadScope(args);
}

/** A scoped actor may only touch sessions they teach; managers have no limit. */
export function isSessionInTutoringScope(
  scope: { teacherId: string | undefined },
  sessionTeacherId: string | null
) {
  return !scope.teacherId || sessionTeacherId === scope.teacherId;
}

/** A scoped actor may never hand a session to anyone else, or unassign it. */
export function isTeacherReassignmentAllowed(
  scope: { teacherId: string | undefined },
  nextTeacherId: string | null | undefined
) {
  return (
    !scope.teacherId ||
    nextTeacherId === undefined ||
    nextTeacherId === scope.teacherId
  );
}
