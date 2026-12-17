import { getSatelliteAppSessionUser } from '@tuturuuu/satellite/auth';
import NavbarActions from '@tuturuuu/satellite/navbar-actions';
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
  parseSidebarExpandedWidth,
} from '@tuturuuu/satellite/workspace-layout-helpers';
import { RealtimeLogProvider } from '@tuturuuu/supabase/next/realtime-log-provider';
import { createAdminClient } from '@tuturuuu/supabase/next/server';
import { getVerifiedAuthUser } from '@tuturuuu/supabase/next/user';
import { toWorkspaceSlug } from '@tuturuuu/utils/constants';
import { isVerifiedTuturuuuStaffSession } from '@tuturuuu/utils/email/staff-session';
import { getWorkspace } from '@tuturuuu/utils/workspace-helper';
import { cookies, headers } from 'next/headers';
import { notFound, redirect } from 'next/navigation';
import { connection } from 'next/server';
import { type ReactNode, Suspense } from 'react';
import { MailActorProvider } from '@/components/mail-actor-provider';
import { DEFAULT_MAIL_FOLDER, getMailFolderHref } from './mail-folders';
import { MailSourceProvider } from './mail-source';
import { MailUserNavServer } from './mail-user-nav-server';
import { MailWorkspace } from './mail-workspace';
import { getNavigationLinks } from './navigation';
import { Structure } from './structure';

interface LayoutProps {
  children: ReactNode;
  params: Promise<{
    wsId: string;
  }>;
}

export default async function Layout({ children, params }: LayoutProps) {
  await connection();

  const { wsId: id } = await params;
  const requestHeaders = await headers();
  const user = await getSatelliteAppSessionUser('mail');

  if (!user?.id) redirect('/login');
  const isStaff = isVerifiedTuturuuuStaffSession(
    user &&
      (await getVerifiedAuthUser(
        await createAdminClient({ noCookie: true }),
        user.id
      ))
  );
  const workspace = await getWorkspace(id, { useAdmin: true, user });

  if (!workspace?.personal && !isStaff) {
    redirect('/not-available');
  }

  if (!workspace?.joined) {
    const invitation = await getPendingWorkspaceInvitation(id, requestHeaders);

    if (invitation) {
      return (
        <SatelliteWorkspaceInvitationCard
          afterDeclineHref="/"
          invitation={invitation}
          workspaceHref={getMailFolderHref(
            invitation.workspace.id,
            DEFAULT_MAIL_FOLDER
          )}
        />
      );
    }
  }

  if (!workspace) notFound();
  if (!workspace.joined) redirect('/');

  const wsId = workspace.id;
  const workspaceSlug = toWorkspaceSlug(wsId, {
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
    <MailSourceProvider connectedByDefault={!isStaff}>
      <MailActorProvider
        actorId={user.id}
        canConnectAccounts={isStaff && Boolean(workspace.personal)}
      >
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
            sidebarExpandedWidth={parseSidebarExpandedWidth(
              requestHeaders.get('cookie'),
              '15rem'
            )}
            links={await getNavigationLinks({ personalOrWsId: workspaceSlug })}
            personalOrWsId={workspaceSlug}
            notificationPopover={
              <NotificationPopover hostApp="mail" userId={user.id} />
            }
            userPopover={
              <Suspense
                key={user.id}
                fallback={
                  <div className="h-10 w-10 animate-pulse rounded-lg bg-foreground/5" />
                }
              >
                <MailUserNavServer workspaceId={workspaceSlug} />
              </Suspense>
            }
            workspace={workspace}
            wsId={wsId}
          >
            <RealtimeLogProvider wsId={wsId}>
              <div data-workspace-slug={workspaceSlug}>
                <MailWorkspace
                  workspaceId={workspaceSlug}
                  handoffWorkspaceId={wsId}
                >
                  {children}
                </MailWorkspace>
              </div>
            </RealtimeLogProvider>
          </Structure>
        </SidebarProvider>
      </MailActorProvider>
    </MailSourceProvider>
  );
}
