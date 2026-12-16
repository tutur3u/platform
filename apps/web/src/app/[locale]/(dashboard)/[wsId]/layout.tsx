import { AppGuideOverlay } from '@tuturuuu/satellite/app-guide-overlay';
import type { WorkspaceProductTier } from '@tuturuuu/types/db';
import type { WorkspaceUser } from '@tuturuuu/types/primitives/WorkspaceUser';
import { WorkspaceVisibilityProvider } from '@tuturuuu/ui/hooks/use-workspace-visibility';
import { NO_INDEX_ROBOTS } from '@tuturuuu/utils/common/metadata';
import { toWorkspaceSlug } from '@tuturuuu/utils/constants';
import type { Metadata } from 'next';
import { cookies } from 'next/headers';
import { notFound, redirect } from 'next/navigation';
import { connection } from 'next/server';
import { type ReactNode, Suspense } from 'react';
import { VersionBadgeGate } from '@/components/version-badge-gate';
import { siteConfig } from '@/constants/configs';
import { PROD_MODE } from '@/constants/env';
import {
  SIDEBAR_BEHAVIOR_COOKIE_NAME,
  SIDEBAR_BEHAVIOR_UPDATED_AT_COOKIE_NAME,
  SIDEBAR_COLLAPSED_COOKIE_NAME,
} from '@/constants/sidebar';
import type { SidebarBehavior } from '@/context/sidebar-context';
import {
  normalizeSidebarBehavior,
  restsCollapsed,
} from '@tuturuuu/ui/custom/sidebar-behavior';
import { isUnknownRouteShape } from '@/lib/route-shape';
import {
  type DashboardLayoutWorkspace,
  getDashboardLayoutData,
} from './layout-data';
import { getWorkspaceSetupAttemptCookie } from './workspace-setup-cookie';

interface LayoutProps {
  params: Promise<{
    wsId: string;
  }>;
  children: ReactNode;
}

export const metadata: Metadata = {
  robots: NO_INDEX_ROBOTS,
};

async function createPersonalWorkspacePrompt(
  eligibleWorkspaces: { id: string; name: string | null }[]
) {
  const [{ getTranslations }, { default: PersonalWorkspacePrompt }] =
    await Promise.all([
      import('next-intl/server'),
      import('./personal-workspace-prompt'),
    ]);
  const t = await getTranslations();

  return (
    <PersonalWorkspacePrompt
      eligibleWorkspaces={eligibleWorkspaces}
      title={t('common.personal_account')}
      description={t('common.set_up_personal_workspace')}
      nameRule={t('common.personal_workspace_naming_rule')}
      createLabel={t('common.create_workspace')}
      markLabel={t('common.mark_as_personal')}
      selectPlaceholder={t('common.select_workspace')}
    />
  );
}

async function createNavigationLinks({
  isPersonal,
  personalOrWsId,
  user,
  workspaceTier,
  wsId,
}: {
  isPersonal: boolean;
  personalOrWsId: string;
  user: WorkspaceUser;
  workspaceTier: WorkspaceProductTier | null;
  wsId: string;
}) {
  const [{ WorkspaceNavigationLinks }, { filterDashboardNavigationLinks }] =
    await Promise.all([
      import('./navigation'),
      import('./navigation-visibility'),
    ]);

  const navigationLinks = await WorkspaceNavigationLinks({
    wsId,
    personalOrWsId,
    isPersonal,
    isTuturuuuUser: !!user.email?.endsWith('@tuturuuu.com'),
    user: {
      email: user.email ?? undefined,
      id: user.id,
    },
  });

  return filterDashboardNavigationLinks(navigationLinks, {
    currentWsId: wsId,
    prodMode: PROD_MODE,
    userEmail: user.email,
    workspaceTier,
  });
}

async function NavbarActionsSlot({
  user,
  workspace,
}: {
  user: WorkspaceUser;
  workspace: DashboardLayoutWorkspace;
}) {
  const { default: NavbarActions } = await import('../../navbar-actions');

  return (
    <NavbarActions
      renderCommandLauncher={false}
      renderSettingsDialog={false}
      user={user}
      workspace={workspace}
    />
  );
}

async function NotificationPopoverSlot({ userId }: { userId: string }) {
  const { default: NotificationPopover } =
    await import('../../notification-popover');

  return <NotificationPopover userId={userId} />;
}

