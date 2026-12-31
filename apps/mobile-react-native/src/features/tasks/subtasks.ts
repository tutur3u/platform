import type { Locale } from '../../l10n';
import { subtaskMessages } from './subtaskMessages';

export interface LinkedTask {
  id: string;
  name: string;
  completed?: boolean | null;
  board_id?: string | null;
  board_name?: string | null;
  display_number?: number | null;
  ticket_prefix?: string | null;
}

export interface TaskFamily {
  parentTask: LinkedTask | null;
  childTasks: readonly LinkedTask[];
}

export interface SubtaskProgress {
  completed: number;
  total: number;
}

export function subtaskProgress(
  children: readonly LinkedTask[]
): SubtaskProgress {
  return {
    completed: children.filter((child) => child.completed === true).length,
    total: children.length,
  };
}

export function progressLabel(locale: Locale, progress?: SubtaskProgress) {
  if (!progress?.total) return undefined;
  return `${subtaskMessages[locale].title} ${progress.completed}/${progress.total}`;
}

export type SubtaskChange =
  | { action: 'attach' | 'detach'; childId: string }
  | { action: 'complete'; childId: string; completed: boolean };

export interface SubtaskDetail extends TaskFamily {
  taskId: string;
  /** Existing active tasks from this workspace with no parent. */
  candidates?: readonly LinkedTask[];
  canEdit?: (id: string) => boolean;
  onChange?: (change: SubtaskChange) => Promise<void>;
  /** False where a detached task could not be attached again. */
  canDetach?: boolean;
  /** Left out where no subtask can be created. */
  create?: {
    readonly title: string;
    readonly busy: boolean;
    readonly onChangeTitle: (title: string) => void;
    readonly onSubmit: () => void;
  };
}

export function attachableTasks(detail: SubtaskDetail) {
  const excluded = new Set([
    detail.taskId,
    detail.parentTask?.id,
    ...detail.childTasks.map((child) => child.id),
  ]);
  return (detail.candidates ?? []).filter(({ id }) => {
    if (!id || excluded.has(id) || !detail.canEdit?.(id)) return false;
    excluded.add(id);
    return true;
  });
}

interface Edge {
  source_task_id: string;
  target_task_id: string;
  type: 'parent_child';
}

type LinkRequest = (wsId: string, id: string, edge: Edge) => Promise<unknown>;

/** Bind the signed-in internal-api methods at the session boundary. */
export interface SubtaskClient {
  getWorkspaceTaskRelationships(wsId: string, id: string): Promise<TaskFamily>;
  createWorkspaceTaskRelationship: LinkRequest;
  deleteWorkspaceTaskRelationship: LinkRequest;
  updateWorkspaceTask(
    wsId: string,
    id: string,
    payload: { completed: boolean }
  ): Promise<unknown>;
}

export async function loadSubtasks(
  client: SubtaskClient,
  wsId: string,
  taskId: string,
  options?: {
    candidates: readonly LinkedTask[];
    canEdit: (id: string) => boolean;
    /** Reload both tasks, relationships and permissions, including on failure. */
    refresh: (wsId: string, ids: readonly string[]) => Promise<void>;
  }
): Promise<SubtaskDetail> {
  const { parentTask, childTasks } = await client.getWorkspaceTaskRelationships(
    wsId,
    taskId
  );
  const detail: SubtaskDetail = { taskId, parentTask, childTasks };
  if (!options) return detail;
  const { candidates, canEdit, refresh } = options;
  detail.candidates = candidates;
  detail.canEdit = canEdit;
  detail.onChange = async (change) => {
    const { childId } = change;
    if (!canEdit(taskId) || !canEdit(childId) || childId === taskId) {
      throw new Error('Task is read-only');
    }
    const edge: Edge = {
      source_task_id: taskId,
      target_task_id: childId,
      type: 'parent_child',
    };
    try {
      if (change.action === 'attach') {
        if (!attachableTasks(detail).some(({ id }) => id === childId)) {
          throw new Error('Invalid child');
        }
        const child = await client.getWorkspaceTaskRelationships(wsId, childId);
        if (child.parentTask) throw new Error('Task already has a parent');
        // Check ancestors before linking. The server arbitrates concurrent edits.
        const maxAncestorReads = 32;
        const seen = new Set([taskId, childId]);
        let ancestor: LinkedTask | null = parentTask;
        while (ancestor) {
          if (seen.has(ancestor.id)) throw new Error('Circular relationship');
          if (seen.size - 2 >= maxAncestorReads) {
            throw new Error('Cannot verify task ancestry');
          }
          seen.add(ancestor.id);
          const family = await client.getWorkspaceTaskRelationships(
            wsId,
            ancestor.id
          );
          ancestor = family.parentTask;
        }
        if (!canEdit(taskId) || !canEdit(childId)) {
          throw new Error('Task is read-only');
        }
        await client.createWorkspaceTaskRelationship(wsId, taskId, edge);
      } else {
        if (!childTasks.some(({ id }) => id === childId)) {
          throw new Error('Unknown child');
        }
        if (change.action === 'complete') {
          await client.updateWorkspaceTask(wsId, childId, {
            completed: change.completed,
          });
        } else {
          await client.deleteWorkspaceTaskRelationship(wsId, taskId, edge);
        }
      }
    } finally {
      await refresh(wsId, [taskId, childId]);
    }
  };
  return detail;
}
