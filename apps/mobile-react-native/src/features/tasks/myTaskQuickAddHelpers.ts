import { getMessages, type Locale } from '../../l10n';
import type { CalendarDay } from '../../logic/tasks/board-detail';
import type { ScreenStatus } from '../../ui';
import {
  areCalendarDaysEqual,
  buildQuickAddCreatePayload,
  buildQuickAddEditPayload,
  parseQuickAddDueDay,
  type QuickAddBoardOption,
  type QuickAddCreatePayload,
  type QuickAddEditPayload,
  type QuickAddListOption,
  type QuickAddPickedDate,
  type QuickAddTaskEditable,
} from '../boards/boardTrashTypes';
import type { TaskPriority } from './types';

export type EditableField = 'title' | 'priority' | 'due';

export interface QuickAddDraft {
  readonly title: string;
  readonly priority: TaskPriority;
  readonly dueDay: CalendarDay | null;
  readonly dueDateLabel: string | null;
}

export const EMPTY_DRAFT: QuickAddDraft = {
  title: '',
  priority: null,
  dueDay: null,
  dueDateLabel: null,
};

export function draftsEqual(a: QuickAddDraft, b: QuickAddDraft): boolean {
  return (
    a.title === b.title &&
    a.priority === b.priority &&
    areCalendarDaysEqual(a.dueDay, b.dueDay) &&
    a.dueDateLabel === b.dueDateLabel
  );
}

export function buildSourceDraft(
  task: QuickAddTaskEditable | null,
  timeZone: string
): QuickAddDraft {
  if (!task) return EMPTY_DRAFT;
  const dueDay = parseQuickAddDueDay(task.endDateIso, timeZone);
  return {
    title: task.name ?? '',
    priority: task.priority,
    dueDay,
    dueDateLabel: dueDay !== null ? (task.endDateLabel ?? null) : null,
  };
}

export function mergeQuickAddDraft(
  prev: QuickAddDraft,
  sourceDraft: QuickAddDraft,
  touched: ReadonlySet<EditableField>
): QuickAddDraft {
  return {
    title: touched.has('title') ? prev.title : sourceDraft.title,
    priority: touched.has('priority') ? prev.priority : sourceDraft.priority,
    dueDay: touched.has('due') ? prev.dueDay : sourceDraft.dueDay,
    dueDateLabel: touched.has('due')
      ? prev.dueDateLabel
      : sourceDraft.dueDateLabel,
  };
}

export interface QuickAddScopeTransition {
  readonly nextTaskId: string | null;
  readonly resetNeeded: boolean;
  readonly isInitialLoadArrival: boolean;
  readonly isStaleScopeSameTask: boolean;
}

export function resolveQuickAddScopeTransition(params: {
  readonly scopeChanged: boolean;
  readonly workspaceChanged: boolean;
  readonly prevTaskId: string | null;
  readonly incomingTaskId: string | null;
  readonly wasVisible: boolean;
  readonly visible: boolean;
  readonly wasLoading: boolean;
  readonly status: ScreenStatus;
}): QuickAddScopeTransition {
  // Keep typed edits and edit identity during a transient empty loading reload.
  const isTransientEmptyReload =
    !params.scopeChanged &&
    !params.workspaceChanged &&
    params.wasVisible &&
    params.visible &&
    params.status === 'loading' &&
    params.incomingTaskId === null &&
    params.prevTaskId !== null;

  const nextTaskId = isTransientEmptyReload
    ? params.prevTaskId
    : params.incomingTaskId;
  const taskChanged = params.prevTaskId !== nextTaskId;
  const resetNeeded =
    params.scopeChanged || params.workspaceChanged || taskChanged;

  const isInitialLoadArrival =
    !params.scopeChanged &&
    !params.workspaceChanged &&
    params.wasLoading &&
    params.prevTaskId === null &&
    nextTaskId !== null;
  const isStaleScopeSameTask =
    (params.scopeChanged || params.workspaceChanged) &&
    !taskChanged &&
    nextTaskId !== null;

  return {
    nextTaskId,
    resetNeeded,
    isInitialLoadArrival,
    isStaleScopeSameTask,
  };
}

export interface QuickAddDerivedState {
  readonly trimmedTitle: string;
  readonly changeName: boolean;
  readonly changePriority: boolean;
  readonly changeDue: boolean;
  readonly hasEditDiff: boolean;
  readonly isDirty: boolean;
  readonly canSubmit: boolean;
}

export function computeQuickAddDerivedState(params: {
  readonly isEditing: boolean;
  readonly values: QuickAddDraft;
  readonly effectiveBaseline: QuickAddDraft;
  readonly selectedBoard: QuickAddBoardOption | null;
  readonly selectedListId: string | null;
  readonly selectedList: QuickAddListOption | null;
  readonly workspaceId: string;
  readonly isLocked: boolean;
  readonly isNoPermission: boolean;
  readonly editRefused: boolean;
  readonly status: ScreenStatus;
  readonly loadingLists: boolean;
  readonly failedLists: boolean;
  readonly hasOnEditTask: boolean;
  readonly hasOnCreateTask: boolean;
}): QuickAddDerivedState {
  const trimmedTitle = params.values.title.trim();
  const changeName = trimmedTitle !== params.effectiveBaseline.title.trim();
  const changePriority =
    params.values.priority !== params.effectiveBaseline.priority;
  const changeDue = !areCalendarDaysEqual(
    params.values.dueDay,
    params.effectiveBaseline.dueDay
  );
  const hasEditDiff =
    params.isEditing && (changeName || changePriority || changeDue);

  const isDirty = params.isEditing
    ? hasEditDiff
    : changeName ||
      params.selectedBoard !== null ||
      params.selectedListId !== null ||
      changePriority ||
      changeDue;

  const canSubmit =
    !params.isLocked &&
    !params.isNoPermission &&
    !params.editRefused &&
    params.status === 'ready' &&
    trimmedTitle.length > 0 &&
    (params.isEditing
      ? hasEditDiff && params.hasOnEditTask
      : params.selectedBoard !== null &&
        params.selectedBoard.wsId === params.workspaceId &&
        params.selectedList !== null &&
        params.selectedList.boardId === params.selectedBoard.id &&
        !params.loadingLists &&
        !params.failedLists &&
        params.hasOnCreateTask);

  return {
    trimmedTitle,
    changeName,
    changePriority,
    changeDue,
    hasEditDiff,
    isDirty,
    canSubmit,
  };
}

