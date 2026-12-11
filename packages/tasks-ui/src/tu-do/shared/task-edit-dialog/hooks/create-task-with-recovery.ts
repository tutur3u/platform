'use client';
import type { QueryClient } from '@tanstack/react-query';
import type { JSONContent } from '@tiptap/react';
import { updateCurrentUserTaskSchedulingSettings } from '@tuturuuu/internal-api';
import type { CalendarHoursType, Task } from '@tuturuuu/types/primitives/Task';
import type { notifySave } from '@tuturuuu/ui/save-notification';
import {
  createOptimisticTask,
  createTask,
  insertOptimisticTaskIntoBoardCaches,
  reconcileOptimisticTaskInBoardCaches,
  removeOptimisticTaskFromBoardCaches,
} from '@tuturuuu/utils/task-helper';
import type React from 'react';
import { getActiveInstantBoardSync } from '../../../instant-sync/instant-board-sync-context';
import type { BoardBroadcastFn } from '../../board-broadcast-context';
import { dispatchTaskSoundCue } from '../../task-sound-effects';
import type {
  PendingRelationship,
  PendingTaskRelationships,
} from '../types/pending-relationship';
import { clearDraft, getDraftStorageKey, loadDraft, saveDraft } from '../utils';
import {
  getLegacyPendingTaskRelationships,
  withTaskCreateRelations,
} from './optimistic-task-creation';
import {
  shouldChunkTaskDescriptionPayload,
  updateWorkspaceTask,
  updateWorkspaceTaskDescription,
} from './task-api';
import {
  applyPendingRelationshipSummary,
  persistPendingTaskRelationships,
} from './task-create-relationships';
import { fetchCurrentUserIdentity } from '@tuturuuu/ui/hooks/use-current-user-identity';

/** Recovery record for one create submission (form snapshot, confirmed row). */
export interface TaskCreateDraftStore {
  load: () => any | null;
  save: (draft: any) => void;
  clear: () => void;
}

export function boardTaskDraftStore(storageKey: string): TaskCreateDraftStore {
  return {
    load: () => loadDraft(storageKey),
    save: (draft) => saveDraft(storageKey, draft),
    clear: () => clearDraft(storageKey),
  };
}

