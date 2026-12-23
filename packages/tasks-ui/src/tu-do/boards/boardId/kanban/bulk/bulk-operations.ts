'use client';

import type { Task } from '@tuturuuu/types/primitives/Task';
import type { WorkspaceLabel } from '@tuturuuu/utils/task-helper';
import { useEffect } from 'react';
import {
  applyOptimisticTaskPatch,
  settleOptimisticTaskPatch,
} from '../../../../shared/task-cache-patches';
import {
  dispatchTaskSoundCue,
  type TaskSoundCue,
} from '../../../../shared/task-sound-effects';
import {
  useBulkClearAssignees,
  useBulkClearLabels,
  useBulkClearProjects,
  useBulkDeleteTasks,
} from './bulk-mutations-clear-delete';
import { nextBulkDeleteToastId } from './bulk-mutations-delete';
import {
  useBulkMoveToBoard,
  useBulkMoveToList,
  useBulkMoveToStatus,
} from './bulk-mutations-move';
import {
  useBulkAddAssignee,
  useBulkAddLabel,
  useBulkAddProject,
  useBulkRemoveAssignee,
  useBulkRemoveLabel,
  useBulkRemoveProject,
} from './bulk-mutations-relations';
import {
  useBulkUpdateCustomDueDate,
  useBulkUpdateDueDate,
  useBulkUpdateEstimation,
  useBulkUpdatePriority,
} from './bulk-mutations-updates';
import { useBulkOperationI18n } from './bulk-operation-i18n';
import type {
  BulkOperationsConfig,
  WorkspaceProject,
} from './bulk-operation-types';
import { getBulkTaskWorkspaceGroups } from './bulk-operation-utils';

function dispatchBulkTaskSoundCue(cue: TaskSoundCue, count: number) {
  dispatchTaskSoundCue({
    cue,
    count,
    intensity: count > 1 ? 1.2 : 1,
  });
}

