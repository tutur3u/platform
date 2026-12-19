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
} from '@tuturuuu/satellite/workspace-layout-helpers';
import { WorkspaceVisibilityProvider } from '@tuturuuu/ui/hooks/use-workspace-visibility';
import { toWorkspaceSlug } from '@tuturuuu/utils/constants';
import { isTopicTeacherAssignmentsEnabled } from '@tuturuuu/utils/topic-announcements';
import { getSecrets, getWorkspace } from '@tuturuuu/utils/workspace-helper';
import { cookies, headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { connection } from 'next/server';
import { type ReactNode, Suspense } from 'react';
import { SidebarProvider } from '@/context/sidebar-context';
import { isEasyParentPortalEnabledForWorkspace } from '@/lib/parent-portal-access';
import {
  getContactsGroupScope,
  getContactsWorkspaceAccess,
} from '@/lib/workspace';
import NavbarActions from '../navbar-actions';
import { UserNav } from '../user-nav';
import { getNavigationLinks } from './navigation';
import { Structure } from './structure';

interface LayoutProps {
  params: Promise<{
    wsId: string;
  }>;
  children: ReactNode;
}

export default function Layout(props: LayoutProps) {
  return (
    <Suspense fallback={<WorkspaceLayoutSkeleton />}>
      <WorkspaceLayoutContent {...props} />
    </Suspense>
  );
}

async function WorkspaceLayoutContent({ children, params }: LayoutProps) {
  await connection();

  const { wsId: id } = await params;
  const requestHeaders = await headers();
  const user = await getSatelliteAppSessionUser('contacts');

  if (!user?.id) redirect('/login');

  const workspace = await getWorkspace(id, { useAdmin: true, user });

  if (!workspace?.joined) {
    const invitation = await getPendingWorkspaceInvitation(id, requestHeaders);

    if (invitation) {
      return (
        <SatelliteWorkspaceInvitationCard
          afterDeclineHref="/dashboard"
          invitation={invitation}
          workspaceHref={`/${invitation.workspace.id}`}
        />
      );
    }
  }

  if (!workspace) redirect('/dashboard');
  if (!workspace.joined) redirect('/dashboard');

  const workspaceSlug = toWorkspaceSlug(workspace.id, {
    personal: !!workspace.personal,
  });

  // A small number of legacy/partially accepted members have valid workspace
  // membership but no Contacts profile link. Repair that once at the shared
  // workspace shell so every Contacts module sees the same actor profile
  // instead of returning an empty state or a route-specific 404.
  const access = await getContactsWorkspaceAccess(workspace.id);
  const permissions = access?.permissions;
  const workspaceSecrets =
    Boolean(access) && !workspace.personal
      ? ((await getSecrets({ forceAdmin: true, wsId: workspace.id })) ?? [])
      : [];
  const teacherAssignmentsEnabled =
    Boolean(access) &&
    !workspace.personal &&
    isTopicTeacherAssignmentsEnabled(workspaceSecrets);
  const parentPortalEnabled = access
    ? await isEasyParentPortalEnabledForWorkspace({
        isPersonal: Boolean(workspace.personal),
        permissions,
        secrets: workspaceSecrets,
        wsId: workspace.id,
      })
    : false;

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
          wsId={workspace.id}
          workspace={workspace}
          defaultCollapsed={defaultCollapsed}
          links={await getNavigationLinks({
            canViewGroups: await getContactsGroupScope(workspace.id)
              .then((scope) => scope === null || scope.length > 0)
              .catch((error) => {
                console.error(
                  'Failed to resolve Contacts group navigation',
                  error
                );
                return false;
              }),
            parentPortalEnabled,
            permissions: permissions ?? undefined,
            personalOrWsId: workspaceSlug,
            teacherAssignmentsEnabled,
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

function WorkspaceLayoutSkeleton() {
  return (
    <div className="grid min-h-screen grid-cols-[4rem_1fr] md:grid-cols-[18rem_1fr]">
      <div className="border-r bg-foreground/[0.02] p-3" aria-hidden="true">
        <div className="h-10 animate-pulse rounded-lg bg-foreground/10" />
        <div className="mt-6 space-y-3">
          {Array.from({ length: 8 }, (_, index) => (
            <div
              key={index}
              className="h-9 animate-pulse rounded-lg bg-foreground/5"
            />
          ))}
        </div>
      </div>
      <div className="space-y-4 p-4" aria-busy="true">
        <div className="h-14 animate-pulse rounded-lg bg-foreground/5" />
        <div className="h-80 animate-pulse rounded-lg bg-foreground/5" />
      </div>
    </div>
  );
}
