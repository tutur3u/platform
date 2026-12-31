import NotificationPopoverView from '@tuturuuu/satellite/notification-popover-view';
import { RealtimeLogProvider } from '@tuturuuu/supabase/next/realtime-log-provider';
import { WorkspacePresenceProvider } from '@tuturuuu/tasks-ui/tu-do/providers/workspace-presence-provider';
import { TaskDialogWrapper } from '@tuturuuu/tasks-ui/tu-do/shared/task-dialog-wrapper';
import { TasksRouteProvider } from '@tuturuuu/tasks-ui/tu-do/tasks-route-context';
import { useWorkspacePreferenceSeed } from '@tuturuuu/tasks-ui/tu-do/shared/workspace-preference-seed';
import { WorkspaceVisibilityProvider } from '@tuturuuu/ui/hooks/use-workspace-visibility';
import { useLocale, useTranslations } from 'next-intl';
import { type ReactNode, useMemo } from 'react';
import { buildNavigationLinks } from '../app/[locale]/(dashboard)/[wsId]/navigation';
import { Structure } from '../app/[locale]/(dashboard)/[wsId]/structure';
import UserNavClient from '../app/[locale]/user-nav-client';
import { TasksCommandLauncher } from '../components/command-center/tasks-command-launcher';
import { SettingsDialogHost } from '../components/settings/settings-dialog-host';
import { TTR_URL } from '../constants/common';
import { SidebarProvider } from '../context/sidebar-context';
import { TaskOpenReporter } from './navigation-shell-decision';
import { useLeavingTasksWorkspace } from './page-transition';
import { TaskNavigationBlocker } from './task-navigation-blocker';
import type { TasksWorkspaceModel } from './workspace-model.server';

/** The `[wsId]` layout shell over a serializable workspace model. */
export function WorkspaceView({
  model,
  snapshotAt,
  children,
}: {
  model: TasksWorkspaceModel;
  snapshotAt: number;
  children: ReactNode;
}) {
  useWorkspacePreferenceSeed(model.preferences, snapshotAt);
  const t = useTranslations();
  const locale = useLocale();
  const { workspace, user, slug } = model;
  const { canManageCycles, navigationShell } = model;
  // While another workspace loads, this one's overlays and shortcuts are gone.
  const leaving = useLeavingTasksWorkspace() && !!navigationShell;
  const links = useMemo(
    () => buildNavigationLinks(t, slug, { canManageCycles }),
    [t, slug, canManageCycles]
  );
  const userPopover = (
    <UserNavClient user={model.profile} locale={locale} hideMetadata />
  );
  const notifications = (
    <NotificationPopoverView userId={user.id} webAppUrl={TTR_URL} />
  );
  return (
    <WorkspaceVisibilityProvider actorId={user.id}>
      <SidebarProvider
        initialBehavior={model.behavior}
        initialBehaviorUpdatedAt={model.behaviorUpdatedAt}
      >
        <Structure
          wsId={workspace.id}
          workspace={workspace}
          defaultCollapsed={model.defaultCollapsed}
          links={links}
          actions={
            <div className="flex w-full items-center gap-1">
              <div className="min-w-0 flex-1">
                <UserNavClient user={model.profile} locale={locale} />
              </div>
              {notifications}
            </div>
          }
          notificationPopover={notifications}
          userPopover={userPopover}
        >
          <TasksRouteProvider prefix="">
            <RealtimeLogProvider wsId={workspace.id}>
              <WorkspacePresenceProvider
                wsId={workspace.id}
                tier={workspace.tier ?? null}
                enabled={!workspace.personal}
              >
                <TaskDialogWrapper
                  isPersonalWorkspace={!!workspace.personal}
                  navigationShell={!!navigationShell}
                  routePrefix=""
                  wsId={workspace.id}
                >
                  <TaskOpenReporter />
                  {navigationShell && <TaskNavigationBlocker />}
                  {!leaving && (
                    <SettingsDialogHost
                      user={user}
                      workspace={workspace}
                      wsId={workspace.id}
                    />
                  )}
                  {!leaving && (
                    <TasksCommandLauncher
                      isPersonalWorkspace={!!workspace.personal}
                      navLinks={links}
                      workspaceSlug={slug}
                      wsId={workspace.id}
                    />
                  )}
                  {children}
                </TaskDialogWrapper>
              </WorkspacePresenceProvider>
            </RealtimeLogProvider>
          </TasksRouteProvider>
        </Structure>
      </SidebarProvider>
    </WorkspaceVisibilityProvider>
  );
}
