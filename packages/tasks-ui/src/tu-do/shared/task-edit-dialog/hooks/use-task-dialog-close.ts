'use client';

import { useCallback, useRef } from 'react';
import type { PendingRelationship } from '../types/pending-relationship';
import { clearDraft } from '../utils';
import {
  cancelPendingTaskDraftSaves,
  isTaskDraftSaving,
} from './task-draft-save-session';

/** How long a close waits on its saves before it gives the edit back. */
export const CLOSE_SAVE_TIMEOUT_MS = 15_000;

/**
 * Save passes a close makes when edits keep arriving during each one; after
 * that the edit is given back.
 */
export const CLOSE_SAVE_ROUNDS = 3;

/** Resolves `'timeout'` when `promise` has not settled within `ms`. */
export function settleWithin<T>(promise: Promise<T>, ms: number) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<'timeout'>((resolve) => {
    timer = setTimeout(() => resolve('timeout'), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

export interface UseTaskDialogCloseProps {
  /**
   * The navigation shell's bounded close: a failed rename refuses, saves
   * time out, and edits made during the saves get another pass. Off, the
   * close saves once and waits on it.
   */
  shell?: boolean;
  taskId?: string;
  isCreateMode: boolean;
  collaborationMode: boolean;
  synced: boolean;
  connected: boolean;
  draftStorageKey: string;
  parentTaskId?: string;
  pendingRelationship?: PendingRelationship;

  // Callbacks
  onClose: () => void;
  onNavigateToTask?: (taskId: string) => Promise<void>;
  /** Resolves false when the pending rename failed to save. */
  flushNameUpdate: () => Promise<boolean>;
  persistTaskDescription?: () => Promise<boolean>;
  /** A rename or description edit is still unsaved (made during the saves). */
  hasUnsavedEdits?: () => boolean;
  hasPendingRealtimeDescriptionChanges?: () => boolean;
  onCloseBlocked?: () => void;

  // State setters
  setShowSyncWarning: (value: boolean) => void;
}

export interface UseTaskDialogCloseReturn {
  handleClose: () => Promise<boolean>;
  handleForceClose: () => Promise<void>;
  handleNavigateBack: () => Promise<void>;
  handleDialogOpenChange: (open: boolean) => void;
  handleCloseRef: React.MutableRefObject<() => void>;
}

/**
 * Hook to manage dialog close handlers including:
 * - Normal close with background saves
 * - Force close bypassing sync warning
 * - Navigate back to related task
 * - Dialog open change handler
 */
export function useTaskDialogClose({
  shell = false,
  taskId,
  isCreateMode,
  draftStorageKey,
  collaborationMode,
  synced,
  connected,
  parentTaskId,
  pendingRelationship,
  onClose,
  onNavigateToTask,
  flushNameUpdate,
  persistTaskDescription,
  hasUnsavedEdits,
  hasPendingRealtimeDescriptionChanges,
  onCloseBlocked,
  setShowSyncWarning,
}: UseTaskDialogCloseProps): UseTaskDialogCloseReturn {
  const handleCloseRef = useRef<() => void>(() => {});
  const isClosingRef = useRef(false);

  // Main close handler. Its saves are bounded: a request that never settles
  // gives the edit back behind the close warning, and its late completion
  // never closes the dialog because this attempt has already returned. Edits
  // made while the saves were out are saved in another pass before closing.
  const handleClose = useCallback(async (): Promise<boolean> => {
    if (isTaskDraftSaving(draftStorageKey) || isClosingRef.current)
      return false;

    // Show warning if not synced in collaboration mode
    if (
      collaborationMode &&
      !isCreateMode &&
      (!synced || !connected) &&
      (hasPendingRealtimeDescriptionChanges?.() ?? false)
    ) {
      setShowSyncWarning(true);
      return false;
    }

    isClosingRef.current = true;

    const saveBeforeClose = async () => {
      for (let round = 0; round < CLOSE_SAVE_ROUNDS; round++) {
        if (!(await flushNameUpdate())) return 'name' as const;
        if (
          !isCreateMode &&
          taskId &&
          !((await persistTaskDescription?.()) ?? true)
        )
          return 'description' as const;
        if (!hasUnsavedEdits?.()) return 'saved' as const;
      }
      return 'changing' as const;
    };

    try {
      if (!shell) {
        await flushNameUpdate();
        if (
          !isCreateMode &&
          taskId &&
          !((await persistTaskDescription?.()) ?? true)
        ) {
          onCloseBlocked?.();
          return false;
        }
      } else {
        const outcome = await settleWithin(
          saveBeforeClose(),
          CLOSE_SAVE_TIMEOUT_MS
        );
        // The rename failure already showed its error; the name stays editable.
        if (outcome === 'name') return false;
        if (outcome !== 'saved') {
          onCloseBlocked?.();
          return false;
        }
      }

      if (isCreateMode) {
        cancelPendingTaskDraftSaves(draftStorageKey);
        clearDraft(draftStorageKey);
      }
      onClose();
      return true;
    } catch (error) {
      console.error('Error during close save:', error);
      onCloseBlocked?.();
      return false;
    } finally {
      isClosingRef.current = false;
    }
  }, [
    shell,
    draftStorageKey,
    collaborationMode,
    isCreateMode,
    synced,
    connected,
    flushNameUpdate,
    taskId,
    persistTaskDescription,
    hasUnsavedEdits,
    hasPendingRealtimeDescriptionChanges,
    onCloseBlocked,
    onClose,
    setShowSyncWarning,
  ]);

  // Force close handler (bypasses sync warning)
  const handleForceClose = useCallback(async () => {
    if (isTaskDraftSaving(draftStorageKey)) return;
    setShowSyncWarning(false);
    onClose();

    const performBackgroundSaves = async () => {
      try {
        await flushNameUpdate();

        if (!isCreateMode && taskId) {
          await persistTaskDescription?.();
        }
      } catch (error) {
        console.error('Error during background save on force close:', error);
      }
    };

    performBackgroundSaves();
  }, [
    draftStorageKey,
    setShowSyncWarning,
    onClose,
    flushNameUpdate,
    isCreateMode,
    taskId,
    persistTaskDescription,
  ]);

  // Navigate back to related task (for create mode with pending relationship)
  const handleNavigateBack = useCallback(async () => {
    if (isTaskDraftSaving(draftStorageKey)) return;
    const taskIdToNavigateTo =
      pendingRelationship?.relatedTaskId ?? parentTaskId;

    if (!taskIdToNavigateTo || !onNavigateToTask) {
      onClose();
      return;
    }

    await onNavigateToTask(taskIdToNavigateTo);
  }, [
    draftStorageKey,
    pendingRelationship?.relatedTaskId,
    parentTaskId,
    onNavigateToTask,
    onClose,
  ]);

  // Dialog open change handler - only close if no menus are open
  const handleDialogOpenChange = useCallback(
    (open: boolean) => {
      if (!open) {
        handleClose();
      }
    },
    [handleClose]
  );

  // Keep ref updated
  handleCloseRef.current = () => {
    void handleClose();
  };

  return {
    handleClose,
    handleForceClose,
    handleNavigateBack,
    handleDialogOpenChange,
    handleCloseRef,
  };
}
