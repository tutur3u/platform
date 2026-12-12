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
  // The tree has the same shape in both modes, so a change of mode never
  // remounts the dialog or the board below it. With the shell off nothing
  // registers with the gate and no router adapter reads it.
  return (
    <TaskNavigationShellProvider enabled={navigationShell}>
      <TaskNavigationGateProvider>
        <TaskDialogProvider isPersonalWorkspace={isPersonalWorkspace}>
          {children}
          <TaskDialogManager routePrefix={routePrefix} wsId={wsId} />
        </TaskDialogProvider>
      </TaskNavigationGateProvider>
    </TaskNavigationShellProvider>
  );
}
