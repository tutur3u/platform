import { type ShouldBlockFn, useBlocker } from '@tanstack/react-router';
import { useConfirmTaskLeave } from '@tuturuuu/tasks-ui/tu-do/shared/task-navigation-gate';
import { useCallback } from 'react';

/** The `?task=` value of a parsed router search, if it names one. */
export function searchTask(search: unknown): string | null {
  const task = (search as Record<string, unknown> | null | undefined)?.task;
  return task == null || task === '' ? null : String(task);
}

/**
 * Asks the open task before a route commits (links, router calls and
 * Back/Forward). The task saves while it is still mounted; a refusal blocks
 * the navigation, so a workspace switch never unmounts unsaved work and the
 * task's warning stays on screen.
 */
export function TaskNavigationBlocker() {
  const confirmLeave = useConfirmTaskLeave();
  const shouldBlockFn = useCallback<ShouldBlockFn>(
    async ({ current, next }) =>
      !(await confirmLeave(
        { pathname: next.pathname, task: searchTask(next.search) },
        current.pathname
      )),
    [confirmLeave]
  );
  useBlocker({ shouldBlockFn, enableBeforeUnload: false });
  return null;
}
