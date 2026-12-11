'use client';

import { type RefObject, useCallback, useEffect, useMemo, useRef } from 'react';
import {
  type TaskLeaveRequest,
  useRegisterTaskLeaveHandler,
} from './task-navigation-gate';
import {
  forgetTaskUrl,
  leftTaskUrl,
  readTaskUrl,
  type TaskUrlRefs,
  useCloseTaskOnNavigation,
} from './use-close-task-on-navigation';

interface KeptUrl {
  changed: boolean;
  original: string | null;
}

/**
 * How the open task leaves when the app navigates away from it.
 *
 * - Before a route commits, a router gate asks `confirm` with the router's
 *   own source and destination: the task runs its guarded close while it is
 *   still mounted, and a refusal keeps the user on the page with the task's
 *   URL state intact. A destination that names the open task passes only
 *   when it keeps the editor mounted (same workspace). One departure runs at
 *   a time; any other navigation meanwhile is refused.
 * - URL changes no gate saw (browser history the router does not block, other
 *   routers) close the task afterwards, detached from the URL, so the
 *   destination is never rewritten. A refusal keeps the page URL to restore,
 *   and a URL that names the task again hands it back its URL.
 * - An after-the-fact close that settles while the URL names the closed task
 *   again (Back during a save) reopens it.
 */
export function useTaskDialogDeparture({
  enabled,
  isOpen,
  taskId,
  requestGuardedClose,
  urlRefs,
  urlDetachedRef,
  dialogClosingRef,
  handledTaskQueryRef,
  reopenTask,
}: {
  /** The navigation shell is on; off, the hook gates and observes nothing. */
  enabled: boolean;
  isOpen: boolean;
  taskId?: string;
  requestGuardedClose: () => Promise<boolean>;
  urlRefs: TaskUrlRefs;
  /** Set while the task no longer owns the URL: no URL writes, no navigation on close. */
  urlDetachedRef: RefObject<boolean>;
  /** Set once the dialog's own close has started. */
  dialogClosingRef: RefObject<boolean>;
  handledTaskQueryRef: RefObject<string | null>;
  reopenTask: (taskId: string) => void;
}) {
  const { hasChangedUrlRef, originalPathnameRef } = urlRefs;
  const latestRef = useRef({ isOpen, taskId, reopenTask });
  const leavingRef = useRef(false);
  const returnUrlRef = useRef<KeptUrl | null>(null);

  const restoreUrl = useCallback(
    (kept: KeptUrl) => {
      urlDetachedRef.current = false;
      hasChangedUrlRef.current = kept.changed;
      originalPathnameRef.current = kept.original;
    },
    [hasChangedUrlRef, originalPathnameRef, urlDetachedRef]
  );

  useEffect(() => {
    latestRef.current = { isOpen, taskId, reopenTask };
    if (!isOpen) returnUrlRef.current = null;
  });

  const closeForNavigation = useCallback(
    async (gated = false) => {
      if (dialogClosingRef.current) return true;
      const closingTaskId = latestRef.current.taskId;
      returnUrlRef.current = null;
      const kept: KeptUrl = {
        changed: hasChangedUrlRef.current,
        original: originalPathnameRef.current,
      };
      urlDetachedRef.current = true;
      forgetTaskUrl({ hasChangedUrlRef, originalPathnameRef });
      const accepted = await requestGuardedClose();
      if (accepted) {
        if (gated) return true;
        if (closingTaskId && readTaskUrl().task === closingTaskId) {
          handledTaskQueryRef.current = closingTaskId;
          latestRef.current.reopenTask(closingTaskId);
        } else handledTaskQueryRef.current = null;
        return true;
      }
      // A refused gate never left. A refused fallback stays detached from
      // the page it landed on until the URL names the task again.
      if (gated) restoreUrl(kept);
      else returnUrlRef.current = kept;
      return false;
    },
    [
      dialogClosingRef,
      handledTaskQueryRef,
      hasChangedUrlRef,
      originalPathnameRef,
      requestGuardedClose,
      restoreUrl,
      urlDetachedRef,
    ]
  );

  const confirm = useCallback(
    async ({ previous, next, remounts }: TaskLeaveRequest) => {
      const { isOpen, taskId } = latestRef.current;
      if (!isOpen || dialogClosingRef.current) return true;
      if (leavingRef.current) return false;
      if (!remounts && !leftTaskUrl({ previous, next, taskId })) return true;
      leavingRef.current = true;
      try {
        return await closeForNavigation(true);
      } finally {
        leavingRef.current = false;
      }
    },
    [closeForNavigation, dialogClosingRef]
  );

  const handler = useMemo(
    () => ({
      confirm,
      isActive: () => latestRef.current.isOpen && !dialogClosingRef.current,
    }),
    [confirm, dialogClosingRef]
  );
  useRegisterTaskLeaveHandler(enabled ? handler : null);

  const onReturn = useCallback(() => {
    const kept = returnUrlRef.current;
    returnUrlRef.current = null;
    if (kept) restoreUrl(kept);
  }, [restoreUrl]);

  return useCloseTaskOnNavigation({
    enabled,
    isOpen,
    taskId,
    closeForNavigation,
    onReturn,
  });
}
