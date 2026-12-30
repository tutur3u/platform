// Mirrors apps/mobile/lib/data/models/task_board_task.dart, task_board_detail.dart, task_label.dart, task_bulk.dart, task_external_link.dart, task_project_summary.dart, workspace_user_option.dart, and user_task.dart

import type {
  TaskBoardList,
  TaskBoardTask,
  TaskBoardTaskAssignee,
  TaskBoardTaskLabel,
} from '../board-detail';

export interface TaskRelationshipSummary {
  readonly parentTaskId: string | null;
  readonly childCount: number;
  readonly blockedByCount: number;
  readonly blockingCount: number;
  readonly relatedCount: number;
}

export interface TaskExternalLink {
  readonly kind: string;
  readonly url: string;
  readonly label: string | null;
}

export interface TaskVirtualAssignee {
  readonly key: string | null;
  readonly displayName: string | null;
  readonly position: number;
}

export interface WireTaskBoardTask extends TaskBoardTask {
  readonly relationshipSummary: TaskRelationshipSummary;
  readonly needsUser: boolean | null;
  readonly needsUserReason: string | null;
  readonly blockedReason: string | null;
  readonly externalLinks: readonly TaskExternalLink[];
  readonly fleetStatus: string | null;
  readonly externalKey: string | null;
  readonly updatedAt: Date | null;
  readonly legacyLastUpdate: Date | null;
  readonly virtualAssignees: readonly TaskVirtualAssignee[];
}

export interface TaskLabel {
  readonly id: string;
  readonly wsId: string;
  readonly name: string;
  readonly color: string;
  readonly createdAt: Date | null;
  readonly updatedAt: Date | null;
}

export interface WorkspaceUserOption {
  readonly id: string;
  readonly displayName: string;
  readonly fullName: string | null;
  readonly email: string | null;
  readonly avatarUrl: string | null;
}

export interface TaskProjectUserSummary {
  readonly id: string;
  readonly displayName: string;
  readonly avatarUrl: string | null;
}

export interface TaskProjectLinkedTask {
  readonly id: string;
  readonly name: string;
  readonly completedAt: Date | null;
  readonly priority: string | null;
  readonly listName: string | null;
}

export interface TaskProjectSummary {
  readonly id: string;
  readonly name: string;
  readonly description: string | null;
  readonly wsId: string;
  readonly creatorId: string;
  readonly leadId: string | null;
  readonly lead: TaskProjectUserSummary | null;
  readonly status: string | null;
  readonly priority: string | null;
  readonly healthStatus: string | null;
  readonly startDate: Date | null;
  readonly endDate: Date | null;
  readonly archived: boolean | null;
  readonly createdAt: Date;
  readonly updatedAt: Date | null;
  readonly tasksCount: number;
  readonly completedTasksCount: number;
  readonly linkedTasks: readonly TaskProjectLinkedTask[];
}

export interface TaskBoardDetail {
  readonly id: string;
  readonly wsId: string;
  readonly name: string | null;
  readonly icon: string | null;
  readonly ticketPrefix: string | null;
  readonly createdAt: Date | null;
  readonly archivedAt: Date | null;
  readonly deletedAt: Date | null;
  readonly estimationType: string | null;
  readonly extendedEstimation: boolean;
  readonly allowZeroEstimates: boolean;
  readonly countUnestimatedIssues: boolean;
  readonly lists: readonly TaskBoardList[];
  readonly tasks: readonly WireTaskBoardTask[];
  readonly labels: readonly TaskLabel[];
  readonly members: readonly WorkspaceUserOption[];
  readonly projects: readonly TaskProjectSummary[];
}

export interface TaskBulkTaskMeta {
  readonly listId: string | null;
  readonly completedAt: Date | null;
  readonly closedAt: Date | null;
}

export interface TaskBulkFailure {
  readonly taskId: string;
  readonly error: string;
}

export interface TaskBulkResult {
  readonly successCount: number;
  readonly failCount: number;
  readonly taskIds: readonly string[];
  readonly succeededTaskIds: readonly string[];
  readonly failures: readonly TaskBulkFailure[];
  readonly taskMetaById: Readonly<Record<string, TaskBulkTaskMeta>>;
  readonly queued: boolean;
}

export interface TaskWorkspaceInfo {
  readonly id: string;
  readonly name: string | null;
  readonly personal: boolean | null;
}

export interface TaskBoardInfo {
  readonly id: string;
  readonly name: string | null;
  readonly wsId: string | null;
  readonly workspace: TaskWorkspaceInfo | null;
}

export interface TaskListInfo {
  readonly id: string;
  readonly name: string | null;
  readonly status: string | null;
  readonly archived: boolean;
  readonly board: TaskBoardInfo | null;
}

export interface UserTask {
  readonly id: string;
  readonly name: string | null;
  readonly description: string | null;
  readonly priority: string | null;
  readonly startDate: Date | null;
  readonly endDate: Date | null;
  readonly listId: string | null;
  readonly createdAt: Date | null;
  readonly closedAt: Date | null;
  readonly deletedAt: Date | null;
  readonly completed: boolean | null;
  readonly assignees: readonly TaskBoardTaskAssignee[];
  readonly labels: readonly TaskBoardTaskLabel[];
  readonly list: TaskListInfo | null;
}
