import { type ShouldBlockFn, useBlocker } from '@tanstack/react-router';
import { useTaskNavigationGate } from '@tuturuuu/tasks-ui/tu-do/shared/task-navigation-gate';
import { useCallback } from 'react';
import { workspaceSegment } from './page-transition';

/** The `?task=` value of a parsed router search, if it names one. */
export function searchTask(search: unknown): string | null {
  const task = (search as Record<string, unknown> | null | undefined)?.task;
  return task == null || task === '' ? null : String(task);
}

/**
 * Asks the open task before a route commits (links, router calls and
 * Back/Forward), with the router's own source and destination. The task
 * saves while it is still mounted; a refusal blocks the navigation, so a
 * workspace switch never unmounts unsaved work and the task's warning stays
 * on screen. A document unload (reload, closing the tab) asks the browser's
 * confirmation only while the open task holds unsaved edits.
 */
export function TaskNavigationBlocker() {
  const gate = useTaskNavigationGate();
  const shouldBlockFn = useCallback<ShouldBlockFn>(
    async ({ current, next }) =>
      !(await gate.confirm({
        previous: {
          pathname: current.pathname,
          task: searchTask(current.search),
        },
        next: { pathname: next.pathname, task: searchTask(next.search) },
        remounts:
          workspaceSegment(current.pathname) !==
          workspaceSegment(next.pathname),
      })),
    [gate]
  );
  const enableBeforeUnload = useCallback(() => gate.hasUnsavedWork(), [gate]);
  useBlocker({ shouldBlockFn, enableBeforeUnload });
  return null;
}
