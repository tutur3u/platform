'use client';

import { SidebarStructure } from '@tuturuuu/satellite/sidebar-structure';
import { DesktopTasksNavigation } from '@tuturuuu/tasks-ui/tu-do/shared/desktop-tasks-navigation';
import { TaskTimerSidebarItem } from '@tuturuuu/tasks-ui/tu-do/shared/task-timer-sidebar-item';
import { TasksRouteProvider } from '@tuturuuu/tasks-ui/tu-do/tasks-route-context';
import type { NavLink } from '@tuturuuu/ui/custom/navigation';
import { useInDesktopShell } from '@tuturuuu/ui/hooks/use-desktop-shell';
import { toWorkspaceSlug } from '@tuturuuu/utils/constants';
import type { ReactNode } from 'react';
import { TTR_URL } from '@/constants/common';
import { WorkspaceSelect } from './workspace-select';

/** The desktop app's sidebar lists the links itself, with the boards below. */
const NO_LINKS: (NavLink | null)[] = [];

interface StructureProps {
  actions: ReactNode;
  children: ReactNode;
  defaultCollapsed: boolean;
  disableCreateNewWorkspace?: boolean;
  links: (NavLink | null)[];
  notificationPopover: ReactNode;
  userPopover: ReactNode;
  workspace: { personal?: boolean | null; tier?: string | null } | null;
  wsId: string;
}

export function Structure({
  actions,
  children,
  defaultCollapsed = false,
  disableCreateNewWorkspace,
  links,
  notificationPopover,
  userPopover,
  workspace,
  wsId,
}: StructureProps) {
  const inDesktopShell = useInDesktopShell();
  return (
    <SidebarStructure
      actions={actions}
      appId="tasks"
      brandHref={TTR_URL}
      defaultCollapsed={defaultCollapsed}
      links={inDesktopShell ? NO_LINKS : links}
      notificationPopover={notificationPopover}
      sidebarContentAfter={({ closeOnMobile, isCollapsed }) => (
        <>
          {inDesktopShell && (
            <TasksRouteProvider prefix="">
              <DesktopTasksNavigation
                isCollapsed={isCollapsed}
                links={links}
                onNavigate={closeOnMobile}
                workspaceSlug={toWorkspaceSlug(wsId, {
                  personal: !!workspace?.personal,
                })}
                wsId={wsId}
              />
            </TasksRouteProvider>
          )}
          <TaskTimerSidebarItem
            isCollapsed={isCollapsed}
            workspaceId={wsId}
            workspacePath={workspace?.personal ? 'personal' : wsId}
          />
        </>
      )}
      sidebarDesktopWidth="13rem"
      upgradeExternal
      upgradeHref={`${TTR_URL}/${wsId}/billing`}
      userPopover={userPopover}
      workspace={workspace}
      workspaceSelect={({ isCollapsed, standalone }) => (
        <WorkspaceSelect
          disableCreateNewWorkspace={disableCreateNewWorkspace}
          hideLeading={isCollapsed}
          standalone={standalone}
          wsId={wsId}
        />
      )}
      wsId={wsId}
    >
      {children}
    </SidebarStructure>
  );
}
