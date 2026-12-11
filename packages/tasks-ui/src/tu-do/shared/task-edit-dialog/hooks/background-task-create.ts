'use client';

import { toast } from '@tuturuuu/ui/sonner';
import { clearDraft, hasDraftContent, loadDraft } from '../utils';
import {
  handleCreateTask,
  type TaskCreateDraftStore,
} from './create-task-with-recovery';
import { cancelPendingTaskDraftSaves } from './task-draft-save-session';

type HandleCreateTaskOptions = Parameters<typeof handleCreateTask>[0];

export interface TaskCreateFailureMessages {
  title: string;
  retry: string;
  description: (error?: string) => string;
}

export interface TaskCreateFailureNotice {
  title: string;
  description: string;
  retryLabel: string;
  onRetry: () => void;
}

export interface BackgroundTaskCreateOptions extends Omit<
  HandleCreateTaskOptions,
  | 'draftStore'
  | 'closeImmediately'
  | 'onFailure'
  | 'shouldRefetchBoardTasks'
  | 'failureDescription'
> {
  /** Board draft that holds the typed form content at submit time. */
  draftStorageKey: string;
  messages: TaskCreateFailureMessages;
  /**
   * Reopens the create form with a failed submission's content. Returns false
   * when no form can take it, in which case Retry saves it in the background.
   */
  reopenCreate?: (draft: any, listId: string) => boolean;
  notifyFailure?: (notice: TaskCreateFailureNotice) => void;
}

const inFlightCreates = new Map<string, string>();

/** Identifies a submission so a repeated submit cannot create a duplicate. */
export function getTaskCreateFingerprint({
  boardId,
  selectedListId,
  name,
  descriptionString,
}: Pick<
  HandleCreateTaskOptions,
  'boardId' | 'selectedListId' | 'name' | 'descriptionString'
>) {
  return JSON.stringify([
    boardId,
    selectedListId,
    name.trim(),
    descriptionString ?? '',
  ]);
}

export function isTaskCreateInFlight(fingerprint: string) {
  return inFlightCreates.has(fingerprint);
}

export function countInFlightTaskCreates(boardId: string) {
  let count = 0;
  for (const board of inFlightCreates.values()) {
    if (board === boardId) count += 1;
  }
  return count;
}

/** Keeps one submission's recovery record apart from the board draft. */
export function createMemoryTaskDraftStore(
  initial: any | null
): TaskCreateDraftStore {
  let draft = initial ? JSON.parse(JSON.stringify(initial)) : null;
  return {
    load: () => draft,
    save: (next) => {
      draft = next;
    },
    clear: () => {
      draft = null;
    },
  };
}

function notifyWithToast({
  title,
  description,
  retryLabel,
  onRetry,
}: TaskCreateFailureNotice) {
  toast.error(title, {
    description,
    duration: Number.POSITIVE_INFINITY,
    closeButton: true,
    action: { label: retryLabel, onClick: onRetry },
  });
}

const noop = () => {};

/** Form handlers for a retry that runs after the form has gone. */
const detachedFormHandlers = {
  createMultiple: false,
  onClose: noop,
  setIsLoading: noop,
  setIsSaving: noop,
  setName: noop,
  setDescription: noop,
  setPriority: noop,
  setStartDate: noop,
  setEndDate: noop,
  setEstimationPoints: noop,
  setSelectedLabels: noop,
  setSelectedAssignees: noop,
  setSelectedProjects: noop,
} satisfies Partial<HandleCreateTaskOptions>;

function runCreate(
  options: BackgroundTaskCreateOptions,
  store: TaskCreateDraftStore,
  fingerprint: string,
  attachedToForm: boolean
): Promise<boolean> {
  const {
    messages,
    reopenCreate,
    notifyFailure = notifyWithToast,
    ...createOptions
  } = options;
  let failed = false;

  const retry = () => {
    if (isTaskCreateInFlight(fingerprint)) return;
    if (reopenCreate?.(store.load(), options.selectedListId)) return;
    void runCreate(options, store, fingerprint, false);
  };

  inFlightCreates.set(fingerprint, options.boardId);
  return handleCreateTask({
    ...createOptions,
    ...(attachedToForm ? {} : detachedFormHandlers),
    draftStore: store,
    closeImmediately: true,
    shouldRefetchBoardTasks: () =>
      countInFlightTaskCreates(options.boardId) <= 1,
    onFailure: (error) => {
      failed = true;
      const message = error instanceof Error ? error.message : undefined;
      notifyFailure({
        title: messages.title,
        description: messages.description(message || undefined),
        retryLabel: messages.retry,
        onRetry: retry,
      });
    },
  })
    .catch((error: unknown) => {
      failed = true;
      console.error('Error creating task:', error);
    })
    .then(() => {
      inFlightCreates.delete(fingerprint);
      return !failed;
    });
}

/**
 * Shows the task at once, closes the form and saves in the background.
 * Returns null when the same submission is still saving.
 */
export function submitTaskCreateInBackground(
  options: BackgroundTaskCreateOptions
): Promise<boolean> | null {
  const fingerprint = getTaskCreateFingerprint(options);
  if (isTaskCreateInFlight(fingerprint)) return null;

  // The submission owns its typed content from here; the board draft is free
  // for the next task.
  const store = createMemoryTaskDraftStore(
    loadDraft(options.draftStorageKey) ?? {}
  );
  cancelPendingTaskDraftSaves(options.draftStorageKey);
  clearDraft(options.draftStorageKey);

  return runCreate(options, store, fingerprint, true);
}

/**
 * Puts a failed submission back into the board draft when the draft is empty
 * and no task form is open, so the reopened form restores it.
 */
export function restoreFailedTaskCreateDraft(
  draftStorageKey: string,
  draft: any
): boolean {
  if (!draft || !hasDraftContent(draft)) return false;
  if (hasDraftContent(loadDraft(draftStorageKey) ?? {})) return false;
  if (
    typeof document !== 'undefined' &&
    document.querySelector('input[data-task-name-input]')
  ) {
    return false;
  }
  try {
    localStorage.setItem(draftStorageKey, JSON.stringify(draft));
    return true;
  } catch {
    return false;
  }
}
