import { getSatelliteAppSessionUser } from '@tuturuuu/satellite/auth';
import NotificationPopover from '@tuturuuu/satellite/notification-popover';
import {
  getSidebarBehaviorUpdatedAt,
  getSidebarCollapsedState,
  parseSidebarBehavior,
} from '@tuturuuu/satellite/workspace-layout-helpers';
import { WorkspaceVisibilityProvider } from '@tuturuuu/ui/hooks/use-workspace-visibility';
import { ROOT_WORKSPACE_ID, toWorkspaceSlug } from '@tuturuuu/utils/constants';
import { getPermissions, getWorkspace } from '@tuturuuu/utils/workspace-helper';
import { cookies } from '@tuturuuu/start-bridge/next/headers';
import { redirect } from '@tuturuuu/start-bridge/next/navigation';
import { connection } from '@tuturuuu/start-bridge/next/server';
import { type ReactNode, Suspense } from 'react';
import NavbarActions from '@/app/[locale]/navbar-actions';
import { UserNav } from '@/app/[locale]/user-nav';
import { SidebarProvider } from '@/context/sidebar-context';
import { getNavigationLinks } from './navigation';
import { Structure } from './structure';

interface LayoutProps {
  children: ReactNode;
  params: Promise<{ wsId: string }>;
}

// This authenticated shell intentionally resolves the session, root-workspace
// access, and user-specific sidebar state before rendering.
export const instant = false;

// Access is settled before anything streams: a redirect inside a Suspense
// boundary would only reach the error page.
export default async function Layout({ children, params }: LayoutProps) {
  await connection();
  const [{ wsId }, user, cookieStore] = await Promise.all([
    params,
    getSatelliteAppSessionUser('git'),
    cookies(),
  ]);

  if (!user?.id) redirect('/login');

  const workspace = await getWorkspace(wsId, { useAdmin: true, user });
  if (!workspace?.joined) redirect('/tutur3u/platform');
  if (workspace.id !== ROOT_WORKSPACE_ID) {
    redirect('/-/internal/repositories');
  }

  const permissions = await getPermissions({ user, wsId: workspace.id });
  if (!permissions?.containsPermission('manage_git_repositories')) {
    redirect('/tutur3u/platform');
  }

  const workspaceSlug = toWorkspaceSlug(workspace.id);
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
          wsId={workspace.id}
          workspace={workspace}
          defaultCollapsed={defaultCollapsed}
          links={await getNavigationLinks({
            permissions,
            workspaceSlug,
          })}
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
        >
          {children}
        </Structure>
      </SidebarProvider>
    </WorkspaceVisibilityProvider>
  );
}
