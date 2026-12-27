import { getSatelliteAppSessionUser } from '@tuturuuu/satellite/auth';
import NotificationPopover from '@tuturuuu/satellite/notification-popover';
import { SidebarProvider } from '@tuturuuu/satellite/sidebar-context';
import {
  getPendingWorkspaceInvitation,
  SatelliteWorkspaceInvitationCard,
} from '@tuturuuu/satellite/workspace-invitation';
import {
  getSidebarBehaviorUpdatedAt,
  getSidebarCollapsedState,
  parseSidebarBehavior,
} from '@tuturuuu/satellite/workspace-layout-helpers';
import { RealtimeLogProvider } from '@tuturuuu/supabase/next/realtime-log-provider';
import type { PermissionId } from '@tuturuuu/types';
import { WorkspaceVisibilityProvider } from '@tuturuuu/ui/hooks/use-workspace-visibility';
import {
  ROOT_WORKSPACE_ID,
  resolveWorkspaceId,
  toWorkspaceSlug,
} from '@tuturuuu/utils/constants';
import { getPermissions, getWorkspace } from '@tuturuuu/utils/workspace-helper';
import { cookies, headers } from 'next/headers';
import { notFound, redirect } from 'next/navigation';
import { connection } from 'next/server';
import { type ReactNode, Suspense } from 'react';
import NavbarActions from '../../navbar-actions';
import { UserNav } from '../../user-nav';
import { readableAdminAccessSections } from '@/lib/admin-access/sections';
import { loadActiveAdminAccessGrants } from '@/lib/admin-access/store';
import { canGrantAiCredits } from '@/lib/ai-credit-grants/server';
import { getGranteeNavigationLinks, getNavigationLinks } from './navigation';
import { Structure } from './structure';
import { WorkspaceRouteParams } from './workspace-route-params';

interface LayoutProps {
  children: ReactNode;
  params: Promise<{
    wsId: string;
  }>;
}

export default async function Layout({ children, params }: LayoutProps) {
  await connection();

  const { wsId } = await params;
  if (resolveWorkspaceId(wsId) !== ROOT_WORKSPACE_ID) notFound();

  const requestHeaders = await headers();

  const user = await getSatelliteAppSessionUser('infra');
  if (!user?.id) redirect('/login');

  const permissions = await getPermissions({
    user,
    wsId: ROOT_WORKSPACE_ID,
  });
  const rootViewer =
    permissions !== null &&
    !permissions.withoutPermission('view_infrastructure');
  // Anyone else needs an active access grant; the proxy keeps grantees on
  // their sections' pages and each section's page checks the grant again.
  const granteeSections = rootViewer
    ? []
    : readableAdminAccessSections(await loadActiveAdminAccessGrants(user.id));
  if (!rootViewer && granteeSections.length === 0) notFound();

  const workspace = await getWorkspace(ROOT_WORKSPACE_ID, {
    useAdmin: true,
    user,
  });

  if (rootViewer && !workspace?.joined) {
    const invitation = await getPendingWorkspaceInvitation(
      wsId,
      requestHeaders
    );

    if (invitation) {
      return (
        <SatelliteWorkspaceInvitationCard
          afterDeclineHref="/"
          invitation={invitation}
          workspaceHref={`/${invitation.workspace.id}`}
        />
      );
    }
  }

  if (!workspace) notFound();
  if (rootViewer && !workspace.joined) redirect('/');

  const workspaceSlug = toWorkspaceSlug(workspace.id, {
    personal: !!workspace.personal,
  });
  const cookieStore = await cookies();
  const sidebarBehavior = parseSidebarBehavior(cookieStore);
  const sidebarBehaviorUpdatedAt = getSidebarBehaviorUpdatedAt(cookieStore);
  const defaultCollapsed = getSidebarCollapsedState(
    cookieStore,
    sidebarBehavior
  );

  return (
    <WorkspaceVisibilityProvider actorId={user.id}>
      <SidebarProvider
        initialBehavior={sidebarBehavior}
        initialBehaviorUpdatedAt={sidebarBehaviorUpdatedAt}
      >
        <Structure
          actions={
            <Suspense
              key={user.id}
              fallback={
                <div className="h-10 w-22 animate-pulse rounded-lg bg-foreground/5" />
              }
            >
              <NavbarActions userId={user.id} />
            </Suspense>
          }
          defaultCollapsed={defaultCollapsed}
          links={
            !rootViewer || !permissions
              ? await getGranteeNavigationLinks({
                  personalOrWsId: workspaceSlug,
                  sections: granteeSections,
                })
              : await getNavigationLinks({
                  canGrantAiCredits: await canGrantAiCredits(
                    user.id,
                    permissions
                  ),
                  canManageEasy:
                    permissions.membershipType === 'MEMBER' &&
                    permissions.containsPermission('manage_workspace_roles'),
                  canManageAccess:
                    permissions.membershipType === 'MEMBER' &&
                    permissions.containsPermission('admin'),
                  canManageInternalAccounts: permissions.containsPermission(
                    'manage_internal_accounts' as PermissionId
                  ),
                  canManageMeetEventRooms:
                    permissions.containsPermission('admin'),
                  canOperateMira:
                    permissions.containsPermission('admin') &&
                    permissions.containsPermission(
                      'operate_mira_channels' as PermissionId
                    ),
                  canViewCosts:
                    permissions.membershipType === 'MEMBER' &&
                    permissions.containsPermission('view_infrastructure') &&
                    permissions.containsPermission('view_finance_stats'),
                  personalOrWsId: workspaceSlug,
                })
          }
          notificationPopover={<NotificationPopover userId={user.id} />}
          userPopover={
            <Suspense
              key={user.id}
              fallback={
                <div className="h-10 w-10 animate-pulse rounded-lg bg-foreground/5" />
              }
            >
              <UserNav hideMetadata />
            </Suspense>
          }
          workspace={workspace}
          wsId={workspaceSlug}
        >
          <RealtimeLogProvider wsId={workspace.id}>
            <WorkspaceRouteParams wsId={wsId}>{children}</WorkspaceRouteParams>
          </RealtimeLogProvider>
        </Structure>
      </SidebarProvider>
    </WorkspaceVisibilityProvider>
  );
}
