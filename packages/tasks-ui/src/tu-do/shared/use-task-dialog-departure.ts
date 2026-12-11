'use client';

import { type RefObject, useCallback, useEffect, useRef } from 'react';
import { useRegisterTaskLeaveHandler } from './task-navigation-gate';
import {
  forgetTaskUrl,
  leftTaskUrl,
  readTaskUrl,
  type TaskUrlRefs,
  type TaskUrlSnapshot,
  useCloseTaskOnNavigation,
} from './use-close-task-on-navigation';

/**
 * How the open task leaves when the app navigates away from it.
 *
 * - Before a route commits, a router gate asks `confirmLeave`: the task runs
 *   its guarded close while it is still mounted, and a refusal keeps the user
 *   on the page with the task's URL state intact. One departure runs at a
 *   time; another navigation meanwhile is refused.
 * - URL changes no gate saw (browser history the router does not block, other
 *   routers) close the task afterwards, detached from the URL, so the
 *   destination is never rewritten.
 *
 * An after-the-fact close forgets which `?task=` URL was handled, so a URL
 * that names a task again by the time the close settles (Back during a save)
 * opens it anew. A gated close keeps it: the URL it leaves still names the
 * task until the router moves.
 */
export function useTaskDialogDeparture({
  isOpen,
  taskId,
  requestGuardedClose,
  urlRefs,
  urlDetachedRef,
  dialogClosingRef,
  handledTaskQueryRef,
}: {
  isOpen: boolean;
  taskId?: string;
  requestGuardedClose: () => Promise<boolean>;
  urlRefs: TaskUrlRefs;
  /** Set while the task no longer owns the URL: no URL writes, no navigation on close. */
  urlDetachedRef: RefObject<boolean>;
  /** Set once the dialog's own close has started. */
  dialogClosingRef: RefObject<boolean>;
  handledTaskQueryRef: RefObject<string | null>;
}) {
  const { hasChangedUrlRef, originalPathnameRef } = urlRefs;
  const latestRef = useRef({ isOpen, taskId });
  const leavingRef = useRef(false);

  useEffect(() => {
    latestRef.current = { isOpen, taskId };
  });

  const closeForNavigation = useCallback(
    async (gated = false) => {
      if (dialogClosingRef.current) return true;
      const kept = {
        changed: hasChangedUrlRef.current,
        original: originalPathnameRef.current,
      };
      urlDetachedRef.current = true;
      forgetTaskUrl({ hasChangedUrlRef, originalPathnameRef });
      const accepted = await requestGuardedClose();
      if (accepted && !gated) handledTaskQueryRef.current = null;
      // A refused gate never left: the task keeps its URL state.
      if (!accepted && gated) {
        urlDetachedRef.current = false;
        hasChangedUrlRef.current = kept.changed;
        originalPathnameRef.current = kept.original;
      }
      return accepted;
    },
    [
      dialogClosingRef,
      handledTaskQueryRef,
      hasChangedUrlRef,
      originalPathnameRef,
      requestGuardedClose,
      urlDetachedRef,
    ]
  );

  const confirmLeave = useCallback(
    async (next: TaskUrlSnapshot, currentPathname: string) => {
      const { isOpen, taskId } = latestRef.current;
      if (!isOpen || dialogClosingRef.current) return true;
      const previous = { pathname: currentPathname, task: readTaskUrl().task };
      if (!leftTaskUrl({ previous, next, taskId })) return true;
      if (leavingRef.current) return false;
      leavingRef.current = true;
      try {
        return await closeForNavigation(true);
      } finally {
        leavingRef.current = false;
      }
    },
    [closeForNavigation, dialogClosingRef]
  );

  useRegisterTaskLeaveHandler(confirmLeave);

  return useCloseTaskOnNavigation({
    isOpen,
    taskId,
    closeForNavigation,
  });
}
