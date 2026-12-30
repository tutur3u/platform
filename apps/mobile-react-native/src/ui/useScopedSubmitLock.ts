import { useCallback, useEffect, useRef, useState } from 'react';
import { isPromiseLike } from './useSubmitLock';

/**
 * `useSubmitLock` for records that can be swapped while a save is running.
 * When `scopeToken` changes, the lock opens again and `isCurrent` turns false,
 * so a late answer or error never reaches the newly shown record.
 */
export function useScopedSubmitLock({
  scopeToken,
  locked = false,
  onError,
}: {
  scopeToken: string;
  locked?: boolean;
  onError?: (error: unknown) => void;
}) {
  const epochRef = useRef(0);
  const activeTokenRef = useRef<symbol | null>(null);
  const mountedRef = useRef(true);
  const onErrorRef = useRef(onError);
  const prevScopeRef = useRef(scopeToken);
  const [submitting, setSubmitting] = useState(false);

  onErrorRef.current = onError;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      epochRef.current += 1;
      activeTokenRef.current = null;
    };
  }, []);

  useEffect(() => {
    if (prevScopeRef.current === scopeToken) return;
    prevScopeRef.current = scopeToken;
    epochRef.current += 1;
    activeTokenRef.current = null;
    setSubmitting(false);
  }, [scopeToken]);

  const run = useCallback(
    (action: (isCurrent: () => boolean) => unknown | Promise<unknown>) => {
      if (locked || activeTokenRef.current !== null) return;
      const attemptToken = Symbol('submit');
      const capturedEpoch = epochRef.current;
      const isCurrent = () =>
        mountedRef.current && epochRef.current === capturedEpoch;
      activeTokenRef.current = attemptToken;

      let result: unknown;
      try {
        result = action(isCurrent);
      } catch (error: unknown) {
        if (activeTokenRef.current === attemptToken) {
          activeTokenRef.current = null;
        }
        if (isCurrent()) onErrorRef.current?.(error);
        return;
      }

      if (isPromiseLike(result)) {
        if (isCurrent()) setSubmitting(true);
        Promise.resolve(result)
          .then(
            () => undefined,
            (error: unknown) => {
              if (isCurrent()) onErrorRef.current?.(error);
            }
          )
          .finally(() => {
            if (activeTokenRef.current === attemptToken) {
              activeTokenRef.current = null;
              if (mountedRef.current) setSubmitting(false);
            }
          });
      } else if (activeTokenRef.current === attemptToken) {
        activeTokenRef.current = null;
      }
    },
    [locked]
  );

  return { isLocked: locked || submitting, run };
}
