import { createAdminClient } from '@tuturuuu/supabase/next/server';
import type { PermissionsResult } from '@tuturuuu/utils/workspace-helper';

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

/**
 * Staff access for the EASY parent portal requires contact management,
 * private contact profile visibility, and permission to see at least one kind
 * of item (reports, scores or invoices), matching the page and staff API.
 */
export function canAccessStaffParentPortal(
  permissions?: Pick<PermissionsResult, 'containsPermission'> | null
): boolean {
  return Boolean(
    permissions?.containsPermission('manage_users') &&
    permissions.containsPermission('view_users_private_info') &&
    (permissions.containsPermission('view_user_groups_reports') ||
      permissions.containsPermission('view_user_groups_scores') ||
      permissions.containsPermission('view_invoices'))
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
