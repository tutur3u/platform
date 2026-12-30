import { useCallback, useEffect, useRef, useState } from 'react';

export interface UseSubmitLockOptions {
  /** External lock flag (for example a parent `saving` prop). */
  locked?: boolean;
  /** Called if the submitted action throws synchronously or returns a rejected Promise. */
  onError?: (error: unknown) => void;
}

export interface SubmitLockResult {
  /** True while an async submission is in flight or `locked` is true. */
  isLocked: boolean;
  /** Runs `action` once; ignores re-entry until `action` settles (or returns synchronously). */
  run: (action: () => unknown | Promise<unknown>) => void;
}

export function isPromiseLike(value: unknown): value is PromiseLike<unknown> {
  return (
    value !== null &&
    (typeof value === 'object' || typeof value === 'function') &&
    'then' in value &&
    typeof (value as { then?: unknown }).then === 'function'
  );
}

/**
 * Prevents duplicate form submissions while an async save promise is open,
 * while always reopening the lock when `action` returns synchronously,
 * resolves, rejects, or throws.
 */
export function useSubmitLock({
  locked = false,
  onError,
}: UseSubmitLockOptions = {}): SubmitLockResult {
  const inFlightRef = useRef(false);
  const mountedRef = useRef(true);
  const onErrorRef = useRef(onError);
  const [submitting, setSubmitting] = useState(false);

  onErrorRef.current = onError;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const run = useCallback(
    (action: () => unknown | Promise<unknown>) => {
      if (locked || inFlightRef.current) return;
      inFlightRef.current = true;

      let result: unknown;
      try {
        result = action();
      } catch (error: unknown) {
        inFlightRef.current = false;
        onErrorRef.current?.(error);
        return;
      }

      if (isPromiseLike(result)) {
        if (mountedRef.current) setSubmitting(true);
        Promise.resolve(result)
          .then(
            () => undefined,
            (error: unknown) => {
              onErrorRef.current?.(error);
            }
          )
          .finally(() => {
            inFlightRef.current = false;
            if (mountedRef.current) setSubmitting(false);
          });
      } else {
        inFlightRef.current = false;
      }
    },
    [locked]
  );

  return {
    isLocked: locked || submitting,
    run,
  };
}
