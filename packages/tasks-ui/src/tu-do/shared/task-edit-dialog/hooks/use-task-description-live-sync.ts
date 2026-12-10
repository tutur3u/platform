import {
  type CollaborationUser,
  useYjsCollaboration,
} from '@tuturuuu/ui/hooks/use-yjs-collaboration';
import { useCallback, useEffect } from 'react';
import { useTaskDescriptionFallbackRecovery } from './use-task-description-fallback';

/**
 * Live sync for the task description.
 *
 * The provider runs whenever realtime is enabled, including while the
 * description is in its board-data fallback, so live sync can come back (and
 * the pill can turn green) once the server recovers. Consumers that bind the
 * editor get the masked values (`doc`, `provider`, `synced`, `connected`,
 * `hydrated`), which are null or false in fallback exactly as before; the
 * header pill reads the `live*` values.
 */
export function useTaskDescriptionLiveSync({
  taskId,
  isOpen,
  isCreateMode,
  realtimeEnabled,
  fallbackTaskId,
  setFallbackTaskId,
  editedRef,
  user,
  workspaceTier,
  loadDocumentState,
  saveDocumentState,
}: {
  taskId?: string;
  isOpen: boolean;
  isCreateMode: boolean;
  realtimeEnabled: boolean;
  fallbackTaskId?: string;
  setFallbackTaskId: (taskId: string | undefined) => void;
  editedRef: { current: boolean };
  user: CollaborationUser | null;
  workspaceTier: string | null;
  loadDocumentState: () => Promise<number[] | null>;
  saveDocumentState: (state: number[]) => Promise<boolean | undefined>;
}) {
  // Paid tiers get immediate broadcasts; the free tier coalesces rapid edits.
  const live = useYjsCollaboration({
    channel: `task-editor-${taskId || 'new'}`,
    tableName: 'tasks',
    columnName: 'description_yjs_state',
    id: taskId || '',
    user,
    enabled: isOpen && !isCreateMode && realtimeEnabled && !!taskId,
    broadcastDebounceMs: workspaceTier && workspaceTier !== 'FREE' ? 0 : 200,
    saveDebounceMs: 5000,
    loadDocumentState,
    saveDocumentState,
  });

  useEffect(() => {
    editedRef.current = false;
    if (!isOpen) setFallbackTaskId(undefined);
  }, [isOpen, taskId, editedRef, setFallbackTaskId]);

  const clearFallback = useCallback(
    () => setFallbackTaskId(undefined),
    [setFallbackTaskId]
  );
  useTaskDescriptionFallbackRecovery({
    taskId: isOpen && !isCreateMode ? taskId : undefined,
    fallbackTaskId,
    ready: live.hydrated && live.connected,
    editedRef,
    clearFallback,
  });

  // Same rule as the dialog's own descriptionRealtimeEnabled.
  const descriptionRealtimeEnabled =
    realtimeEnabled && fallbackTaskId !== taskId;
  return {
    doc: descriptionRealtimeEnabled ? live.doc : null,
    provider: descriptionRealtimeEnabled ? live.provider : null,
    synced: descriptionRealtimeEnabled && live.synced,
    connected: descriptionRealtimeEnabled && live.connected,
    hydrated: descriptionRealtimeEnabled && live.hydrated,
    hydrationFailed: live.hydrationFailed,
    liveSynced: live.synced,
    liveConnected: live.connected,
    isDescriptionFallback: !!taskId && fallbackTaskId === taskId,
    connectionState: live.connectionState,
    lastJoinFailure: live.lastJoinFailure,
    retryConnection: live.retryConnection,
  };
}