export async function handleCreateTask({
  wsId,
  failureDescription,
  name,
  descriptionString,
  descriptionYjsState,
  priority,
  startDate,
  endDate,
  selectedListId,
  estimationPoints,
  selectedLabels,
  selectedAssignees,
  selectedProjects,
  totalDuration,
  isSplittable,
  minSplitDurationMinutes,
  maxSplitDurationMinutes,
  calendarHours,
  autoSchedule,
  parentTaskId,
  pendingRelationship,
  pendingTaskRelationships,
  isPersonalWorkspace,
  user,
  userTaskSettings,
  createMultiple,
  boardId,
  broadcast,
  queryClient,
  toast,
  onUpdate,
  onClose,
  setIsLoading,
  setIsSaving,
  setName,
  setDescription,
  setPriority,
  setStartDate,
  setEndDate,
  setEstimationPoints,
  setSelectedLabels,
  setSelectedAssignees,
  setSelectedProjects,
  draftStore,
  closeImmediately = false,
  onFailure,
  shouldRefetchBoardTasks,
}: {
  wsId: string;
  failureDescription?: (error?: string) => string;
  name: string;
  descriptionString: string | null;
  descriptionYjsState: number[] | null;
  priority: 'critical' | 'high' | 'low' | 'normal' | null;
  startDate: Date | undefined;
  endDate: Date | undefined;
  selectedListId: string;
  estimationPoints: number | null | undefined;
  selectedLabels: Array<{
    id: string;
    name?: string;
    color?: string;
    created_at?: string;
  }>;
  selectedAssignees: Array<{
    id: string;
    user_id?: string | null;
    display_name?: string | null;
    avatar_url?: string | null;
  }>;
  selectedProjects: Array<{ id: string; name?: string; status?: string }>;
  totalDuration: number | null;
  isSplittable: boolean;
  minSplitDurationMinutes: number | null;
  maxSplitDurationMinutes: number | null;
  calendarHours: CalendarHoursType | null;
  autoSchedule: boolean;
  parentTaskId?: string;
  pendingRelationship?: PendingRelationship;
  pendingTaskRelationships?: PendingTaskRelationships;
  isPersonalWorkspace: boolean;
  user: {
    id: string;
    display_name?: string | null;
    avatar_url?: string | null;
  } | null;
  userTaskSettings?: { task_auto_assign_to_self: boolean };
  createMultiple: boolean;
  boardId: string;
  broadcast: BoardBroadcastFn | null;
  queryClient: QueryClient;
  toast: typeof notifySave;
  onUpdate: () => void;
  onClose: () => void;
  setIsLoading: (loading: boolean) => void;
  setIsSaving: (saving: boolean) => void;
  setName: React.Dispatch<React.SetStateAction<string>>;
  setDescription: React.Dispatch<React.SetStateAction<JSONContent | null>>;
  setPriority: React.Dispatch<
    React.SetStateAction<'critical' | 'high' | 'low' | 'normal' | null>
  >;
  setStartDate: React.Dispatch<React.SetStateAction<Date | undefined>>;
  setEndDate: React.Dispatch<React.SetStateAction<Date | undefined>>;
  setEstimationPoints: React.Dispatch<
    React.SetStateAction<number | null | undefined>
  >;
  setSelectedLabels: React.Dispatch<
    React.SetStateAction<
      Array<{ id: string; name: string; color: string; created_at: string }>
    >
  >;
  setSelectedAssignees: React.Dispatch<
    React.SetStateAction<
      Array<{
        id: string;
        user_id?: string | null;
        display_name?: string | null;
        avatar_url?: string | null;
      }>
    >
  >;
  setSelectedProjects: React.Dispatch<
    React.SetStateAction<Array<{ id: string; name: string }>>
  >;
  /** Defaults to the board draft in local storage. */
  draftStore?: TaskCreateDraftStore;
  /** Close (or reset for create-multiple) once the optimistic card is shown. */
  closeImmediately?: boolean;
  /** Replaces the default failure toast. */
  onFailure?: (error: unknown) => void;
  /** Whether the settled create may refetch the board task lists. */
  shouldRefetchBoardTasks?: () => boolean;
}) {
  const normalizedPendingRelationships =
    pendingTaskRelationships ??
    getLegacyPendingTaskRelationships(parentTaskId, pendingRelationship);
  const optimisticAssignees =
    selectedAssignees.length === 0 &&
    userTaskSettings?.task_auto_assign_to_self &&
    user &&
    !isPersonalWorkspace
      ? [
          {
            id: user.id,
            user_id: user.id,
            display_name: user.display_name,
            avatar_url: user.avatar_url,
          },
        ]
      : selectedAssignees;
  const optimisticTask = {
    ...(createOptimisticTask(
      withTaskCreateRelations(
        {
          name: name.trim(),
          description: descriptionString || '',
          priority,
          start_date: startDate?.toISOString(),
          end_date: endDate?.toISOString(),
          estimation_points: estimationPoints ?? null,
          list_id: selectedListId,
        },
        {
          pendingTaskRelationships: normalizedPendingRelationships,
          selectedAssignees: optimisticAssignees,
          selectedLabels,
          selectedProjects,
        }
      )
    ) as Task & { _localMutationAt?: number }),
    _localMutationAt: Date.now(),
  } as Task;
  const draft = draftStore ?? boardTaskDraftStore(getDraftStorageKey(boardId));
  const recoveryDraft = draft.load();
  let persistedTask: Task | null =
    recoveryDraft?.persistedWorkspaceId === wsId
      ? (recoveryDraft.persistedTask ?? null)
      : null;

  // Instant sync pilot: the optimistic row lives in a TanStack DB transaction
  // that rolls back by itself; otherwise it is written into the query cache.
  const instantSync = getActiveInstantBoardSync(boardId);
  if (!instantSync) {
    insertOptimisticTaskIntoBoardCaches(queryClient, boardId, optimisticTask);
  }

  const resetFormAfterSubmit = () => {
    setName('');
    setDescription(null);
    if (createMultiple) {
      setTimeout(() => {
        document
          .querySelector<HTMLInputElement>('input[data-task-name-input]')
          ?.focus();
      }, 0);
      return;
    }
    setPriority(null);
    setStartDate(undefined);
    setEndDate(undefined);
    setEstimationPoints(null);
    setSelectedLabels([]);
    setSelectedAssignees([]);
    setSelectedProjects([]);
    onClose();
  };
  if (closeImmediately) resetFormAfterSubmit();

  try {
    let desiredAssignees = [...selectedAssignees];
    const wantsSelfAssignment =
      desiredAssignees.length === 0 &&
      Boolean(userTaskSettings?.task_auto_assign_to_self) &&
      !isPersonalWorkspace;
    // Look the user up only when self-assignment applies; a failed lookup
    // creates the task without it.
    const resolvedUserId = wantsSelfAssignment
      ? (user?.id ?? (await fetchCurrentUserIdentity().catch(() => null))?.id)
      : undefined;
    if (wantsSelfAssignment && resolvedUserId) {
      desiredAssignees = [
        {
          id: resolvedUserId,
          user_id: resolvedUserId,
        },
      ];
    }

    const createDescriptionPayload = {
      description: descriptionString || '',
      description_yjs_state: descriptionYjsState ?? undefined,
    };
    const shouldDeferDescription = shouldChunkTaskDescriptionPayload(
      createDescriptionPayload
    );

    const taskData: Partial<Task> = {
      name: name.trim(),
      description: shouldDeferDescription ? '' : descriptionString || '',
      priority: priority,
      start_date: startDate ? startDate.toISOString() : undefined,
      end_date: endDate ? endDate.toISOString() : undefined,
      estimation_points: estimationPoints ?? null,
      // IMPORTANT: scheduling settings are personal and stored separately
      // (task_user_scheduling_settings). Do not persist them to the shared task row.
    };
    const createPayload = {
      ...taskData,
      description_yjs_state: shouldDeferDescription
        ? undefined
        : (descriptionYjsState ?? undefined),
      label_ids: selectedLabels.map((label) => label.id),
      assignee_ids: desiredAssignees
        .map((assignee) => assignee.user_id || assignee.id)
        .filter((assigneeId): assigneeId is string => !!assigneeId),
      project_ids: selectedProjects.map((project) => project.id),
    };
    const resumingTask = !!persistedTask;
    const newTask =
      persistedTask ??
      (instantSync
        ? await instantSync.actions.createTask(selectedListId, {
            ...optimisticTask,
            ...createPayload,
            name: name.trim(),
          })
        : await createTask(wsId, selectedListId, createPayload));
    if (!newTask?.id) throw new Error();
    if (persistedTask) {
      await updateWorkspaceTask(wsId, newTask.id, {
        name: name.trim(),
        priority,
        start_date: startDate?.toISOString() ?? null,
        end_date: endDate?.toISOString() ?? null,
        estimation_points: estimationPoints ?? null,
        list_id: selectedListId,
        label_ids: createPayload.label_ids,
        assignee_ids: createPayload.assignee_ids,
        project_ids: createPayload.project_ids,
      });
      Object.assign(newTask, taskData, { list_id: selectedListId });
    }
    // These associations are confirmed by the create/update request. Dependency
    // edges are saved separately, so do not promote their pending summary here.
    const confirmedRelations = withTaskCreateRelations(newTask, {
      pendingTaskRelationships: normalizedPendingRelationships,
      selectedAssignees: desiredAssignees,
      selectedLabels,
      selectedProjects,
    });
    Object.assign(newTask, {
      assignees: confirmedRelations.assignees,
      labels: confirmedRelations.labels,
      projects: confirmedRelations.projects,
    });
    persistedTask = newTask;
    // Keep the confirmed row identity across a reload during follow-up writes.
    draft.save({
      ...draft.load(),
      persistedTask,
      persistedWorkspaceId: wsId,
    });
    reconcileOptimisticTaskInBoardCaches(
      queryClient,
      boardId,
      optimisticTask.id,
      {
        ...withTaskCreateRelations(newTask, {
          pendingTaskRelationships: normalizedPendingRelationships,
          selectedAssignees: desiredAssignees,
          selectedLabels,
          selectedProjects,
        }),
        _isOptimistic: true,
      } as Task
    );

    if (shouldDeferDescription || resumingTask) {
      await updateWorkspaceTaskDescription(wsId, newTask.id, {
        description: descriptionString,
        description_yjs_state: descriptionYjsState,
      });
      newTask.description = descriptionString ?? undefined;
    }

    // Save per-user scheduling settings for the creator (if any were provided)
    const hasAnySchedulingValue =
      totalDuration != null ||
      calendarHours != null ||
      autoSchedule === true ||
      isSplittable === true ||
      minSplitDurationMinutes != null ||
      maxSplitDurationMinutes != null;

    if (hasAnySchedulingValue || resumingTask) {
      await updateCurrentUserTaskSchedulingSettings(newTask.id, {
        total_duration: totalDuration,
        is_splittable: isSplittable,
        min_split_duration_minutes: minSplitDurationMinutes,
        max_split_duration_minutes: maxSplitDurationMinutes,
        calendar_hours: calendarHours ?? null,
        auto_schedule: autoSchedule,
      });
    }

    const affectedRelationshipTaskIds = await persistPendingTaskRelationships(
      wsId,
      newTask.id,
      normalizedPendingRelationships,
      queryClient,
      {
        confirmed: draft.load()?.confirmedRelationships ?? [],
        save: (confirmedRelationships) =>
          draft.save({ ...draft.load(), confirmedRelationships }),
      }
    );

    const createdTaskWithRelations = withTaskCreateRelations(newTask, {
      pendingTaskRelationships: normalizedPendingRelationships,
      selectedAssignees: desiredAssignees,
      selectedLabels,
      selectedProjects,
    });

    const locallyCreatedTask = {
      ...(createdTaskWithRelations as Task & { _localMutationAt?: number }),
      _localMutationAt: Date.now(),
    } as Task;

    reconcileOptimisticTaskInBoardCaches(
      queryClient,
      boardId,
      optimisticTask.id,
      locallyCreatedTask
    );
    applyPendingRelationshipSummary({
      boardId,
      newTaskId: newTask.id,
      queryClient,
      pendingTaskRelationships: normalizedPendingRelationships,
    });
    // Another optimistic create on this board would vanish during a list
    // refetch; the last create to settle refreshes the lists.
    const refetchBoardTasks = shouldRefetchBoardTasks?.() ?? true;
    await Promise.all([
      refetchBoardTasks &&
        queryClient.invalidateQueries({ queryKey: ['tasks', boardId] }),
      refetchBoardTasks &&
        queryClient.invalidateQueries({ queryKey: ['tasks-full', boardId] }),
      queryClient.invalidateQueries({
        queryKey: ['task-list-counts', boardId],
      }),
      queryClient.invalidateQueries({ queryKey: ['time-tracking-data'] }),
    ]);

    // Broadcast the new task to other clients
    broadcast?.('task:upsert', { task: createdTaskWithRelations });
    const hasRelations =
      (createdTaskWithRelations.labels?.length ?? 0) > 0 ||
      (createdTaskWithRelations.assignees?.length ?? 0) > 0 ||
      (createdTaskWithRelations.projects?.length ?? 0) > 0;
    if (hasRelations) {
      broadcast?.('task:relations-changed', { taskId: newTask.id });
    }
    if (affectedRelationshipTaskIds.length > 0) {
      broadcast?.('task:deps-changed', {
        taskIds: affectedRelationshipTaskIds,
      });
    }

    // The optimistic card is the confirmation for an immediately closed form.
    if (!closeImmediately) {
      toast({
        title: normalizedPendingRelationships.parentTask
          ? 'Sub-task created'
          : 'Task created',
        description: normalizedPendingRelationships.parentTask
          ? 'New sub-task added.'
          : 'New task added.',
      });
    }
    dispatchTaskSoundCue('create');
    onUpdate();
    draft.clear();
    if (!closeImmediately) resetFormAfterSubmit();
  } catch (error: unknown) {
    if (persistedTask) {
      draft.save({
        ...draft.load(),
        persistedTask,
        persistedWorkspaceId: wsId,
      });
      reconcileOptimisticTaskInBoardCaches(
        queryClient,
        boardId,
        optimisticTask.id,
        persistedTask
      );
    } else {
      removeOptimisticTaskFromBoardCaches(
        queryClient,
        boardId,
        optimisticTask.id
      );
    }
    console.error('Error creating task:', error);
    if (onFailure) {
      onFailure(error);
      return;
    }
    toast({
      title: 'Error creating task',
      description:
        failureDescription?.((error as Error).message) ??
        ((error as Error).message || 'Please try again later'),
      variant: 'destructive',
      duration: Number.POSITIVE_INFINITY,
    });
  } finally {
    // A closed form may already hold the next submission.
    if (!closeImmediately) {
      setIsLoading(false);
      setIsSaving(false);
    }
  }
}
