import { useCallback, useEffect, useRef, useState } from 'react';

export interface UseScopedActionLockOptions {
  readonly scopeKey: string;
  readonly conversationId?: string | null;
}

/**
 * Single-action submit lock fenced by `scopeKey` and `conversationId`.
 * Changing either immediately retires any hanging in-flight attempt so the new
 * scope is never frozen, while a late settlement from the retired attempt
 * cannot unlock a newer attempt.
 */
export function useScopedActionLock({
  scopeKey,
  conversationId = null,
}: UseScopedActionLockOptions) {
  const tokenRef = useRef<symbol | null>(null);
  const mountedRef = useRef(true);
  const [isLocked, setIsLocked] = useState(false);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      tokenRef.current = null;
    };
  }, []);

  useEffect(() => {
    tokenRef.current = null;
    if (mountedRef.current) {
      setIsLocked(false);
    }
  }, [scopeKey, conversationId]);

  const run = useCallback((task: () => void | Promise<void>) => {
    if (tokenRef.current !== null) return;
    const token = Symbol('scoped-action-lock');
    tokenRef.current = token;
    if (mountedRef.current) {
      setIsLocked(true);
    }

    let result: void | Promise<void>;
    try {
      result = task();
    } catch (error) {
      if (tokenRef.current === token) {
        tokenRef.current = null;
        if (mountedRef.current) {
          setIsLocked(false);
        }
      }
      throw error;
    }

    Promise.resolve(result)
      .catch(() => undefined)
      .finally(() => {
        if (tokenRef.current === token) {
          tokenRef.current = null;
          if (mountedRef.current) {
            setIsLocked(false);
          }
        }
      });
  }, []);

  return { isLocked, run };
}
