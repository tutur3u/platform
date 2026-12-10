import type { ExcalidrawImperativeAPI } from '@excalidraw/excalidraw/types';
import {
  type MutableRefObject,
  useCallback,
  useEffect,
  useRef,
  useState,
} from 'react';
import type {
  StoredWhiteboardSnapshot,
  WhiteboardCommit,
  WhiteboardPersistence,
} from '../adapters';
import { isExcalidrawSnapshot, toStoredWhiteboardSnapshot } from '../snapshot';
import type { ExcalidrawElement, WhiteboardSnapshot } from '../types';
import type { WhiteboardNotice, WhiteboardSyncStatus } from './notices';

export interface ScenePersistenceOptions {
  persistence?: WhiteboardPersistence;
  publish?: (commit: WhiteboardCommit) => Promise<void>;
  refresh?: () => void;
  applyingRemoteRef: MutableRefObject<boolean>;
  apiRef: MutableRefObject<ExcalidrawImperativeAPI | null>;
  previousElementsRef: MutableRefObject<readonly ExcalidrawElement[]>;
  initialData?: WhiteboardSnapshot;
  initialRevision?: string;
  /** Latest snapshot read by the host; applied when newer and nothing is unsaved. */
  storedSnapshot?: StoredWhiteboardSnapshot | null;
  autoSaveDebounceMs?: number;
  notify?: (notice: WhiteboardNotice) => void;
}

