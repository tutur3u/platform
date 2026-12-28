import { useEffect, useRef } from 'react';

/** Actions the command palette and shortcuts ask the open collection page to run. */
export type UiAction = 'generate' | 'add-record' | 'import' | 'export-csv' | 'export-json' | 'ask' | 'focus-search';

const listeners = new Set<(action: UiAction) => void>();

export function requestAction(action: UiAction) {
  for (const listener of listeners) listener(action);
}

export function useUiActions(handler: (action: UiAction) => void) {
  const latest = useRef(handler);
  latest.current = handler;
  useEffect(() => {
    const listener = (action: UiAction) => latest.current(action);
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  }, []);
}
