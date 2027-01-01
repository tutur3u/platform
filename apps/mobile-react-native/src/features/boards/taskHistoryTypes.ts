import type { ScreenStatus } from '../../ui';
import type { TaskPriority } from '../tasks/types';

export type TaskHistorySectionStatus = ScreenStatus;

/**
 * Failure kinds matching Flutter's `CollabFailure` so every refusal or
 * network error maps to the exact localized reason.
 */
export type TaskHistoryFailureKind =
  | 'offline'
  | 'forbidden'
  | 'not_found'
  | 'invalid'
  | 'other';

export type TaskHistoryActionResult =
  | { readonly ok: true }
  | {
      readonly ok: false;
      readonly reason: TaskHistoryFailureKind;
      readonly message?: string;
      /** The newer text of a comment, where `message` says there is one. */
      readonly currentBody?: string;
    };

export type TaskHistoryActionReturn =
  | void
  | TaskHistoryActionResult
  | Promise<void | TaskHistoryActionResult>;

export interface TaskHistoryPerson {
  readonly id: string;
  readonly displayName?: string | null;
  readonly avatarUrl?: string | null;
}

export interface TaskComment {
  readonly id: string;
  readonly body: string;
  readonly author?: TaskHistoryPerson | null;
  readonly externalAuthor?: string | null;
  readonly externalUrl?: string | null;
  readonly createdAt?: string | null;
  readonly editedAt?: string | null;
}

/** Link kinds in web and Flutter display order. */
export type TaskLinkKind =
  | 'pullRequest'
  | 'commit'
  | 'ciRun'
  | 'issue'
  | 'doc'
  | 'url';

export const TASK_LINK_KIND_ORDER: readonly TaskLinkKind[] = [
  'pullRequest',
  'commit',
  'ciRun',
  'issue',
  'doc',
  'url',
];

export type TaskLinkState =
  | 'open'
  | 'closed'
  | 'merged'
  | 'draft'
  | 'success'
  | 'failure'
  | 'pending'
  | 'cancelled';

export interface TaskLink {
  /** Null or omitted for legacy `task_resources` entries that cannot be removed here. */
  readonly id?: string | null;
  readonly url: string;
  readonly kind: TaskLinkKind | (string & {});
  readonly legacy?: boolean;
  readonly externalId?: string | null;
  readonly title?: string | null;
  readonly state?: TaskLinkState | null;
}

export interface TaskTimelineEvent {
  readonly id: string;
  readonly type: string;
  readonly at?: string | null;
  readonly actor?: TaskHistoryPerson | null;
  readonly externalActor?: string | null;
  readonly fieldName?: string | null;
  readonly oldValue?: unknown;
  readonly newValue?: unknown;
  readonly metadata?: Readonly<Record<string, unknown>>;
  readonly comment?: TaskComment | null;
}

/** Fields the revert route restores, in web and Flutter order. */
export type TaskRevertField =
  | 'name'
  | 'description'
  | 'priority'
  | 'startDate'
  | 'endDate'
  | 'estimationPoints'
  | 'listId'
  | 'completed'
  | 'assignees'
  | 'labels'
  | 'projects';

export type TaskRevertWireField =
  | 'name'
  | 'description'
  | 'priority'
  | 'start_date'
  | 'end_date'
  | 'estimation_points'
  | 'list_id'
  | 'completed'
  | 'assignees'
  | 'labels'
  | 'projects';

export const TASK_REVERT_FIELD_ORDER: readonly TaskRevertField[] = [
  'name',
  'description',
  'priority',
  'startDate',
  'endDate',
  'estimationPoints',
  'listId',
  'completed',
  'assignees',
  'labels',
  'projects',
];

export const TASK_REVERT_FIELD_WIRE: Readonly<
  Record<TaskRevertField, TaskRevertWireField>
> = {
  name: 'name',
  description: 'description',
  priority: 'priority',
  startDate: 'start_date',
  endDate: 'end_date',
  estimationPoints: 'estimation_points',
  listId: 'list_id',
  completed: 'completed',
  assignees: 'assignees',
  labels: 'labels',
  projects: 'projects',
};

export interface TaskSnapshotEntity {
  readonly id: string;
  readonly name?: string | null;
}

export interface TaskSnapshot {
  readonly name?: string | null;
  /** Rich-text JSON document, JSON string, plain text, or null. */
  readonly description?: unknown;
  readonly priority?: string | null;
  readonly startDate?: string | null;
  readonly endDate?: string | null;
  readonly estimationPoints?: number | null;
  readonly listId?: string | null;
  readonly listName?: string | null;
  readonly completed?: boolean;
  readonly assignees?: readonly TaskSnapshotEntity[];
  readonly labels?: readonly TaskSnapshotEntity[];
  readonly projects?: readonly TaskSnapshotEntity[];
}

/** Current task fields compared against a snapshot before reverting. */
export interface TaskRevertCurrentState {
  readonly id: string;
  readonly name?: string | null;
  readonly description?: unknown;
  readonly priority?: TaskPriority | (string & {}) | null;
  readonly startDate?: string | null;
  readonly startDateLabel?: string | null;
  readonly endDate?: string | null;
  readonly endDateLabel?: string | null;
  readonly estimationPoints?: number | null;
  readonly listId?: string | null;
  readonly listName?: string | null;
  readonly completed?: boolean | null;
  readonly completedAt?: string | null;
  readonly assignees?: readonly TaskSnapshotEntity[];
  readonly labels?: readonly TaskSnapshotEntity[];
  readonly projects?: readonly TaskSnapshotEntity[];
}

export interface TaskRevertFieldDiff {
  readonly field: TaskRevertField;
  readonly wireField: TaskRevertWireField;
  readonly label: string;
  readonly fromValue: string;
  readonly toValue: string;
}

export interface OpenableLinkInfo {
  readonly scheme: 'https';
  readonly host: string;
  readonly href: string;
}
