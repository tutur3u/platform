import { listWorkspaces } from '@tuturuuu/internal-api';
import { workspaceWiki } from '@tuturuuu/internal-api/wiki';
import { getSatelliteCurrentUser } from '@tuturuuu/satellite/auth';
import { LOCALE_COOKIE_NAME } from '@tuturuuu/satellite/constants';
import { createNavbarActions } from '@tuturuuu/satellite/create-navbar-actions';
import NotificationPopover from '@tuturuuu/satellite/notification-popover';
import { SidebarProvider } from '@tuturuuu/satellite/sidebar-context';
import UserNavClient from '@tuturuuu/satellite/user-nav-client';
import {
  getSidebarBehaviorUpdatedAt,
  getSidebarCollapsedState,
  parseSidebarBehavior,
} from '@tuturuuu/satellite/workspace-layout-helpers';
import { cookies } from '@tuturuuu/start-bridge/next/headers';
import { connection } from '@tuturuuu/start-bridge/next/server';
import { type ReactNode, Suspense } from 'react';
import { TTR_URL } from '@/constants/common';
import { isPersonalWorkspaceSlug } from '@/lib/entry';
import { requireWikiSession, wikiApiOptions } from '@/lib/wiki-api';
import { WikiWorkspaceShell } from './_components/wiki-workspace-shell';
import { loadWikiWorkspaceOrNotEnabled } from './_lib/context';

export default async function WikiWorkspaceLayout({
  children,
  params,
}: {
  children: ReactNode;
  params: Promise<{ wsId: string }>;
}) {
  await connection();
  const { wsId: ws } = await params;
  const [result, sessionUser, options, cookieStore] = await Promise.all([
    loadWikiWorkspaceOrNotEnabled(ws),
    requireWikiSession(),
    wikiApiOptions(),
    cookies(),
  ]);

  if (result.status !== 'ready') {
    return <main className="min-h-dvh pb-24 md:pb-0">{children}</main>;
  }

  const [workspaces, user, spacesResult] = await Promise.all([
    listWorkspaces(options).catch(() => []),
    getSatelliteCurrentUser('wiki').catch(() => null),
    workspaceWiki(result.wsId, options)
      .listSpaces()
      .catch(() => ({ spaces: [] })),
  ]);

  const workspace = workspaces.find((item) => item.id === result.wsId) ?? {
    id: result.wsId,
    name: null,
    personal: isPersonalWorkspaceSlug(ws),
    tier: null,
  };

  const behavior = parseSidebarBehavior(cookieStore);
  const locale = cookieStore.get(LOCALE_COOKIE_NAME)?.value;

  function UserNav({ hideMetadata }: { hideMetadata?: boolean }) {
    return (
      <UserNavClient
        hideMetadata={hideMetadata}
        locale={locale}
        ttrUrl={TTR_URL}
        user={user}
      />
    );
  }

  const NavbarActions = createNavbarActions(UserNav, { webAppUrl: TTR_URL });

  return (
    <SidebarProvider
      initialBehavior={behavior}
      initialBehaviorUpdatedAt={getSidebarBehaviorUpdatedAt(cookieStore)}
    >
      <WikiWorkspaceShell
        actorId={sessionUser.id}
        actions={
          <Suspense>
            <NavbarActions userId={sessionUser.id} />
          </Suspense>
        }
        defaultCollapsed={getSidebarCollapsedState(cookieStore, behavior)}
        initialSpaces={spacesResult.spaces}
        notificationPopover={
          <NotificationPopover userId={sessionUser.id} webAppUrl={TTR_URL} />
        }
        userPopover={<UserNav hideMetadata />}
        workspace={{
          id: workspace.id,
          name: workspace.name,
          personal: workspace.personal,
          tier: workspace.tier,
        }}
        ws={ws}
        wsId={result.wsId}
      >
        {children}
      </WikiWorkspaceShell>
    </SidebarProvider>
  );
}
