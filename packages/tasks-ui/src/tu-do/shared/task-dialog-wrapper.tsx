'use client';

import { TaskDialogProvider } from '@tuturuuu/tasks-ui/tu-do/providers/task-dialog-provider';
import { TaskDialogManager } from '@tuturuuu/tasks-ui/tu-do/shared/task-dialog-manager';
import { TaskNavigationGateProvider } from '@tuturuuu/tasks-ui/tu-do/shared/task-navigation-gate';
import { TaskNavigationShellProvider } from '@tuturuuu/tasks-ui/tu-do/shared/task-navigation-shell';
import type { ReactNode } from 'react';

interface TaskDialogWrapperProps {
  children: ReactNode;
  isPersonalWorkspace: boolean;
  /** The `TASKS_NAVIGATION_SHELL` decision for this actor; off by default. */
  navigationShell?: boolean;
  routePrefix?: string;
  wsId: string;
}

/**
 * Client-side wrapper that provides the centralized task dialog
 * and task viewer tracking to all components in the workspace. With the
 * navigation shell on, a router adapter rendered in `children` can gate
 * navigation through `useConfirmTaskLeave`.
 */
export function TaskDialogWrapper({
  children,
  isPersonalWorkspace,
  navigationShell = false,
  routePrefix = '/tasks',
  wsId,
}: TaskDialogWrapperProps) {
  const dialog = (
    <TaskDialogProvider isPersonalWorkspace={isPersonalWorkspace}>
      {children}
      <TaskDialogManager routePrefix={routePrefix} wsId={wsId} />
    </TaskDialogProvider>
  );
  return (
    <TaskNavigationShellProvider enabled={navigationShell}>
      {navigationShell ? (
        <TaskNavigationGateProvider>{dialog}</TaskNavigationGateProvider>
      ) : (
        dialog
      )}
    </TaskNavigationShellProvider>
  );
}
