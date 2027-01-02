import { useRouter } from '@tanstack/react-router';
import { useEffect, useRef } from 'react';
import { partsOf, usePlace } from './place';

type App = 'notes' | 'contacts' | 'tasks';

export function entryAt(app: App, parts: readonly string[]) {
  return parts.length === 2 && parts[0] === app ? parts[1] : undefined;
}

/** Consume a search hit once. A newer navigation can already be in flight. */
export function useEntryAddress(app: App, open: (id: string) => void) {
  const { history } = useRouter();
  const id = entryAt(app, usePlace());
  const latest = useRef(open);
  latest.current = open;
  useEffect(() => {
    if (!id || entryAt(app, partsOf(history.location.pathname)) !== id) return;
    history.replace(`/${app}`, undefined, { ignoreBlocker: true });
    latest.current(id);
  }, [app, history, id]);
}