export type QuickAddSubmissionPlan =
  | { readonly kind: 'noop' }
  | { readonly kind: 'error'; readonly message: string }
  | {
      readonly kind: 'create';
      readonly payload: QuickAddCreatePayload;
      readonly savedDraft: QuickAddDraft;
    }
  | {
      readonly kind: 'edit';
      readonly payload: QuickAddEditPayload;
      readonly savedDraft: QuickAddDraft;
    };

export function prepareQuickAddSubmission(params: {
  readonly isLocked: boolean;
  readonly isNoPermission: boolean;
  readonly editRefused: boolean;
  readonly status: ScreenStatus;
  readonly isEditing: boolean;
  readonly trimmedTitle: string;
  readonly values: QuickAddDraft;
  readonly workspaceId: string;
  readonly timeZone: string;
  readonly locale: Locale;
  readonly selectedBoard: QuickAddBoardOption | null;
  readonly selectedList: QuickAddListOption | null;
  readonly effectiveTask: QuickAddTaskEditable | null;
  readonly hasEditDiff: boolean;
  readonly changeName: boolean;
  readonly changePriority: boolean;
  readonly changeDue: boolean;
  readonly hasOnCreateTask: boolean;
  readonly hasOnEditTask: boolean;
}): QuickAddSubmissionPlan {
  if (
    params.isLocked ||
    params.isNoPermission ||
    params.editRefused ||
    params.status !== 'ready' ||
    params.trimmedTitle.length === 0
  ) {
    return { kind: 'noop' };
  }

  const m = getMessages(params.locale);
  const savedDraft: QuickAddDraft = {
    title: params.trimmedTitle,
    priority: params.values.priority,
    dueDay: params.values.dueDay,
    dueDateLabel: params.values.dueDateLabel,
  };

  if (!params.isEditing) {
    if (
      !params.selectedBoard ||
      params.selectedBoard.wsId !== params.workspaceId
    ) {
      return { kind: 'error', message: m.boardTrashBoardRequired };
    }
    if (!params.selectedList || !params.hasOnCreateTask) {
      return { kind: 'noop' };
    }
    if (params.selectedList.boardId !== params.selectedBoard.id) {
      return { kind: 'error', message: m.boardTrashWrongBoardError };
    }
    const payload = buildQuickAddCreatePayload({
      board: params.selectedBoard,
      listId: params.selectedList.id,
      name: params.trimmedTitle,
      priority: params.values.priority,
      dueDay: params.values.dueDay,
      timeZone: params.timeZone,
    });
    return { kind: 'create', payload, savedDraft };
  }

  if (!params.effectiveTask || !params.hasEditDiff || !params.hasOnEditTask) {
    return { kind: 'noop' };
  }
  const payload = buildQuickAddEditPayload({
    task: params.effectiveTask,
    name: params.trimmedTitle,
    priority: params.values.priority,
    dueDay: params.values.dueDay,
    changeName: params.changeName,
    changePriority: params.changePriority,
    changeDue: params.changeDue,
    timeZone: params.timeZone,
  });
  return { kind: 'edit', payload, savedDraft };
}

export interface MyTaskQuickAddSheetProps {
  /** Required account + workspace scope key; changing it resets drafts, selection and closes sheets. */
  scopeKey: string;
  /** Active workspace ID; create mode only allows active boards in this workspace. */
  workspaceId: string;
  /** Required viewer IANA time zone (for example `Asia/Ho_Chi_Minh`); no default. */
  timeZone: string;
  visible: boolean;
  status?: ScreenStatus;
  offline?: boolean;
  locale?: Locale;
  /** When provided, the sheet edits this task instead of creating a new one. */
  task?: QuickAddTaskEditable | null;
  boards?: readonly QuickAddBoardOption[];
  boardsStatus?: ScreenStatus;
  boardsHasMore?: boolean;
  boardsLoadingMore?: boolean;
  boardsLoadMoreError?: string | null;
  onLoadMoreBoards?: () => void | Promise<void>;
  onRetryBoards?: () => void;
  onLoadBoardLists?: (
    boardId: string
  ) => readonly QuickAddListOption[] | Promise<readonly QuickAddListOption[]>;
  onPickDueDate?: (
    currentDueDateIso: string | null
  ) => QuickAddPickedDate | null | Promise<QuickAddPickedDate | null>;
  canCreate?: boolean;
  canEdit?: boolean;
  canChooseBoard?: boolean;
  onCreateTask?: (
    payload: QuickAddCreatePayload
  ) => boolean | void | Promise<boolean | void>;
  onEditTask?: (
    payload: QuickAddEditPayload
  ) => boolean | void | Promise<boolean | void>;
  onRetry?: () => void;
  errorDescription?: string;
  onClose: () => void;
}
