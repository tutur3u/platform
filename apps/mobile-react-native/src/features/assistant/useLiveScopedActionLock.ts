import { useCallback, useEffect, useRef, useState } from 'react';
import type { AssistantLiveConnectionStatus } from './callTypes';

interface InFlightAttempt {
  readonly token: symbol;
  readonly startingMedia: boolean;
}

export interface UseLiveScopedActionLockOptions {
  /** Required account + workspace scope; changes retire attempts and ignore late results. */
  readonly scopeKey: string;
  readonly conversationId?: string | null;
  readonly callId?: string | null;
  /** Optional Live connection status; transitions to `disconnected` or `error` retire older attempts. */
  readonly connectionStatus?: AssistantLiveConnectionStatus;
}

export interface RunScopedActionOptions {
  /** True when the tap is starting an inactive media track (turning it off remains allowed if it becomes active). */
  readonly startingMedia?: boolean;
  /** Bounded localized error message shown if the action rejects in the current epoch. */
  readonly errorMessage?: string;
}

/**
 * Per-action double-tap suppression with epoch and attempt ownership fencing:
 * - A second tap while an attempt is in flight never invokes the action twice.
 * - Changing `scopeKey`, `conversationId`, `callId`, or entering `disconnected` /
 *   `error` retires in-flight attempts so a new call is immediately usable.
 * - A late resolve or reject from a retired attempt never clears a replacement
 *   attempt's lock or surfaces a stale error.
 */
export function useLiveScopedActionLock({
  scopeKey,
  conversationId = null,
  callId = null,
  connectionStatus,
}: UseLiveScopedActionLockOptions) {
  const epochRef = useRef(0);
  const attemptsRef = useRef(new Map<string, InFlightAttempt>());
  const prevStatusRef = useRef<AssistantLiveConnectionStatus | undefined>(
    connectionStatus
  );
  const mountedRef = useRef(true);

  const [lockedSnapshot, setLockedSnapshot] = useState<
    Readonly<Record<string, InFlightAttempt>>
  >({});
  const [actionError, setActionError] = useState<string | null>(null);

  const syncSnapshot = useCallback(() => {
    if (!mountedRef.current) return;
    const next: Record<string, InFlightAttempt> = {};
    for (const [key, attempt] of attemptsRef.current.entries()) {
      next[key] = attempt;
    }
    setLockedSnapshot(next);
  }, []);

  const retireAll = useCallback(() => {
    epochRef.current += 1;
    attemptsRef.current.clear();
    if (mountedRef.current) {
      setLockedSnapshot({});
      setActionError(null);
    }
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      epochRef.current += 1;
    };
  }, []);

  useEffect(() => {
    retireAll();
  }, [callId, conversationId, retireAll, scopeKey]);

  useEffect(() => {
    const prev = prevStatusRef.current;
    prevStatusRef.current = connectionStatus;
    if (
      prev !== undefined &&
      prev !== connectionStatus &&
      (connectionStatus === 'disconnected' || connectionStatus === 'error')
    ) {
      retireAll();
    }
  }, [connectionStatus, retireAll]);

  const isActionLocked = useCallback(
    (actionKey: string, mediaCurrentlyActive?: boolean): boolean => {
      const entry = lockedSnapshot[actionKey];
      if (!entry) return false;
      if (entry.startingMedia && mediaCurrentlyActive === true) {
        return false;
      }
      return true;
    },
    [lockedSnapshot]
  );

  const runAction = useCallback(
    (
      actionKey: string,
      action: (() => void | Promise<void>) | undefined,
      options: RunScopedActionOptions = {},
      mediaCurrentlyActive?: boolean
    ) => {
      if (!action) return;
      const existing = attemptsRef.current.get(actionKey);
      if (existing) {
        if (!(existing.startingMedia && mediaCurrentlyActive === true)) {
          return;
        }
      }

      const token = Symbol(actionKey);
      const capturedEpoch = epochRef.current;
      const attempt: InFlightAttempt = {
        token,
        startingMedia: Boolean(options.startingMedia),
      };

      attemptsRef.current.set(actionKey, attempt);
      if (mountedRef.current) {
        setActionError(null);
      }
      syncSnapshot();

      let result: void | Promise<void>;
      try {
        result = action();
      } catch {
        if (attemptsRef.current.get(actionKey)?.token === token) {
          attemptsRef.current.delete(actionKey);
          syncSnapshot();
        }
        if (
          mountedRef.current &&
          epochRef.current === capturedEpoch &&
          options.errorMessage
        ) {
          setActionError(options.errorMessage);
        }
        return;
      }

      Promise.resolve(result)
        .catch(() => {
          if (
            mountedRef.current &&
            epochRef.current === capturedEpoch &&
            options.errorMessage
          ) {
            setActionError(options.errorMessage);
          }
        })
        .finally(() => {
          if (attemptsRef.current.get(actionKey)?.token === token) {
            attemptsRef.current.delete(actionKey);
            syncSnapshot();
          }
        });
    },
    [syncSnapshot]
  );

  const clearError = useCallback(() => {
    if (mountedRef.current) setActionError(null);
  }, []);

  return {
    actionError,
    clearError,
    isActionLocked,
    runAction,
  };
}
