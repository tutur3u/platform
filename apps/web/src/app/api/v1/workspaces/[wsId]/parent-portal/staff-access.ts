import { getPortalTeacherGroupIds } from '@tuturuuu/users-core/routes/users/reports/group-read-access';
import { getPermissions } from '@tuturuuu/utils/workspace-helper';
import type { StaffRpc } from './staff-parent-portal';

export const PORTAL_KINDS = [
  'report',
  'daily',
  'attempt',
  'metric',
  'invoice',
] as const;
export type PortalKind = (typeof PORTAL_KINDS)[number];

/**
 * Who may share with parents. Managers hold manage_users and
 * view_users_private_info: they verify parents and reach every class. Staff
 * who send report or class post emails may share the same reports, and marks,
 * for their own classes only. Each kind also needs its own view permission.
 */
export async function staffPortalAccess(
  request: Request,
  user: { id: string; email?: string | null },
  rawWsId: string
) {
  const permissions = await getPermissions({
    wsId: rawWsId,
    user: { id: user.id, email: user.email ?? null },
    request,
  });
  if (!permissions) return null;
  const can = (
    permission: Parameters<typeof permissions.containsPermission>[0]
  ) => permissions.containsPermission(permission);
  const managesUsers = can('manage_users');
  const manager = managesUsers && can('view_users_private_info');
  const eligible = !managesUsers || manager;
  /** The kinds this person may also email. */
  const emails = {
    report:
      eligible &&
      can('send_user_group_report_emails') &&
      can('view_user_groups_reports'),
    daily:
      eligible &&
      can('send_user_group_post_emails') &&
      can('view_user_groups_posts'),
  };
  const sender = emails.report || emails.daily;
  const scores = (manager || sender) && can('view_user_groups_scores');
  const canSee: Record<PortalKind, boolean> = {
    report: (manager || emails.report) && can('view_user_groups_reports'),
    daily: (manager || emails.daily) && can('view_user_groups_posts'),
    attempt: scores,
    metric: scores,
    invoice: manager && can('view_invoices'),
  };
  return {
    wsId: permissions.wsId,
    can,
    canSee,
    canShare: { ...canSee, ...emails },
    emails,
    manager,
    allowed: manager || sender,
    /** Null when every class is open to them. */
    groupIds: () =>
      manager
        ? Promise.resolve(null)
        : getPortalTeacherGroupIds(request, permissions.wsId),
  };
}

/** Whether all of these belong to the classes staff may share for. */
export async function isWithinClasses(
  rpc: StaffRpc,
  actor: string,
  base: { p_partner: string; p_ws_id: string },
  groupIds: string[] | null,
  verificationId: string | undefined,
  items: ({ kind: string; id: string } | { releaseId: string })[],
  canShare: Record<PortalKind, boolean>
) {
  if (groupIds === null && items.every((item) => 'kind' in item)) return true;
  if (groupIds?.length === 0) return false;
  const allowedKinds = PORTAL_KINDS.filter((kind) => canShare[kind]);
  const { data, error } = await rpc('staff_parent_portal_within', {
    ...base,
    p_actor: actor,
    p_verification_id: verificationId,
    p_items: items.map((item) =>
      'releaseId' in item ? { releaseId: item.releaseId, allowedKinds } : item
    ),
    p_group_ids: groupIds,
  });
  return !error && data === true;
}
