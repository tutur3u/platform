import { useSyncExternalStore } from 'react';

const ROOMY = '(min-width: 768px) and (min-height: 640px)';

function listen(changed: () => void) {
  const query = window.matchMedia(ROOMY);
  query.addEventListener('change', changed);
  return () => query.removeEventListener('change', changed);
}

/** Whether a page's toolbar and a useful part of a table fit on the screen together. */
export const useRoomy = () => useSyncExternalStore(listen, () => window.matchMedia(ROOMY).matches, () => true);
