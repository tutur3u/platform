'use client';

import { type RefObject, useEffect } from 'react';
import type { TaskDialogState } from '../providers/task-dialog-types';
import { previewEntryState, restoredEntryState } from './task-history-state';
import { buildWorkspaceTaskUrl } from './task-url';
import {
  forgetTaskUrl,
  type TaskUrlRefs,
} from './use-close-task-on-navigation';

/**
 * The preview's task URL. A preview writes `?task=` with pushState, not the
 * router, so the page behind it never navigates; closing replaces it with the
 * page URL so Back goes to the real previous page.
 *
 * With the navigation shell, the entries carry the router's position, a URL
 * the router left is never written again (`urlDetachedRef`), and the
 * departure hook owns Back. Without it, Back from a preview URL closes the
 * task here.
 */
export function useTaskPreviewUrl({
  shell,
  state,
  fullPage,
  wsId,
  isPersonalWorkspace,
  routePrefix,
  urlRefs,
  urlDetachedRef,
  dialogClosingRef,
  handledTaskQueryRef,
  markUrlSeen,
  triggerClose,
}: {
  shell: boolean;
  state: TaskDialogState;
  fullPage: boolean;
  wsId: string;
  isPersonalWorkspace: boolean;
  routePrefix: string;
  urlRefs: TaskUrlRefs;
  urlDetachedRef: RefObject<boolean>;
  dialogClosingRef: RefObject<boolean>;
  handledTaskQueryRef: RefObject<string | null>;
  markUrlSeen: () => void;
  triggerClose: () => void;
}) {
  const { hasChangedUrlRef, originalPathnameRef } = urlRefs;

  useEffect(() => {
    if (
      state.isOpen &&
      state.fakeTaskUrl &&
      !fullPage &&
      state.task?.id &&
      state.boardId &&
      !state.isHydratingTask &&
      !state.taskLoadError
    ) {
      if (urlDetachedRef.current) return;
      const currentPath = `${window.location.pathname}${window.location.search}`;
      if (!originalPathnameRef.current) {
        originalPathnameRef.current = currentPath;
      }

      const taskUrl = buildWorkspaceTaskUrl({
        boardId: state.boardId,
        currentPathname: window.location.pathname,
        taskId: state.task.id,
        workspaceId: state.taskWsId || wsId,
        isPersonalWorkspace: state.taskWorkspacePersonal ?? isPersonalWorkspace,
        routePrefix,
      });

      if (currentPath !== taskUrl) {
        handledTaskQueryRef.current = state.task.id;
        window.history.pushState(
          shell
            ? previewEntryState(originalPathnameRef.current)
            : {
                __fakeTaskUrl: true,
                originalPathname: originalPathnameRef.current,
              },
          '',
          taskUrl
        );
        hasChangedUrlRef.current = true;
        markUrlSeen();
      }
    } else if (!state.isOpen) {
      urlDetachedRef.current = false;
      dialogClosingRef.current = false;
      if (!hasChangedUrlRef.current || !originalPathnameRef.current) return;
      window.history.replaceState(
        shell ? restoredEntryState() : null,
        '',
        originalPathnameRef.current
      );
      forgetTaskUrl({ hasChangedUrlRef, originalPathnameRef });
    }
  }, [
    dialogClosingRef,
    fullPage,
    handledTaskQueryRef,
    hasChangedUrlRef,
    isPersonalWorkspace,
    markUrlSeen,
    originalPathnameRef,
    routePrefix,
    shell,
    state.boardId,
    state.fakeTaskUrl,
    state.isHydratingTask,
    state.isOpen,
    state.task?.id,
    state.taskLoadError,
    state.taskWorkspacePersonal,
    state.taskWsId,
    urlDetachedRef,
    wsId,
  ]);

  useEffect(() => {
    if (shell || !state.isOpen) return;

    const handlePopState = () => {
      if (hasChangedUrlRef.current) {
        // The browser already reverted the URL: reset the refs and close.
        hasChangedUrlRef.current = false;
        originalPathnameRef.current = null;
        triggerClose();
      }
    };

    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, [
    hasChangedUrlRef,
    originalPathnameRef,
    shell,
    state.isOpen,
    state.fakeTaskUrl,
    triggerClose,
  ]);
}
