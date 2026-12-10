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
import { reconcileSnapshot, sameScene } from '../sync/reconcile-snapshot';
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

  const writeCanvas = useCallback(
    (api: ExcalidrawImperativeAPI, snapshot: WhiteboardSnapshot) => {
      applyingRemoteRef.current = true;
      try {
        api.updateScene({
          elements: structuredClone(snapshot.elements ?? []),
          ...(snapshot.appState
            ? {
                appState: {
                  viewBackgroundColor:
                    snapshot.appState.viewBackgroundColor ??
                    api.getAppState().viewBackgroundColor,
                  gridSize:
                    snapshot.appState.gridSize === undefined
                      ? api.getAppState().gridSize
                      : snapshot.appState.gridSize,
                },
              }
            : {}),
        });
        previousElementsRef.current = api
          .getSceneElementsIncludingDeleted()
          .map((el) => ({ ...el }));
      } finally {
        applyingRemoteRef.current = false;
      }
    },
    [applyingRemoteRef, previousElementsRef]
  );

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
      try {
        writeCanvas(api, snapshot);
        committedScene.current = structuredClone(snapshot);
        revision.current = next;
      } catch (error) {
        console.error('Failed to apply stored whiteboard scene:', error);
      }
    },
    [apiRef, writeCanvas]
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
        const readCanvas = () =>
          structuredClone(
            toStoredWhiteboardSnapshot(
              api.getSceneElementsIncludingDeleted(),
              api.getAppState()
            )
          );
        let version = edits.current;
        let snapshot = readCanvas();
        let base = revision.current;
        let retrying = false;
        let wrote = true;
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
            const current = await persistence.load(signal);
            if (signal.aborted) return;
            if (
              !current.revision ||
              (current.snapshot !== null &&
                !isExcalidrawSnapshot(current.snapshot))
            ) {
              throw new Error(
                'Cannot reconcile an unreadable whiteboard revision'
              );
            }
            // Incorporate strokes made during the save and read before retrying.
            const local = readCanvas();
            const stored = current.snapshot ?? { elements: [] };
            version = edits.current;
            base = current.revision;
            const alreadyStored = sameScene(local, stored);
            snapshot = alreadyStored
              ? local
              : reconcileSnapshot(committedScene.current, local, stored);
            if (!sameScene(local, snapshot)) writeCanvas(api, snapshot);
            revision.current = base;
            committedScene.current = current.snapshot;
            if (alreadyStored || sameScene(snapshot, stored)) {
              result = { revision: base };
              wrote = false;
            } else {
              retrying = true;
              result = await persistence.save(snapshot, {
                revision: base,
                signal,
              });
            }
          }
          if (signal.aborted) return;
          revision.current = result.revision;
          committedScene.current = snapshot;
          savedEdits.current = version;
          setSyncStatus(edits.current === version ? 'synced' : 'syncing');
          if (wrote && result.revision)
            announce({
              kind: 'scene',
              baseRevision: base,
              revision: result.revision,
              snapshot,
            });
        } catch (error) {
          if (signal.aborted) return;
          const status = httpStatus(error);
          if ((retrying && status === 409) || status === 428) {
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
    [serialize, apiRef, persistence, cancelAutoSave, writeCanvas]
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
