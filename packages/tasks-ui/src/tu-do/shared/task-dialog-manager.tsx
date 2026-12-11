'use client';

import { useQuery, useQueryClient } from '@tanstack/react-query';
import { getCurrentUserProfile } from '@tuturuuu/internal-api';
import { useUserConfig } from '@tuturuuu/ui/hooks/use-user-config';
import type { Task } from '@tuturuuu/types/primitives/Task';
import {
  dispatchTaskOpenResult,
  REQUEST_OPEN_TASK_EVENT,
  type RequestOpenTaskPayload,
} from '@tuturuuu/ui/lib/task-open-events';
import { getTasksAppUrl } from '@tuturuuu/ui/lib/tasks-app-url';
import { useRouter, useSearchParams } from 'next/navigation';
import { useLocale, useTranslations } from 'next-intl';
import { lazy, Suspense, useCallback, useEffect, useRef } from 'react';
import { useTaskDialogContext } from '../providers/task-dialog-provider';
import {
  useOptionalWorkspacePresenceContext,
  WorkspacePresenceProvider,
} from '../providers/workspace-presence-provider';
import { dispatchRecentSidebarVisit } from './recent-sidebar-events';
import { TASK_OPEN_MODE_CONFIG_ID } from './task-dialog-presentation';
import { readTaskPreviewMode } from './task-display-preferences';
import type { TaskDialogCurrentUser } from './task-edit-dialog/user-display';
import {
  OPEN_TASK_FULL_PAGE_EVENT,
  type OpenTaskFullPagePayload,
  resolveTaskOpenMode,
} from './task-full-page-events';
import { buildStandaloneTaskUrl, buildWorkspaceTaskUrl } from './task-url';
import { previewEntryState, restoredEntryState } from './task-history-state';
import { forgetTaskUrl, readTaskUrl } from './use-close-task-on-navigation';
import { useTaskDialogDeparture } from './use-task-dialog-departure';
import { useTaskDialogPresentationPreferences } from './use-task-dialog-presentation-preferences';

// The editor (TipTap, Yjs, ProseMirror) loads with the first opened task, not
// with every page; it is warmed while the browser is idle.
const loadTaskEditDialog = () => import('./task-edit-dialog');
const TaskEditDialog = lazy(() =>
  loadTaskEditDialog().then((module) => ({ default: module.TaskEditDialog }))
);
const isUrlTask = (taskId: string) => readTaskUrl().task === taskId;