// Postgres jsonb can return object keys in a different order than the client.
function canonicalScene(scene: WhiteboardSnapshot | null) {
  return JSON.stringify(scene, (_key, value) =>
    value && typeof value === 'object' && !Array.isArray(value)
      ? Object.fromEntries(
          Object.keys(value)
            .sort()
            .map((key) => [key, value[key]])
        )
      : value
  );
}
function httpStatus(error: unknown) {
  return error && typeof error === 'object' && 'status' in error
    ? error.status
    : undefined;
}
export function useScenePersistence({
  persistence,
  publish,
  refresh,
  apiRef,
  previousElementsRef,
  applyingRemoteRef,
  initialData,
  initialRevision,
  storedSnapshot,
  autoSaveDebounceMs = 1000,
  notify,
}: ScenePersistenceOptions) {
  const [syncStatus, setSyncStatus] = useState<WhiteboardSyncStatus>('synced');
  const [lastSyncError, setLastSyncError] = useState<string | null>(null);
  const [initialScene] = useState(() => structuredClone(initialData ?? null));
  const revision = useRef<string | null>(initialRevision ?? null);
  const committedScene = useRef<WhiteboardSnapshot | null>(initialScene);
  const edits = useRef(0);
  const savedEdits = useRef(0);
  const frozen = useRef(false);
  const lifetime = useRef<AbortController | null>(null);
  const queue = useRef(Promise.resolve());
  const pendingSave = useRef<Promise<void> | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const refreshTimer = useRef<ReturnType<typeof setTimeout> | undefined>(
    undefined
  );
  const nextRefreshAt = useRef(0);
  const callbacks = useRef({ publish, refresh, notify });
  callbacks.current = { publish, refresh, notify };
  const cancelAutoSave = useCallback(() => {
    clearTimeout(timer.current);
    timer.current = undefined;
  }, []);

  useEffect(() => {
    const owner = new AbortController();
    lifetime.current = owner;
    pendingSave.current = null;
    queue.current = Promise.resolve();
    return () => {
      owner.abort();
      clearTimeout(refreshTimer.current);
      refreshTimer.current = undefined;
      cancelAutoSave();
    };
  }, [persistence, cancelAutoSave]);
  useEffect(() => {
    previousElementsRef.current = (initialScene?.elements ?? []).map((el) => ({
      ...el,
    }));
  }, [initialScene, previousElementsRef]);

  // A queued rename and a scene save each acquire the revision returned by their predecessor.
  const serialize = useCallback(
    (write: (signal: AbortSignal) => Promise<void>) => {
      const owner = lifetime.current;
      const run = queue.current.then(async () => {
        if (!owner || owner.signal.aborted) return;
        await write(owner.signal);
      });
      queue.current = run.catch(() => {});
      return run;
    },
    []
  );

  const announce = (commit: WhiteboardCommit) => {
    // Storage already committed. A disconnected peer catches up on reconnect.
    void callbacks.current.publish?.(commit).catch(() => {});
  };

  const applySnapshot = useCallback(
    ({ snapshot, revision: next }: StoredWhiteboardSnapshot) => {
      const api = apiRef.current;
      if (
        !api ||
        frozen.current ||
        edits.current !== savedEdits.current ||
        !next ||
        next === revision.current ||
        (revision.current &&
          Date.parse(next) <= Date.parse(revision.current)) ||
        !isExcalidrawSnapshot(snapshot)
      )
        return;
      applyingRemoteRef.current = true;
      try {
        const committed = structuredClone(snapshot);
        const elements = snapshot.elements ?? [];
        api.updateScene({
          elements,
          ...(snapshot.appState
            ? {
                appState: {
                  viewBackgroundColor:
                    snapshot.appState.viewBackgroundColor ??
                    api.getAppState().viewBackgroundColor,
                  gridSize:
                    snapshot.appState.gridSize ?? api.getAppState().gridSize,
                },
              }
            : {}),
        });
        previousElementsRef.current = api
          .getSceneElementsIncludingDeleted()
          .map((el) => ({ ...el }));
        committedScene.current = committed;
        revision.current = next;
      } catch (error) {
        console.error('Failed to apply stored whiteboard scene:', error);
      } finally {
        applyingRemoteRef.current = false;
      }
    },
    [apiRef, applyingRemoteRef, previousElementsRef]
  );
  useEffect(() => {
    if (storedSnapshot) applySnapshot(storedSnapshot);
  }, [storedSnapshot, applySnapshot]);

  // Coalesce missed/oversized commit hints without a recurring polling timer.
  const requestCatchUp = useCallback(() => {
    if (refreshTimer.current !== undefined) return;
    const run = () => {
      refreshTimer.current = undefined;
      if (frozen.current || edits.current !== savedEdits.current) return;
      nextRefreshAt.current = Date.now() + 1000;
      callbacks.current.refresh?.();
    };
    const delay = nextRefreshAt.current - Date.now();
    if (delay > 0) refreshTimer.current = setTimeout(run, delay);
    else run();
  }, []);
  const receiveCommit = useCallback(
    (commit: WhiteboardCommit) => {
      if (
        !commit ||
        typeof commit.revision !== 'string' ||
        frozen.current ||
        commit.revision === revision.current
      )
        return;
      if (
        revision.current &&
        Date.parse(commit.revision) <= Date.parse(revision.current)
      )
        return;
      if (
        commit.baseRevision === revision.current &&
        commit.kind === 'metadata'
      ) {
        revision.current = commit.revision;
        return;
      }
      if (edits.current !== savedEdits.current) return;
      if (commit.kind === 'scene' && commit.baseRevision === revision.current) {
        applySnapshot(commit);
      } else if (
        commit.kind === 'metadata' ||
        commit.kind === 'scene' ||
        commit.kind === 'refresh'
      )
        requestCatchUp();
    },
    [applySnapshot, requestCatchUp]
  );

  const performSave = useCallback(
    (manual: boolean): Promise<void> => {
      if (pendingSave.current) return pendingSave.current;
      const pending = serialize(async (signal) => {
        pendingSave.current = null;
        const api = apiRef.current;
        if (
          !api ||
          !persistence ||
          frozen.current ||
          (!manual && savedEdits.current === edits.current)
        )
          return;
        const version = edits.current;
        const snapshot = structuredClone(
          toStoredWhiteboardSnapshot(api.getSceneElements(), api.getAppState())
        );
        let base = revision.current;
        setSyncStatus('syncing');
        setLastSyncError(null);
        try {
          let result;
          try {
            result = await persistence.save(snapshot, {
              revision: base,
              signal,
            });
          } catch (error) {
            if (
              signal.aborted ||
              httpStatus(error) !== 409 ||
              !persistence.load
            )
              throw error;
            // A list-page rename can advance the row without changing the persisted scene.
            const current = await persistence.load(signal).catch(() => {
              throw error;
            });
            if (
              signal.aborted ||
              !current.revision ||
              current.revision === base ||
              canonicalScene(current.snapshot) !==
                canonicalScene(committedScene.current)
            )
              throw error;
            base = current.revision;
            result = await persistence.save(snapshot, {
              revision: base,
              signal,
            });
          }
          if (signal.aborted) return;
          revision.current = result.revision;
          committedScene.current = snapshot;
          savedEdits.current = version;
          setSyncStatus(edits.current === version ? 'synced' : 'syncing');
          if (result.revision)
            announce({
              kind: 'scene',
              baseRevision: base,
              revision: result.revision,
              snapshot,
            });
        } catch (error) {
          if (signal.aborted) return;
          const status = httpStatus(error);
          if (status === 409 || status === 428) {
            frozen.current = true;
            cancelAutoSave();
            setSyncStatus(status === 428 ? 'reload-required' : 'conflict');
            return;
          }
          console.error('Save error:', error);
          const message =
            error instanceof Error ? error.message : 'Unknown error';
          setLastSyncError(message);
          setSyncStatus('error');
          callbacks.current.notify?.({
            kind: 'save-failed',
            message,
            retry: () => void performSave(true),
          });
        }
      });
      pendingSave.current = pending;
      return pending;
    },
    [serialize, apiRef, persistence, cancelAutoSave]
  );

  const rename = useCallback(
    async (title: string) => {
      const owner = lifetime.current;
      await serialize(async (signal) => {
        if (!persistence?.rename || frozen.current)
          throw new Error('Whiteboard rename unavailable');
        const base = revision.current;
        const result = await persistence.rename(title, {
          revision: base,
          signal,
        });
        if (signal.aborted) return;
        if (result.revision && revision.current === base) {
          revision.current = result.revision;
          announce({
            kind: 'metadata',
            baseRevision: base,
            revision: result.revision,
          });
        }
      });
      if (!owner || owner.signal.aborted)
        throw new DOMException('Rename cancelled', 'AbortError');
    },
    [serialize, persistence]
  );

  const triggerAutoSave = useCallback(() => {
    if (frozen.current) return;
    edits.current++;
    setSyncStatus('syncing');
    cancelAutoSave();
    timer.current = setTimeout(
      () => void performSave(false),
      autoSaveDebounceMs
    );
  }, [autoSaveDebounceMs, cancelAutoSave, performSave]);
  const saveNow = useCallback(() => {
    cancelAutoSave();
    return performSave(true);
  }, [cancelAutoSave, performSave]);

  // Cmd+S / Ctrl+S saves immediately.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key === 's') {
        event.preventDefault();
        void saveNow();
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [saveNow]);

  return {
    syncStatus,
    lastSyncError,
    saveNow,
    triggerAutoSave,
    receiveCommit,
    rename,
  };
}
