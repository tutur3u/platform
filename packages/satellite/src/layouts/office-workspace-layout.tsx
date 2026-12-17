import { listWorkspaces } from '@tuturuuu/internal-api';
import type { InternalApiClientOptions } from '@tuturuuu/internal-api/client';
import { normalizeWorkspaceContextId } from '@tuturuuu/utils/constants';
import { cookies } from 'next/headers';
import { type ReactNode, Suspense } from 'react';
import { getSatelliteCurrentUser } from '../auth';
import { createNavbarActions } from '../components/create-navbar-actions';
import NotificationPopover from '../components/notification-popover';
import { OfficeStructure } from '../components/office-structure';
import UserNavClient from '../components/user-nav-client';
import { LOCALE_COOKIE_NAME } from '../constants/common';
import { SidebarProvider } from '../context/sidebar-context';
import {
  getSidebarBehaviorUpdatedAt,
  getSidebarCollapsedState,
  parseSidebarBehavior,
} from '../utils/workspace-layout-helpers';

export async function OfficeWorkspaceLayout({
  app,
  children,
  options,
  userId,
  webAppUrl,
  ws,
}: {
  app: 'slides' | 'sheets';
  children: ReactNode;
  options: InternalApiClientOptions;
  userId: string;
  webAppUrl: string;
  ws: string;
}) {
  // Only use workspace metadata visible to this actor. Each page checks its
  // own item access, including shared items outside the workspace list.
  const [workspaces, cookieStore, user] = await Promise.all([
    listWorkspaces(options).catch(() => []),
    cookies(),
    getSatelliteCurrentUser(app).catch(() => null),
  ]);
  const id = normalizeWorkspaceContextId(ws);
  const workspace = workspaces.find((item) =>
    id === 'personal' ? item.personal : item.id === id
  );
  if (!workspace) {
    return (
      <main className="min-h-dvh px-4 pt-6 pb-24 md:px-8 md:pb-6">
        {children}
      </main>
    );
  }

  const behavior = parseSidebarBehavior(cookieStore);
  const locale = cookieStore.get(LOCALE_COOKIE_NAME)?.value;
  function UserNav({ hideMetadata }: { hideMetadata?: boolean }) {
    return (
      <UserNavClient
        user={user}
        locale={locale}
        hideMetadata={hideMetadata}
        ttrUrl={webAppUrl}
      />
    );
  }
  const NavbarActions = createNavbarActions(UserNav, { webAppUrl });
  return (
    <SidebarProvider
      initialBehavior={behavior}
      initialBehaviorUpdatedAt={getSidebarBehaviorUpdatedAt(cookieStore)}
    >
      <OfficeStructure
        app={app}
        webAppUrl={webAppUrl}
        workspace={{
          id: workspace.id,
          name: workspace.name,
          personal: workspace.personal,
          tier: workspace.tier,
        }}
        defaultCollapsed={getSidebarCollapsedState(cookieStore, behavior)}
        actions={
          <Suspense>
            <NavbarActions userId={userId} />
          </Suspense>
        }
        notificationPopover={
          <NotificationPopover userId={userId} webAppUrl={webAppUrl} />
        }
        userPopover={<UserNav hideMetadata />}
      >
        {children}
      </OfficeStructure>
    </SidebarProvider>
  );
}
