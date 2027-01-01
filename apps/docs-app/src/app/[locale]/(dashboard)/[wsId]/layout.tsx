import { SidebarProvider } from '@tuturuuu/satellite/sidebar-context';
import {
  getSidebarBehaviorUpdatedAt,
  getSidebarCollapsedState,
  parseSidebarBehavior,
} from '@tuturuuu/satellite/workspace-layout-helpers';
import { toWorkspaceSlug } from '@tuturuuu/utils/constants';
import { getWorkspace } from '@tuturuuu/utils/workspace-helper';
import { cookies } from '@tuturuuu/start-bridge/next/headers';
import { connection } from '@tuturuuu/start-bridge/next/server';
import { type ReactNode, Suspense } from 'react';
import { requireDocsSession } from '@/lib/docs-api';
import { isPersonalWorkspaceSlug } from '@/lib/entry';
import NavbarActions from '../../navbar-actions';
import NotificationPopover from '../../notification-popover';
import { UserNav } from '../../user-nav';
import { DocumentHierarchy } from './_hierarchy/document-hierarchy';
import { loadDocsWorkspaceOrNotEnabled } from './_lib/context';
import { getNavigationLinks } from './navigation';
import { Structure } from './structure';

export default async function DocsWorkspaceLayout({
  children,
  params,
}: {
  children: ReactNode;
  params: Promise<{ wsId: string }>;
}) {
  await connection();
  const { wsId: ws } = await params;
  // Web refuses non-members and callers without `manage_documents`; non-personal
  // slugs and 401s render not-found here while `personal` passes through so the
  // index page can render a localized not-enabled state.
  const [docs, user] = await Promise.all([
    loadDocsWorkspaceOrNotEnabled(ws),
    requireDocsSession(),
  ]);
  if (docs.status !== 'ready')
    return (
      <main className="mx-auto w-full max-w-screen-2xl p-4 md:p-6">
        {children}
      </main>
    );

  const [workspace, cookieStore] = await Promise.all([
    getWorkspace(docs.wsId, { useAdmin: true, user }),
    cookies(),
  ]);
  const workspaceSlug = toWorkspaceSlug(docs.wsId, {
    personal: workspace?.personal ?? isPersonalWorkspaceSlug(ws),
  });
  const sidebarBehavior = parseSidebarBehavior(cookieStore);

  return (
    <SidebarProvider
      initialBehavior={sidebarBehavior}
      initialBehaviorUpdatedAt={getSidebarBehaviorUpdatedAt(cookieStore)}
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
        defaultCollapsed={getSidebarCollapsedState(
          cookieStore,
          sidebarBehavior
        )}
        links={await getNavigationLinks({
          personalOrWsId: workspaceSlug,
          wsId: docs.wsId,
        })}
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
        wsId={docs.wsId}
      >
        {docs.hierarchy ? (
          <DocumentHierarchy wsId={docs.wsId} canManage>
            {children}
          </DocumentHierarchy>
        ) : (
          children
        )}
      </Structure>
    </SidebarProvider>
  );
}