export function useBulkOperations(config: BulkOperationsConfig) {
  const i18n = useBulkOperationI18n();

  const {
    queryClient,
    wsId,
    boardId,
    selectedTasks,
    columns,
    workspaceLabels = [],
    workspaceProjects = [],
    workspaceMembers = [],
    weekStartsOn = 0,
    setBulkWorking,
    clearSelection,
    setBulkDeleteOpen,
    broadcast,
  } = config;

  const priorityMutation = useBulkUpdatePriority(
    queryClient,
    wsId,
    boardId,
    broadcast,
    i18n
  );
  const estimationMutation = useBulkUpdateEstimation(
    queryClient,
    wsId,
    boardId,
    broadcast,
    i18n
  );
  const dueDateMutation = useBulkUpdateDueDate(
    queryClient,
    wsId,
    boardId,
    weekStartsOn,
    broadcast,
    i18n
  );
  const customDueDateMutation = useBulkUpdateCustomDueDate(
    queryClient,
    wsId,
    boardId,
    broadcast,
    i18n
  );
  const moveToListMutation = useBulkMoveToList(
    queryClient,
    wsId,
    boardId,
    columns,
    broadcast,
    i18n
  );
  const statusMutation = useBulkMoveToStatus(
    queryClient,
    wsId,
    boardId,
    columns,
    broadcast,
    i18n
  );
  const addLabelMutation = useBulkAddLabel(
    queryClient,
    wsId,
    boardId,
    workspaceLabels,
    broadcast,
    i18n
  );
  const removeLabelMutation = useBulkRemoveLabel(
    queryClient,
    wsId,
    boardId,
    workspaceLabels,
    broadcast,
    i18n
  );
  const addProjectMutation = useBulkAddProject(
    queryClient,
    wsId,
    boardId,
    workspaceProjects,
    broadcast,
    i18n
  );
  const removeProjectMutation = useBulkRemoveProject(
    queryClient,
    wsId,
    boardId,
    workspaceProjects,
    broadcast,
    i18n
  );
  const addAssigneeMutation = useBulkAddAssignee(
    queryClient,
    wsId,
    boardId,
    workspaceMembers,
    broadcast,
    i18n
  );
  const removeAssigneeMutation = useBulkRemoveAssignee(
    queryClient,
    wsId,
    boardId,
    broadcast,
    i18n
  );
  const clearLabelsMutation = useBulkClearLabels(
    queryClient,
    wsId,
    boardId,
    broadcast,
    i18n
  );
  const clearProjectsMutation = useBulkClearProjects(
    queryClient,
    wsId,
    boardId,
    broadcast,
    i18n
  );
  const clearAssigneesMutation = useBulkClearAssignees(
    queryClient,
    wsId,
    boardId,
    broadcast,
    i18n
  );
  const deleteMutation = useBulkDeleteTasks(
    queryClient,
    wsId,
    boardId,
    clearSelection,
    setBulkDeleteOpen,
    broadcast,
    i18n
  );
  const moveToBoardMutation = useBulkMoveToBoard(
    queryClient,
    wsId,
    boardId,
    broadcast,
    i18n
  );

  const isAnyMutationPending =
    priorityMutation.isPending ||
    estimationMutation.isPending ||
    dueDateMutation.isPending ||
    customDueDateMutation.isPending ||
    moveToListMutation.isPending ||
    statusMutation.isPending ||
    addLabelMutation.isPending ||
    removeLabelMutation.isPending ||
    addProjectMutation.isPending ||
    removeProjectMutation.isPending ||
    addAssigneeMutation.isPending ||
    removeAssigneeMutation.isPending ||
    clearLabelsMutation.isPending ||
    clearProjectsMutation.isPending ||
    clearAssigneesMutation.isPending ||
    deleteMutation.isPending ||
    moveToBoardMutation.isPending;

  useEffect(() => {
    setBulkWorking(isAnyMutationPending);
  }, [isAnyMutationPending, setBulkWorking]);

  function getListIdByStatus(status: 'done' | 'closed'): string | null {
    const list = columns.find((c) => c.status === status);
    return list ? String(list.id) : null;
  }

  async function runPendingMetadataMutation<T>(
    taskIds: string[],
    operation: () => Promise<T>
  ) {
    const mutationId = applyOptimisticTaskPatch({
      queryClient,
      boardId,
      taskIds,
      updater: (task) => task,
    });

    try {
      return await operation();
    } finally {
      settleOptimisticTaskPatch({
        queryClient,
        boardId,
        taskIds,
        mutationId,
      });
    }
  }

  return {
    bulkUpdatePriority: async (priority: Task['priority'] | null) => {
      const taskIds = Array.from(selectedTasks);
      if (!taskIds.length) return;
      await runPendingMetadataMutation(taskIds, () =>
        priorityMutation.mutateAsync({ priority, taskIds })
      );
      dispatchBulkTaskSoundCue('update', taskIds.length);
    },
    bulkUpdateEstimation: async (points: number | null) => {
      const taskIds = Array.from(selectedTasks);
      if (!taskIds.length) return;
      await runPendingMetadataMutation(taskIds, () =>
        estimationMutation.mutateAsync({ points, taskIds })
      );
      dispatchBulkTaskSoundCue('update', taskIds.length);
    },
    bulkUpdateDueDate: async (
      preset: 'today' | 'tomorrow' | 'this_week' | 'next_week' | 'clear'
    ) => {
      const taskIds = Array.from(selectedTasks);
      if (!taskIds.length) return;
      await runPendingMetadataMutation(taskIds, () =>
        dueDateMutation.mutateAsync({ preset, taskIds })
      );
      dispatchBulkTaskSoundCue('update', taskIds.length);
    },
    bulkUpdateCustomDueDate: async (date: Date | null) => {
      const taskIds = Array.from(selectedTasks);
      if (!taskIds.length) return;
      await runPendingMetadataMutation(taskIds, () =>
        customDueDateMutation.mutateAsync({ date, taskIds })
      );
      dispatchBulkTaskSoundCue('update', taskIds.length);
    },
    bulkMoveToList: async (listId: string, listName: string) => {
      const taskIds = Array.from(selectedTasks);
      if (!taskIds.length) return;
      await moveToListMutation.mutateAsync({ listId, listName, taskIds });
      dispatchBulkTaskSoundCue('move', taskIds.length);
    },
    bulkMoveToStatus: async (status: 'done' | 'closed') => {
      const taskIds = Array.from(selectedTasks);
      if (!taskIds.length) return;
      const listId = getListIdByStatus(status);
      if (!listId) return;
      await statusMutation.mutateAsync({ status, taskIds });
      dispatchBulkTaskSoundCue('complete', taskIds.length);
    },
    bulkAddLabel: async (labelId: string, created?: WorkspaceLabel) => {
      const taskIds = Array.from(selectedTasks);
      if (!taskIds.length) return;
      await runPendingMetadataMutation(taskIds, () =>
        addLabelMutation.mutateAsync({ labelId, taskIds, created })
      );
      dispatchBulkTaskSoundCue('update', taskIds.length);
    },
    bulkRemoveLabel: async (labelId: string) => {
      const taskIds = Array.from(selectedTasks);
      if (!taskIds.length) return;
      await runPendingMetadataMutation(taskIds, () =>
        removeLabelMutation.mutateAsync({ labelId, taskIds })
      );
      dispatchBulkTaskSoundCue('update', taskIds.length);
    },
    bulkAddProject: async (projectId: string, created?: WorkspaceProject) => {
      const taskIds = Array.from(selectedTasks);
      if (!taskIds.length) return;
      await runPendingMetadataMutation(taskIds, () =>
        addProjectMutation.mutateAsync({ projectId, taskIds, created })
      );
      dispatchBulkTaskSoundCue('update', taskIds.length);
    },
    bulkRemoveProject: async (projectId: string) => {
      const taskIds = Array.from(selectedTasks);
      if (!taskIds.length) return;
      await runPendingMetadataMutation(taskIds, () =>
        removeProjectMutation.mutateAsync({ projectId, taskIds })
      );
      dispatchBulkTaskSoundCue('update', taskIds.length);
    },
    bulkAddAssignee: async (assigneeId: string) => {
      const taskIds = Array.from(selectedTasks);
      if (!taskIds.length) return;
      await runPendingMetadataMutation(taskIds, () =>
        addAssigneeMutation.mutateAsync({ assigneeId, taskIds })
      );
      dispatchBulkTaskSoundCue('update', taskIds.length);
    },
    bulkRemoveAssignee: async (assigneeId: string) => {
      const taskIds = Array.from(selectedTasks);
      if (!taskIds.length) return;
      await runPendingMetadataMutation(taskIds, () =>
        removeAssigneeMutation.mutateAsync({ assigneeId, taskIds })
      );
      dispatchBulkTaskSoundCue('update', taskIds.length);
    },
    bulkClearLabels: async () => {
      const taskIds = Array.from(selectedTasks);
      if (!taskIds.length) return;
      await runPendingMetadataMutation(taskIds, () =>
        clearLabelsMutation.mutateAsync({ taskIds })
      );
      dispatchBulkTaskSoundCue('update', taskIds.length);
    },
    bulkClearProjects: async () => {
      const taskIds = Array.from(selectedTasks);
      if (!taskIds.length) return;
      await runPendingMetadataMutation(taskIds, () =>
        clearProjectsMutation.mutateAsync({ taskIds })
      );
      dispatchBulkTaskSoundCue('update', taskIds.length);
    },
    bulkClearAssignees: async () => {
      const taskIds = Array.from(selectedTasks);
      if (!taskIds.length) return;
      await runPendingMetadataMutation(taskIds, () =>
        clearAssigneesMutation.mutateAsync({ taskIds })
      );
      dispatchBulkTaskSoundCue('update', taskIds.length);
    },
    bulkDeleteTasks: async () => {
      const taskIds = Array.from(selectedTasks);
      if (!taskIds.length) return;
      const workspaceGroups = getBulkTaskWorkspaceGroups({
        queryClient,
        boardId,
        defaultWorkspaceId: wsId,
        taskIds,
      });
      await deleteMutation.mutateAsync({
        taskIds,
        workspaceGroups,
        toastId: nextBulkDeleteToastId(),
      });
      dispatchBulkTaskSoundCue('delete', taskIds.length);
    },
    bulkMoveToBoard: async (targetBoardId: string, targetListId: string) => {
      const taskIds = Array.from(selectedTasks);
      if (!taskIds.length) return;
      await moveToBoardMutation.mutateAsync({
        targetBoardId,
        targetListId,
        taskIds,
      });
      dispatchBulkTaskSoundCue('move', taskIds.length);
    },
    getListIdByStatus,
  };
}

export function createBulkOperations(_config: BulkOperationsConfig): never {
  throw new Error(
    'createBulkOperations is deprecated. Use useBulkOperations hook instead.'
  );
}
