import { getReportReadGroupIds } from '@tuturuuu/users-core/routes/users/reports/group-read-access';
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
  const manager = can('manage_users') && can('view_users_private_info');
  /** The kinds this person may also email. */
  const emails = {
    report: can('send_user_group_report_emails'),
    daily: can('send_user_group_post_emails'),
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
    emails,
    manager,
    allowed: manager || sender,
    /** Null when every class is open to them. */
    groupIds: () =>
      manager
        ? Promise.resolve(null)
        : getReportReadGroupIds({
            request,
            wsId: permissions.wsId,
            canManageUsers: can('manage_users'),
          }),
  };
}

/** Whether all of these belong to the classes staff may share for. */
export async function isWithinClasses(
  rpc: StaffRpc,
  base: { p_partner: string; p_ws_id: string },
  groupIds: string[] | null,
  verificationId: string | undefined,
  items: ({ kind: string; id: string } | { releaseId: string })[]
) {
  if (groupIds === null) return true;
  if (groupIds.length === 0) return false;
  const { data, error } = await rpc('staff_parent_portal_within', {
    ...base,
    p_verification_id: verificationId,
    p_items: items,
    p_group_ids: groupIds,
  });
  return !error && data === true;
}