async function UserPopoverSlot({
  isGuestWorkspace,
  personalOrWsId,
  user,
  workspace,
}: {
  isGuestWorkspace: boolean;
  personalOrWsId: string;
  user: WorkspaceUser;
  workspace: DashboardLayoutWorkspace;
}) {
  const [{ UserNav }, commandNavLinks] = await Promise.all([
    import('../../user-nav'),
    isGuestWorkspace
      ? Promise.resolve([])
      : import('./command-navigation').then(
          ({ WorkspaceCommandNavigationLinks }) =>
            WorkspaceCommandNavigationLinks({
              isPersonal: !!workspace.personal,
              personalOrWsId,
              user: {
                email: user.email ?? undefined,
                id: user.id,
              },
              wsId: workspace.id,
            })
        ),
  ]);

  return (
    <UserNav
      hideMetadata
      navLinks={commandNavLinks}
      workspace={workspace}
      user={user}
      renderSettingsDialog={false}
    />
  );
}

async function loadDashboardShellClient() {
  const { DashboardShellClient } = await import('./dashboard-shell-client');

  return DashboardShellClient;
}

export default async function Layout({ children, params }: LayoutProps) {
  await connection();

  const { wsId: id } = await params;

  const { user, workspace } = await getDashboardLayoutData(id);

  if (!user?.id) {
    // USER M-6: the proxy already sent known-shaped signed-out requests to
    // login; an unknown-shaped id (for example a bare handle) renders the
    // not-found page, which offers sign-in back to this path.
    if (isUnknownRouteShape([id])) notFound();
    redirect('/login');
  }
  if (!workspace) notFound();

  // The attempt cookie lets the workspace open if Polar provisioning is delayed.
  if (workspace.needsSubscriptionSetup) {
    const [{ WorkspacePreparing }, cookieStore] = await Promise.all([
      import('@/components/workspace-preparing'),
      cookies(),
    ]);

    const setupAttempted = cookieStore.has(
      getWorkspaceSetupAttemptCookie(workspace.id)
    );

    if (!setupAttempted) {
      return <WorkspacePreparing wsId={workspace.id} />;
    }
  }

  const wsId = workspace.id;
  const workspaceSlug = toWorkspaceSlug(wsId, {
    personal: !!workspace.personal,
  });

  const cookieStore = await cookies();
  const collapsed = cookieStore.get(SIDEBAR_COLLAPSED_COOKIE_NAME);
  const behaviorCookie = cookieStore.get(SIDEBAR_BEHAVIOR_COOKIE_NAME);
  const behaviorUpdatedAtCookie = cookieStore.get(
    SIDEBAR_BEHAVIOR_UPDATED_AT_COOKIE_NAME
  );

  // A cookie still holding the retired "hidden" mode reads as "minimal".
  const sidebarBehavior: SidebarBehavior =
    normalizeSidebarBehavior(behaviorCookie?.value) ?? 'expanded';
  const parsedBehaviorUpdatedAt = behaviorUpdatedAtCookie?.value
    ? Number(behaviorUpdatedAtCookie.value)
    : null;
  const sidebarBehaviorUpdatedAt =
    parsedBehaviorUpdatedAt &&
    Number.isSafeInteger(parsedBehaviorUpdatedAt) &&
    parsedBehaviorUpdatedAt > 0
      ? parsedBehaviorUpdatedAt
      : null;

  let defaultCollapsed: boolean;
  if (restsCollapsed(sidebarBehavior)) {
    defaultCollapsed = true;
  } else {
    defaultCollapsed = collapsed ? JSON.parse(collapsed.value) : false;
  }

  if (!workspace) notFound();

  let isGuestWorkspace = false;

  if (!workspace.joined) {
    const [
      { createAdminClient, createClient },
      { loadTaskBoardGuestSharesForWorkspace, summarizeTaskBoardGuestShares },
    ] = await Promise.all([
      import('@tuturuuu/supabase/next/server'),
      import('@tuturuuu/tasks-api/server/board-access'),
    ]);
    const [supabase, sbAdmin] = await Promise.all([
      createClient(),
      createAdminClient(),
    ]);
    const guestShares = await loadTaskBoardGuestSharesForWorkspace({
      sbAdmin,
      user: {
        email: user.email ?? undefined,
        id: user.id,
      },
      workspaceId: workspace.id,
    });
    const guestSummary = summarizeTaskBoardGuestShares(guestShares);

    if (guestSummary.boardCount > 0) {
      isGuestWorkspace = true;
    } else {
      const {
        canShowWorkspaceInviteForNonMember,
        getWorkspaceNonMemberInviteEligibility,
      } = await import('@tuturuuu/utils/workspace-helper');
      const inviteEligibility = await getWorkspaceNonMemberInviteEligibility(
        sbAdmin,
        {
          workspaceId: workspace.id,
          userId: user.id,
          authEmail: user.email?.trim().toLowerCase() ?? null,
          rpcSupabase: supabase,
        }
      );

      if (!canShowWorkspaceInviteForNonMember(inviteEligibility)) {
        notFound();
      }

      const [
        { resolveWorkspaceBrandingUrlsForNext },
        { default: InvitationCard },
      ] = await Promise.all([
        import('@/lib/workspace-branding-image-url'),
        import('./invitation-card'),
      ]);
      const branding = await resolveWorkspaceBrandingUrlsForNext(sbAdmin, {
        id: workspace.id,
        logo_url: workspace.logo_url,
        avatar_url: workspace.avatar_url,
      });

      return (
        <InvitationCard
          workspace={{
            ...workspace,
            logo_url: branding.logo_url,
            avatar_url: branding.avatar_url,
          }}
        />
      );
    }
  }

  let eligibleWorkspaces: { id: string; name: string | null }[] | undefined;
  let showPersonalWorkspacePrompt = false;
  let personalWorkspacePrompt: ReactNode = null;

  if (!workspace.personal && !isGuestWorkspace) {
    const { createClient } = await import('@tuturuuu/supabase/next/server');
    const supabase = await createClient();
    const { data: existingPersonal } = await supabase
      .from('workspaces')
      .select('id')
      .eq('personal', true)
      .eq('creator_id', user.id)
      .maybeSingle();

    if (!existingPersonal) {
      const { data: candidates } = await supabase
        .from('workspaces')
        .select('id, name, creator_id, workspace_members(count)')
        .eq('creator_id', user.id);
      eligibleWorkspaces = (candidates || []).filter((ws) => {
        const memberCount = ws.workspace_members?.[0]?.count ?? 0;
        return memberCount === 1;
      });
    }

    showPersonalWorkspacePrompt = !existingPersonal;

    if (showPersonalWorkspacePrompt) {
      personalWorkspacePrompt = await createPersonalWorkspacePrompt(
        eligibleWorkspaces || []
      );
    }
  }

  const visibleNavigationLinks = await createNavigationLinks({
    wsId,
    personalOrWsId: workspaceSlug,
    isPersonal: !!workspace.personal,
    user,
    workspaceTier: workspace.tier ?? null,
  });
  const DashboardShellClient = await loadDashboardShellClient();

  return (
    <WorkspaceVisibilityProvider actorId={user.id}>
      <DashboardShellClient
        wsId={wsId}
        user={user}
        workspace={workspace}
        defaultCollapsed={defaultCollapsed}
        links={visibleNavigationLinks}
        sidebarBehavior={sidebarBehavior}
        sidebarBehaviorUpdatedAt={sidebarBehaviorUpdatedAt}
        isGuestWorkspace={isGuestWorkspace}
        tier={workspace.tier ?? null}
        enablePresence={!workspace.personal && !isGuestWorkspace}
        isPersonalWorkspace={!!workspace.personal}
        showPersonalWorkspaceCollaborationBanner={!!workspace.personal}
        personalWorkspacePrompt={personalWorkspacePrompt}
        actions={
          <Suspense
            key={user.id}
            fallback={
              <div className="h-10 w-22 animate-pulse rounded-lg bg-foreground/5" />
            }
          >
            <NavbarActionsSlot user={user} workspace={workspace} />
          </Suspense>
        }
        notificationPopover={
          <Suspense
            key={user.id}
            fallback={
              <div className="h-10 w-10 animate-pulse rounded-lg bg-foreground/5" />
            }
          >
            <NotificationPopoverSlot userId={user.id} />
          </Suspense>
        }
        userPopover={
          <Suspense
            key={user.id}
            fallback={
              <div className="h-10 w-10 animate-pulse rounded-lg bg-foreground/5" />
            }
          >
            <UserPopoverSlot
              isGuestWorkspace={isGuestWorkspace}
              personalOrWsId={workspaceSlug}
              user={user}
              workspace={workspace}
            />
          </Suspense>
        }
      >
        <AppGuideOverlay />
        {children}
        <Suspense fallback={null}>
          <VersionBadgeGate appName={siteConfig.name} userEmail={user.email} />
        </Suspense>
      </DashboardShellClient>
    </WorkspaceVisibilityProvider>
  );
}
