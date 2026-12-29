import { createAdminClient } from '@tuturuuu/supabase/next/server';
import type { PermissionsResult } from '@tuturuuu/utils/workspace-helper';
import { CONTACTS_EDUCATION_EXTRAS } from './education-extras';

export const EASY_PARENT_PORTAL_PARTNER = 'easy';
export const ENABLE_EDUCATION_SECRET = 'ENABLE_EDUCATION';

type WorkspaceSecretLike = {
  name?: string | null;
  value?: string | null;
};

type ParentPortalPartnersSchema = {
  from(table: 'parent_portal_partners'): {
    select(columns: 'enabled'): {
      eq(
        column: 'partner',
        value: typeof EASY_PARENT_PORTAL_PARTNER
      ): {
        eq(
          column: 'ws_id',
          value: string
        ): {
          eq(
            column: 'enabled',
            value: true
          ): {
            maybeSingle(): PromiseLike<{
              data: { enabled?: boolean | null } | null;
              error: { code?: string; message?: string } | null;
            }>;
          };
        };
      };
    };
  };
};

type AdminClientFactory = (options: { noCookie: true }) => Promise<{
  schema(name: 'private'): unknown;
}>;

type Permissions = Pick<PermissionsResult, 'containsPermission'> | null;

/** Staff who verify parents, message them and reach every class. */
export const canManageParentPortal = (permissions?: Permissions): boolean =>
  Boolean(
    permissions?.containsPermission('manage_users') &&
    permissions.containsPermission('view_users_private_info')
  );

/** Staff who may share the reports they email, by kind. */
export const canSendToParentApp = (permissions?: Permissions) => ({
  report:
    CONTACTS_EDUCATION_EXTRAS &&
    (!permissions?.containsPermission('manage_users') ||
      canManageParentPortal(permissions)) &&
    Boolean(
      permissions?.containsPermission('send_user_group_report_emails') &&
      permissions.containsPermission('view_user_groups_reports')
    ),
  daily:
    CONTACTS_EDUCATION_EXTRAS &&
    (!permissions?.containsPermission('manage_users') ||
      canManageParentPortal(permissions)) &&
    Boolean(
      permissions?.containsPermission('send_user_group_post_emails') &&
      permissions.containsPermission('view_user_groups_posts')
    ),
});

/**
 * Opens the EASY parent portal to managers and to staff who send report
 * emails, who reach their own classes. Both need permission to see at least
 * one kind of item, matching the page and staff API.
 */
export function canAccessStaffParentPortal(permissions?: Permissions): boolean {
  if (!permissions) return false;
  const can = (
    permission: Parameters<PermissionsResult['containsPermission']>[0]
  ) => permissions.containsPermission(permission);
  if (canManageParentPortal(permissions)) {
    return (
      can('view_user_groups_reports') ||
      can('view_user_groups_scores') ||
      can('view_invoices') ||
      (CONTACTS_EDUCATION_EXTRAS && can('view_user_groups_posts'))
    );
  }
  if (can('manage_users')) return false;
  const sends = canSendToParentApp(permissions);
  return (
    (sends.report && can('view_user_groups_reports')) ||
    (sends.daily && can('view_user_groups_posts')) ||
    ((sends.report || sends.daily) && can('view_user_groups_scores'))
  );
}

/**
 * Mirrors the portal read SQL check: exactly one `ENABLE_EDUCATION` secret row
 * whose trimmed value is `true` (case-insensitive).
 */
export function isEducationSecretEnabled(
  secrets: readonly WorkspaceSecretLike[] | null | undefined
): boolean {
  const rows = (secrets ?? []).filter(
    (secret) => secret.name === ENABLE_EDUCATION_SECRET
  );

  return rows.length === 1 && rows[0]?.value?.trim().toLowerCase() === 'true';
}

/**
 * Resolves whether Contacts navigation should expose the EASY staff parent
 * portal for a workspace and signed-in staff member. Fails closed on personal
 * workspaces, missing permissions, disabled education flags, unrelated
 * workspaces, or lookup errors.
 */
export async function isEasyParentPortalEnabledForWorkspace(
  {
    isPersonal,
    permissions,
    secrets,
    wsId,
  }: {
    isPersonal: boolean;
    permissions?: Pick<PermissionsResult, 'containsPermission'> | null;
    secrets: readonly WorkspaceSecretLike[] | null | undefined;
    wsId: string;
  },
  deps?: {
    createAdminClient?: AdminClientFactory;
  }
): Promise<boolean> {
  if (isPersonal) return false;
  const normalizedWsId = wsId.trim();
  if (!normalizedWsId) return false;
  if (!canAccessStaffParentPortal(permissions)) return false;
  if (!isEducationSecretEnabled(secrets)) return false;

  const adminFactory =
    deps?.createAdminClient ??
    ((options: { noCookie: true }) => createAdminClient(options));

  try {
    const sbAdmin = await adminFactory({ noCookie: true });
    const privateDb = sbAdmin.schema(
      'private'
    ) as unknown as ParentPortalPartnersSchema;
    const { data, error } = await privateDb
      .from('parent_portal_partners')
      .select('enabled')
      .eq('partner', EASY_PARENT_PORTAL_PARTNER)
      .eq('ws_id', normalizedWsId)
      .eq('enabled', true)
      .maybeSingle();

    if (error) {
      console.error('Failed to resolve EASY parent portal navigation', {
        error,
        wsId: normalizedWsId,
      });
      return false;
    }

    return data?.enabled === true;
  } catch (error) {
    console.error('Failed to resolve EASY parent portal navigation', {
      error,
      wsId: normalizedWsId,
    });
    return false;
  }
}
