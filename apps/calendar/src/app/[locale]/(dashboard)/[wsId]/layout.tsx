import { getSatelliteAppSessionUser } from '@tuturuuu/satellite/auth';
import NotificationPopover from '@tuturuuu/satellite/notification-popover';
import {
  getPendingWorkspaceInvitation,
  SatelliteWorkspaceInvitationCard,
} from '@tuturuuu/satellite/workspace-invitation';
import {
  getSidebarBehaviorUpdatedAt,
  getSidebarCollapsedState,
  parseSidebarBehavior,
  parseSidebarExpandedWidth,
} from '@tuturuuu/satellite/workspace-layout-helpers';
import { RealtimeLogProvider } from '@tuturuuu/supabase/next/realtime-log-provider';
import { createAdminClient } from '@tuturuuu/supabase/next/server';
import { WorkspacePresenceProvider } from '@tuturuuu/tasks-ui/tu-do/providers/workspace-presence-provider';
import { CalendarSyncProvider } from '@tuturuuu/ui/hooks/use-calendar-sync';
import { WorkspaceVisibilityProvider } from '@tuturuuu/ui/hooks/use-workspace-visibility';
import { toWorkspaceSlug } from '@tuturuuu/utils/constants';
import { getRequestWorkspace as getWorkspace } from '@tuturuuu/utils/request-workspace';
import { cookies, headers } from 'next/headers';
import { notFound, redirect } from 'next/navigation';
import { connection } from 'next/server';
import { type ReactNode, Suspense } from 'react';
import { CalendarNavigationProvider } from '@/components/calendar-navigation-provider';
import { SettingsDialogHost } from '@/components/settings/settings-dialog-host';
import { SidebarProvider } from '@/context/sidebar-context';
import { listVisibleConnectionsForPage } from '@tuturuuu/utils/calendar-visible-connections';
import NavbarActions from '../../navbar-actions';
import { UserNav } from '../../user-nav';
import { getNavigationLinks } from './navigation';
import { Structure } from './structure';

interface LayoutProps {
  params: Promise<{
    wsId: string;
  }>;
  children: ReactNode;
}

export default async function Layout({ children, params }: LayoutProps) {
  await connection();
  const { wsId: id } = await params;
  const requestHeaders = await headers();

  const user = await getSatelliteAppSessionUser('calendar');
  if (!user?.id) redirect('/login');

  const workspace = await getWorkspace(id, { useAdmin: true, user });

  if (!workspace?.joined) {
    const invitation = await getPendingWorkspaceInvitation(id, requestHeaders);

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
  if (!workspace?.joined) redirect('/');

  const wsId = workspace.id;
  const cookieStore = await cookies();
  const sidebarBehavior = parseSidebarBehavior(cookieStore);
  const sidebarBehaviorUpdatedAt = getSidebarBehaviorUpdatedAt(cookieStore);
  const defaultCollapsed = getSidebarCollapsedState(
    cookieStore,
    sidebarBehavior
  );
  const sbAdmin = await createAdminClient({ noCookie: true });
  const calendarConnections = await listVisibleConnectionsForPage(sbAdmin, {
    userId: user.id,
    wsId,
  });

  return (
    <WorkspaceVisibilityProvider actorId={user.id}>
      <SidebarProvider
        initialBehavior={sidebarBehavior}
        initialBehaviorUpdatedAt={sidebarBehaviorUpdatedAt}
      >
        <CalendarNavigationProvider>
          <CalendarSyncProvider
            // Another workspace starts with its own connections.
            key={wsId}
            initialCalendarConnections={calendarConnections}
            wsId={wsId}
          >
            <Structure
              wsId={wsId}
              workspace={workspace}
              defaultCollapsed={defaultCollapsed}
              sidebarExpandedWidth={parseSidebarExpandedWidth(
                requestHeaders.get('cookie')
              )}
              links={await getNavigationLinks({
                workspaceSlug: toWorkspaceSlug(wsId, {
                  personal: !!workspace.personal,
                }),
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
              <RealtimeLogProvider wsId={wsId}>
                <WorkspacePresenceProvider
                  wsId={wsId}
                  tier={workspace.tier ?? null}
                  enabled={!workspace.personal}
                >
                  <SettingsDialogHost user={user} wsId={wsId} />
                  {children}
                </WorkspacePresenceProvider>
              </RealtimeLogProvider>
            </Structure>
          </CalendarSyncProvider>
        </CalendarNavigationProvider>
      </SidebarProvider>
    </WorkspaceVisibilityProvider>
  );
}
