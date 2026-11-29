'use client';
import { useCallback, useState } from 'react';

const KEY = 'meet:auto-follow';

function read() {
  try {
    return globalThis.localStorage?.getItem(KEY) !== 'off';
  } catch {
    return true;
  }
}

/**
 * This person's own Follow & Summon choice: follow a presenter as soon as
 * they start, or be asked first. It is a viewing preference kept on this
 * device; on by default, and a person may always leave follow mode.
 */
export function useAutoFollow() {
  const [autoFollow, setState] = useState(read);
  const setAutoFollow = useCallback((next: boolean) => {
    setState(next);
    try {
      if (next) globalThis.localStorage?.removeItem(KEY);
      else globalThis.localStorage?.setItem(KEY, 'off');
    } catch {
      // Storage may be unavailable; the choice still holds for this call.
    }
  }, []);
  return { autoFollow, setAutoFollow };
}
