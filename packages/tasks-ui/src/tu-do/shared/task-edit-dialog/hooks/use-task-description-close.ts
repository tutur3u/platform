import type { QueryClient } from '@tanstack/react-query';
import type { Editor, JSONContent } from '@tiptap/react';
import { MAX_TASK_DESCRIPTION_LENGTH } from '@tuturuuu/utils/constants';
import { convertJsonContentToYjsState } from '@tuturuuu/utils/yjs-helper';
import { type RefObject, useCallback, useRef } from 'react';
import {
  canPersistTaskDescriptionSnapshot,
  createTaskDescriptionPersistenceGuardState,
  normalizeTaskDescriptionSnapshot,
  saveAndVerifyYjsDescriptionToDatabase,
  serializeTaskDescriptionPersistenceSnapshot,
  type TaskDescriptionPersistenceGuardState,
} from '../utils';

export function useTaskDescriptionClose({
  serialize = false,
  isCreateMode,
  descriptionEditedRef,
  taskId,
  effectiveTaskWsId,
  editorInstance,
  boardId,
  queryClient,
  confirmSavedDescription,
  closeBlockedByOverflowRef,
  descriptionPersistenceGuardRef,
  flushEditorPendingRef,
  persistedDescriptionRef,
  setShowDescriptionOverflowWarning,
}: {
  /** Close saves run one at a time (navigation shell). */
  serialize?: boolean;
  isCreateMode: boolean;
  descriptionEditedRef: RefObject<boolean>;
  taskId?: string;
  effectiveTaskWsId: string;
  editorInstance: Editor | null;
  boardId: string;
  queryClient: QueryClient;
  confirmSavedDescription: (content: JSONContent | null) => void;
  closeBlockedByOverflowRef: RefObject<boolean>;
  descriptionPersistenceGuardRef: RefObject<TaskDescriptionPersistenceGuardState>;
  flushEditorPendingRef: RefObject<(() => JSONContent | null) | undefined>;
  persistedDescriptionRef: RefObject<string | null>;
  setShowDescriptionOverflowWarning: (open: boolean) => void;
}) {
  /** The editor's current description, or null when there is no edit. */
  const readDescriptionDraft = useCallback(() => {
    if (
      isCreateMode ||
      !taskId ||
      !flushEditorPendingRef.current ||
      !descriptionEditedRef.current
    ) {
      return null;
    }

    const content = normalizeTaskDescriptionSnapshot(
      flushEditorPendingRef.current()
    );
    const serialized =
      serializeTaskDescriptionPersistenceSnapshot(content) ?? null;

    return {
      content,
      serialized,
      overflow: !!serialized && serialized.length > MAX_TASK_DESCRIPTION_LENGTH,
    };
  }, [isCreateMode, taskId, flushEditorPendingRef, descriptionEditedRef]);

  const persistNow = useCallback(async () => {
    const draft = readDescriptionDraft();
    if (!taskId || !draft) return true;

    closeBlockedByOverflowRef.current = false;

    const {
      content: currentContent,
      serialized: currentSerializedDescription,
    } = draft;

    if (draft.overflow) {
      closeBlockedByOverflowRef.current = true;
      setShowDescriptionOverflowWarning(true);
      return false;
    }

    const initialSerializedDescription = persistedDescriptionRef.current;

    if (currentSerializedDescription === initialSerializedDescription) {
      return true;
    }

    if (
      !canPersistTaskDescriptionSnapshot({
        currentSerializedDescription,
        guardState: descriptionPersistenceGuardRef.current,
      })
    ) {
      return false;
    }

    const yjsState =
      currentContent && editorInstance?.schema
        ? Array.from(
            convertJsonContentToYjsState(currentContent, editorInstance.schema)
          )
        : null;

    const didPersist = await saveAndVerifyYjsDescriptionToDatabase({
      wsId: effectiveTaskWsId,
      taskId,
      getContent: () => currentContent,
      getYjsState: () => yjsState,
      boardId,
      queryClient,
      context: 'close',
    });

    if (didPersist) {
      persistedDescriptionRef.current = currentSerializedDescription;
      confirmSavedDescription(currentContent);
      descriptionPersistenceGuardRef.current =
        createTaskDescriptionPersistenceGuardState({
          persistedDescription: currentSerializedDescription,
          trustPersistedDescription: true,
        });
    }

    return didPersist;
  }, [
    readDescriptionDraft,
    taskId,
    effectiveTaskWsId,
    editorInstance,
    boardId,
    queryClient,
    confirmSavedDescription,
    closeBlockedByOverflowRef,
    descriptionPersistenceGuardRef,
    persistedDescriptionRef,
    setShowDescriptionOverflowWarning,
  ]);

  // Serialized saves run one at a time and each reads the editor when it
  // starts, so a save that outlives a close's deadline never lands over a
  // later edit.
  const saveChainRef = useRef<Promise<unknown>>(Promise.resolve());
  const persistTaskDescriptionOnClose = useCallback(() => {
    if (!serialize) return persistNow();
    const run = saveChainRef.current.then(persistNow);
    saveChainRef.current = run.catch(() => {});
    return run;
  }, [persistNow, serialize]);

  /** Unsaved edits that live sync could still carry (oversized ones cannot). */
  const hasPendingRealtimeDescriptionChanges = useCallback(() => {
    const draft = readDescriptionDraft();
    return (
      !!draft &&
      !draft.overflow &&
      draft.serialized !== persistedDescriptionRef.current
    );
  }, [readDescriptionDraft, persistedDescriptionRef]);

  /** Any edit not yet saved, oversized ones included. */
  const hasUnsavedDescriptionChanges = useCallback(() => {
    const draft = readDescriptionDraft();
    return (
      !!draft &&
      (draft.overflow || draft.serialized !== persistedDescriptionRef.current)
    );
  }, [readDescriptionDraft, persistedDescriptionRef]);

  return {
    persistTaskDescriptionOnClose,
    hasPendingRealtimeDescriptionChanges,
    hasUnsavedDescriptionChanges,
  };
}