/** Renders the centralized task dialog; placed once per workspace layout. */
export function TaskDialogManager({
  routePrefix = '/tasks',
  wsId,
}: {
  routePrefix?: string;
  wsId: string;
}) {
  const searchParams = useSearchParams();
  const router = useRouter();
  const locale = useLocale();
  const standaloneTaskId =
    searchParams.get('taskView') === 'page' ? searchParams.get('task') : null;
  const t = useTranslations('common');
  const { data: savedOpenMode } = useUserConfig(TASK_OPEN_MODE_CONFIG_ID);
  const {
    state,
    isPersonalWorkspace,
    triggerClose,
    requestGuardedClose,
    triggerUpdate,
    openTask,
    openTaskById,
    createSubtask,
    createTaskWithRelationship,
  } = useTaskDialogContext();
  const queryClient = useQueryClient();
  // Clicking a task opens it in place; the full page needs a direct link or
  // the explicit "Open as full page" action (OPEN_TASK_FULL_PAGE_EVENT).
  const openMode = resolveTaskOpenMode({
    standaloneTaskId,
    previewMode: readTaskPreviewMode(savedOpenMode),
  });

  const originalPathnameRef = useRef<string | null>(null);
  const hasChangedUrlRef = useRef(false);
  // Set once the router left the open task: the dialog stops writing the URL
  // and its close never navigates, so the router's destination stays put.
  const urlDetachedRef = useRef(false);
  const dialogClosingRef = useRef(false);
  const handledCanonicalTaskQueryRef = useRef<string | null>(null);
  const pageNavigationRef = useRef<string | null>(null);
  // The task the full page last showed: its URL follows only that task.
  const shownTaskIdRef = useRef<string | null>(null);
  const previousStandaloneTaskIdRef = useRef(standaloneTaskId);
  const fullPage = openMode === 'page' && state.mode === 'edit';
  const getTaskPageTarget = useCallback(
    (taskId: string) => {
      const page = buildStandaloneTaskUrl({
        locale,
        taskId,
        workspaceId: state.taskWsId ?? wsId,
        isPersonalWorkspace: state.taskWorkspacePersonal ?? isPersonalWorkspace,
      });
      return routePrefix ? getTasksAppUrl(page) : page;
    },
    [
      isPersonalWorkspace,
      locale,
      routePrefix,
      state.taskWorkspacePersonal,
      state.taskWsId,
      wsId,
    ]
  );

  // Declared before the URL effects below so a navigation close detaches the
  // URL before they run in the same commit.
  const { markUrlSeen } = useTaskDialogDeparture({
    isOpen: state.isOpen,
    taskId: state.task?.id,
    requestGuardedClose,
    urlRefs: { hasChangedUrlRef, originalPathnameRef },
    urlDetachedRef,
    dialogClosingRef,
    handledTaskQueryRef: handledCanonicalTaskQueryRef,
    reopenTask: (id) => void openCanonicalTask(id, () => isUrlTask(id)),
  });

  useEffect(() => {
    // Code warm-up, not data: the first opened task should not wait on it.
    const warm = () => void loadTaskEditDialog().catch(() => {});
    if (typeof window.requestIdleCallback === 'function') {
      const id = window.requestIdleCallback(warm, { timeout: 5_000 });
      return () => window.cancelIdleCallback(id);
    }
    const id = window.setTimeout(warm, 2_000);
    return () => window.clearTimeout(id);
  }, []);

  useEffect(() => {
    const leftStandalonePage =
      previousStandaloneTaskIdRef.current && !standaloneTaskId;
    previousStandaloneTaskIdRef.current = standaloneTaskId;
    if (leftStandalonePage) {
      pageNavigationRef.current = null;
      shownTaskIdRef.current = null;
    }
    if (!state.isOpen) {
      pageNavigationRef.current = null;
      return;
    }
    const taskId = state.task?.id;
    if (!fullPage || !taskId || standaloneTaskId === taskId) {
      if (fullPage && taskId) shownTaskIdRef.current = taskId;
      return;
    }
    // Only a task change inside the open full page moves its URL; a URL that
    // moved to another task is the router's destination and stays.
    if (
      !state.boardId ||
      state.isHydratingTask ||
      state.taskLoadError ||
      urlDetachedRef.current ||
      standaloneTaskId !== shownTaskIdRef.current ||
      pageNavigationRef.current === taskId
    )
      return;

    router.replace(getTaskPageTarget(taskId));
  }, [
    fullPage,
    getTaskPageTarget,
    router,
    standaloneTaskId,
    state.boardId,
    state.isHydratingTask,
    state.isOpen,
    state.task?.id,
    state.taskLoadError,
  ]);

  useEffect(() => {
    const openFullPage = (event: Event) => {
      const taskId = (event as CustomEvent<OpenTaskFullPagePayload>).detail
        ?.taskId;
      if (!taskId || taskId !== state.task?.id || standaloneTaskId) return;
      pageNavigationRef.current = taskId;
      router.push(getTaskPageTarget(taskId));
    };
    window.addEventListener(OPEN_TASK_FULL_PAGE_EVENT, openFullPage);
    return () =>
      window.removeEventListener(OPEN_TASK_FULL_PAGE_EVENT, openFullPage);
  }, [getTaskPageTarget, router, standaloneTaskId, state.task?.id]);

  // A preview writes its task URL with pushState, not the router, so the page
  // behind it never navigates.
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

      const effectiveWsId = state.taskWsId || wsId;
      const taskUrl = buildWorkspaceTaskUrl({
        boardId: state.boardId,
        currentPathname: window.location.pathname,
        taskId: state.task.id,
        workspaceId: effectiveWsId,
        isPersonalWorkspace: state.taskWorkspacePersonal ?? isPersonalWorkspace,
        routePrefix,
      });

      if (currentPath !== taskUrl) {
        handledCanonicalTaskQueryRef.current = state.task.id;
        window.history.pushState(
          previewEntryState(originalPathnameRef.current),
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
      // Replaced, so Back goes to the real previous page, not the preview URL.
      window.history.replaceState(
        restoredEntryState(),
        '',
        originalPathnameRef.current
      );
      forgetTaskUrl({ hasChangedUrlRef, originalPathnameRef });
    }
  }, [
    fullPage,
    markUrlSeen,
    state.isHydratingTask,
    state.taskLoadError,
    state.isOpen,
    state.fakeTaskUrl,
    state.task?.id,
    state.boardId,
    state.taskWsId,
    state.taskWorkspacePersonal,
    isPersonalWorkspace,
    routePrefix,
    wsId,
  ]);

  const { data: currentUser } = useQuery<TaskDialogCurrentUser>({
    queryKey: ['task-dialog-current-user'],
    queryFn: () => getCurrentUserProfile(),
    staleTime: 5 * 60 * 1000,
  });
  const { data: draftModeRaw } = useUserConfig('TASK_DRAFT_MODE_ENABLED');
  const draftModeEnabled = draftModeRaw === 'true';

  const presentationPreferences = useTaskDialogPresentationPreferences();

  const handleClose = () => {
    dialogClosingRef.current = true;
    triggerClose();
    if (!standaloneTaskId || urlDetachedRef.current) return;
    if (pageNavigationRef.current) {
      router.back();
      return;
    }

    const boardUrl = state.boardId
      ? buildWorkspaceTaskUrl({
          boardId: state.boardId,
          currentPathname: window.location.pathname,
          taskId: standaloneTaskId,
          workspaceId: state.taskWsId ?? wsId,
          isPersonalWorkspace:
            state.taskWorkspacePersonal ?? isPersonalWorkspace,
          routePrefix,
        }).replace(/\?task=.*$/u, '')
      : `/${locale}/${encodeURIComponent(wsId)}`;
    router.replace(boardUrl);
  };

  const handleNavigateToTask = useCallback(
    async (taskId: string) => {
      if (taskId === state.task?.id) {
        return;
      }

      if (state.boardId) {
        const cachedTasks =
          queryClient.getQueryData<Task[]>(['tasks', state.boardId]) ?? [];
        const cachedTask = cachedTasks.find((task) => task.id === taskId);

        if (cachedTask) {
          openTask(cachedTask, state.boardId, state.availableLists, false, {
            taskWsId: state.taskWsId,
            taskWorkspacePersonal: state.taskWorkspacePersonal,
            taskWorkspaceTier: state.taskWorkspaceTier,
            canUseBoardAssignees: state.canUseBoardAssignees,
            assigneeMemberSource: state.assigneeMemberSource,
          });
          return;
        }
      }

      await openTaskById(taskId);
    },
    [
      openTask,
      openTaskById,
      queryClient,
      state.assigneeMemberSource,
      state.availableLists,
      state.boardId,
      state.canUseBoardAssignees,
      state.task?.id,
      state.taskWorkspacePersonal,
      state.taskWorkspaceTier,
      state.taskWsId,
    ]
  );

  /**
   * Open a task by id without pinning the lookup to the URL's workspace, which
   * is often an alias (`personal` for a team board): one unpinned lookup finds
   * the real workspace, so the dialog hydrates once. `isCurrent` drops a queued
   * URL-driven open once the URL has moved on.
   */
  const openCanonicalTask = useCallback(
    async (taskId: string, isCurrent?: () => boolean) => {
      return openTaskById(taskId, {
        assigneeMemberSource: state.assigneeMemberSource,
        canUseBoardAssignees: state.canUseBoardAssignees,
        taskWorkspacePersonal: isPersonalWorkspace,
        isCurrent,
      });
    },
    [
      isPersonalWorkspace,
      openTaskById,
      state.assigneeMemberSource,
      state.canUseBoardAssignees,
    ]
  );

  useEffect(() => {
    const handleTaskOpenRequest = (event: Event) => {
      const customEvent = event as CustomEvent<RequestOpenTaskPayload>;
      if (customEvent.detail) {
        customEvent.detail.handled = true;
      }
      const taskId = customEvent.detail?.taskId;
      if (!taskId) return;
      const requestId = customEvent.detail?.requestId;

      const emitOpenResult = (opened: boolean) => {
        if (!requestId) return;
        dispatchTaskOpenResult({ requestId, opened });
      };

      void (async () => {
        // The producer's workspace is only a hint; resolve the task's own.
        const opened = await openCanonicalTask(taskId);
        emitOpenResult(opened);
      })();
    };

    window.addEventListener(
      REQUEST_OPEN_TASK_EVENT,
      handleTaskOpenRequest as EventListener
    );

    return () => {
      window.removeEventListener(
        REQUEST_OPEN_TASK_EVENT,
        handleTaskOpenRequest as EventListener
      );
    };
  }, [openCanonicalTask]);

  useEffect(() => {
    const canonicalTaskId = searchParams.get('task');

    if (!canonicalTaskId) {
      handledCanonicalTaskQueryRef.current = null;
      return;
    }

    if (handledCanonicalTaskQueryRef.current === canonicalTaskId) {
      return;
    }

    handledCanonicalTaskQueryRef.current = canonicalTaskId;
    if (state.isOpen && state.task?.id === canonicalTaskId) return;

    void (async () => {
      const opened = await openCanonicalTask(canonicalTaskId, () =>
        isUrlTask(canonicalTaskId)
      );

      if (!opened) {
        const { toast } = await import('@tuturuuu/ui/sonner');
        toast.error(t('error_loading_data'), {
          description: t('please_try_again_later'),
        });
      }
    })();
  }, [openCanonicalTask, searchParams, state.isOpen, state.task?.id, t]);

  useEffect(() => {
    const legacyTaskId = searchParams.get('openTaskId');

    if (!legacyTaskId) {
      return;
    }

    void openCanonicalTask(legacyTaskId);
    const nextSearchParams = new URLSearchParams(searchParams.toString());
    nextSearchParams.delete('openTaskId');

    const nextQueryString = nextSearchParams.toString();
    const nextUrl = nextQueryString
      ? `${window.location.pathname}?${nextQueryString}`
      : window.location.pathname;

    window.history.replaceState(window.history.state, '', nextUrl);
  }, [openCanonicalTask, searchParams]);

  // Open subtask creation dialog for the current task
  const handleAddSubtask = useCallback(() => {
    if (!state.task?.id || !state.boardId || !state.task?.list_id) return;

    // Use createSubtask to open the dialog in create mode with parent relationship
    createSubtask(
      state.task.id,
      state.task.name,
      state.boardId,
      state.task.list_id,
      state.availableLists
    );
  }, [
    state.task?.id,
    state.task?.list_id,
    state.task?.name,
    state.boardId,
    state.availableLists,
    createSubtask,
  ]);

  // Parameterized handler factory for relationship creation
  const handleAddRelationship = useCallback(
    (relationshipType: 'parent' | 'blocking' | 'blocked-by' | 'related') => {
      if (!state.task?.id || !state.boardId || !state.task?.list_id) return;

      createTaskWithRelationship(
        relationshipType,
        state.task.id,
        state.task.name,
        state.boardId,
        state.task.list_id,
        state.availableLists
      );
    },
    [
      state.task?.id,
      state.task?.list_id,
      state.task?.name,
      state.boardId,
      state.availableLists,
      createTaskWithRelationship,
    ]
  );

  // Bound handlers for each relationship type
  const handleAddParentTask = () => handleAddRelationship('parent');
  const handleAddBlockingTask = () => handleAddRelationship('blocking');
  const handleAddBlockedByTask = () => handleAddRelationship('blocked-by');
  const handleAddRelatedTask = () => handleAddRelationship('related');

  const handleRetryTaskLoad = useCallback(() => {
    if (!state.task?.id) return;

    void openTaskById(state.task.id, {
      initialTask: state.task,
      boardId: state.boardId,
      availableLists: state.availableLists,
      fakeTaskUrl: state.fakeTaskUrl,
      taskWsId: state.taskWsId,
      taskWorkspacePersonal: state.taskWorkspacePersonal,
      taskWorkspaceTier: state.taskWorkspaceTier,
      canUseBoardAssignees: state.canUseBoardAssignees,
      assigneeMemberSource: state.assigneeMemberSource,
      initialSharedContext: state.initialSharedContext,
    });
  }, [
    openTaskById,
    state.assigneeMemberSource,
    state.canUseBoardAssignees,
    state.initialSharedContext,
    state.availableLists,
    state.boardId,
    state.fakeTaskUrl,
    state.task,
    state.taskWorkspacePersonal,
    state.taskWorkspaceTier,
    state.taskWsId,
  ]);

  // Track presence location when the dialog is open in edit mode.
  // On kanban boards, BoardUserPresenceAvatarsComponent also calls updateLocation
  // with the same args — this is idempotent (same location = no-op).
  // For non-board contexts (My Tasks, dashboard), this is the only caller.
  const wsPresence = useOptionalWorkspacePresenceContext();
  const wsUpdateLocation = wsPresence?.updateLocation;

  useEffect(() => {
    if (
      !wsUpdateLocation ||
      !state.isOpen ||
      state.mode === 'create' ||
      state.isHydratingTask ||
      state.taskLoadError
    )
      return;
    const taskId = state.task?.id;
    const boardId = state.boardId;
    if (!taskId || !boardId) return;

    wsUpdateLocation({ type: 'board', boardId, taskId });

    return () => {
      wsUpdateLocation({ type: 'other' });
    };
  }, [
    wsUpdateLocation,
    state.isOpen,
    state.mode,
    state.isHydratingTask,
    state.taskLoadError,
    state.task?.id,
    state.boardId,
  ]);

  useEffect(() => {
    if (
      typeof window === 'undefined' ||
      !state.isOpen ||
      state.mode === 'create' ||
      state.isHydratingTask ||
      state.taskLoadError
    ) {
      return;
    }

    const taskId = state.task?.id;
    const boardId = state.boardId;
    if (!taskId || !boardId) return;

    const taskWithLocation = state.task as
      | (Task & {
          list?: {
            board?: {
              name?: string | null;
            } | null;
            name?: string | null;
          };
        })
      | undefined;

    const targetWsId = state.taskWsId || wsId;
    const href = buildWorkspaceTaskUrl({
      boardId,
      currentPathname: window.location.pathname,
      taskId,
      workspaceId: targetWsId,
      isPersonalWorkspace: state.taskWorkspacePersonal ?? isPersonalWorkspace,
      routePrefix,
    });
    const taskName = taskWithLocation?.name || '';
    const boardName = taskWithLocation?.list?.board?.name || '';
    const listName = taskWithLocation?.list?.name || '';
    const badges = [];

    if (boardName) {
      badges.push({ kind: 'board' as const, value: boardName });
    }
    if (listName) {
      badges.push({ kind: 'list' as const, value: listName });
    }

    dispatchRecentSidebarVisit({
      href,
      scopeWsId: wsId,
      snapshot: {
        badges,
        iconKey: 'task',
        title: taskName,
      },
    });
  }, [
    state.boardId,
    state.isOpen,
    state.isHydratingTask,
    state.mode,
    state.task,
    state.taskWsId,
    state.taskWorkspacePersonal,
    state.taskLoadError,
    isPersonalWorkspace,
    routePrefix,
    wsId,
  ]);

  // A task can live in a different workspace than the board route it was opened
  // from — a deep link is the common case — and then it needs presence on *its*
  // workspace channel rather than this route's.
  //
  // The wrapper below is therefore always rendered and switches mode instead of
  // appearing once `taskWsId` lands. Mounting a provider around the open dialog
  // moves it in the React tree, and React responds by unmounting the dialog and
  // mounting a new one: the user sees it open, close and open again. Keeping the
  // element in place makes that a prop change, so the dialog survives and still
  // gets a real channel for the task's workspace once the id is known.
  const ownsTaskPresence = Boolean(
    state.taskWsId && (!wsPresence?.realtimeEnabled || state.taskWsId !== wsId)
  );
  const presenceEnabled =
    !!state.realtimeEnabled && !state.taskWorkspacePersonal;

  if (!state.isOpen || !state.task) {
    return null;
  }

  const dialog = (
    <Suspense fallback={null}>
      <TaskEditDialog
        wsId={wsId}
        taskWsId={state.taskWsId}
        task={state.task}
        boardId={state.boardId || ''}
        visibleBoardId={state.visibleBoardId}
        visibleTaskSnapshot={state.visibleTaskSnapshot}
        isOpen={state.isOpen}
        availableLists={state.availableLists}
        sharedContext={
          state.isHydratingTask || state.taskLoadError
            ? state.initialSharedContext
            : undefined
        }
        filters={state.filters}
        mode={state.mode}
        collaborationMode={state.collaborationMode}
        realtimeEnabled={state.realtimeEnabled}
        isHydratingTask={state.isHydratingTask}
        taskLoadError={state.taskLoadError}
        taskHydrationVersion={state.taskHydrationVersion}
        isPersonalWorkspace={isPersonalWorkspace}
        canUseBoardAssignees={state.canUseBoardAssignees}
        assigneeMemberSource={state.assigneeMemberSource}
        parentTaskId={state.parentTaskId}
        parentTaskName={state.parentTaskName}
        pendingRelationship={state.pendingRelationship}
        currentUser={currentUser?.id ? currentUser : undefined}
        openMode={openMode}
        draftModeEnabled={draftModeEnabled}
        presentationPreferences={presentationPreferences}
        draftId={state.draftId}
        onClose={handleClose}
        onUpdate={triggerUpdate}
        onNavigateToTask={handleNavigateToTask}
        onAddSubtask={handleAddSubtask}
        onAddParentTask={handleAddParentTask}
        onAddBlockingTask={handleAddBlockingTask}
        onAddBlockedByTask={handleAddBlockedByTask}
        onAddRelatedTask={handleAddRelatedTask}
        onRetryTaskLoad={handleRetryTaskLoad}
      />
    </Suspense>
  );

  return (
    <WorkspacePresenceProvider
      enabled={presenceEnabled}
      inherit={!ownsTaskPresence}
      tier={state.taskWorkspaceTier ?? null}
      wsId={state.taskWsId ?? wsId}
    >
      {dialog}
    </WorkspacePresenceProvider>
  );
}
