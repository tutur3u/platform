import type { WorkspacePermissionsSummary } from '@tuturuuu/internal-api/settings';
import type { TypedSupabaseClient } from '@tuturuuu/supabase/next/client';
import { createAdminClient } from '@tuturuuu/supabase/next/server';
import { getVerifiedAuthUser } from '@tuturuuu/supabase/next/user';
import type { PermissionId } from '@tuturuuu/types';
import { ROOT_WORKSPACE_ID } from '@tuturuuu/utils/constants';
import { isVerifiedTuturuuuStaffSession } from '@tuturuuu/utils/email/staff-session';
import { getPermissions, verifySecret } from '@tuturuuu/utils/workspace-helper';
import { canViewWorkspaceUsage } from '@tuturuuu/utils/workspace-usage-access';
import { NextResponse } from 'next/server';
import { createLegacyHeadHandler } from '@/legacy-api-routes/head';
import { CURRENT_USER_APP_SESSION_AUTH } from '@/legacy-api-routes/v1/users/me/session-auth';
import { canManageWorkspaceAiProviderKeys } from '@/lib/ai-provider-keys/authorization';
import { withSessionAuth } from '@/lib/api-auth';

async function resolveDiscordIntegrationAccess({
  supabase,
  userId,
}: {
  supabase: TypedSupabaseClient;
  userId: string;
}) {
  const { data, error } = await supabase
    .from('platform_user_roles')
    .select('allow_discord_integrations')
    .eq('user_id', userId)
    .maybeSingle();

  if (error) {
    console.warn('Failed to load Discord integration availability', error);
    return false;
  }

  return Boolean(data?.allow_discord_integrations);
}

export const GET = withSessionAuth<{ wsId: string }>(
  async (_request, { supabase, user }, { wsId }) => {
    try {
      const permissions = await getPermissions({ user, wsId });

      if (!permissions) {
        return NextResponse.json(
          { message: 'Workspace access denied' },
          { status: 403 }
        );
      }

      const [rootPermissions, apiKeysEnabled, discordAllowed] =
        await Promise.all([
          getPermissions({ user, wsId: ROOT_WORKSPACE_ID }),
          verifySecret({
            forceAdmin: true,
            name: 'ENABLE_API_KEYS',
            value: 'true',
            wsId: permissions.wsId,
          }).catch(() => false),
          resolveDiscordIntegrationAccess({
            supabase,
            userId: user.id,
          }),
        ]);

      const hasWorkspacePermission = (permission: PermissionId) =>
        permissions.containsPermission(permission);
      const hasRootPermission = (permission: PermissionId) =>
        rootPermissions?.containsPermission(permission) ?? false;
      const isRootWorkspace = permissions.wsId === ROOT_WORKSPACE_ID;
      let isTuturuuuMember = false;
      try {
        isTuturuuuMember = isVerifiedTuturuuuStaffSession(
          await getVerifiedAuthUser(
            await createAdminClient({ noCookie: true }),
            user.id
          ),
          { allowXwf: true }
        );
      } catch (error) {
        console.error(
          'Failed to resolve staff status for workspace permissions',
          error
        );
      }
      const canManageApiKeys = hasWorkspacePermission('manage_api_keys');
      const canManageWorkspaceSecrets = hasRootPermission(
        'manage_workspace_secrets'
      );
      const canManageWorkspaceRoles = hasWorkspacePermission(
        'manage_workspace_roles'
      );
      const canManageUserReportTemplates = hasWorkspacePermission(
        'manage_user_report_templates'
      );
      const canManageWorkspaceIntegrations = hasWorkspacePermission(
        'manage_workspace_integrations'
      );
      const canManageWorkspaceMembers = hasWorkspacePermission(
        'manage_workspace_members'
      );
      const canViewUsage = canViewWorkspaceUsage(permissions);
      const canManageWorkspaceSettings = hasWorkspacePermission(
        'manage_workspace_settings'
      );
      const canManageSubscription = hasWorkspacePermission(
        'manage_subscription'
      );
      const canManageWorkspaceBilling = hasWorkspacePermission(
        'manage_workspace_billing'
      );
      const canAccessApiKeys = apiKeysEnabled && canManageApiKeys;
      const canAccessBilling =
        canManageSubscription || canManageWorkspaceBilling;
      const canAccessInquiries =
        isRootWorkspace &&
        isTuturuuuMember &&
        permissions.membershipType === 'MEMBER';
      const canAccessIntegrations =
        discordAllowed || canManageWorkspaceIntegrations;
      // Same gates as the SSO and Domains APIs; the dialog also hides SSO in
      // personal workspaces.
      const canAccessSso =
        permissions.membershipType === 'MEMBER' &&
        hasWorkspacePermission('manage_sso_clients');
      const canAccessDomains =
        hasWorkspacePermission('manage_workspace_domains') ||
        hasWorkspacePermission('view_workspace_domains');

      // Typed against the shared contract so dropping a field here is a
      // compile error rather than a settings dialog that silently renders as
      // read-only for everyone.
      const summary: WorkspacePermissionsSummary = {
        allow_discord_integrations: discordAllowed,
        can_access_api_keys: canAccessApiKeys,
        can_access_billing: canAccessBilling,
        can_access_inquiries: canAccessInquiries,
        can_access_integrations: canAccessIntegrations,
        can_access_secrets: canManageWorkspaceSecrets,
        can_manage_ai_provider_keys:
          canManageWorkspaceAiProviderKeys(permissions),
        enable_api_keys: apiKeysEnabled,
        is_root_workspace: isRootWorkspace,
        is_tuturuuu_member: isTuturuuuMember,
        manage_api_keys: canManageApiKeys,
        manage_subscription: canManageSubscription,
        manage_user_report_templates: canManageUserReportTemplates,
        manage_workspace_billing: canManageWorkspaceBilling,
        manage_workspace_integrations: canManageWorkspaceIntegrations,
        manage_workspace_members: canManageWorkspaceMembers,
        manage_workspace_roles: canManageWorkspaceRoles,
        manage_workspace_secrets: canManageWorkspaceSecrets,
        manage_workspace_settings: canManageWorkspaceSettings,
        view_usage: canViewUsage,
        available: {
          api_keys: canAccessApiKeys,
          billing: canAccessBilling,
          inquiries: canAccessInquiries,
          integrations: canAccessIntegrations,
          reports: canManageUserReportTemplates,
          secrets: canManageWorkspaceSecrets,
          usage: canViewUsage,
          workspace_domains: canAccessDomains,
          workspace_members: canManageWorkspaceMembers,
          workspace_roles: canManageWorkspaceRoles,
          workspace_settings: canManageWorkspaceSettings,
          workspace_sso: canAccessSso,
        },
      };

      return NextResponse.json(summary);
    } catch (error) {
      console.error('Error loading workspace permissions:', error);
      return NextResponse.json(
        { message: 'Internal server error' },
        { status: 500 }
      );
    }
  },
  {
    allowAppSessionAuth: CURRENT_USER_APP_SESSION_AUTH,
    cache: { maxAge: 30, swr: 30 },
  }
);

// Preserves the HEAD handling the generated wrapper used to add for GET routes.
export const HEAD = createLegacyHeadHandler(GET);
