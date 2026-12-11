'use client';

import { createContext, type ReactNode, useContext } from 'react';

/**
 * Whether the task navigation shell is on for this mount: tasks close through
 * the editor's guarded close when the app navigates, a router gate asks before
 * a route commits, and the preview's history entries carry the router's
 * position. Off (the default) keeps the task dialog's original close, URL and
 * history behaviour. The `TASKS_NAVIGATION_SHELL` runtime flag decides it on
 * the server; mounts without a decision (the Web dashboard) stay off.
 */
const TaskNavigationShellContext = createContext(false);

export function TaskNavigationShellProvider({
  enabled,
  children,
}: {
  enabled: boolean;
  children: ReactNode;
}) {
  return (
    <TaskNavigationShellContext.Provider value={enabled}>
      {children}
    </TaskNavigationShellContext.Provider>
  );
}

export function useTaskNavigationShell() {
  return useContext(TaskNavigationShellContext);
}
